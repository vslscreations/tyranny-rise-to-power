const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const {
  IDS, environmentSql, migrationSql, realtimeMigrationSql, encounterPlatformSql,
  encounterMigrationSql,
} = require('./helpers/imap-walking-env.cjs');

const read = (file) => fs.readFileSync(path.resolve(__dirname, file), 'utf8');
const phase5Category = read('../supabase/migrations/20261201000013_imap_phase5_category_unlock.sql');
const catalogMigration = read('../supabase/migrations/20261202000005_imap_catalog.sql');
const townhallNameMigration = read('../supabase/migrations/20261202000006_imap_townhall_display_name.sql');
const presenceMigration = read('../supabase/migrations/20261202000050_imap_presence.sql');
const socialMigration = read('../supabase/migrations/20261202000051_imap_social_encounters.sql');
const buildingsMigration = read('../supabase/migrations/20261202000052_imap_buildings_chat.sql');
const notificationMigration = read('../supabase/migrations/20261130000035_game_notifications.sql');
const notificationSetup = notificationMigration.slice(0, notificationMigration.indexOf('CREATE FUNCTION public.get_game_notifications')) + 'COMMIT;';
const { A, UA, B, UB, C, UC } = IDS;

test('iMap building occupancy and chat', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(environmentSql());
  await db.exec(migrationSql());
  await db.exec(encounterPlatformSql());
  await db.exec(realtimeMigrationSql());
  await db.exec(encounterMigrationSql());
  await db.exec(catalogMigration);
  await db.exec(townhallNameMigration);
  await db.exec(phase5Category);
  await db.exec(presenceMigration);
  await db.exec(notificationSetup);
  await db.exec(socialMigration);
  await db.exec(`CREATE FUNCTION public.is_newsroom_moderator_for_authenticated_user() RETURNS boolean
    LANGUAGE sql STABLE AS $$ SELECT auth.uid() = '${UC}'::uuid $$;`);
  await db.exec(buildingsMigration);

  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const rpc = async (user, fn, args = []) => (await as('authenticated', user,
    `SELECT public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS value`, args)).rows[0].value;
  const rejected = async (user, fn, args, code) => assert.rejects(rpc(user, fn, args), (e) => e.code === code);
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];

  for (const table of ['imap_buildings', 'imap_building_chat_messages', 'imap_building_chat_reports']) {
    assert.equal((await one(`SELECT relrowsecurity FROM pg_class WHERE oid = 'public.${table}'::regclass`)).relrowsecurity, true);
    await assert.rejects(as('authenticated', UA, `SELECT * FROM public.${table}`), (error) => error.code === '42501');
  }

  const a1 = await rpc(UA, 'imap_presence_join');
  const a2 = await rpc(UA, 'imap_presence_join');
  const b1 = await rpc(UB, 'imap_presence_join');
  const c1 = await rpc(UC, 'imap_presence_join');
  assert.equal((await rpc(UA, 'imap_building_summary')).items.find((x) => x.key === 'townhall').occupants, 0);

  await rpc(UA, 'imap_enter_building', [a1.session_id, 'townhall']);
  await rpc(UA, 'imap_enter_building', [a2.session_id, 'nightclub']);
  await rpc(UB, 'imap_enter_building', [b1.session_id, 'townhall']);
  let summary = await rpc(UA, 'imap_building_summary');
  assert.equal(summary.items.find((x) => x.key === 'townhall').occupants, 1);
  assert.equal(summary.items.find((x) => x.key === 'nightclub').occupants, 1);
  assert.deepEqual((await rpc(UA, 'imap_building_occupants', ['nightclub', null, 50])).items.map((x) => x.public_name), ['Walker A']);
  await rejected(UA, 'imap_enter_building', [b1.session_id, 'townhall'], 'P0002');
  await rpc(UA, 'imap_leave_building', [a2.session_id]);
  summary = await rpc(UA, 'imap_building_summary');
  assert.equal(summary.items.find((x) => x.key === 'townhall').occupants, 1, 'one citizen counts once at their latest session location');
  assert.equal(summary.items.find((x) => x.key === 'nightclub').occupants, 0);

  await rpc(UA, 'imap_leave_building', [a1.session_id]);
  await rejected(UA, 'imap_building_chat_history', ['townhall', null, 50], '42501');
  await rpc(UA, 'imap_enter_building', [a1.session_id, 'townhall']);
  await rpc(UB, 'imap_enter_building', [b1.session_id, 'townhall']);
  const messageId = '73000000-0000-4000-8000-000000000001';
  const sent = await rpc(UA, 'imap_building_chat_send', ['townhall', '  Hello, neighbors.  ', messageId]);
  assert.equal(sent.body, 'Hello, neighbors.');
  const replay = await rpc(UA, 'imap_building_chat_send', ['townhall', 'Hello, neighbors.', messageId]);
  assert.equal(replay.id, sent.id);
  assert.equal(replay.replayed, true);
  const history = await rpc(UB, 'imap_building_chat_history', ['townhall', null, 50]);
  assert.equal(history.items[0].public_name, 'Walker A');
  await rejected(UA, 'imap_building_chat_send', ['townhall', 'Hello, neighbors.', '73000000-0000-4000-8000-000000000002'], '22023');

  const report = await rpc(UB, 'imap_building_chat_report', [sent.id, 'Unwanted personal attack']);
  assert.equal(report.status, 'pending');
  await assert.rejects(as('authenticated', UA, 'SELECT * FROM public.imap_building_chat_reports'), (error) => error.code === '42501');
  assert.equal(await rpc(UC, 'imap_building_chat_remove', [sent.id, 'Reviewed by newsroom']), true);
  assert.equal((await rpc(UB, 'imap_building_chat_history', ['townhall', null, 50])).items.length, 0);
  assert.equal((await one('SELECT status FROM public.imap_building_chat_reports WHERE id = $1', [report.report_id])).status, 'reviewed');
  const events = (await db.query("SELECT event, topic FROM realtime.sent WHERE topic = 'imap-building:townhall' ORDER BY id")).rows;
  assert.deepEqual(events.map((x) => x.event), ['message', 'removed']);

  await rpc(UA, 'imap_presence_leave', [a1.session_id]);
  await rpc(UA, 'imap_presence_leave', [a2.session_id]);
  await rpc(UB, 'imap_presence_leave', [b1.session_id]);
  await rpc(UC, 'imap_presence_leave', [c1.session_id]);
  summary = await rpc(UA, 'imap_building_summary');
  assert.equal(summary.items.find((x) => x.key === 'townhall').occupants, 0);
});
test('building occupants are hidden from the street presence feed (snapshot and live batches)', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  for (const sql of [environmentSql(), migrationSql(), encounterPlatformSql(), realtimeMigrationSql(), encounterMigrationSql(),
    catalogMigration, townhallNameMigration, phase5Category, presenceMigration, notificationSetup, socialMigration,
    `CREATE FUNCTION public.is_newsroom_moderator_for_authenticated_user() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;`,
    buildingsMigration, read('../supabase/migrations/20261203000015_imap_presence_hide_building_occupants.sql')]) await db.exec(sql);
  const as = async (user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec('SET ROLE authenticated');
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const rpc = async (user, fn, args = []) => (await as(user, `SELECT public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS value`, args)).rows[0].value;
  const outbox = async () => (await db.query('SELECT o.event_kind, o.current_square, o.version FROM public.imap_presence_outbox o JOIN public.imap_presence p USING (presence_id) WHERE p.citizen_id = $1', [A])).rows[0];

  const a = await rpc(UA, 'imap_presence_join');
  await rpc(UB, 'imap_presence_join');
  assert.equal((await rpc(UB, 'imap_presence_snapshot')).members.length, 1, 'A on the street is visible to B');
  const v0 = (await outbox()).version;

  await rpc(UA, 'imap_enter_building', [a.session_id, 'townhall']);
  assert.equal((await rpc(UB, 'imap_presence_snapshot')).members.length, 0, 'A inside a building is not on the street');
  let o = await outbox();
  assert.equal(o.event_kind, 'leave'); assert.equal(o.current_square, null); assert.ok(Number(o.version) > Number(v0), 'leave is ordered after the join');

  await db.query("UPDATE public.imap_presence_sessions SET last_seen_at = now() - interval '40 seconds' WHERE citizen_id = $1", [A]);
  await rpc(UA, 'imap_presence_heartbeat', [a.session_id]);
  assert.equal((await outbox()).event_kind, 'leave', 'heartbeats while inside never re-show the citizen');

  await rpc(UA, 'imap_leave_building', [a.session_id]);
  o = await outbox();
  assert.equal(o.event_kind, 'upsert'); assert.ok(Number(o.current_square) >= 1, 'back on the street at the authoritative square');
  assert.equal((await rpc(UB, 'imap_presence_snapshot')).members.length, 1);
});
