const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const {
  IDS, environmentSql, migrationSql, realtimeMigrationSql, encounterPlatformSql,
  encounterMigrationSql, deterministicRollsSql,
} = require('./helpers/imap-walking-env.cjs');

const read = (file) => fs.readFileSync(path.resolve(__dirname, file), 'utf8');
const phase5Category = read('../supabase/migrations/20261201000013_imap_phase5_category_unlock.sql');
const presenceMigration = read('../supabase/migrations/20261202000050_imap_presence.sql');
const socialMigration = read('../supabase/migrations/20261202000051_imap_social_encounters.sql');
const notificationMigration = read('../supabase/migrations/20261130000035_game_notifications.sql');
const notificationSetup = notificationMigration.slice(0, notificationMigration.indexOf('CREATE FUNCTION public.get_game_notifications')) + 'COMMIT;';
const giftMigration = read('../supabase/migrations/20261203000020_imap_social_gift_and_scam_preview.sql');
const { A, UA, B, UB } = IDS;

test('social gift moves exactly $50 atomically once; scam stays locked; no money is created', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(environmentSql());
  await db.exec(migrationSql());
  await db.exec(encounterPlatformSql());
  await db.exec(realtimeMigrationSql());
  await db.exec(encounterMigrationSql());
  await db.exec(phase5Category);
  await db.exec(presenceMigration);
  await db.exec(notificationSetup);
  await db.exec(socialMigration);
  await db.exec(deterministicRollsSql());
  await db.exec(giftMigration.replace(/NOTIFY[^;]*;/g, ''));

  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const rpc = async (user, fn, args = []) => (await as('authenticated', user,
    `SELECT public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS value`, args)).rows[0].value;
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];

  await db.exec("UPDATE public.imap_encounter_categories SET enabled = true, disabled_reason = NULL WHERE key = 'social'");
  let stepRequest = 0;
  async function takeSocialStep() {
    await db.query('INSERT INTO public.test_rolls(value) VALUES (0), (9500), (0)');
    const state = await rpc(UA, 'imap_get_walk_state');
    return rpc(UA, 'imap_take_step', [
      `73000000-0000-4000-8000-${String(++stepRequest).padStart(12, '0')}`, state.version, state.walk_day,
    ]);
  }
  const bal = async (id) => Number((await one('SELECT balance FROM public.citizen_private WHERE citizen_id = $1', [id])).balance);
  const total = async () => Number((await one('SELECT sum(balance) AS s FROM public.citizen_private')).s);

  await rpc(UA, 'imap_presence_join');
  await rpc(UB, 'imap_presence_join');
  const assigned = await takeSocialStep();
  assert.equal(assigned.encounter.category, 'social');
  assert.deepEqual(assigned.encounter.choices.map((c) => c.key).sort(), ['gift', 'greet', 'scam']);
  assert.ok(assigned.encounter.choices.some((c) => c.label === 'GIVE A GIFT — $50'));
  assert.ok(assigned.encounter.choices.some((c) => c.label === '🔒 SCAM A CITIZEN — $100'));
  const id = assigned.encounter.id;
  const before = await total();

  // Scam is a locked preview: refused, encounter stays open, no balances change.
  assert.equal((await rpc(UA, 'imap_resolve_encounter', [id, '74000000-0000-4000-8000-000000000001', 'scam'])).result, 'choice_locked');
  assert.equal(await bal(A), 42); assert.equal(await bal(B), 7);

  // Self-gift / no recipient is refused.
  await db.query('UPDATE public.imap_encounters SET target_citizen_id = $1 WHERE id = $2', [A, id]);
  assert.equal((await rpc(UA, 'imap_resolve_encounter', [id, '74000000-0000-4000-8000-000000000002', 'gift'])).result, 'no_recipient');
  await db.query('UPDATE public.imap_encounters SET target_citizen_id = $1 WHERE id = $2', [B, id]);

  // Insufficient funds ($42 < $50): refused, still open, nothing moves.
  assert.equal((await rpc(UA, 'imap_resolve_encounter', [id, '74000000-0000-4000-8000-000000000003', 'gift'])).result, 'insufficient_funds');
  assert.equal(await bal(A), 42); assert.equal(await bal(B), 7);
  assert.equal((await one("SELECT status FROM public.imap_encounters WHERE id = $1", [id])).status, 'open');

  // Sufficient funds: exactly $50 moves from giver to recipient; total money is unchanged.
  await db.exec(`SELECT set_config('app.owner_balance_adjustment','on',false); UPDATE public.citizen_private SET balance = 100 WHERE citizen_id = '${A}';`);
  const base = await total();
  const req = '74000000-0000-4000-8000-000000000004';
  const done = await rpc(UA, 'imap_resolve_encounter', [id, req, 'gift']);
  assert.equal(done.result, 'resolved');
  assert.equal(await bal(A), 50); assert.equal(await bal(B), 57);
  assert.equal(await total(), base, 'gifting never creates money');
  const g = await one('SELECT giver_citizen_id, recipient_citizen_id, amount, giver_balance_after, recipient_balance_after FROM public.imap_social_gifts');
  assert.equal(g.giver_citizen_id, A); assert.equal(g.recipient_citizen_id, B); assert.equal(Number(g.amount), 50);
  assert.equal(Number(g.giver_balance_after), 50); assert.equal(Number(g.recipient_balance_after), 57);
  assert.equal((await one("SELECT count(*)::int n FROM public.game_notifications WHERE recipient_id = $1 AND title = 'You received a gift'", [B])).n, 1);

  // Duplicates: replaying the request or a new request cannot pay twice.
  assert.equal((await rpc(UA, 'imap_resolve_encounter', [id, req, 'gift'])).result, 'replayed');
  assert.equal((await rpc(UA, 'imap_resolve_encounter', [id, '74000000-0000-4000-8000-000000000005', 'gift'])).result, 'already_resolved');
  assert.equal(await bal(A), 50); assert.equal(await bal(B), 57);
  assert.equal((await one('SELECT count(*)::int n FROM public.imap_social_gifts')).n, 1);
  assert.ok(before <= base);

  // The browser cannot read or write the gift ledger.
  await assert.rejects(as('authenticated', UA, 'SELECT * FROM public.imap_social_gifts'), /permission/i);
});
