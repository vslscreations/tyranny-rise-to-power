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
const { A, UA, B, UB } = IDS;

test('social encounters require active real targets, pair cooldowns, and committed greetings', async (t) => {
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

  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const rpc = async (user, fn, args = []) => (await as('authenticated', user,
    `SELECT public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS value`, args)).rows[0].value;
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];

  await db.exec(`
    UPDATE public.imap_encounter_settings SET allow_fixture_content = true WHERE singleton;
    UPDATE public.imap_encounter_categories SET enabled = true, disabled_reason = NULL WHERE key = 'social';
    INSERT INTO public.imap_encounter_definitions (id, key, category, content_status, enabled)
      VALUES ('f1000000-0000-4000-8000-000000000081', 'fixture.social.greeting', 'social', 'fixture', true);
    INSERT INTO public.imap_encounter_versions (definition_id, version, kind, title, body)
      VALUES ('f1000000-0000-4000-8000-000000000081', 1, 'choice', 'A nearby citizen', 'You meet an active citizen.');
    INSERT INTO public.imap_encounter_choices (definition_id, version, choice_key, sort_order, label, result_text, outcome)
      VALUES ('f1000000-0000-4000-8000-000000000081', 1, 'greet', 1, 'Say hello', 'You exchange a greeting.', '{}'),
             ('f1000000-0000-4000-8000-000000000081', 1, 'decline', 2, 'Keep walking', 'You continue on.', '{}');
    UPDATE public.imap_encounter_definitions SET published_version = 1
      WHERE id = 'f1000000-0000-4000-8000-000000000081';
  `);

  let stepRequest = 0;
  async function takeSocialStep() {
    await db.query('INSERT INTO public.test_rolls(value) VALUES (0), (9500), (0)');
    const state = await rpc(UA, 'imap_get_walk_state');
    return rpc(UA, 'imap_take_step', [
      `71000000-0000-4000-8000-${String(++stepRequest).padStart(12, '0')}`, state.version, state.walk_day,
    ]);
  }

  const aSession = await rpc(UA, 'imap_presence_join');
  const noTarget = await takeSocialStep();
  assert.equal(noTarget.encounter, null);
  assert.equal((await one("SELECT reason FROM public.imap_encounter_quiet_steps WHERE category = 'social' ORDER BY id DESC LIMIT 1")).reason, 'no_active_target');

  const bSession = await rpc(UB, 'imap_presence_join');
  await db.query('DELETE FROM public.test_rolls');
  const assigned = await takeSocialStep();
  assert.equal(assigned.encounter.category, 'social');
  assert.equal(assigned.encounter.target.public_name, 'Walker B');
  assert.equal('target_citizen_id' in assigned.encounter, false);

  const encounterId = assigned.encounter.id;
  const requestId = '72000000-0000-4000-8000-000000000001';
  const resolved = await rpc(UA, 'imap_resolve_encounter', [encounterId, requestId, 'greet']);
  assert.equal(resolved.result, 'resolved');
  assert.equal((await one('SELECT recipient_id, target, target_id FROM public.game_notifications')).recipient_id, B);
  assert.equal((await one('SELECT target FROM public.game_notifications')).target, 'profile');
  await rpc(UA, 'imap_resolve_encounter', [encounterId, requestId, 'greet']);
  assert.equal((await one('SELECT count(*)::int AS n FROM public.game_notifications')).n, 1);

  await db.query('DELETE FROM public.test_rolls');
  const cooldown = await takeSocialStep();
  assert.equal(cooldown.encounter, null);
  assert.equal((await one("SELECT count(*)::int AS n FROM public.imap_encounter_quiet_steps WHERE category = 'social' AND reason = 'no_active_target'")).n, 2);

  await rpc(UA, 'imap_presence_leave', [aSession.session_id]);
  await rpc(UB, 'imap_presence_leave', [bSession.session_id]);
});