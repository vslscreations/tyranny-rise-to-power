// iMap Phase 3B encounter engine — TRUE concurrency test on a real PostgreSQL server
// (many simultaneous connections = tabs/devices). Not part of `npm test`. To run:
//   npm install --no-save embedded-postgres@17.12.0-beta.19 pg
//   node tests/manual/imap-encounters-concurrency.cjs
// Uses no Supabase project, credentials or network.
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const h = require('../helpers/imap-walking-env.cjs');

const { A, UA, B, UB, C, UC } = h.IDS;
const PORT = 55000 + Math.floor(Math.random() * 1000);
const rid = () => require('node:crypto').randomUUID();

async function main() {
  const { default: EmbeddedPostgres } = require('embedded-postgres');
  const dir = path.join(os.tmpdir(), `imap-enc-pg-${process.pid}-${Date.now()}`);
  const server = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port: PORT, persistent: false, onLog: () => {} });
  await server.initialise();
  await server.start();
  const conn = () => new Client({ host: 'localhost', port: PORT, user: 'postgres', password: 'postgres', database: 'postgres' });
  const admin = conn();
  await admin.connect();
  const results = [];
  const check = async (name, fn) => {
    try { await fn(); results.push(['PASS', name]); console.log('PASS', name); }
    catch (e) { results.push(['FAIL', name]); console.log('FAIL', name, '\n ', e.message); }
  };
  try {
    console.log(`PostgreSQL ${(await admin.query('SHOW server_version')).rows[0].server_version} on port ${PORT}`);
    for (const sql of [h.environmentSql(), h.encounterPlatformSql(), h.migrationSql(), h.realtimeMigrationSql(),
      h.encounterMigrationSql(), h.revealMigrationSql(), h.encounterFixturesSql()]) await admin.query(sql);
    // Every step triggers a trivia encounter (rolls: trigger 0, category 1500, item 0), counted per transaction.
    await admin.query(`CREATE OR REPLACE FUNCTION public.imap_encounter_roll(n integer) RETURNS integer LANGUAGE plpgsql VOLATILE SET search_path = '' AS $f$
      DECLARE c integer := coalesce(nullif(current_setting('test.calls', true), ''), '0')::integer + 1;
      BEGIN PERFORM set_config('test.calls', c::text, true); RETURN CASE c WHEN 2 THEN 1500 ELSE 0 END; END $f$;`);

    const tabs = async (user, n) => Promise.all(Array.from({ length: n }, async () => {
      const c = conn(); await c.connect();
      await c.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user]);
      await c.query('SET ROLE authenticated');
      return c;
    }));
    const close = (list) => Promise.all(list.map((c) => c.end()));
    const getState = async (c) => (await c.query('SELECT public.imap_get_walk_state() AS v')).rows[0].v;
    const takeStep = async (c, req, seen) => (await c.query('SELECT public.imap_take_step($1, $2, $3::date) AS v', [req, seen.version, seen.walk_day])).rows[0].v;
    const resolve = async (c, enc, req, choice) => (await c.query('SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [enc, req, choice])).rows[0].v;
    const tally = (list) => list.reduce((m, r) => ({ ...m, [r.result]: (m[r.result] || 0) + 1 }), {});
    const n = async (sql, p = []) => Number((await admin.query(sql, p)).rows[0].n);
    // Hold the citizen's walking row lock so all requests queue, then release them together.
    const gate = async (citizen) => {
      const g = conn(); await g.connect(); await g.query('BEGIN');
      await g.query("INSERT INTO public.imap_walk_state(citizen_id, walk_day) VALUES ($1, (now() AT TIME ZONE 'UTC')::date) ON CONFLICT DO NOTHING", [citizen]);
      await g.query('SELECT 1 FROM public.imap_walk_state WHERE citizen_id = $1 FOR UPDATE', [citizen]);
      return async () => { await g.query('COMMIT'); await g.end(); };
    };
    const waitForWaiters = async (k, fn) => {
      for (let i = 0; i < 400; i++) {
        if (Number((await admin.query(`SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%${fn}%'`)).rows[0].count) >= k) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error('requests did not queue on the lock');
    };

    let encA;
    await check('25 tabs step at once: one step, exactly one encounter and one block', async () => {
      const list = await tabs(UA, 25);
      const seen = await getState(list[0]);
      const release = await gate(A);
      const pending = list.map((c) => takeStep(c, rid(), seen));
      await waitForWaiters(25, 'imap_take_step'); await release();
      const out = await Promise.all(pending);
      assert.deepEqual(tally(out), { moved: 1, stale: 24 });
      encA = out.find((r) => r.result === 'moved').encounter;
      assert.ok(encA);
      assert.equal(await n("SELECT count(*) AS n FROM public.imap_encounters WHERE citizen_id = $1 AND status = 'open'", [A]), 1);
      assert.equal(await n('SELECT count(*) AS n FROM public.imap_walk_blocks WHERE citizen_id = $1 AND resolved_at IS NULL', [A]), 1);
      await close(list);
    });

    await check('25 tabs keep clicking while blocked: no extra steps, encounters or rolls', async () => {
      const list = await tabs(UA, 25);
      const seen = await getState(list[0]);
      const out = await Promise.all(list.map((c) => takeStep(c, rid(), seen)));
      assert.deepEqual(tally(out), { blocked: 25 });
      assert.equal(await n('SELECT count(*) AS n FROM public.imap_encounters WHERE citizen_id = $1', [A]), 1);
      await close(list);
    });

    await check('25 devices resolve at once with different request ids: one committed outcome', async () => {
      const list = await tabs(UA, 25);
      const v0 = (await getState(list[0])).version;
      const release = await gate(A);
      const choices = ['paris', 'lyon', 'marseille'];
      const pending = list.map((c, i) => resolve(c, encA.id, rid(), choices[i % 3]));
      await waitForWaiters(25, 'imap_resolve_encounter'); await release();
      const out = await Promise.all(pending);
      assert.deepEqual(tally(out), { resolved: 1, already_resolved: 24 });
      const winner = out.find((r) => r.result === 'resolved').encounter.choice_key;
      assert.ok(out.every((r) => r.encounter.choice_key === winner), 'every device sees the same committed choice');
      assert.equal((await getState(list[0])).version, v0 + 1, 'version bumped exactly once');
      assert.equal(await n('SELECT count(*) AS n FROM public.imap_walk_blocks WHERE citizen_id = $1 AND resolved_at IS NULL', [A]), 0);
      await close(list);
    });

    await check('the same step request retried from 10 connections at once: one encounter, all see it', async () => {
      const list = await tabs(UB, 10);
      const seen = await getState(list[0]);
      const req = rid();
      const release = await gate(B);
      const pending = list.map((c) => takeStep(c, req, seen));
      await waitForWaiters(10, 'imap_take_step'); await release();
      const out = await Promise.all(pending);
      assert.deepEqual(tally(out), { moved: 1, replayed: 9 });
      const ids = new Set(out.map((r) => r.encounter.id));
      assert.equal(ids.size, 1, 'retries return the original encounter');
      assert.equal(await n('SELECT count(*) AS n FROM public.imap_encounters WHERE citizen_id = $1', [B]), 1);
      await close(list);
    });

    await check('the same resolve request retried from 10 connections at once: resolved once, then replayed', async () => {
      const list = await tabs(UB, 10);
      const enc = (await list[0].query('SELECT public.imap_get_encounter() AS v')).rows[0].v.open;
      const req = rid();
      const release = await gate(B);
      const pending = list.map((c) => resolve(c, enc.id, req, 'paris'));
      await waitForWaiters(10, 'imap_resolve_encounter'); await release();
      assert.deepEqual(tally(await Promise.all(pending)), { resolved: 1, replayed: 9 });
      await close(list);
    });

    await check('resolve racing 10 steps sent with the pre-resolution version: no deadlock, no step', async () => {
      const [c0] = await tabs(UC, 1);
      let seen = await getState(c0);
      const first = await takeStep(c0, rid(), seen);
      assert.ok(first.encounter);
      seen = first.state;
      const list = await tabs(UC, 10);
      const release = await gate(C);
      const pending = [resolve(c0, first.encounter.id, rid(), 'paris'), ...list.map((c) => takeStep(c, rid(), seen))];
      await waitForWaiters(11, 'imap_'); await release();
      const out = await Promise.all(pending);
      assert.equal(out[0].result, 'resolved');
      const steps = tally(out.slice(1));
      assert.equal(steps.moved || 0, 0);
      assert.equal((steps.blocked || 0) + (steps.stale || 0), 10);
      await close([c0, ...list]);
    });

    await check('two citizens at once stay isolated', async () => {
      const [a] = await tabs(UA, 1); const [b] = await tabs(UB, 1);
      const [ra, rb] = await Promise.all([takeStep(a, rid(), await getState(a)), takeStep(b, rid(), await getState(b))]);
      assert.ok(ra.encounter && rb.encounter);
      assert.notEqual(ra.encounter.id, rb.encounter.id);
      assert.equal((await resolve(b, ra.encounter.id, rid(), 'paris')).result, 'not_found');
      assert.equal((await b.query('SELECT public.imap_get_encounter() AS v')).rows[0].v.open.id, rb.encounter.id);
      await close([a, b]);
    });

    await check('no deadlocks and no real money moved', async () => {
      assert.equal(Number((await admin.query("SELECT deadlocks FROM pg_stat_database WHERE datname = 'postgres'")).rows[0].deadlocks), 0);
      const bal = (await admin.query('SELECT balance::text AS b FROM public.citizen_private ORDER BY citizen_id')).rows.map((r) => r.b);
      assert.deepEqual(bal, ['42', '7', '0']);
    });
  } finally {
    await admin.end().catch(() => {});
    await server.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const failed = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`\n${results.length - failed}/${results.length} encounter concurrency checks passed`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
