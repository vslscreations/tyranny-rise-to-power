// iMap walking engine — database tests (migration 20261130000047 ONLY, with no activity
// journal present, matching the TEST project). The lap activity-feed migration (0048) is
// tested separately in tests/imap-lap-activity.test.cjs.
// Runs on a throwaway in-memory PostgreSQL (PGlite). True parallel-connection tests:
// tests/manual/imap-walking-concurrency.cjs (real PostgreSQL).
const test = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const { IDS, environmentSql, migrationSql } = require('./helpers/imap-walking-env.cjs');

const { A, UA, B, UB, C, UC, UNREGISTERED } = IDS;
let seq = 0;
const rid = () => `20000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const TABLES = ['imap_walk_settings', 'imap_walk_state', 'imap_walk_steps', 'imap_lap_completions', 'imap_walk_blocks'];

test('iMap walking engine', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(environmentSql());
  await db.exec(migrationSql()); // engine only: no world_activity journal exists in this database

  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const rejected = (role, user, sql, params, code) => assert.rejects(as(role, user, sql, params), (e) => e.code === code, `${role}: ${sql}`);
  const state = async (user = UA) => (await as('authenticated', user, 'SELECT public.imap_get_walk_state() AS v')).rows[0].v;
  // Browser-style step: uses the version and walk day from the state it last saw (or the ones given).
  const step = async (user = UA, opts = {}) => {
    const seen = opts.seen || await state(user);
    const args = [opts.req || rid(), opts.version ?? seen.version, opts.day ?? seen.walk_day];
    return (await as('authenticated', user, 'SELECT public.imap_take_step($1, $2, $3::date) AS v', args)).rows[0].v;
  };
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  const count = async (table, citizen = A) => (await one(`SELECT count(*)::int AS n FROM public.${table} WHERE citizen_id = $1`, [citizen])).n;
  const walkTo = async (target, user = UA) => { let r; while ((await state(user)).steps_today < target) r = await step(user); return r; };

  // Simulates midnight UTC passing: today's records move to a past date (distinct per call).
  let simulatedDays = 0;
  const midnight = async (citizen) => {
    const back = 10 * ++simulatedDays;
    await db.exec(`
      UPDATE public.imap_walk_state SET walk_day = current_date - ${back} WHERE citizen_id = '${citizen}';
      UPDATE public.imap_walk_steps SET walk_day = current_date - ${back} WHERE citizen_id = '${citizen}' AND walk_day = current_date;
      UPDATE public.imap_lap_completions SET walk_day = current_date - ${back} WHERE citizen_id = '${citizen}' AND walk_day = current_date;`);
    return back;
  };

  await t.test('security review: RLS, grants, SECURITY DEFINER and search paths', async () => {
    for (const table of TABLES) {
      const r = await one(`SELECT relrowsecurity AS rls FROM pg_class WHERE oid = 'public.${table}'::regclass`);
      assert.equal(r.rls, true, `${table} RLS`);
      assert.equal((await one(`SELECT count(*)::int AS n FROM pg_policies WHERE tablename = $1`, [table])).n, 0, `${table} has no browser policies`);
      for (const role of ['anon', 'authenticated']) {
        for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
          assert.equal((await one('SELECT has_table_privilege($1, $2, $3) AS ok', [role, `public.${table}`, priv])).ok, false, `${role} ${priv} ${table}`);
        }
      }
      for (const priv of ['INSERT', 'DELETE', 'TRUNCATE']) {
        assert.equal((await one('SELECT has_table_privilege($1, $2, $3) AS ok', ['service_role', `public.${table}`, priv])).ok, false, `service_role ${priv} ${table}`);
      }
    }
    const fns = (await db.query(`SELECT p.proname, p.prosecdef, p.proconfig, p.oid::regprocedure::text AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'imap\\_%'`)).rows;
    assert.equal(fns.length, 6);
    for (const f of fns) {
      assert.deepEqual(f.proconfig, ['search_path=""'], `${f.proname} pins an empty search_path`);
      const expectExec = ['imap_get_walk_state', 'imap_take_step'].includes(f.proname);
      assert.equal((await one('SELECT has_function_privilege($1, $2, $3) AS ok', ['authenticated', f.sig, 'EXECUTE'])).ok, expectExec, `authenticated EXECUTE ${f.sig}`);
      assert.equal((await one('SELECT has_function_privilege($1, $2, $3) AS ok', ['anon', f.sig, 'EXECUTE'])).ok, false, `anon EXECUTE ${f.sig}`);
    }
    const definers = fns.filter((f) => f.prosecdef).map((f) => f.proname).sort();
    assert.deepEqual(definers, ['imap_after_step', 'imap_get_walk_state', 'imap_take_step', 'imap_walk_state_json']);
    // No function accepts a citizen id from the browser.
    const browserArgs = (await db.query(`SELECT pg_get_function_arguments(oid) AS a FROM pg_proc WHERE proname IN ('imap_get_walk_state','imap_take_step')`)).rows.map((r) => r.a).join(' ');
    assert.ok(!/citizen/i.test(browserArgs), browserArgs);
    assert.equal((await one("SELECT count(*)::int AS n FROM cron.jobs WHERE name = 'imap-walk-steps-cleanup'")).n, 1);
    // Independent of the activity journal.
    assert.equal((await one("SELECT to_regclass('public.world_activity') IS NULL AS ok")).ok, true);
    assert.equal((await one("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = 'public.imap_lap_completions'::regclass AND NOT tgisinternal")).n, 0);
  });

  await t.test('unauthorized database writes are refused', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const table of TABLES) {
        await rejected(role, UA, `SELECT * FROM public.${table}`, [], '42501');
        await rejected(role, UA, `DELETE FROM public.${table}`, [], '42501');
      }
      await rejected(role, UA, 'INSERT INTO public.imap_walk_state(citizen_id, walk_day) VALUES ($1, current_date)', [A], '42501');
      await rejected(role, UA, 'UPDATE public.imap_walk_state SET current_square = 40', [], '42501');
      await rejected(role, UA, "INSERT INTO public.imap_walk_steps(citizen_id, request_id, walk_day, step_number, from_square, to_square, state_version) VALUES ($1, $2, current_date, 1, 1, 2, 1)", [A, rid()], '42501');
      await rejected(role, UA, 'INSERT INTO public.imap_lap_completions(citizen_id, walk_day, lap_number, step_id, request_id) VALUES ($1, current_date, 1, 1, $2)', [A, rid()], '42501');
      await rejected(role, UA, 'UPDATE public.imap_walk_settings SET walking_enabled = false', [], '42501');
      await rejected(role, UA, 'UPDATE public.imap_walk_blocks SET resolved_at = now()', [], '42501');
      await rejected(role, UA, 'SELECT public.imap_walk_state_json($1)', [A], '42501');
      await rejected(role, UA, 'SELECT public.imap_after_step(1)', [], '42501');
      await rejected(role, UA, 'SELECT public.imap_walk_today()', [], '42501');
    }
    await rejected('anon', null, 'SELECT public.imap_get_walk_state()', [], '42501');
    await rejected('anon', null, 'SELECT public.imap_take_step($1, 0, current_date)', [rid()], '42501');
    await rejected('service_role', null, 'UPDATE public.imap_walk_state SET current_square = 2', [], '42501');
    await rejected('service_role', null, "INSERT INTO public.imap_walk_blocks(citizen_id, kind) VALUES ($1, 'encounter')", [A], '42501');
  });

  await t.test('authentication and required inputs', async () => {
    await rejected('authenticated', null, 'SELECT public.imap_get_walk_state()', [], '28000');
    await rejected('authenticated', null, 'SELECT public.imap_take_step($1, 0, current_date)', [rid()], '28000');
    await rejected('authenticated', UNREGISTERED, 'SELECT public.imap_get_walk_state()', [], 'P0002');
    await rejected('authenticated', UNREGISTERED, 'SELECT public.imap_take_step($1, 0, current_date)', [rid()], 'P0002');
    await rejected('authenticated', UA, 'SELECT public.imap_take_step(NULL, 0, current_date)', [], '22023');
    await rejected('authenticated', UA, 'SELECT public.imap_take_step($1, NULL, current_date)', [rid()], '22023');
    await rejected('authenticated', UA, 'SELECT public.imap_take_step($1, 0, NULL)', [rid()], '22023');
  });

  await t.test('initial walking state: square 1, 80 steps, nothing created by reading', async () => {
    const s = await state();
    assert.equal(s.current_square, 1); assert.equal(s.steps_today, 0); assert.equal(s.steps_remaining, 80);
    assert.equal(s.laps_today, 0); assert.equal(s.max_laps, 2); assert.equal(s.max_steps, 80); assert.equal(s.square_count, 40);
    assert.equal(s.version, 0); assert.equal(s.can_step, true); assert.equal(s.reason, null); assert.equal(s.block, null);
    assert.equal(s.walk_day, (await one("SELECT to_char((now() AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS d")).d);
    assert.equal(await count('imap_walk_state'), 0);
  });

  await t.test('sequential movement: one square per step, notifying only this citizen', async () => {
    for (let i = 1; i <= 3; i++) {
      const r = await step();
      assert.equal(r.result, 'moved');
      assert.deepEqual([r.step.from_square, r.step.to_square, r.step.step_number], [i, i + 1, i]);
      assert.equal(r.state.current_square, i + 1); assert.equal(r.state.version, i); assert.equal(r.encounter, null);
    }
    const sig = await one('SELECT event, topic, private FROM realtime.sent ORDER BY id DESC LIMIT 1');
    assert.deepEqual(sig, { event: 'walk_changed', topic: `citizen-balance:${UA}`, private: true });
  });

  await t.test('duplicate requests: a retried click (lost response) never takes a second step', async () => {
    const seen = await state();
    const req = rid();
    const first = await step(UA, { req, seen });
    const retry = await step(UA, { req, seen }); // same click resent with the same (now outdated) view
    const retry2 = await step(UA, { req });
    assert.equal(first.result, 'moved'); assert.equal(retry.result, 'replayed'); assert.equal(retry2.result, 'replayed');
    assert.deepEqual(retry.step, first.step);
    assert.equal(retry.state.steps_today, seen.steps_today + 1);
    assert.equal(await count('imap_walk_steps'), seen.steps_today + 1);
  });

  await t.test('stale state rejection: a second tab showing an older view is refused and gets fresh state', async () => {
    const seen = await state(); // two tabs show this
    const tab1 = await step(UA, { seen });
    const tab2 = await step(UA, { seen });
    assert.equal(tab1.result, 'moved');
    assert.equal(tab2.result, 'stale'); assert.equal(tab2.stale_reason, 'version_changed'); assert.equal(tab2.step, null);
    assert.equal(tab2.state.current_square, tab1.state.current_square);
    assert.equal(tab2.state.version, tab1.state.version);
  });

  await t.test('first lap completes at step 40 on square 1; second lap at step 80; step 81 is refused', async () => {
    const lap1 = await walkTo(40);
    assert.equal(lap1.step.step_number, 40); assert.equal(lap1.step.from_square, 40); assert.equal(lap1.step.to_square, 1);
    assert.equal(lap1.step.lap_completed, 1); assert.equal(lap1.state.laps_today, 1); assert.equal(lap1.state.current_square, 1);
    const next = await step();
    assert.deepEqual([next.step.from_square, next.step.to_square, next.step.lap_completed], [1, 2, null]);
    const lap2 = await walkTo(80);
    assert.equal(lap2.step.lap_completed, 2); assert.equal(lap2.state.laps_today, 2); assert.equal(lap2.state.current_square, 1);
    assert.equal(lap2.state.steps_remaining, 0); assert.equal(lap2.state.can_step, false); assert.equal(lap2.state.reason, 'daily_limit');
    const over = await step();
    assert.equal(over.result, 'daily_limit'); assert.equal(over.step, null);
    assert.equal(await count('imap_walk_steps'), 80);
    const nums = (await db.query('SELECT step_number FROM public.imap_walk_steps WHERE citizen_id = $1 ORDER BY step_number', [A])).rows.map((r) => r.step_number);
    assert.deepEqual(nums, Array.from({ length: 80 }, (_, i) => i + 1));
  });

  await t.test('unique lap completion records', async () => {
    const laps = (await db.query('SELECT lap_number, reward_status FROM public.imap_lap_completions WHERE citizen_id = $1 ORDER BY lap_number', [A])).rows;
    assert.deepEqual(laps, [{ lap_number: 1, reward_status: 'not_configured' }, { lap_number: 2, reward_status: 'not_configured' }]);
    await assert.rejects(db.query("INSERT INTO public.imap_lap_completions(citizen_id, walk_day, lap_number, step_id, request_id) VALUES ($1, current_date, 1, 999999, $2)", [A, rid()]), (e) => e.code === '23505');
  });

  await t.test('walking pays no money and no XP', async () => {
    assert.equal(Number((await one('SELECT balance FROM public.citizen_private WHERE citizen_id = $1', [A])).balance), 42);
  });

  await t.test('midnight UTC reset: back to square 1 with 80 fresh steps', async () => {
    await midnight(A);
    const s = await state();
    assert.equal(s.current_square, 1); assert.equal(s.steps_today, 0); assert.equal(s.laps_today, 0);
    assert.equal(s.steps_remaining, 80); assert.equal(s.can_step, true);
    const r = await step(UA, { seen: s });
    assert.equal(r.result, 'moved'); assert.equal(r.step.step_number, 1);
    assert.deepEqual([r.step.from_square, r.step.to_square], [1, 2]);
    assert.equal(r.state.steps_remaining, 79);
  });

  await t.test('delayed requests across midnight cannot spend the new day\'s steps', async () => {
    const before = await state();
    const yesterday = (await one("SELECT to_char((now() AT TIME ZONE 'UTC')::date - 1, 'YYYY-MM-DD') AS d")).d;
    // A click made before midnight arriving after it (its view says "yesterday").
    const late = await step(UA, { seen: before, day: yesterday });
    assert.equal(late.result, 'stale'); assert.equal(late.stale_reason, 'day_changed');
    assert.equal((await state()).steps_today, before.steps_today);
    // A step that started before midnight but finished after another tab already reset the day.
    await db.exec(`UPDATE public.imap_walk_state SET walk_day = walk_day + 1 WHERE citizen_id = '${A}'`);
    const old = await step(UA, { seen: before });
    assert.equal(old.result, 'stale'); assert.equal(old.stale_reason, 'day_changed');
    await db.exec(`UPDATE public.imap_walk_state SET walk_day = walk_day - 1 WHERE citizen_id = '${A}'`);
    assert.equal(await count('imap_walk_steps'), 81);
    // A retried click from before midnight still replays its original result (no new step).
    const firstOfDay = await one("SELECT request_id FROM public.imap_walk_steps WHERE citizen_id = $1 ORDER BY id DESC LIMIT 1", [A]);
    const replay = await step(UA, { req: firstOfDay.request_id, day: yesterday });
    assert.equal(replay.result, 'replayed');
  });

  await t.test('an unresolved walking block stops movement and survives the midnight reset', async () => {
    await db.exec(`INSERT INTO public.imap_walk_blocks(citizen_id, kind) VALUES ('${A}', 'encounter')`);
    let s = await state();
    assert.equal(s.can_step, false); assert.equal(s.reason, 'blocked'); assert.equal(s.block.kind, 'encounter');
    assert.equal((await step(UA, { seen: s })).result, 'blocked');
    await midnight(A);
    s = await state();
    assert.equal(s.reason, 'blocked'); assert.equal(s.current_square, 1);
    assert.equal((await step(UA, { seen: s })).result, 'blocked');
    await assert.rejects(db.exec(`INSERT INTO public.imap_walk_blocks(citizen_id, kind) VALUES ('${A}', 'encounter')`), (e) => e.code === '23505');
    await db.exec(`UPDATE public.imap_walk_blocks SET resolved_at = now() WHERE citizen_id = '${A}'`);
    const r = await step();
    assert.equal(r.result, 'moved'); assert.deepEqual([r.step.from_square, r.step.step_number], [1, 1]);
  });

  await t.test('cross-citizen access: each citizen only sees and moves themselves', async () => {
    const aBefore = await state(UA);
    const b = await state(UB);
    assert.equal(b.current_square, 1); assert.equal(b.version, 0);
    assert.equal((await step(UB)).state.current_square, 2);
    const { server_now: _a, ...aWas } = aBefore;
    const { server_now: _b, ...aNow } = await state(UA);
    assert.deepEqual(aNow, aWas);
    // B re-sending A's request id is just a new request for B (ids are per citizen).
    const aReq = (await one('SELECT request_id FROM public.imap_walk_steps WHERE citizen_id = $1 ORDER BY id DESC LIMIT 1', [A])).request_id;
    const bUsingA = await step(UB, { req: aReq });
    assert.equal(bUsingA.result, 'moved'); assert.equal(bUsingA.state.current_square, 3);
    assert.equal((await state(UA)).steps_today, aBefore.steps_today);
  });

  await t.test('walking pause setting', async () => {
    await as('service_role', null, 'UPDATE public.imap_walk_settings SET walking_enabled = false, updated_at = now()');
    const s = await state(UC);
    assert.equal(s.can_step, false); assert.equal(s.reason, 'disabled');
    assert.equal((await step(UC, { seen: s })).result, 'disabled');
    assert.equal(await count('imap_walk_steps', C), 0);
    await as('service_role', null, 'UPDATE public.imap_walk_settings SET walking_enabled = true, updated_at = now()');
    assert.equal((await step(UC)).result, 'moved');
  });

  await t.test('30-day cleanup keeps lap records and cannot enable replays of old requests', async () => {
    const lapsBefore = (await db.query('SELECT * FROM public.imap_lap_completions WHERE citizen_id = $1 ORDER BY walk_day, lap_number', [A])).rows;
    const oldReq = (await one('SELECT request_id FROM public.imap_walk_steps WHERE citizen_id = $1 ORDER BY id LIMIT 1', [A])).request_id;
    await db.exec(`UPDATE public.imap_walk_steps SET created_at = now() - interval '31 days' WHERE citizen_id = '${A}' AND walk_day < current_date`);
    await db.exec((await one("SELECT command FROM cron.jobs WHERE name = 'imap-walk-steps-cleanup'")).command);
    assert.equal((await one("SELECT count(*)::int AS n FROM public.imap_walk_steps WHERE citizen_id = $1 AND walk_day < current_date", [A])).n, 0);
    const lapsAfter = (await db.query('SELECT * FROM public.imap_lap_completions WHERE citizen_id = $1 ORDER BY walk_day, lap_number', [A])).rows;
    assert.deepEqual(lapsAfter, lapsBefore);
    // The cleaned-up request is re-sent with the walk day it originally carried: refused, no step.
    const oldDay = lapsBefore[0].walk_day.toISOString().slice(0, 10);
    const s = await state();
    const resent = await step(UA, { req: oldReq, day: oldDay });
    assert.equal(resent.result, 'stale'); assert.equal(resent.stale_reason, 'day_changed');
    assert.equal((await state()).steps_today, s.steps_today);
  });

  await t.test('database constraints reject impossible data even from trusted code', async () => {
    await assert.rejects(db.exec(`UPDATE public.imap_walk_state SET current_square = 10 WHERE citizen_id = '${A}'`), (e) => e.code === '23514');
    await assert.rejects(db.exec(`UPDATE public.imap_walk_state SET steps_today = 81, laps_today = 2, current_square = 2 WHERE citizen_id = '${A}'`), (e) => e.code === '23514');
    await assert.rejects(db.query(`INSERT INTO public.imap_walk_steps(citizen_id, request_id, walk_day, step_number, from_square, to_square, state_version)
      VALUES ($1, $2, current_date + 5, 1, 2, 5, 99)`, [A, rid()]), (e) => e.code === '23514');
    await assert.rejects(db.exec('UPDATE public.imap_walk_settings SET square_count = 41'), (e) => e.code === '23514');
    await assert.rejects(db.exec('UPDATE public.imap_walk_settings SET max_laps_per_day = 3'), (e) => e.code === '23514');
  });

  await t.test('deleting a citizen removes their walking data', async () => {
    await db.exec(`DELETE FROM public.citizens WHERE id = '${B}'`);
    for (const table of ['imap_walk_state', 'imap_walk_steps', 'imap_lap_completions', 'imap_walk_blocks']) assert.equal(await count(table, B), 0);
  });
});
