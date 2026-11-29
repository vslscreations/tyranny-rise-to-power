const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { IDS, environmentSql, migrationSql, realtimeMigrationSql, encounterPlatformSql } = require('./helpers/imap-walking-env.cjs');

const migration = fs.readFileSync(path.resolve(__dirname, '../supabase/migrations/20261202000050_imap_presence.sql'), 'utf8');
const { A, UA, B, UB, UNREGISTERED } = IDS;
let seq = 0;
const rid = () => `70000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

test('iMap active presence', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(environmentSql());
  await db.exec(migrationSql());
  await db.exec(encounterPlatformSql());
  await db.exec(realtimeMigrationSql());
  await db.exec(migration);

  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const rejected = (role, user, sql, params = [], code = '42501') =>
    assert.rejects(as(role, user, sql, params), (e) => e.code === code, `${role}: ${sql}`);
  const rpc = async (user, fn, args = []) => (await as('authenticated', user, `SELECT public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS v`, args)).rows[0].v;
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];

  await t.test('protected data and RPC grants', async () => {
    for (const table of ['imap_presence_sessions', 'imap_presence', 'imap_presence_stats', 'imap_presence_outbox']) {
      assert.equal((await one(`SELECT relrowsecurity FROM pg_class WHERE oid = 'public.${table}'::regclass`)).relrowsecurity, true);
      for (const role of ['anon', 'authenticated', 'service_role']) {
        assert.equal((await one('SELECT has_table_privilege($1,$2,$3) AS ok', [role, `public.${table}`, 'SELECT'])).ok, false);
      }
    }
    for (const role of ['anon', 'service_role']) {
      await rejected(role, null, 'SELECT public.imap_presence_join()');
    }
    await rejected('authenticated', null, 'SELECT public.imap_presence_join()', [], '28000');
    await rejected('authenticated', UNREGISTERED, 'SELECT public.imap_presence_join()', [], 'P0002');
    await rejected('authenticated', UA, 'SELECT * FROM public.imap_presence');
    await rejected('authenticated', UA, 'SELECT public.imap_presence_sweep()');
    assert.equal((await one("SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'imap_set_presence_visibility'")).n, 0);
    assert.equal((await one("SELECT provolatile FROM pg_proc WHERE oid = 'public.imap_presence_snapshot(smallint[])'::regprocedure")).provolatile, 'v');
  });

  await t.test('join creates one real, anonymous-by-id presence with approved timing', async () => {
    const joined = await rpc(UA, 'imap_presence_join');
    assert.equal(joined.heartbeat_ms, 45000);
    assert.equal(joined.ttl_ms, 135000);
    assert.equal(joined.online_count, 1);
    assert.equal(joined.sector, 0);
    const snapshot = await rpc(UA, 'imap_presence_snapshot', [null]);
    assert.equal(snapshot.online_count, 1);
    assert.deepEqual(snapshot.members, []);
    const people = await rpc(UB, 'imap_people_list', [null, 50]);
    assert.deepEqual(people.items.map((p) => p.public_name), ['Walker A']);
    assert.equal('auth_user_id' in people.items[0], false);
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_presence')).n, 1);
    await rpc(UA, 'imap_presence_leave', [joined.session_id]);
  });

  await t.test('multiple tabs share one presence; leave removes it only after the last session', async () => {
    const first = await rpc(UA, 'imap_presence_join');
    const second = await rpc(UA, 'imap_presence_join');
    assert.equal(first.presence_id, second.presence_id);
    assert.equal(second.online_count, 1);
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_presence_sessions WHERE citizen_id = $1 AND ended_at IS NULL', [A])).n, 2);
    await rpc(UA, 'imap_presence_leave', [first.session_id]);
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_presence')).n, 1);
    await rpc(UA, 'imap_presence_leave', [second.session_id]);
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_presence')).n, 0);
    assert.equal((await one('SELECT online_count FROM public.imap_presence_stats')).online_count, 0);
  });

  await t.test('heartbeat is authenticated, throttled, and returns expiry after the 135-second TTL', async () => {
    const joined = await rpc(UA, 'imap_presence_join');
    assert.equal((await rpc(UA, 'imap_presence_heartbeat', [joined.session_id])).ok, true);
    await db.query("UPDATE public.imap_presence_sessions SET last_seen_at = now() - interval '136 seconds' WHERE session_id = $1", [joined.session_id]);
    const expired = await rpc(UA, 'imap_presence_heartbeat', [joined.session_id]);
    assert.deepEqual(expired, { ok: false, expired: true });
    assert.equal((await rpc(UB, 'imap_presence_snapshot', [null])).online_count, 0);
    assert.equal((await one('SELECT online_count FROM public.imap_presence_stats')).online_count, 0);
  });

  await t.test('walking updates mirror server squares and coalesce sector movement batches', async () => {
    await db.query('DELETE FROM public.imap_presence_outbox');
    const joined = await rpc(UA, 'imap_presence_join');
    for (let i = 0; i < 4; i++) {
      const state = (await rpc(UA, 'imap_get_walk_state'));
      await rpc(UA, 'imap_take_step', [rid(), state.version, state.walk_day]);
    }
    const p = await one('SELECT current_square, sector, version FROM public.imap_presence WHERE citizen_id = $1', [A]);
    assert.deepEqual(p, { current_square: 5, sector: 0, version: 5 });
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_presence_outbox WHERE presence_id = $1 AND sector = 0', [joined.presence_id])).n, 1);
    await db.query("UPDATE public.imap_presence_outbox SET queued_at = now() - interval '11 seconds'");
    const flushed = await db.query('SELECT public.imap_presence_flush_batches() AS n');
    assert.equal(flushed.rows[0].n, 1);
    const event = await one("SELECT event, topic, payload FROM realtime.sent WHERE event = 'presence_batch' ORDER BY id DESC LIMIT 1");
    assert.equal(event.topic, 'imap-city:0');
    assert.equal(event.payload.items.length, 1);
    assert.equal(event.payload.items[0].square, 5);
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_presence_outbox')).n, 0);
    await rpc(UA, 'imap_presence_leave', [joined.session_id]);
  });

  await t.test('snapshot filters by subscribed sectors; 1,000-player capacity remains unverified', async () => {
    await rpc(UA, 'imap_presence_join');
    await rpc(UB, 'imap_presence_join');
    const a = await rpc(UA, 'imap_presence_snapshot', [[0]]);
    assert.equal(a.online_count, 2);
    assert.equal(a.members.length, 1);
    assert.equal(a.members[0].sector, 0);
    await assert.rejects(rpc(UA, 'imap_presence_snapshot', [[8]]), (e) => e.code === '22023');
    assert.equal((await one("SELECT count(*)::int AS n FROM cron.jobs WHERE name IN ('imap-presence-flush','imap-presence-expiry')")).n, 2);
    const sessions = (await one('SELECT array_agg(session_id) AS ids FROM public.imap_presence_sessions WHERE citizen_id IN ($1, $2) AND ended_at IS NULL', [A, B])).ids;
    await rpc(UA, 'imap_presence_leave', [sessions[0]]);
    await rpc(UB, 'imap_presence_leave', [sessions[1]]);
  });
});