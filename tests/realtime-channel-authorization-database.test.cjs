// Realtime private-channel authorization (20261203000010) on a real PostgreSQL server.
// Supabase Realtime authorizes a channel join by querying realtime.messages as the joining user with
// every SELECT policy combined. Before the fix, two iMap policies referenced tables that players
// cannot read, so EVERY private join (including citizen-balance:<uid>) failed with 42501.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Client } = require('pg');
const { default: EmbeddedPostgres } = require('embedded-postgres');
const {
  IDS, environmentSql, migrationSql, realtimeMigrationSql, encounterPlatformSql, encounterMigrationSql,
} = require('./helpers/imap-walking-env.cjs');

const read = (name) => fs.readFileSync(path.join(__dirname, '../supabase/migrations', name), 'utf8');
const notification = read('20261130000035_game_notifications.sql');
const notificationSetup = notification.slice(0, notification.indexOf('CREATE FUNCTION public.get_game_notifications')) + 'COMMIT;';

test('private Realtime channels authorize after 20261203000010; presence and chat rules unchanged; reputation signal', async (t) => {
  const { A, B, UA, UB } = IDS;
  const port = 58000 + Math.floor(Math.random() * 1000);
  const server = new EmbeddedPostgres({ databaseDir: path.join(os.tmpdir(), 'realtime-auth-' + randomUUID()),
    user: 'postgres', password: 'postgres', port, persistent: false, onLog() {} });
  await server.initialise();
  await server.start();
  const sessions = [];
  t.after(async () => { await Promise.all(sessions.map((s) => s.end())); await server.stop(); });
  const connect = async () => {
    const c = new Client({ host: 'localhost', port, database: 'postgres', user: 'postgres', password: 'postgres' });
    await c.connect(); sessions.push(c); return c;
  };
  const db = await connect();
  for (const sql of [environmentSql(), migrationSql(), encounterPlatformSql(), realtimeMigrationSql(), encounterMigrationSql(),
    read('20261202000005_imap_catalog.sql'), read('20261202000006_imap_townhall_display_name.sql'),
    read('20261201000013_imap_phase5_category_unlock.sql'), read('20261202000050_imap_presence.sql'), notificationSetup,
    read('20261202000051_imap_social_encounters.sql'),
    'CREATE FUNCTION public.is_newsroom_moderator_for_authenticated_user() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;',
    read('20261202000052_imap_buildings_chat.sql')]) await db.query(sql);
  const prerequisite = read('20261202000039_authoritative_access_notification_prerequisites.sql');
  await db.query(prerequisite.slice(prerequisite.indexOf('CREATE TABLE public.moneytree_owners'), prerequisite.indexOf('-- Existing newsroom moderator')));
  await db.query(`CREATE TABLE public.news_articles(id uuid PRIMARY KEY, status text, published_at timestamptz,
    author_citizen_id uuid, published_by_citizen_id uuid)`);
  await db.query(read('20261203000000_citizen_reputation.sql'));
  await db.query('INSERT INTO citizen_reputation.accounts(citizen_id) SELECT id FROM public.citizens ON CONFLICT DO NOTHING');

  // Production privileges: Realtime reads realtime.messages under RLS; players cannot read these tables.
  await db.query(`ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON realtime.messages TO authenticated;
    REVOKE ALL ON public.imap_presence_sessions, public.imap_buildings FROM PUBLIC, anon, authenticated;
    CREATE POLICY citizen_receive_own_balance_signal ON realtime.messages FOR SELECT TO authenticated
      USING (extension = 'broadcast' AND topic = 'citizen-balance:' || (SELECT auth.uid())::text
        AND (SELECT realtime.topic()) = 'citizen-balance:' || (SELECT auth.uid())::text);
    INSERT INTO realtime.messages(topic, extension, payload) VALUES
      ('citizen-balance:${UA}', 'broadcast', '{}'), ('imap-city:3', 'broadcast', '{}'), ('imap-building:townhall', 'broadcast', '{}');`);

  const player = await connect();
  const join = async (user, topic) => {
    await player.query('BEGIN');
    try {
      await player.query("SELECT set_config('request.jwt.claim.sub', $1, true), set_config('realtime.topic', $2, true)", [user, topic]);
      await player.query('SET LOCAL ROLE authenticated');
      return (await player.query("SELECT count(*)::int AS n FROM realtime.messages WHERE topic = $1 AND extension = 'broadcast'", [topic])).rows[0].n;
    } finally { await player.query('ROLLBACK'); }
  };
  const rpc = async (user, fn, args = []) => {
    await player.query('BEGIN');
    try {
      await player.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user]);
      await player.query('SET LOCAL ROLE authenticated');
      const v = (await player.query(`SELECT public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS v`, args)).rows[0].v;
      await player.query('COMMIT'); return v;
    } catch (e) { await player.query('ROLLBACK'); throw e; }
  };

  // Before the fix: the citizen's own balance channel cannot be authorized at all.
  await assert.rejects(join(UA, `citizen-balance:${UA}`), (e) => e.code === '42501' && /imap_presence_sessions|imap_buildings/.test(e.message));

  await db.query(read('20261203000010_realtime_channel_authorization.sql'));

  // Own balance channel: authorized; another citizen's: nothing visible.
  assert.equal(await join(UA, `citizen-balance:${UA}`), 1);
  assert.equal(await join(UB, `citizen-balance:${UA}`), 0);

  // Live city: only with an active presence session (unchanged rule).
  assert.equal(await join(UA, 'imap-city:3'), 0);
  const session = await rpc(UA, 'imap_presence_join');
  assert.equal(await join(UA, 'imap-city:3'), 1);
  assert.equal(await join(UB, 'imap-city:3'), 0);

  // Building chat: only while inside that chat-enabled building (unchanged rule).
  assert.equal(await join(UA, 'imap-building:townhall'), 0);
  await rpc(UA, 'imap_enter_building', [session.session_id, 'townhall']);
  assert.equal(await join(UA, 'imap-building:townhall'), 1);
  assert.equal(await join(UB, 'imap-building:townhall'), 0);

  // Helpers: owner-run, pinned search_path, no anon access; they reveal only a boolean.
  const helpers = (await db.query(`SELECT proname, prosecdef, proconfig, has_function_privilege('anon', oid, 'EXECUTE') AS anon
    FROM pg_proc WHERE proname IN ('imap_realtime_can_receive_city', 'imap_realtime_can_receive_building') ORDER BY proname`)).rows;
  assert.equal(helpers.length, 2);
  for (const h of helpers) { assert.equal(h.prosecdef, true); assert.deepEqual(h.proconfig, ['search_path=""']); assert.equal(h.anon, false); }

  // Reputation: a category change signals that citizen privately; a same-category change does not.
  await db.query('TRUNCATE realtime.sent');
  await db.query('UPDATE citizen_reputation.accounts SET score = 55 WHERE citizen_id = $1', [B]);   // Neutral → Neutral
  assert.equal((await db.query('SELECT count(*)::int AS n FROM realtime.sent')).rows[0].n, 0);
  await db.query('UPDATE citizen_reputation.accounts SET score = 80 WHERE citizen_id = $1', [B]);   // → Honorable
  const sent = (await db.query('SELECT event, topic, private, payload FROM realtime.sent')).rows;
  assert.deepEqual(sent, [{ event: 'reputation_changed', topic: `citizen-balance:${UB}`, private: true, payload: {} }]);
  assert.equal(A !== B, true);
});
