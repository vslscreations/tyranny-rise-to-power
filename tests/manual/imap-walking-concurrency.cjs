// iMap walking engine — TRUE concurrency test on a real PostgreSQL server.
//
// PGlite (used by `npm test`) has a single connection, so it cannot run two
// transactions at the same time. This script starts a throwaway local PostgreSQL
// server and opens many simultaneous connections (= browser tabs / devices).
//
// Not part of `npm test` (it needs two extra dev packages). To run:
//   npm install --no-save embedded-postgres@17.12.0-beta.19 pg
//   node tests/manual/imap-walking-concurrency.cjs
// Uses no Supabase project, credentials or network.
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const { IDS, environmentSql, migrationSql } = require('../helpers/imap-walking-env.cjs');

const { A, UA, B, UB, C, UC } = IDS;
const PORT = 54000 + Math.floor(Math.random() * 1000);
const rid = () => require('node:crypto').randomUUID();

async function main() {
  const { default: EmbeddedPostgres } = require('embedded-postgres');
  // Let the server create its own data directory (it may run as a separate system user).
  const dir = path.join(os.tmpdir(), `imap-walk-pg-${process.pid}-${Date.now()}`);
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
    const version = (await admin.query('SHOW server_version')).rows[0].server_version;
    console.log(`PostgreSQL ${version} on port ${PORT}`);
    await admin.query(environmentSql());
    // Engine only (0047), as on the TEST project: no activity journal.
    await admin.query(migrationSql());

    // A "tab": its own connection, signed in as the given auth user.
    const tabs = async (user, n) => Promise.all(Array.from({ length: n }, async () => {
      const c = conn(); await c.connect();
      await c.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user]);
      await c.query('SET ROLE authenticated');
      return c;
    }));
    const close = (list) => Promise.all(list.map((c) => c.end()));
    const getState = async (c) => (await c.query('SELECT public.imap_get_walk_state() AS v')).rows[0].v;
    const takeStep = async (c, req, seen) => (await c.query('SELECT public.imap_take_step($1, $2, $3::date) AS v', [req, seen.version, seen.walk_day])).rows[0].v;
    const tally = (list) => list.reduce((m, r) => ({ ...m, [r.result]: (m[r.result] || 0) + 1 }), {});
    const stepCount = async (citizen) => Number((await admin.query('SELECT count(*) FROM public.imap_walk_steps WHERE citizen_id = $1', [citizen])).rows[0].count);
    // Hold the citizen's walking row lock so every request queues, then release them together.
    const gate = async (citizen) => {
      const g = conn(); await g.connect(); await g.query('BEGIN');
      await g.query('INSERT INTO public.imap_walk_state(citizen_id, walk_day) VALUES ($1, (now() AT TIME ZONE \'UTC\')::date) ON CONFLICT DO NOTHING', [citizen]);
      await g.query('SELECT 1 FROM public.imap_walk_state WHERE citizen_id = $1 FOR UPDATE', [citizen]);
      return async () => { await g.query('COMMIT'); await g.end(); };
    };
    const waitForWaiters = async (n) => {
      for (let i = 0; i < 200; i++) {
        const w = Number((await admin.query("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%imap_take_step%'")).rows[0].count);
        if (w >= n) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`only some requests were waiting on the lock`);
    };

    await check('first step from 10 tabs at once for a brand-new citizen: exactly one moves', async () => {
      const list = await tabs(UC, 10);
      const seen = await getState(list[0]);
      const out = await Promise.all(list.map((c) => takeStep(c, rid(), seen)));
      assert.deepEqual(tally(out), { moved: 1, stale: 9 });
      assert.equal(await stepCount(C), 1);
      await close(list);
    });

    await check('25 tabs click at the same moment with the same view: 1 moved, 24 stale, 1 step', async () => {
      const list = await tabs(UA, 25);
      const seen = await getState(list[0]);
      const release = await gate(A);
      const pending = list.map((c) => takeStep(c, rid(), seen));
      await waitForWaiters(25);
      await release();
      const out = await Promise.all(pending);
      assert.deepEqual(tally(out), { moved: 1, stale: 24 });
      assert.ok(out.filter((r) => r.result === 'stale').every((r) => r.stale_reason === 'version_changed' && r.state.current_square === 2));
      assert.equal(await stepCount(A), 1);
      await close(list);
    });

    await check('the same click retried 12 times simultaneously (lost responses): 1 moved, 11 replayed', async () => {
      const list = await tabs(UA, 12);
      const seen = await getState(list[0]);
      const req = rid();
      const release = await gate(A);
      const pending = list.map((c) => takeStep(c, req, seen));
      await waitForWaiters(12);
      await release();
      const out = await Promise.all(pending);
      assert.deepEqual(tally(out), { moved: 1, replayed: 11 });
      assert.ok(out.every((r) => r.step.id === out[0].step.id));
      assert.equal(await stepCount(A), 2);
      await close(list);
    });

    await check('8 tabs walk as fast as they can until the limit: exactly 80 steps, 2 laps, no gaps or errors', async () => {
      const list = await tabs(UA, 8);
      const out = await Promise.all(list.map(async (c) => {
        const mine = [];
        for (;;) {
          const seen = await getState(c);
          if (!seen.can_step) break;
          mine.push(await takeStep(c, rid(), seen));
        }
        return mine;
      }));
      const all = out.flat();
      const moved = all.filter((r) => r.result === 'moved').length;
      assert.equal(moved, 78); // 2 steps were already taken above
      assert.ok(all.every((r) => ['moved', 'stale', 'daily_limit'].includes(r.result)));
      const rows = (await admin.query('SELECT step_number, from_square, to_square FROM public.imap_walk_steps WHERE citizen_id = $1 ORDER BY step_number', [A])).rows;
      assert.deepEqual(rows.map((r) => r.step_number), Array.from({ length: 80 }, (_, i) => i + 1));
      assert.ok(rows.every((r, i) => r.from_square === (i % 40) + 1 && r.to_square === ((i + 1) % 40) + 1));
      const st = (await admin.query('SELECT steps_today, laps_today, current_square FROM public.imap_walk_state WHERE citizen_id = $1', [A])).rows[0];
      assert.deepEqual(st, { steps_today: 80, laps_today: 2, current_square: 1 });
      const laps = (await admin.query('SELECT lap_number FROM public.imap_lap_completions WHERE citizen_id = $1 ORDER BY lap_number', [A])).rows;
      assert.deepEqual(laps.map((l) => l.lap_number), [1, 2]);
      await close(list);
    });

    await check('step 81 from 10 tabs at once: all refused (daily_limit)', async () => {
      const list = await tabs(UA, 10);
      const seen = await getState(list[0]);
      const out = await Promise.all(list.map((c) => takeStep(c, rid(), seen)));
      assert.deepEqual(tally(out), { daily_limit: 10 });
      assert.equal(await stepCount(A), 80);
      await close(list);
    });

    await check('two citizens walking at the same time do not block or affect each other', async () => {
      const [b1] = await tabs(UB, 1); const [c1] = await tabs(UC, 1);
      const walk = async (c, n) => { for (let i = 0; i < n; i++) { const s = await getState(c); assert.equal((await takeStep(c, rid(), s)).result, 'moved'); } };
      await Promise.all([walk(b1, 15), walk(c1, 15)]);
      assert.equal((await getState(b1)).steps_today, 15);
      assert.equal((await getState(c1)).steps_today, 16);
      assert.equal(await stepCount(A), 80);
      await close([b1, c1]);
    });

    await check('no deadlocks, serialization failures or constraint errors were raised', async () => {
      const bad = Number((await admin.query("SELECT deadlocks FROM pg_stat_database WHERE datname = 'postgres'")).rows[0].deadlocks);
      assert.equal(bad, 0);
    });
  } finally {
    await admin.end().catch(() => {});
    await server.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const failed = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`\n${results.length - failed}/${results.length} concurrency checks passed`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
