// Final beta refinements: non-social notifications are removed at the source (database), social ones remain.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const SQL = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000017_social_only_notifications.sql'), 'utf8');

test('migration removes non-social emitters and keeps balance/XP sync', () => {
  for (const gone of ["'LUCKY 7 result'", "'Purchase complete'", "'MoneyTree reward'", "'Daily reward claimed'",
    "'Profile settings updated'", "'Stock purchase complete'", "'Level up: Level '", "'stock-trade:'", "'level-reward:'"]) {
    assert.equal(SQL.includes(gone), false, `${gone} must not be emitted`);
  }
  for (const kept of ["'New message'", "'New follower'", "'New comment'", "'New reply'", "'You were mentioned'",
    "'Balance adjusted'", "'Purchase reversed'", "'Account status updated'", "'Contribution '"]) {
    assert.ok(SQL.includes(kept), `${kept} is kept`);
  }
  assert.match(SQL, /realtime\.send\(jsonb_build_object\('trade',true\)/, 'stock trade still syncs the balance');
  assert.match(SQL, /'xp_changed','citizen-balance:'/, 'XP still syncs');
  for (const t of ['notify_casino', 'notify_clock_in', 'notify_rewards']) assert.match(SQL, new RegExp(`DROP TRIGGER IF EXISTS ${t}`));
});

test('capture_game_notification: purchases, settings and casino are silent; follows, messages and reversals notify', async (t) => {
  const db = await PGlite.create(); t.after(() => db.close());
  await db.exec(`
    CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
    CREATE TABLE public.sent(recipient uuid, title text);
    CREATE FUNCTION public.emit_game_notification(r uuid, c text, ti text, b text, tg text, tid uuid, ev text, a uuid DEFAULT NULL, p jsonb DEFAULT '{}')
      RETURNS void LANGUAGE sql AS 'INSERT INTO public.sent VALUES (r, ti)';
    CREATE TABLE public.citizens(id uuid PRIMARY KEY, public_name text, avatar_url text, political_party text);
    CREATE TABLE public.citizen_private(citizen_id uuid PRIMARY KEY, balance numeric, account_status text, profession text, education text, social_class text, privileges text);
    CREATE TABLE public.store_purchases(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), citizen_id uuid, item_id uuid, item_name text, status text);
    CREATE TABLE public.lucky7_transaction_history(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), citizen_id uuid, game_type text, net_change numeric);
    CREATE TABLE public.social_follows(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), follower_citizen_id uuid, following_citizen_id uuid);
    CREATE TABLE public.message_threads(id uuid PRIMARY KEY, participant_a_citizen_id uuid, participant_b_citizen_id uuid);
    CREATE TABLE public.messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), thread_id uuid, sender_citizen_id uuid);
  `);
  const fn = SQL.slice(SQL.indexOf('CREATE OR REPLACE FUNCTION public.capture_game_notification'), SQL.indexOf('CREATE OR REPLACE FUNCTION public.trade_stock'));
  await db.exec(fn);
  await db.exec(`
    CREATE TRIGGER n1 AFTER INSERT OR UPDATE ON public.citizens FOR EACH ROW EXECUTE FUNCTION public.capture_game_notification();
    CREATE TRIGGER n2 AFTER UPDATE ON public.citizen_private FOR EACH ROW EXECUTE FUNCTION public.capture_game_notification();
    CREATE TRIGGER n3 AFTER INSERT OR UPDATE ON public.store_purchases FOR EACH ROW EXECUTE FUNCTION public.capture_game_notification();
    CREATE TRIGGER n4 AFTER INSERT ON public.lucky7_transaction_history FOR EACH ROW EXECUTE FUNCTION public.capture_game_notification();
    CREATE TRIGGER n5 AFTER INSERT ON public.social_follows FOR EACH ROW EXECUTE FUNCTION public.capture_game_notification();
    CREATE TRIGGER n6 AFTER INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.capture_game_notification();
  `);
  const A = 'a0000000-0000-4000-8000-000000000001', B = 'b0000000-0000-4000-8000-000000000002';
  await db.exec(`INSERT INTO public.citizens VALUES ('${A}','Ann',NULL,NULL),('${B}','Bob',NULL,NULL);
    INSERT INTO public.citizen_private VALUES ('${A}',0,'active',NULL,NULL,NULL,NULL);`);
  await db.exec('DELETE FROM public.sent'); // welcome notices are onboarding/account notices and stay
  const count = async () => (await db.query('SELECT count(*)::int n FROM public.sent')).rows[0].n;
  await db.exec(`UPDATE public.citizens SET avatar_url = 'x', political_party = 'y' WHERE id = '${A}';
    UPDATE public.citizen_private SET balance = 10, education = 'High School Diploma' WHERE citizen_id = '${A}';
    INSERT INTO public.store_purchases (citizen_id, item_name, status) VALUES ('${A}', 'Diploma', 'completed');
    INSERT INTO public.lucky7_transaction_history (citizen_id, game_type, net_change) VALUES ('${A}', 'slots', -5);`);
  assert.equal(await count(), 0, 'routine/financial actions do not notify');
  await db.exec(`UPDATE public.store_purchases SET status = 'reversed';
    UPDATE public.citizen_private SET account_status = 'suspended' WHERE citizen_id = '${A}';
    INSERT INTO public.social_follows (follower_citizen_id, following_citizen_id) VALUES ('${B}', '${A}');
    INSERT INTO public.message_threads VALUES ('c0000000-0000-4000-8000-000000000003', '${A}', '${B}');
    INSERT INTO public.messages (thread_id, sender_citizen_id) VALUES ('c0000000-0000-4000-8000-000000000003', '${B}');`);
  const titles = (await db.query('SELECT title FROM public.sent ORDER BY title')).rows.map((r) => r.title);
  assert.deepEqual(titles, ['Account status updated', 'New follower', 'New message', 'Purchase reversed']);
});

test('previously generated non-social notifications are hidden from the feed and badge', async (t) => {
  const HIDE = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000021_hide_retired_notifications.sql'), 'utf8');
  const db = await PGlite.create(); t.after(() => db.close());
  await db.exec(HIDE.slice(0, HIDE.indexOf('REVOKE')));
  const hidden = async (k, title) => (await db.query('SELECT public.game_notification_retired($1, $2) h', [k, title])).rows[0].h;
  for (const k of ['casino:x:r', 'purchase:x:r', 'stock-trade:1:r', 'reward:x:r', 'clock-in:x:r', 'level-reward:x:r', 'settings:x:y:r']) assert.equal(await hidden(k, 't'), true, k);
  assert.equal(await hidden('profile:x:y:r', 'Citizen profile updated'), true);
  for (const k of ['message:x:r', 'follow:x:r', 'purchase-reversed:x:r', 'adjustment:x:r', 'welcome:x:r', 'moneytree-review:x:approved:r', 'imap-social-gift:x:r', 'reaction:x:r'])
    assert.equal(await hidden(k, 't'), false, k);
  assert.equal(await hidden('profile:x:y:r', 'Account status updated'), false);
  assert.match(HIDE, /AND NOT public\.game_notification_retired\(n\.event_key, n\.title\)\n\s+AND NOT EXISTS/, 'unread badge filters');
  assert.match(HIDE, /AND NOT public\.game_notification_retired\(n\.event_key, n\.title\)\n\s+\), page/, 'feed filters');
});
