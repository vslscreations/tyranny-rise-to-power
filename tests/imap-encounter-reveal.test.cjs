// Migration 20261130000052_imap_trivia_answer_reveal (on top of 0047 + 0049 + 0051 + fixtures):
// the correct trivia answer is disclosed only in the outcome frozen at permanent resolution.
const test = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const h = require('./helpers/imap-walking-env.cjs');

const { A, UA, UB } = h.IDS;
const KEY = 'correct_choice_key';

test('0052: correct trivia answer disclosed only after permanent resolution', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  for (const sql of [h.environmentSql(), h.encounterPlatformSql(), h.migrationSql(), h.realtimeMigrationSql(),
    h.encounterMigrationSql(), h.encounterFixturesSql(), h.deterministicRollsSql()]) await db.exec(sql);
  const fn = async () => (await db.query("SELECT proacl::text AS acl, prosecdef, proconfig, pg_get_function_identity_arguments(oid) AS args FROM pg_proc WHERE proname = 'imap_resolve_encounter'")).rows;
  const before = await fn();
  await db.exec(h.revealMigrationSql());
  await db.exec(h.revealMigrationSql()); // re-runnable (CREATE OR REPLACE)

  const as = async (user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec('SET ROLE authenticated');
    try { return (await db.query(sql, params)).rows[0].v; } finally { await db.exec('RESET ROLE'); }
  };
  const queue = (...v) => db.exec(`INSERT INTO public.test_rolls(value) VALUES ${v.map((x) => `(${x})`).join(',')}`);
  const step = async (user) => {
    const s = await as(user, 'SELECT public.imap_get_walk_state() AS v');
    return as(user, 'SELECT public.imap_take_step(gen_random_uuid(), $1, $2::date) AS v', [s.version, s.walk_day]);
  };
  const resolve = (user, id, choice, req = null) => as(user, 'SELECT public.imap_resolve_encounter($1, coalesce($2::uuid, gen_random_uuid()), $3) AS v', [id, req, choice]);
  const noKey = (obj, what) => assert.ok(!JSON.stringify(obj).includes(KEY) && !JSON.stringify(obj).includes('"is_correct"'), `${what} leaked the answer`);

  await t.test('function signature, grants, SECURITY DEFINER and search_path unchanged', async () => {
    assert.deepEqual(await fn(), before);
  });

  let enc;
  await t.test('no disclosure before resolution, on invalid choices or to other citizens', async () => {
    await queue(0, 1500, 0); // trivia: capital of France
    const r = await step(UA);
    enc = r.encounter;
    assert.equal(enc.kind, 'trivia');
    noKey(r, 'take_step');
    noKey(await as(UA, 'SELECT public.imap_get_encounter() AS v'), 'get_encounter (open)');
    noKey(await as(UA, 'SELECT public.imap_get_walk_state() AS v'), 'walk state');
    const inv = await resolve(UA, enc.id, 'berlin');
    assert.equal(inv.result, 'invalid_choice'); noKey(inv, 'invalid_choice');
    const other = await resolve(UB, enc.id, 'lyon');
    assert.equal(other.result, 'not_found'); noKey(other, 'other citizen');
    await assert.rejects(as('', "SELECT public.imap_resolve_encounter($1, gen_random_uuid(), 'lyon') AS v", [enc.id]), (e) => e.code === '28000');
    await assert.rejects(as(UA, 'SELECT public.imap_resolve_encounter($1, NULL, $2) AS v', [enc.id, 'lyon']), (e) => e.code === '22023');
    assert.equal((await as(UA, 'SELECT public.imap_get_encounter() AS v')).open.status, 'open');
  });

  await t.test('incorrect answer: disclosed after resolution, no reward or penalty; replays and later reads identical', async () => {
    const req = '50000000-0000-4000-8000-000000000001';
    const res = await resolve(UA, enc.id, 'lyon', req);
    assert.equal(res.result, 'resolved');
    assert.equal(res.encounter.outcome.correct, false);
    assert.equal(res.encounter.outcome[KEY], 'paris');
    assert.equal(res.encounter.outcome.simulated_money, 0); assert.equal(res.encounter.outcome.simulated_xp, 0);
    const replay = await resolve(UA, enc.id, 'marseille', req);
    assert.equal(replay.result, 'replayed'); assert.deepEqual(replay.encounter.outcome, res.encounter.outcome);
    const later = await resolve(UA, enc.id, 'paris');
    assert.equal(later.result, 'already_resolved'); assert.deepEqual(later.encounter.outcome, res.encounter.outcome);
    assert.equal(later.encounter.choice_key, 'lyon', 'the committed answer cannot change');
    assert.deepEqual((await as(UA, 'SELECT public.imap_get_encounter() AS v')).last.outcome, res.encounter.outcome);
    const b = await as(UB, 'SELECT public.imap_get_encounter() AS v');
    noKey(b, 'other citizen get_encounter');
  });

  await t.test('correct answer: key equals the chosen answer; moral and rare carry no key', async () => {
    await queue(0, 1500, 0); // next trivia in key order (capital on cooldown): red planet
    const r = await step(UA);
    const res = await resolve(UA, r.encounter.id, 'mars');
    assert.equal(res.encounter.outcome.correct, true); assert.equal(res.encounter.outcome[KEY], 'mars');
    assert.equal(res.encounter.outcome.simulated_money, 75);
    await queue(0, 4000, 0);
    const m = await step(UA);
    assert.equal((await resolve(UA, m.encounter.id, 'keep_cash')).encounter.outcome[KEY], null);
    await queue(0, 9700, 0);
    const rare = await step(UA);
    assert.equal((await resolve(UA, rare.encounter.id, 'watch')).encounter.outcome[KEY], null);
  });

  await t.test('pre-0052 outcomes are not rewritten; balances untouched', async () => {
    const bal = (await db.query('SELECT balance::text AS b FROM public.citizen_private ORDER BY citizen_id')).rows.map((r) => r.b);
    assert.deepEqual(bal, ['42', '7', '0']);
    const n = (await db.query(`SELECT count(*)::int AS n FROM public.imap_encounters WHERE citizen_id = '${A}' AND settlement = 'simulated_never_payable'`)).rows[0].n;
    assert.equal(n, 4);
  });
});
