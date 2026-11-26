// iMap Phase 3B — encounter engine database tests (migration 20261130000051 on top of 0047 + 0049,
// matching the TEST project), with the development fixtures. Runs on a throwaway in-memory
// PostgreSQL (PGlite). Rolls are made deterministic by queueing values (helpers: deterministicRollsSql);
// the statistical tests use the real CSPRNG-based roll function. True parallel connections:
// tests/manual/imap-encounters-concurrency.cjs (real PostgreSQL).
const test = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const h = require('./helpers/imap-walking-env.cjs');

const { A, UA, B, UB, C, UC, UNREGISTERED } = h.IDS;
let seq = 0;
const rid = () => `30000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const FX = {
  capital: 'f1000000-0000-4000-8000-000000000001', twoPlusTwo: 'f1000000-0000-4000-8000-000000000002',
  redPlanet: 'f1000000-0000-4000-8000-000000000003', wallet: 'f1000000-0000-4000-8000-000000000004',
  change: 'f1000000-0000-4000-8000-000000000005', magician: 'f1000000-0000-4000-8000-000000000006',
  draft: 'f1000000-0000-4000-8000-000000000007',
};
const NEW_TABLES = ['imap_encounter_settings', 'imap_encounter_categories', 'imap_encounter_definitions', 'imap_encounter_versions',
  'imap_encounter_choices', 'imap_encounters', 'imap_encounter_quiet_steps', 'imap_encounter_admin_audit'];
// Category roll values (cumulative approved weights, basis points).
const CAT = { moneytree: 0, trivia: 1500, moral: 4000, financial: 6500, crime: 8000, social: 9000, rare: 9700 };
const TRIGGER = 0; const NO_TRIGGER = 9999;

test('iMap encounter engine', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  for (const sql of [h.environmentSql(), h.encounterPlatformSql(), h.migrationSql(), h.realtimeMigrationSql(), h.encounterMigrationSql()]) await db.exec(sql);

  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const rejected = (role, user, sql, params, code) => assert.rejects(as(role, user, sql, params), (e) => e.code === code, `${role}: ${sql}`);
  const state = async (user = UA) => (await as('authenticated', user, 'SELECT public.imap_get_walk_state() AS v')).rows[0].v;
  const step = async (user = UA, opts = {}) => {
    const seen = opts.seen || await state(user);
    return (await as('authenticated', user, 'SELECT public.imap_take_step($1, $2, $3::date) AS v',
      [opts.req || rid(), opts.version ?? seen.version, opts.day ?? seen.walk_day])).rows[0].v;
  };
  const getEnc = async (user = UA) => (await as('authenticated', user, 'SELECT public.imap_get_encounter() AS v')).rows[0].v;
  const resolve = async (user, encId, choice, req = rid()) =>
    (await as('authenticated', user, 'SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [encId, req, choice])).rows[0].v;
  const queue = async (...values) => { for (const v of values) await db.query('INSERT INTO public.test_rolls(value) VALUES ($1)', [v]); };
  const rollsUsed = async () => (await one('SELECT count(*)::int AS n FROM public.test_roll_log')).n;
  const clearRolls = () => db.exec('DELETE FROM public.test_rolls; DELETE FROM public.test_roll_log;');
  const openEnc = async (citizen = A) => one("SELECT * FROM public.imap_encounters WHERE citizen_id = $1 AND status = 'open'", [citizen]);
  // Simulates midnight UTC passing (distinct past date per call), moving every dated row for the citizen.
  let days = 0;
  const midnight = async (citizen) => {
    const back = 10 * ++days;
    await db.exec(`
      UPDATE public.imap_walk_state SET walk_day = current_date - ${back} WHERE citizen_id = '${citizen}';
      UPDATE public.imap_walk_steps SET walk_day = current_date - ${back} WHERE citizen_id = '${citizen}' AND walk_day = current_date;
      UPDATE public.imap_lap_completions SET walk_day = current_date - ${back} WHERE citizen_id = '${citizen}' AND walk_day = current_date;
      UPDATE public.imap_encounters SET walk_day = current_date - ${back} WHERE citizen_id = '${citizen}' AND walk_day = current_date;
      UPDATE public.imap_encounter_quiet_steps SET walk_day = current_date - ${back} WHERE citizen_id = '${citizen}' AND walk_day = current_date;`);
  };
  // Resolve whatever is open for a citizen (test housekeeping).
  const settle = async (citizen = A, user = UA) => {
    const e = await openEnc(citizen);
    if (e) await resolve(user, e.id, (await one('SELECT choice_key FROM public.imap_encounter_choices WHERE definition_id = $1 AND version = $2 ORDER BY sort_order LIMIT 1', [e.definition_id, e.version])).choice_key);
  };
  const balances = async () => (await db.query('SELECT citizen_id, balance::text FROM public.citizen_private ORDER BY citizen_id')).rows;
  const initialBalances = await balances();

  await t.test('security: RLS, grants, definer functions and search paths', async () => {
    for (const table of NEW_TABLES) {
      assert.equal((await one(`SELECT relrowsecurity AS r FROM pg_class WHERE oid = 'public.${table}'::regclass`)).r, true, `${table} RLS`);
      assert.equal((await one('SELECT count(*)::int AS n FROM pg_policies WHERE tablename = $1', [table])).n, 0, `${table} policies`);
      for (const role of ['anon', 'authenticated']) {
        for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
          assert.equal((await one('SELECT has_table_privilege($1, $2, $3) AS ok', [role, `public.${table}`, priv])).ok, false, `${role} ${priv} ${table}`);
        }
      }
      assert.equal((await one('SELECT has_table_privilege($1, $2, $3) AS ok', ['service_role', `public.${table}`, 'SELECT'])).ok, true);
      for (const priv of ['INSERT', 'UPDATE', 'DELETE']) {
        assert.equal((await one('SELECT has_table_privilege($1, $2, $3) AS ok', ['service_role', `public.${table}`, priv])).ok, false, `service_role ${priv} ${table}`);
      }
    }
    const fns = (await db.query(`SELECT p.oid::regprocedure::text AS sig, p.prosecdef, p.proconfig,
        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
        has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'imap%'`)).rows;
    const browser = fns.filter((f) => f.auth).map((f) => f.sig).sort();
    assert.deepEqual(browser, ['imap_get_encounter()', 'imap_get_walk_state()', 'imap_resolve_encounter(uuid,uuid,text)', 'imap_take_step(uuid,bigint,date)']);
    assert.deepEqual(fns.filter((f) => f.anon).map((f) => f.sig), [], 'anon executes nothing');
    assert.deepEqual(fns.filter((f) => f.svc).map((f) => f.sig), ['imap_admin_cancel_encounter(uuid,text,text,uuid)']);
    for (const f of fns) assert.ok((f.proconfig || []).includes('search_path=""'), `${f.sig} search_path`);
    // Hidden answer keys and outcomes are unreachable through direct table access (what REST would do).
    await rejected('authenticated', UA, 'SELECT is_correct, outcome FROM public.imap_encounter_choices', [], '42501');
    await rejected('authenticated', UA, 'SELECT * FROM public.imap_encounters', [], '42501');
    await rejected('anon', '', 'SELECT * FROM public.imap_encounter_versions', [], '42501');
    // Citizens cannot assign themselves encounters, roll, cancel or clear blocks.
    await rejected('authenticated', UA, 'SELECT public.imap_after_step(1)', [], '42501');
    await rejected('authenticated', UA, 'SELECT public.imap_encounter_roll(10)', [], '42501');
    await rejected('authenticated', UA, "SELECT public.imap_admin_cancel_encounter(gen_random_uuid(), 'me', 'because', gen_random_uuid())", [], '42501');
    await rejected('authenticated', UA, 'UPDATE public.imap_walk_blocks SET resolved_at = now()', [], '42501');
    await rejected('authenticated', UA, 'UPDATE public.imap_encounter_categories SET enabled = true', [], '42501');
    await rejected('anon', '', 'SELECT public.imap_get_encounter()', [], '42501');
    await rejected('anon', '', "SELECT public.imap_resolve_encounter(gen_random_uuid(), gen_random_uuid(), 'x')", [], '42501');
  });

  await t.test('approved configuration is fixed: 50% trigger, weights, cooldowns, Phase 3 categories', async () => {
    const cats = (await db.query('SELECT key, weight_bp, cooldown_days, enabled FROM public.imap_encounter_categories ORDER BY sort_order')).rows;
    assert.deepEqual(cats.map((c) => [c.key, c.weight_bp, c.cooldown_days, c.enabled]), [
      ['moneytree', 1500, null, false], ['trivia', 2500, 30, true], ['moral', 2500, 7, true], ['financial', 1500, 7, false],
      ['crime', 1000, 3, false], ['social', 700, null, false], ['rare', 300, 30, true]]);
    assert.equal(cats.reduce((s, c) => s + c.weight_bp, 0), 10000);
    assert.equal((await one('SELECT trigger_rate_bp, encounters_enabled, allow_fixture_content FROM public.imap_encounter_settings')).trigger_rate_bp, 5000);
    // Effective Phase 3 rate with enough content: 50% × (25 + 25 + 3)% = 26.5%.
    const enabledBp = cats.filter((c) => c.enabled).reduce((s, c) => s + c.weight_bp, 0);
    assert.equal(0.5 * enabledBp / 10000, 0.265);
    await assert.rejects(db.exec("UPDATE public.imap_encounter_categories SET weight_bp = 2000 WHERE key = 'trivia'"), /approved/);
    await assert.rejects(db.exec("UPDATE public.imap_encounter_categories SET cooldown_days = 1 WHERE key = 'trivia'"), /approved/);
    await assert.rejects(db.exec("UPDATE public.imap_encounter_categories SET cooldown_days = NULL WHERE key = 'trivia'"), /approved/);
    await assert.rejects(db.exec("UPDATE public.imap_encounter_categories SET cooldown_days = 5 WHERE key = 'social'"), /approved/);
    await assert.rejects(db.exec('UPDATE public.imap_encounter_settings SET trigger_rate_bp = 6000'), /check/i);
    for (const key of ['financial', 'crime', 'social', 'moneytree']) {
      await assert.rejects(db.exec(`UPDATE public.imap_encounter_categories SET enabled = true, disabled_reason = NULL WHERE key = '${key}'`), /phase3/, key);
    }
    await assert.rejects(db.exec("DELETE FROM public.imap_encounter_categories WHERE key = 'rare'"), /10000/);
  });

  await t.test('weighted category selection: deterministic boundaries', async () => {
    const at = async (r) => (await one('SELECT public.imap_encounter_category_for_roll($1) AS c', [r])).c;
    const cases = [[0, 'moneytree'], [1499, 'moneytree'], [1500, 'trivia'], [3999, 'trivia'], [4000, 'moral'], [6499, 'moral'],
      [6500, 'financial'], [7999, 'financial'], [8000, 'crime'], [8999, 'crime'], [9000, 'social'], [9699, 'social'], [9700, 'rare'], [9999, 'rare']];
    for (const [r, c] of cases) assert.equal(await at(r), c, `roll ${r}`);
  });

  await t.test('statistics: real CSPRNG roll gives 50% triggers and the approved distribution (5-sigma bounds)', async () => {
    // n = 200,000 independent draws. Bound = 5 standard deviations of a binomial proportion,
    // sqrt(p(1-p)/n) × 5 (≈0.56 pp at p = 0.5); a false failure is ~1 in 1.7 million per check.
    const n = 200000;
    const r = await one(`SELECT count(*) FILTER (WHERE x < 5000)::int AS trig, min(x) AS lo, max(x) AS hi
      FROM (SELECT public.imap_encounter_roll(10000) AS x FROM generate_series(1, ${n})) s`);
    const tol = (p) => 5 * Math.sqrt(p * (1 - p) / n);
    assert.ok(Math.abs(r.trig / n - 0.5) < tol(0.5), `trigger ${r.trig / n}`);
    assert.ok(r.lo >= 0 && r.hi <= 9999, 'range');
    const dist = (await db.query(`SELECT public.imap_encounter_category_for_roll(public.imap_encounter_roll(10000)) AS c, count(*)::int AS k
      FROM generate_series(1, ${n}) GROUP BY 1`)).rows;
    const want = { moneytree: 0.15, trivia: 0.25, moral: 0.25, financial: 0.15, crime: 0.10, social: 0.07, rare: 0.03 };
    for (const [c, p] of Object.entries(want)) {
      const got = (dist.find((d) => d.c === c)?.k || 0) / n;
      assert.ok(Math.abs(got - p) < tol(p), `${c}: ${got} vs ${p}`);
    }
    // Small ranges are uniform and in range (rejection sampling).
    const small = (await db.query(`SELECT public.imap_encounter_roll(3) AS v, count(*)::int AS k FROM generate_series(1, 30000) GROUP BY 1 ORDER BY 1`)).rows;
    assert.deepEqual(small.map((s) => s.v), [0, 1, 2]);
    for (const s of small) assert.ok(Math.abs(s.k / 30000 - 1 / 3) < 5 * Math.sqrt((1 / 3) * (2 / 3) / 30000));
  });

  // From here on: fixtures (TEST content) and deterministic rolls.
  await db.exec(h.encounterFixturesSql());
  await db.exec(h.encounterFixturesSql()); // idempotent
  await db.exec(h.deterministicRollsSql());

  await t.test('fixtures are clearly separated and can never become real content', async () => {
    assert.equal((await one("SELECT count(*)::int AS n FROM public.imap_encounter_definitions WHERE content_status = 'fixture' AND key LIKE 'fixture.%'")).n, 7);
    await assert.rejects(db.exec(`UPDATE public.imap_encounter_definitions SET content_status = 'approved' WHERE id = '${FX.capital}'`), /Fixture|fixture/);
    await assert.rejects(db.exec("INSERT INTO public.imap_encounter_definitions (key, category, content_status) VALUES ('fixture.sneaky', 'trivia', 'approved')"), /fixture_key/);
    await assert.rejects(db.exec("INSERT INTO public.imap_encounter_definitions (key, category, content_status) VALUES ('real.one', 'trivia', 'fixture')"), /fixture_key/);
    // Fixtures are only selectable where explicitly allowed (TEST).
    await db.exec('UPDATE public.imap_encounter_settings SET allow_fixture_content = false');
    await queue(TRIGGER, CAT.trivia);
    const r = await step();
    assert.equal(r.encounter, null);
    assert.equal((await one("SELECT reason FROM public.imap_encounter_quiet_steps ORDER BY id DESC LIMIT 1")).reason, 'pool_exhausted');
    await db.exec('UPDATE public.imap_encounter_settings SET allow_fixture_content = true');
  });

  await t.test('no trigger: one roll, ordinary step, nothing recorded; replay never rolls', async () => {
    await clearRolls();
    const req = rid();
    await queue(NO_TRIGGER);
    const r = await step(UA, { req });
    assert.equal(r.result, 'moved'); assert.equal(r.encounter, null);
    assert.equal(await rollsUsed(), 1);
    const again = await step(UA, { req });
    assert.equal(again.result, 'replayed'); assert.equal(again.encounter, null);
    assert.equal(await rollsUsed(), 1, 'retry performed no new roll');
  });

  await t.test('quiet steps for disabled categories: logged, never redistributed, replay returns the same quiet outcome', async () => {
    for (const key of ['moneytree', 'financial', 'crime', 'social']) {
      await clearRolls();
      const req = rid();
      await queue(TRIGGER, CAT[key]);
      const before = await state();
      const r = await step(UA, { req });
      assert.equal(r.result, 'moved', key); assert.equal(r.encounter, null, key);
      assert.equal(r.state.steps_today, before.steps_today + 1, `${key}: the step still counts`);
      assert.equal(r.state.can_step, true, `${key}: no block`);
      const q = await one('SELECT q.category, q.reason, q.rolls FROM public.imap_encounter_quiet_steps q JOIN public.imap_walk_steps s ON s.id = q.step_id WHERE s.request_id = $1', [req]);
      assert.deepEqual([q.category, q.reason], [key, 'category_disabled']);
      assert.equal(await rollsUsed(), 2, `${key}: no reroll into another category`);
      assert.equal((await step(UA, { req })).encounter, null); assert.equal(await rollsUsed(), 2);
    }
  });

  let triviaEnc;
  await t.test('trigger assigns one encounter atomically with the step and blocks walking', async () => {
    await clearRolls();
    const req = rid();
    await queue(TRIGGER, CAT.trivia, 0); // pool ordered by key: capital-of-france first
    const before = await state();
    const r = await step(UA, { req });
    assert.equal(r.result, 'moved');
    assert.equal(r.state.steps_today, before.steps_today + 1);
    assert.equal(r.state.can_step, false); assert.equal(r.state.reason, 'blocked');
    assert.equal(r.encounter.status, 'open'); assert.equal(r.encounter.category, 'trivia'); assert.equal(r.encounter.kind, 'trivia');
    assert.equal(r.encounter.simulated, true); assert.equal(r.encounter.fixture, true);
    assert.equal(r.state.block.reference_id, r.encounter.id);
    triviaEnc = r.encounter;
    const row = await openEnc();
    assert.equal(row.definition_id, FX.capital); assert.equal(row.version, 1);
    assert.equal(row.step_number, r.state.steps_today);
    assert.deepEqual(Object.keys(row.rolls).sort(), ['category', 'item', 'pool_size', 'pool_weight', 'trigger']);
    // Retrying the same click returns the same assignment, never a new roll.
    const used = await rollsUsed();
    const again = await step(UA, { req });
    assert.equal(again.result, 'replayed'); assert.equal(again.encounter.id, r.encounter.id);
    assert.equal(await rollsUsed(), used);
  });

  await t.test('hidden data: no answer keys, outcomes or result text before resolution', async () => {
    const views = [triviaEnc, (await getEnc()).open, (await state()).block];
    for (const v of views) {
      const text = JSON.stringify(v);
      for (const f of ['is_correct', 'result_text', 'simulated_money', 'simulated_xp', 'rolls', 'definition_id']) assert.ok(!text.includes(`"${f}"`), `leaked ${f}`);
      assert.ok(!/Correct|Better luck/.test(text), 'result text leaked');
    }
    assert.equal(triviaEnc.outcome, null); assert.equal(triviaEnc.choice_key, null);
    assert.deepEqual(triviaEnc.choices.map((c) => Object.keys(c).sort()), [['key', 'label'], ['key', 'label'], ['key', 'label']]);
    assert.deepEqual(triviaEnc.choices.map((c) => c.key).sort(), ['lyon', 'marseille', 'paris']);
  });

  await t.test('mandatory block: no further steps, no rolls, across sessions', async () => {
    const used = await rollsUsed();
    const s = await state();
    const r = await step();
    assert.equal(r.result, 'blocked'); assert.equal(r.state.steps_today, s.steps_today);
    assert.equal(await rollsUsed(), used);
    // Another citizen is unaffected and cannot see A's encounter.
    assert.equal((await getEnc(UB)).open, null);
    assert.equal((await state(UB)).can_step, true);
  });

  await t.test('resolution: invalid, foreign and unauthorized submissions change nothing', async () => {
    const inv = await resolve(UA, triviaEnc.id, 'berlin');
    assert.equal(inv.result, 'invalid_choice'); assert.equal(inv.encounter.status, 'open');
    assert.equal((await resolve(UB, triviaEnc.id, 'paris')).result, 'not_found');
    assert.equal((await resolve(UA, '99999999-0000-4000-8000-000000000000', 'paris')).result, 'not_found');
    await rejected('authenticated', '', "SELECT public.imap_resolve_encounter($1, gen_random_uuid(), 'paris')", [triviaEnc.id], '28000');
    await rejected('authenticated', UNREGISTERED, "SELECT public.imap_resolve_encounter($1, gen_random_uuid(), 'paris')", [triviaEnc.id], 'P0002');
    await rejected('authenticated', UA, 'SELECT public.imap_resolve_encounter($1, NULL, $2)', [triviaEnc.id, 'paris'], '22023');
    assert.equal((await openEnc()).id, triviaEnc.id);
  });

  await t.test('correct trivia resolves atomically; replays and later requests return the committed result', async () => {
    const sentBefore = (await one("SELECT count(*)::int AS n FROM realtime.sent WHERE topic = $1 AND event = 'walk_changed'", [`imap-walk:${UA}`])).n;
    const vBefore = (await state()).version;
    const req = rid();
    const r = await resolve(UA, triviaEnc.id, 'paris', req);
    assert.equal(r.result, 'resolved');
    assert.deepEqual(r.encounter.outcome, { result_text: 'Correct: Paris.', correct: true, simulated: true, payable: false, simulated_money: 100, simulated_xp: 10 });
    assert.equal(r.state.can_step, true); assert.equal(r.state.block, null);
    assert.equal(r.state.version, vBefore + 1, 'version bumped');
    assert.equal((await one("SELECT count(*)::int AS n FROM realtime.sent WHERE topic = $1 AND event = 'walk_changed'", [`imap-walk:${UA}`])).n, sentBefore + 1, 'other devices notified on the private topic');
    assert.equal((await one('SELECT resolved_at IS NOT NULL AS done FROM public.imap_walk_blocks WHERE reference_id = $1', [triviaEnc.id])).done, true);
    const replay = await resolve(UA, triviaEnc.id, 'lyon', req);
    assert.equal(replay.result, 'replayed'); assert.deepEqual(replay.encounter.outcome, r.encounter.outcome);
    const later = await resolve(UA, triviaEnc.id, 'lyon');
    assert.equal(later.result, 'already_resolved'); assert.equal(later.encounter.choice_key, 'paris');
    await rejected('authenticated', UA, 'SELECT public.imap_resolve_encounter(gen_random_uuid(), $1, $2)', [req, 'paris'], '22023');
    const g = await getEnc();
    assert.equal(g.open, null); assert.equal(g.last.id, triviaEnc.id); assert.equal(g.last.outcome.correct, true);
    assert.equal(r.encounter.outcome.correct, true);
  });

  await t.test('incorrect trivia: one attempt, resolves with no reward and no penalty', async () => {
    await clearRolls();
    await queue(TRIGGER, CAT.trivia, 0); // capital-of-france is on cooldown → pool: red-planet, two-plus-two
    const r = await step();
    assert.equal((await openEnc()).definition_id, FX.redPlanet);
    const res = await resolve(UA, r.encounter.id, 'venus');
    assert.equal(res.encounter.outcome.correct, false);
    assert.equal(res.encounter.outcome.simulated_money, 0); assert.equal(res.encounter.outcome.simulated_xp, 0);
    assert.equal((await resolve(UA, r.encounter.id, 'mars')).result, 'already_resolved');
  });

  await t.test('moral dilemmas: hidden, different outcomes per choice; unethical can pay more', async () => {
    await clearRolls();
    await queue(TRIGGER, CAT.moral, 0, TRIGGER, CAT.moral, 0);
    const r1 = await step(UA);
    assert.equal((await openEnc()).definition_id, FX.wallet);
    const keep = await resolve(UA, r1.encounter.id, 'keep_cash');
    const r2 = await step(UB);
    const ret = await resolve(UB, r2.encounter.id, 'return');
    assert.equal(keep.encounter.outcome.simulated_money, 300); assert.equal(ret.encounter.outcome.simulated_money, 0);
    assert.equal(ret.encounter.outcome.simulated_xp, 15); assert.equal(keep.encounter.outcome.correct, null);
    assert.notEqual(keep.encounter.outcome.result_text, ret.encounter.outcome.result_text);
  });

  await t.test('rare encounters resolve like any other', async () => {
    await clearRolls();
    await queue(TRIGGER, CAT.rare, 0);
    const r = await step(UC);
    assert.equal(r.encounter.category, 'rare');
    assert.equal((await resolve(UC, r.encounter.id, 'watch')).encounter.outcome.simulated_xp, 25);
  });

  await t.test('cooldowns: per encounter from assignment, survive new versions, then expire; exhausted pool is quiet', async () => {
    // A had capital-of-france and red-planet; only two-plus-two remains for 30 days.
    await clearRolls();
    await queue(TRIGGER, CAT.trivia, 0);
    const r = await step();
    assert.equal((await openEnc()).definition_id, FX.twoPlusTwo);
    await resolve(UA, r.encounter.id, 'four');
    // Publishing a new version of an encounter on cooldown does not make it eligible.
    await db.exec(`
      INSERT INTO public.imap_encounter_versions (definition_id, version, kind, title, body) VALUES ('${FX.capital}', 2, 'trivia', '[Fixture] Trivia: Capitals v2', 'Capital of France (v2)?');
      INSERT INTO public.imap_encounter_choices (definition_id, version, choice_key, sort_order, label, is_correct, result_text) VALUES
        ('${FX.capital}', 2, 'paris', 1, 'Paris', true, 'Yes.'), ('${FX.capital}', 2, 'nice', 2, 'Nice', false, 'No.');
      UPDATE public.imap_encounter_definitions SET published_version = 2 WHERE id = '${FX.capital}';`);
    await queue(TRIGGER, CAT.trivia);
    const used = await rollsUsed();
    const q = await step();
    assert.equal(q.encounter, null);
    assert.equal(await rollsUsed(), used + 2, 'no item roll for an empty pool');
    assert.equal((await one('SELECT reason FROM public.imap_encounter_quiet_steps ORDER BY id DESC LIMIT 1')).reason, 'pool_exhausted');
    // Other citizens are not affected by A's cooldowns (B has seen no trivia).
    await queue(TRIGGER, CAT.trivia, 0);
    const b = await step(UB);
    assert.ok(b.encounter, 'B gets trivia'); await settle(B, UB);
    // Cooldown expiry: 31 days after assignment the capital question returns (now as v2).
    await db.exec(`UPDATE public.imap_encounters SET assigned_at = assigned_at - interval '31 days', resolved_at = resolved_at - interval '31 days' WHERE citizen_id = '${A}' AND definition_id = '${FX.capital}'`);
    await queue(TRIGGER, CAT.trivia, 0);
    await step();
    const e = await openEnc();
    assert.equal(e.definition_id, FX.capital); assert.equal(e.version, 2);
    await settle();
    // Moral cooldown is 7 days: at 6 days it is still blocked, at 8 days it is eligible again.
    await db.exec(`UPDATE public.imap_encounters SET assigned_at = now() - interval '6 days', resolved_at = now() - interval '6 days' WHERE citizen_id = '${A}' AND definition_id = '${FX.wallet}'`);
    await queue(TRIGGER, CAT.moral, 0);
    await step();
    assert.equal((await openEnc()).definition_id, FX.change, 'wallet still cooling down');
    await settle();
    await db.exec(`UPDATE public.imap_encounters SET assigned_at = now() - interval '8 days', resolved_at = now() - interval '8 days' WHERE citizen_id = '${A}' AND category = 'moral'`);
    await queue(TRIGGER, CAT.moral, 0);
    await step();
    assert.equal((await openEnc()).definition_id, FX.wallet, 'both eligible again; roll 0 picks the first by key');
    await settle();
  });

  await t.test('assigned content is immutable; a new version never changes an assigned encounter', async () => {
    await db.exec(`UPDATE public.imap_encounters SET assigned_at = assigned_at - interval '40 days', resolved_at = resolved_at - interval '40 days' WHERE citizen_id = '${C}'`);
    await clearRolls();
    await queue(TRIGGER, CAT.trivia, 0);
    const r = await step(UC);
    const row = await openEnc(C);
    assert.equal(row.definition_id, FX.capital); assert.equal(row.version, 2);
    const v3 = `
      INSERT INTO public.imap_encounter_versions (definition_id, version, kind, title, body) VALUES ('${FX.capital}', 3, 'trivia', 'v3 title', 'v3 body');
      INSERT INTO public.imap_encounter_choices (definition_id, version, choice_key, sort_order, label, is_correct, result_text) VALUES
        ('${FX.capital}', 3, 'paris', 1, 'Paris', false, 'Changed!'), ('${FX.capital}', 3, 'lille', 2, 'Lille', true, 'Changed!');
      UPDATE public.imap_encounter_definitions SET published_version = 3 WHERE id = '${FX.capital}';`;
    await db.exec(v3);
    assert.equal((await getEnc(UC)).open.title, r.encounter.title, 'presentation frozen');
    assert.equal((await resolve(UC, r.encounter.id, 'lille')).result, 'invalid_choice', 'v3-only choice rejected');
    const res = await resolve(UC, r.encounter.id, 'paris');
    assert.equal(res.encounter.outcome.correct, true, 'graded with the assigned v2 answer key');
    await assert.rejects(db.exec(`UPDATE public.imap_encounter_versions SET title = 'x' WHERE definition_id = '${FX.capital}' AND version = 2`), /immutable/);
    await assert.rejects(db.exec(`DELETE FROM public.imap_encounter_versions WHERE definition_id = '${FX.capital}' AND version = 1`), /permanent/);
    await assert.rejects(db.exec(`UPDATE public.imap_encounter_choices SET is_correct = false WHERE definition_id = '${FX.capital}' AND version = 2`), /immutable/);
    await assert.rejects(db.exec(`INSERT INTO public.imap_encounter_choices (definition_id, version, choice_key, sort_order, label, is_correct, result_text) VALUES ('${FX.capital}', 2, 'rome', 5, 'Rome', false, 'x')`), /sealed/);
    await assert.rejects(db.exec(`UPDATE public.imap_encounter_definitions SET category = 'moral' WHERE id = '${FX.capital}'`), /permanent/);
    // Unpublishable versions are refused (trivia needs exactly one correct answer).
    await db.exec(`INSERT INTO public.imap_encounter_versions VALUES ('${FX.twoPlusTwo}', 2, 'trivia', 'bad', 'bad');
      INSERT INTO public.imap_encounter_choices (definition_id, version, choice_key, sort_order, label, is_correct, result_text) VALUES
      ('${FX.twoPlusTwo}', 2, 'a', 1, 'A', true, 'x'), ('${FX.twoPlusTwo}', 2, 'b', 2, 'B', true, 'x');`);
    await assert.rejects(db.exec(`UPDATE public.imap_encounter_definitions SET published_version = 2 WHERE id = '${FX.twoPlusTwo}'`), /not publishable/);
    // The unpublished draft was never assigned.
    assert.equal((await one(`SELECT count(*)::int AS n FROM public.imap_encounters WHERE definition_id = '${FX.draft}'`)).n, 0);
  });

  await t.test('final step (80) can trigger; the encounter survives midnight UTC and stays resolvable', async () => {
    await midnight(A); await clearRolls();
    // Walk to step 79 with no triggers, then trigger rare on step 80.
    for (let i = 0; i < 79; i++) await queue(NO_TRIGGER);
    let r; for (let i = 0; i < 79; i++) r = await step();
    assert.equal(r.state.steps_today, 79);
    await db.exec(`UPDATE public.imap_encounters SET assigned_at = assigned_at - interval '60 days' WHERE citizen_id = '${A}' AND category = 'rare'`);
    await queue(TRIGGER, CAT.rare, 0);
    r = await step();
    assert.equal(r.state.steps_today, 80); assert.equal(r.state.laps_today, 2);
    assert.equal(r.encounter.category, 'rare'); assert.equal(r.state.reason, 'blocked', 'blocked shown before daily_limit');
    const encId = r.encounter.id;
    await midnight(A);
    const s = await state();
    assert.equal(s.reason, 'blocked'); assert.equal(s.block.reference_id, encId);
    assert.equal((await step()).result, 'blocked', 'new day does not start while the encounter is open');
    assert.equal((await getEnc()).open.id, encId);
    const res = await resolve(UA, encId, 'decline');
    assert.equal(res.result, 'resolved');
    await queue(NO_TRIGGER);
    const next = await step(UA, { seen: res.state });
    assert.equal(next.result, 'moved'); assert.equal(next.state.steps_today, 1, 'new day after resolution');
  });

  await t.test('stale walking versions: a step queued before a resolution is refused without rolling', async () => {
    await clearRolls();
    await queue(TRIGGER, CAT.moral, 0);
    await db.exec(`UPDATE public.imap_encounters SET assigned_at = assigned_at - interval '60 days' WHERE citizen_id = '${A}' AND category = 'moral'`);
    const r = await step();
    const seenBeforeResolve = r.state;
    await resolve(UA, r.encounter.id, 'return');
    const used = await rollsUsed();
    const stale = await step(UA, { seen: seenBeforeResolve });
    assert.equal(stale.result, 'stale'); assert.equal(await rollsUsed(), used);
  });

  await t.test('a failed selection rolls the whole step back: no step consumed, no orphaned encounter', async () => {
    await clearRolls();
    const before = await state();
    const counts = async () => one(`SELECT (SELECT count(*) FROM public.imap_encounters WHERE citizen_id = '${A}')::int AS e,
      (SELECT count(*) FROM public.imap_walk_blocks WHERE citizen_id = '${A}')::int AS b,
      (SELECT count(*) FROM public.imap_walk_steps WHERE citizen_id = '${A}')::int AS s`);
    const c0 = await counts();
    // Fail at the very end of the hook (creating the walk block), after the encounter row was inserted.
    await db.exec(`UPDATE public.imap_encounters SET assigned_at = assigned_at - interval '60 days' WHERE citizen_id = '${A}' AND category = 'trivia';
      CREATE FUNCTION public.test_fail() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'simulated failure'; END $f$;
      CREATE TRIGGER test_fail BEFORE INSERT ON public.imap_walk_blocks FOR EACH ROW EXECUTE FUNCTION public.test_fail();`);
    await queue(TRIGGER, CAT.trivia, 0);
    await assert.rejects(step(UA, { seen: before }), /simulated failure/);
    await db.exec('DROP TRIGGER test_fail ON public.imap_walk_blocks; DROP FUNCTION public.test_fail(); DELETE FROM public.test_rolls;');
    assert.deepEqual(await counts(), c0);
    assert.equal((await state()).steps_today, before.steps_today);
  });

  await t.test('owner cancellation: service role only, audited, idempotent, unlocks walking without reward', async () => {
    await clearRolls();
    await db.exec(`UPDATE public.imap_encounters SET assigned_at = assigned_at - interval '60 days' WHERE citizen_id = '${B}'`);
    await queue(TRIGGER, CAT.trivia, 0);
    const r = await step(UB);
    await rejected('authenticated', UB, "SELECT public.imap_admin_cancel_encounter($1, 'citizen', 'please cancel', gen_random_uuid())", [r.encounter.id], '42501');
    await assert.rejects(as('service_role', '', "SELECT public.imap_admin_cancel_encounter($1, 'owner', 'bad', gen_random_uuid())", [r.encounter.id]), (e) => e.code === '22023');
    const req = rid();
    const c = (await as('service_role', '', "SELECT public.imap_admin_cancel_encounter($1, 'owner@test', 'Broken fixture text', $2) AS v", [r.encounter.id, req])).rows[0].v;
    assert.equal(c.result, 'cancelled');
    const audit = await one('SELECT * FROM public.imap_encounter_admin_audit WHERE request_id = $1', [req]);
    assert.deepEqual([audit.actor, audit.reason, audit.result, audit.db_role, audit.citizen_id], ['owner@test', 'Broken fixture text', 'cancelled', 'service_role', B]);
    const g = await getEnc(UB);
    assert.equal(g.open, null); assert.equal(g.last.status, 'cancelled'); assert.equal(g.last.outcome, null);
    assert.equal((await state(UB)).can_step, true);
    const again = (await as('service_role', '', "SELECT public.imap_admin_cancel_encounter($1, 'owner@test', 'Broken fixture text', $2) AS v", [r.encounter.id, req])).rows[0].v;
    assert.equal(again.result, 'replayed');
    const notOpen = (await as('service_role', '', "SELECT public.imap_admin_cancel_encounter($1, 'owner@test', 'second try here', gen_random_uuid()) AS v", [r.encounter.id])).rows[0].v;
    assert.equal(notOpen.result, 'not_open');
    assert.equal((await resolve(UB, r.encounter.id, 'paris')).result, 'already_resolved');
  });

  await t.test('retention: 400 days for finished encounters and quiet logs; open ones never deleted; step pruning keeps encounters valid', async () => {
    const job = await one("SELECT schedule, command FROM cron.jobs WHERE name = 'imap-encounters-retention'");
    assert.equal(job.schedule, '41 3 * * *');
    assert.match(job.command, /status <> 'open'.*400 days/s);
    // An open encounter assigned long ago, plus old finished ones.
    await clearRolls();
    await db.exec(`UPDATE public.imap_encounters SET assigned_at = assigned_at - interval '60 days' WHERE citizen_id = '${C}'`);
    await queue(TRIGGER, CAT.moral, 0);
    const open = (await step(UC)).encounter;
    await db.exec(`
      UPDATE public.imap_encounters SET assigned_at = now() - interval '500 days' WHERE id = '${open.id}';
      UPDATE public.imap_encounters SET assigned_at = now() - interval '402 days', resolved_at = now() - interval '401 days' WHERE id = '${triviaEnc.id}';
      UPDATE public.imap_encounter_quiet_steps SET created_at = now() - interval '401 days' WHERE id = (SELECT min(id) FROM public.imap_encounter_quiet_steps);`);
    const quietBefore = (await one('SELECT count(*)::int AS n FROM public.imap_encounter_quiet_steps')).n;
    const auditBefore = (await one('SELECT count(*)::int AS n FROM public.imap_encounter_admin_audit')).n;
    await db.exec(job.command);
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_encounters WHERE id = $1', [triviaEnc.id])).n, 0, 'old resolved deleted');
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_walk_blocks WHERE reference_id = $1', [triviaEnc.id])).n, 0, 'its block went with it');
    assert.equal((await one('SELECT status FROM public.imap_encounters WHERE id = $1', [open.id])).status, 'open', 'open encounter kept');
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_encounter_quiet_steps')).n, quietBefore - 1);
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_encounter_admin_audit')).n, auditBefore, 'audit kept');
    // The 0047 30-day step cleanup leaves encounters intact (step_id → NULL; day/step number kept).
    const stepJob = await one("SELECT command FROM cron.jobs WHERE name = 'imap-walk-steps-cleanup'");
    await db.exec(`UPDATE public.imap_walk_steps SET created_at = now() - interval '31 days' WHERE citizen_id = '${C}'`);
    await db.exec(stepJob.command);
    const kept = await one('SELECT step_id, walk_day, step_number, status FROM public.imap_encounters WHERE id = $1', [open.id]);
    assert.equal(kept.step_id, null); assert.ok(kept.walk_day && kept.step_number); assert.equal(kept.status, 'open');
    assert.equal((await state(UC)).reason, 'blocked', 'still blocks after pruning');
    assert.equal((await resolve(UC, open.id, 'return')).result, 'resolved');
  });

  await t.test('zero real money or XP: balances untouched; every outcome simulated and non-payable', async () => {
    assert.deepEqual(await balances(), initialBalances);
    const r = await one("SELECT count(*)::int AS n, count(*) FILTER (WHERE settlement = 'simulated_never_payable')::int AS sim, count(*) FILTER (WHERE outcome->>'payable' = 'false' OR outcome IS NULL)::int AS np FROM public.imap_encounters");
    assert.equal(r.sim, r.n); assert.equal(r.np, r.n);
    await assert.rejects(db.exec("UPDATE public.imap_encounters SET settlement = 'payable'"), /check/i);
  });
});

// 0048 (lap activity feed, pending on TEST) installs cleanly together with 0051 and still records laps.
test('compatible with 0048 and 0049', async () => {
  const db = await PGlite.create();
  try {
    for (const sql of [h.environmentSql(), h.encounterPlatformSql(), h.worldActivitySql(), h.migrationSql(), h.lapActivitySql(),
      h.realtimeMigrationSql(), h.encounterMigrationSql(), h.encounterFixturesSql(), h.deterministicRollsSql()]) await db.exec(sql);
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [UA]);
    await db.exec('SET ROLE authenticated');
    let s = (await db.query('SELECT public.imap_get_walk_state() AS v')).rows[0].v;
    await db.exec('RESET ROLE');
    for (let i = 0; i < 40; i++) {
      await db.query('INSERT INTO public.test_rolls(value) VALUES (9999)');
      await db.exec('SET ROLE authenticated');
      s = (await db.query('SELECT public.imap_take_step(gen_random_uuid(), $1, $2::date) AS v', [s.version, s.walk_day])).rows[0].v.state;
      await db.exec('RESET ROLE');
    }
    assert.equal(s.laps_today, 1);
    const feed = (await db.query("SELECT count(*)::int AS n FROM public.world_activity WHERE category = 'imap'")).rows[0].n;
    assert.equal(feed, 1);
    const topics = (await db.query("SELECT DISTINCT topic FROM realtime.sent WHERE event = 'walk_changed' ORDER BY 1")).rows.map((r) => r.topic);
    assert.deepEqual(topics, [`citizen-balance:${UA}`, `imap-walk:${UA}`]);
  } finally { await db.close(); }
});
