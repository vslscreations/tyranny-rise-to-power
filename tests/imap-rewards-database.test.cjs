// iMap Phase 5B — reward settlement database tests.
// Builds the TEST project's schema on a throwaway in-memory PostgreSQL (PGlite): walking (0047, 0049),
// encounters (0051, 0052), Copilot's Phase 4 MoneyTree integration (0053–0055) with its MoneyTree
// prerequisites, then Phase 5B and its forward-only MoneyTree compatibility migration.
// Content is synthetic test content (no approved library text). Rolls are deterministic (test_rolls).
// True parallel connections: tests/manual/imap-rewards-concurrency.cjs (real PostgreSQL).
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const h = require('./helpers/imap-walking-env.cjs');
const env = require('./helpers/imap-rewards-env.cjs');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const { A, UA, B, UB, C, UC } = h.IDS;
const { COMPAT } = env;
const CAT = { moneytree: 0, trivia: 1500, moral: 4000, rare: 9700 };
const TRIGGER = 0; const NO_TRIGGER = 9999;
const TIERS = { common: ['3.00', 1], moderate: ['6.00', 2], high: ['15.00', 3], exceptional: ['50.00', 5] };
let seq = 0;
const rid = () => `50000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

async function buildDb(opts) {
  const db = await PGlite.create();
  for (const sql of env.rewardSchemaSql(opts)) await db.exec(sql);
  return db;
}

test('iMap Phase 5B reward settlement', async (t) => {
  const db = await buildDb();
  t.after(() => db.close());
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const rejects = (role, user, sql, params, re) => assert.rejects(as(role, user, sql, params), re);
  const state = async (user) => (await as('authenticated', user, 'SELECT public.imap_get_walk_state() AS v')).rows[0].v;
  const step = async (user, req = rid()) => {
    const s = await state(user);
    return (await as('authenticated', user, 'SELECT public.imap_take_step($1, $2, $3::date) AS v', [req, s.version, s.walk_day])).rows[0].v;
  };
  const queue = async (...v) => { for (const x of v) await db.query('INSERT INTO public.test_rolls(value) VALUES ($1)', [x]); };
  const encounter = async (user, cat) => { await queue(TRIGGER, CAT[cat], 0); const r = await step(user); assert.equal(r.result, 'moved'); assert.ok(r.encounter, `expected a ${cat} encounter`); return r.encounter; };
  const resolve = async (user, id, choice, req = rid()) =>
    (await as('authenticated', user, 'SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [id, req, choice])).rows[0].v;
  const wallet = async (c) => Number((await one('SELECT balance FROM public.citizen_private WHERE citizen_id = $1', [c])).balance);
  const xp = async (c) => Number((await one('SELECT total_xp FROM public.citizen_xp WHERE citizen_id = $1', [c])).total_xp);
  const ledger = async (c) => (await db.query('SELECT * FROM public.imap_reward_ledger WHERE citizen_id = $1 ORDER BY id', [c])).rows;
  const setPayouts = async (on, req = rid()) => (await as('service_role', null,
    'SELECT public.imap_admin_set_payouts($1, $2, $3, $4) AS v', [on, 'owner-test', 'Phase 5B automated test', req])).rows[0].v;
  const sent = async (event) => Number((await one('SELECT count(*)::int AS n FROM realtime.sent WHERE event = $1', [event])).n);

  await t.test('defaults: payouts disabled, approved values locked, XP rules present', async () => {
    const cfg = await one('SELECT * FROM public.imap_reward_settings');
    assert.equal(cfg.payouts_enabled, false);
    assert.equal(Number(cfg.lap_cash), 20);
    const tiers = (await db.query('SELECT t.tier, t.cash::text AS cash, r.xp_amount FROM public.imap_reward_tiers t JOIN public.xp_activity_rules r ON r.activity_key = t.xp_activity_key')).rows;
    for (const row of tiers) assert.deepEqual([row.cash, Number(row.xp_amount)], TIERS[row.tier], row.tier);
    assert.equal(Number((await one("SELECT xp_amount FROM public.xp_activity_rules WHERE activity_key = 'imap_lap'")).xp_amount), 5);
    assert.equal(Number((await one("SELECT xp_amount FROM public.xp_activity_rules WHERE activity_key = 'moneytree_approved'")).xp_amount), 5);
    await assert.rejects(db.query("UPDATE public.imap_reward_tiers SET cash = 99 WHERE tier = 'common'"), /imap_reward_tiers_approved/);
    await assert.rejects(db.query('UPDATE public.imap_reward_settings SET lap_cash = 50'), /check/i);
    assert.equal(Number((await one('SELECT xp_per_level FROM public.xp_level_config')).xp_per_level), 100);
  });

  await t.test('browser and service roles: no table access, only the summary RPC', async () => {
    for (const table of ['imap_reward_settings', 'imap_reward_tiers', 'imap_reward_ledger', 'imap_encounter_reward_tiers', 'imap_reward_admin_audit', 'citizen_xp', 'citizen_xp_ledger']) {
      await rejects('authenticated', UA, `SELECT * FROM public.${table}`, [], /permission denied/);
      await rejects('anon', null, `SELECT * FROM public.${table}`, [], /permission denied/);
    }
    await rejects('authenticated', UA, 'INSERT INTO public.imap_reward_ledger(kind, citizen_id, walk_day, lap_number, status, cash, config_version) VALUES (\'lap\', $1, current_date, 1, \'paid\', 20, 1)', [A], /permission denied/);
    await rejects('authenticated', UA, 'SELECT public.imap_admin_set_payouts(true, $1, $2, $3)', ['abc', 'please pay', rid()], /permission denied/);
    await rejects('authenticated', UA, "SELECT public.award_citizen_xp($1, 'imap_lap', 'forged')", [A], /permission denied/);
    await rejects('anon', null, 'SELECT public.imap_get_reward_summary()', [], /permission denied/);
    await rejects('service_role', null, 'UPDATE public.imap_reward_settings SET payouts_enabled = true', [], /permission denied/);
    const s = (await as('authenticated', UA, 'SELECT public.imap_get_reward_summary() AS v')).rows[0].v;
    assert.equal(s.payouts_enabled, false);
    assert.deepEqual(s.today, { money: '0.00', xp: 0, encounters_paid: 0, laps_paid: 0 });
  });

  await t.test('the balance guard still rejects browser writes, even with the iMap flag forged', async () => {
    await rejects('authenticated', UA, 'UPDATE public.citizen_private SET balance = balance + 50 WHERE citizen_id = $1', [A], /Balance cannot be changed/);
    await rejects('authenticated', UA, "SELECT set_config('app.imap_reward_credit', 'on', false); UPDATE public.citizen_private SET balance = 1e6 WHERE citizen_id = '" + A + "'", [], /Balance cannot be changed|cannot insert multiple commands/);
    await as('authenticated', UA, "SELECT set_config('app.imap_reward_credit', 'on', false)");
    await rejects('authenticated', UA, 'UPDATE public.citizen_private SET balance = 1000000 WHERE citizen_id = $1', [A], /Balance cannot be changed/);
    await db.query("SELECT set_config('app.imap_reward_credit', 'off', false)");
    assert.equal(await wallet(A), 42);
  });

  await t.test('payouts disabled: encounters stay simulated and pay nothing; laps unpaid', async () => {
    const before = [await wallet(A), await xp(A)];
    const e = await encounter(UA, 'trivia');
    assert.equal(e.simulated, true);
    assert.equal((await one('SELECT settlement FROM public.imap_encounters WHERE id = $1', [e.id])).settlement, 'simulated_never_payable');
    const r = await resolve(UA, e.id, 'right');
    assert.equal(r.result, 'resolved');
    assert.equal(r.encounter.outcome.simulated, true);
    assert.equal(r.encounter.outcome.payable, false);
    assert.equal(r.encounter.outcome.reward, undefined);
    assert.deepEqual([await wallet(A), await xp(A)], before);
    assert.equal((await ledger(A)).length, 0);
    // A whole lap with payouts off.
    for (let i = 0; i < 40; i++) { await queue(NO_TRIGGER); assert.equal((await step(UC)).result, 'moved'); }
    const lap = await one('SELECT reward_status FROM public.imap_lap_completions WHERE citizen_id = $1', [C]);
    assert.equal(lap.reward_status, 'not_configured');
    assert.equal(await wallet(C), 0);
    assert.equal(await xp(C), 0);
  });

  let preEnable;
  await t.test('an encounter created while payouts were off is never paid, even if resolved after activation', async () => {
    preEnable = await encounter(UA, 'trivia');
    const sw = await setPayouts(true);
    assert.deepEqual([sw.result, sw.payouts_enabled, sw.previous], ['updated', true, false]);
    const before = await wallet(A);
    const r = await resolve(UA, preEnable.id, 'right');
    assert.equal(r.encounter.outcome.simulated, true);
    assert.equal(await wallet(A), before);
    assert.equal((await ledger(A)).length, 0);
  });

  await t.test('admin switch is audited and idempotent; arguments validated', async () => {
    const req = rid();
    await setPayouts(true, req);
    const replay = await setPayouts(true, req);
    assert.equal(replay.result, 'replayed');
    const audits = (await db.query('SELECT payouts_enabled, previous_enabled, actor FROM public.imap_reward_admin_audit ORDER BY id')).rows;
    assert.equal(audits.length, 2);
    assert.equal(audits[0].actor, 'owner-test');
    await assert.rejects(as('service_role', null, 'SELECT public.imap_admin_set_payouts(true, $1, $2, $3)', ['ab', 'x', rid()]), /required/);
  });

  await t.test('correct trivia pays its tier atomically, once, and signals other sessions', async () => {
    const [cash0, xp0, sig0] = [await wallet(A), await xp(A), await sent('balance_changed')];
    const e = await encounter(UA, 'trivia');            // test.reward.trivia.3 → high (1 and 2 used above)
    assert.equal(e.simulated, false);
    assert.equal(e.payable, true);
    const req = rid();
    const r = await resolve(UA, e.id, 'right', req);
    assert.equal(r.result, 'resolved');
    assert.deepEqual(r.encounter.outcome.reward, { status: 'paid', reason: null, tier: 'high', money: '15.00', xp: 3 });
    assert.equal(r.encounter.outcome.simulated, false);
    assert.equal(r.encounter.outcome.simulated_money, undefined);
    assert.equal(await wallet(A), cash0 + 15);
    assert.equal(await xp(A), xp0 + 3);
    assert.equal(await sent('balance_changed'), sig0 + 1);
    // Replay with the same request id: same frozen outcome, no second payment.
    const again = await resolve(UA, e.id, 'right', req);
    assert.equal(again.result, 'replayed');
    assert.deepEqual(again.encounter.outcome.reward, r.encounter.outcome.reward);
    // A new request for the already-resolved encounter (another tab): no payment.
    const other = await resolve(UA, e.id, 'wrong');
    assert.equal(other.result, 'already_resolved');
    assert.equal(await wallet(A), cash0 + 15);
    assert.equal(await xp(A), xp0 + 3);
    const rows = await ledger(A);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].kind, rows[0].category, rows[0].tier, rows[0].status, rows[0].cash, Number(rows[0].xp)], ['encounter', 'trivia', 'high', 'paid', '15.00', 3]);
    const xpRow = await one("SELECT activity_key, event_key, amount FROM public.citizen_xp_ledger WHERE id = $1", [rows[0].xp_event_id]);
    assert.deepEqual([xpRow.activity_key, xpRow.event_key, Number(xpRow.amount)], ['imap_encounter_high', `imap-encounter:${e.id}`, 3]);
  });

  await t.test('incorrect trivia: no reward and no penalty, recorded once', async () => {
    const [cash0, xp0] = [await wallet(A), await xp(A)];
    const e = await encounter(UA, 'trivia');
    const r = await resolve(UA, e.id, 'wrong');
    assert.deepEqual(r.encounter.outcome.reward, { status: 'no_reward', reason: 'incorrect', tier: 'none', money: '0.00', xp: 0 });
    assert.equal(r.encounter.outcome.correct, false);
    assert.deepEqual([await wallet(A), await xp(A)], [cash0, xp0]);
  });

  await t.test('moral choices pay exactly the authored tier of the chosen option', async () => {
    for (const [choice, tier] of [['n', 'none'], ['c', 'common'], ['m', 'moderate'], ['h', 'high'], ['x', 'exceptional']]) {
      const [cash0, xp0] = [await wallet(A), await xp(A)];
      const e = await encounter(UA, 'moral');
      const out = (await resolve(UA, e.id, choice)).encounter.outcome;
      const [money, points] = TIERS[tier] || ['0.00', 0];
      assert.equal(out.reward.tier, tier);
      assert.equal(out.reward.status, tier === 'none' ? 'no_reward' : 'paid');
      assert.equal(out.reward.money, money);
      assert.equal(out.reward.xp, points);
      assert.equal(out.result_text, `Result ${choice}.`, 'narrative result unchanged');
      // Level-up cash (+$100 per level from Level 2) is part of the same commit when XP crosses 100.
      const levelCash = Math.floor((xp0 + points) / 100) - Math.floor(xp0 / 100);
      assert.equal(await wallet(A), cash0 + Number(money) + 100 * levelCash);
      assert.equal(await xp(A), xp0 + points);
    }
  });

  await t.test('rare exceptional pays $50 + 5 XP', async () => {
    const [cash0, xp0] = [await wallet(B), await xp(B)];
    const e = await encounter(UB, 'rare');
    const out = (await resolve(UB, e.id, 'x')).encounter.outcome;
    assert.deepEqual(out.reward, { status: 'paid', reason: null, tier: 'exceptional', money: '50.00', xp: 5 });
    assert.equal(await wallet(B), cash0 + 50);
    assert.equal(await xp(B), xp0 + 5);
  });

  await t.test('crossing a level pays the existing $100 level-up reward exactly once', async () => {
    await db.query("INSERT INTO public.xp_activity_rules VALUES ('test_seed', 97, true)");
    await db.query("SELECT public.award_citizen_xp($1, 'test_seed', 'seed-1')", [B]); // 5 + 97 = 102 → Level 2
    const paidLevel2 = Number((await one('SELECT count(*)::int AS n FROM public.citizen_level_rewards WHERE citizen_id = $1', [B])).n);
    assert.equal(paidLevel2, 1);
    const [cash0, xp0] = [await wallet(B), await xp(B)];
    const e = await encounter(UB, 'rare');
    await resolve(UB, e.id, 'c');                        // +1 XP, +$3, no new level
    assert.equal(await wallet(B), cash0 + 3);
    assert.equal(await xp(B), xp0 + 1);
    assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.citizen_level_rewards WHERE citizen_id = $1', [B])).n), 1);
  });

  await t.test('emergency stop: open payable encounters settle as withheld and are never paid later', async () => {
    const e = await encounter(UA, 'moral');
    assert.equal(e.payable, true);
    await setPayouts(false);
    const [cash0, xp0] = [await wallet(A), await xp(A)];
    const out = (await resolve(UA, e.id, 'x')).encounter.outcome;
    assert.deepEqual(out.reward, { status: 'withheld', reason: 'payouts_disabled', tier: 'exceptional', money: '0.00', xp: 0 });
    await setPayouts(true);
    assert.deepEqual([await wallet(A), await xp(A)], [cash0, xp0]);
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_reward_ledger WHERE encounter_id = $1', [e.id])).n, 1);
    // New encounters while stopped are simulated.
    await setPayouts(false);
    const sim = await encounter(UA, 'moral');
    assert.equal(sim.simulated, true);
    await resolve(UA, sim.id, 'x');
    assert.deepEqual([await wallet(A), await xp(A)], [cash0, xp0]);
    await setPayouts(true);
  });

  await t.test('settlement is permanent and cannot be forged', async () => {
    const enc = await one("SELECT id FROM public.imap_encounters WHERE settlement = 'simulated_never_payable' LIMIT 1");
    await assert.rejects(db.query("UPDATE public.imap_encounters SET settlement = 'payable_v1' WHERE id = $1", [enc.id]), /permanent/);
    const row = await one('SELECT * FROM public.imap_encounters WHERE id = $1', [enc.id]);
    await assert.rejects(db.query('SELECT public.imap_reward_settle_encounter(e) FROM public.imap_encounters e WHERE id = $1', [enc.id]), /never be paid/);
    await assert.rejects(db.query("UPDATE public.imap_encounters SET settlement = 'paid' WHERE id = $1", [row.id]), /permanent|settlement_check/);
    // Inserted values are overridden by the server: with payouts off, nothing can be inserted as payable.
    await setPayouts(false);
    const e = await encounter(UB, 'moral');
    assert.equal((await one('SELECT settlement FROM public.imap_encounters WHERE id = $1', [e.id])).settlement, 'simulated_never_payable');
    await resolve(UB, e.id, 'n');
    await setPayouts(true);
    // A resolved payable encounter cannot be settled a second time.
    const paid = await one("SELECT encounter_id FROM public.imap_reward_ledger WHERE kind = 'encounter' AND status = 'paid' LIMIT 1");
    await assert.rejects(db.query('SELECT public.imap_reward_settle_encounter(e) FROM public.imap_encounters e WHERE id = $1', [paid.encounter_id]), /already settled/);
  });

  await t.test('fixture content and unmapped content are never paid', async () => {
    await db.exec(`UPDATE public.imap_encounter_settings SET allow_fixture_content = true;
      UPDATE public.imap_encounter_definitions SET enabled = false WHERE category = 'trivia' AND key <> 'fixture.reward.trivia';
      UPDATE public.imap_encounter_definitions SET enabled = true WHERE key = 'fixture.reward.trivia';`);
    const cash0 = await wallet(C);
    const f = await encounter(UC, 'trivia');
    assert.equal(f.fixture, true);
    assert.equal(f.simulated, true);
    await resolve(UC, f.id, 'right');
    assert.equal(await wallet(C), cash0);
    await db.exec(`UPDATE public.imap_encounter_settings SET allow_fixture_content = false;
      UPDATE public.imap_encounter_definitions SET enabled = false WHERE key = 'fixture.reward.trivia';
      UPDATE public.imap_encounter_definitions SET enabled = false WHERE category = 'moral';
      UPDATE public.imap_encounter_definitions SET enabled = true, content_status = 'approved' WHERE key = 'test.reward.zunmapped';`);
    const u = await encounter(UC, 'moral');
    const out = (await resolve(UC, u.id, 'a')).encounter.outcome;
    assert.deepEqual(out.reward, { status: 'withheld', reason: 'tier_unmapped', tier: null, money: '0.00', xp: 0 });
    assert.equal(await wallet(C), cash0);
  });

  await t.test('a disabled XP rule pauses XP without blocking the cash reward', async () => {
    await db.exec(`UPDATE public.imap_encounter_definitions SET enabled = true WHERE category = 'moral' AND key LIKE 'test.reward.moral.%';
      UPDATE public.xp_activity_rules SET enabled = false WHERE activity_key = 'imap_encounter_common';`);
    const [cash0, xp0] = [await wallet(B), await xp(B)];
    const e = await encounter(UB, 'moral');
    const out = (await resolve(UB, e.id, 'c')).encounter.outcome;
    assert.deepEqual(out.reward, { status: 'paid', reason: null, tier: 'common', money: '3.00', xp: 0 });
    assert.deepEqual([await wallet(B), await xp(B)], [cash0 + 3, xp0]);
    await db.query("UPDATE public.xp_activity_rules SET enabled = true WHERE activity_key = 'imap_encounter_common'");
  });

  await t.test('lap completion pays $20 + 5 XP per lap, twice per day at most', async () => {
    const d = await one('SELECT balance FROM public.citizen_private WHERE citizen_id = $1', [C]);
    await db.query('DELETE FROM public.imap_walk_state WHERE citizen_id = $1', [C]);
    await db.query('DELETE FROM public.imap_lap_completions WHERE citizen_id = $1', [C]);
    await db.query('DELETE FROM public.imap_walk_steps WHERE citizen_id = $1', [C]);
    const [cash0, xp0] = [Number(d.balance), await xp(C)];
    for (let i = 0; i < 80; i++) { await queue(NO_TRIGGER); assert.equal((await step(UC)).result, 'moved'); }
    await queue(NO_TRIGGER);
    assert.equal((await step(UC)).result, 'daily_limit');
    await db.exec('DELETE FROM public.test_rolls');   // the refused step consumed no roll
    const laps = (await db.query('SELECT lap_number, reward_status FROM public.imap_lap_completions WHERE citizen_id = $1 ORDER BY lap_number', [C])).rows;
    assert.deepEqual(laps, [{ lap_number: 1, reward_status: 'paid' }, { lap_number: 2, reward_status: 'paid' }]);
    const rows = (await ledger(C)).filter((r) => r.kind === 'lap');
    assert.deepEqual(rows.map((r) => [r.lap_number, r.cash, Number(r.xp)]), [[1, '20.00', 5], [2, '20.00', 5]]);
    assert.equal(await wallet(C), cash0 + 40);
    assert.equal(await xp(C), xp0 + 10);
    // A replayed lap-completing step does not pay again.
    const req = (await one('SELECT request_id FROM public.imap_lap_completions WHERE citizen_id = $1 AND lap_number = 2', [C])).request_id;
    const s = await state(UC);
    const replay = (await as('authenticated', UC, 'SELECT public.imap_take_step($1, $2, $3::date) AS v', [req, s.version, s.walk_day])).rows[0].v;
    assert.equal(replay.result, 'replayed');
    assert.equal(await wallet(C), cash0 + 40);
    const summary = (await as('authenticated', UC, 'SELECT public.imap_get_reward_summary() AS v')).rows[0].v;
    assert.equal(summary.today.laps_paid, 2);
    assert.equal(summary.today.money, '40.00');
    assert.equal(summary.today.xp, 10);
    assert.ok(summary.recent.length >= 2);
    assert.ok(!('citizen_id' in summary.recent[0]), 'summary never exposes ids of other rows');
  });

  await t.test('ledger and tier map are insert-only', async () => {
    await assert.rejects(db.query('UPDATE public.imap_reward_ledger SET cash = 999'), /permanent/);
    await assert.rejects(db.query('DELETE FROM public.imap_reward_ledger'), /permanent/);
    await assert.rejects(db.query("UPDATE public.imap_encounter_reward_tiers SET tier = 'exceptional'"), /permanent/);
    await assert.rejects(db.query('DELETE FROM public.imap_encounter_reward_tiers'), /permanent/);
    const trivia = await one("SELECT id FROM public.imap_encounter_definitions WHERE key = 'test.reward.trivia.1'");
    const moral = await one("SELECT id FROM public.imap_encounter_definitions WHERE key = 'test.reward.moral.1'");
    await assert.rejects(db.query("INSERT INTO public.imap_encounter_reward_tiers VALUES ($1, 1, 'right', 'high')", [trivia.id]), /choice key "\*"/);
    await assert.rejects(db.query("INSERT INTO public.imap_encounter_reward_tiers VALUES ($1, 1, 'nope', 'high')", [moral.id]), /Unknown choice/);
    await assert.rejects(db.query("INSERT INTO public.imap_encounter_reward_tiers VALUES ($1, 1, 'c', 'legendary')", [moral.id]), /check/i);
  });

  await t.test('payable MoneyTree uses canonical $10 + 5 XP moderation only, with unlock and sync', async () => {
    await db.exec(`INSERT INTO public.moneytree_discussions(discussion_type, title, prompt, created_by_citizen_id, is_active)
        VALUES ('question', 'Phase 5B test', 'How should a fair society balance rights and responsibilities?', '${A}', true);
      UPDATE public.imap_encounter_categories SET enabled = true, disabled_reason = NULL WHERE key = 'moneytree';
      UPDATE public.imap_encounter_definitions SET enabled = true WHERE category = 'moneytree';`);
    const [cash0, xp0] = [await wallet(B), await xp(B)];
    const enc = await encounter(UB, 'moneytree');
    assert.equal(enc.category, 'moneytree');
    assert.equal((await one('SELECT settlement FROM public.imap_encounters WHERE id = $1', [enc.id])).settlement, 'payable_v1');
    const text = 'A thoughtful community balances individual rights, transparent decisions, shared responsibilities, and fair rules. '.repeat(3);
    const r = (await as('authenticated', UB, 'SELECT public.submit_imap_moneytree_encounter_contribution($1, $2, $3) AS v', [enc.id, text, rid()])).rows[0].v;
    assert.equal(r.result, 'resolved');
    assert.equal(r.encounter.outcome.reward, undefined, 'no iMap reward block on MoneyTree outcomes');
    assert.deepEqual([await wallet(B), await xp(B)], [cash0, xp0]);
    assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.imap_reward_ledger WHERE encounter_id = $1', [enc.id])).n), 0);
    assert.equal(r.state.can_step, true, 'automatic validation unlocks walking before moderation');
    const balanceSignals = await sent('balance_changed');
    const xpSignals = await sent('xp_changed');
    await as('authenticated', UB, 'SELECT * FROM public.moderate_moneytree_contribution($1, \'approved\', $2)',
      [r.contribution.id, 'approved iMap MoneyTree response']);
    assert.equal(await wallet(B), cash0 + 10);
    assert.equal(await xp(B), xp0 + 5);
    assert.equal(await sent('balance_changed'), balanceSignals + 1, 'canonical money credit invalidates the live balance');
    assert.equal(await sent('xp_changed'), xpSignals + 1, 'canonical approval emits the existing XP refresh signal');
    const xpSignal = await one("SELECT payload FROM realtime.sent WHERE event = 'xp_changed' ORDER BY id DESC LIMIT 1");
    assert.equal(typeof xpSignal.payload.balance_changed, 'boolean');
    assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.moneytree_reward_ledger WHERE contribution_key = $1', [r.contribution.id])).n), 1);
    assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.citizen_xp_ledger WHERE citizen_id = $1 AND activity_key = \'moneytree_approved\' AND event_key = $2', [B, r.contribution.id])).n), 1);
    assert.equal((await state(UB)).can_step, true, 'moderation does not re-lock walking');
    await assert.rejects(as('authenticated', UB, 'SELECT * FROM public.moderate_moneytree_contribution($1, \'approved\', $2)',
      [r.contribution.id, 'duplicate approval']), /Only pending contributions/);
    assert.equal(await wallet(B), cash0 + 10, 'duplicate moderation cannot pay twice');

    // Rejection yields no canonical payment or XP and leaves walking unlocked.
    const rejectEncounter = await encounter(UA, 'moneytree');
    const rejected = (await as('authenticated', UA, 'SELECT public.submit_imap_moneytree_encounter_contribution($1, $2, $3) AS v',
      [rejectEncounter.id, text.replace('thoughtful', 'different'), rid()])).rows[0].v;
    const [rejectCash, rejectXp] = [await wallet(A), await xp(A)];
    await as('authenticated', UB, 'SELECT * FROM public.moderate_moneytree_contribution($1, \'rejected\', $2)',
      [rejected.contribution.id, 'not suitable']);
    assert.deepEqual([await wallet(A), await xp(A)], [rejectCash, rejectXp]);
    assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.moneytree_reward_ledger WHERE contribution_key = $1', [rejected.contribution.id])).n), 0);
    assert.equal((await state(UA)).can_step, true);

    // An emergency stop permanently simulates already-pending payable submissions.
    await db.query("UPDATE public.moneytree_contributions SET created_at = now() - interval '3 minutes' WHERE citizen_id = $1", [A]);
    await db.query(`INSERT INTO public.moneytree_discussions(discussion_type, title, prompt, created_by_citizen_id, is_active)
      VALUES ('question', 'Emergency-stop test', 'How should communities respond to unexpected shared challenges?', $1, true)`, [B]);
    const stopEncounter = await encounter(UA, 'moneytree');
    const stopped = (await as('authenticated', UA, 'SELECT public.submit_imap_moneytree_encounter_contribution($1, $2, $3) AS v',
      [stopEncounter.id, text.replace('thoughtful', 'community'), rid()])).rows[0].v;
    assert.equal((await one('SELECT imap_simulated FROM public.moneytree_contributions WHERE id = $1', [stopped.contribution.id])).imap_simulated, false);
    await setPayouts(false);
    assert.equal((await one('SELECT imap_simulated FROM public.moneytree_contributions WHERE id = $1', [stopped.contribution.id])).imap_simulated, true);
    const [stopCash, stopXp] = [await wallet(A), await xp(A)];
    await as('authenticated', UB, 'SELECT * FROM public.moderate_moneytree_contribution($1, \'approved\', $2)',
      [stopped.contribution.id, 'approved during emergency stop']);
    await setPayouts(true);
    assert.deepEqual([await wallet(A), await xp(A)], [stopCash, stopXp]);
    assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.moneytree_reward_ledger WHERE contribution_key = $1', [stopped.contribution.id])).n), 0);
    assert.equal((await state(UA)).can_step, true);
    assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.imap_reward_ledger WHERE category = \'moneytree\'')).n), 0);

    // An encounter created while payouts are off remains simulated even if the
    // switch is restored before its moderator decision.
    await setPayouts(false);
    await db.query("UPDATE public.moneytree_contributions SET created_at = now() - interval '3 minutes' WHERE citizen_id = $1", [A]);
    await db.query(`INSERT INTO public.moneytree_discussions(discussion_type, title, prompt, created_by_citizen_id, is_active)
      VALUES ('question', 'Disabled-payout test', 'What safeguards help ensure decisions remain accountable?', $1, true)`, [B]);
    const simulated = await encounter(UA, 'moneytree');
    assert.equal((await one('SELECT settlement FROM public.imap_encounters WHERE id = $1', [simulated.id])).settlement, 'simulated_never_payable');
    const simSubmission = (await as('authenticated', UA, 'SELECT public.submit_imap_moneytree_encounter_contribution($1, $2, $3) AS v',
      [simulated.id, text.replace('thoughtful', 'accountable'), rid()])).rows[0].v;
    assert.equal(simSubmission.encounter.outcome.simulated, true);
    assert.equal(simSubmission.encounter.outcome.payable, false);
    await setPayouts(true);
    const [simCash, simXp] = [await wallet(A), await xp(A)];
    await as('authenticated', UB, 'SELECT * FROM public.moderate_moneytree_contribution($1, \'approved\', $2)',
      [simSubmission.contribution.id, 'approved simulated response']);
    assert.deepEqual([await wallet(A), await xp(A)], [simCash, simXp]);
    assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.moneytree_reward_ledger WHERE contribution_key = $1', [simSubmission.contribution.id])).n), 0);

    // Ordinary MoneyTree is independent of the iMap switch and keeps the normal
    // canonical moderated payment and activity XP.
    await setPayouts(false);
    await db.query("UPDATE public.moneytree_contributions SET created_at = now() - interval '3 minutes' WHERE citizen_id = $1", [A]);
    const ordinaryQuestion = await one(`INSERT INTO public.moneytree_discussions(discussion_type, title, prompt, created_by_citizen_id, is_active)
      VALUES ('question', 'Ordinary MoneyTree regression', 'How should public decisions be made transparent?', $1, true) RETURNING id`, [B]);
    const ordinary = (await as('authenticated', UA,
      'SELECT * FROM public.submit_moneytree_contribution($1, $2, NULL, $3, $4)',
      [ordinaryQuestion.id, 'question_answer', text.replace('thoughtful', 'ordinary'), rid()])).rows[0];
    const [ordinaryCash, ordinaryXp] = [await wallet(A), await xp(A)];
    await as('authenticated', UB, 'SELECT * FROM public.moderate_moneytree_contribution($1, \'approved\', $2)',
      [ordinary.id, 'ordinary contribution regression']);
    assert.deepEqual([await wallet(A), await xp(A)], [ordinaryCash + 10, ordinaryXp + 5]);
    assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.moneytree_reward_ledger WHERE contribution_key = $1', [ordinary.id])).n), 1);
    await assert.rejects(db.query(`INSERT INTO public.imap_reward_ledger(kind, citizen_id, encounter_id, category, walk_day, status, reason, config_version)
      VALUES ('encounter', $1, gen_random_uuid(), 'moneytree', current_date, 'no_reward', 'incorrect', 1)`, [B]), /imap_reward_ledger_shape/);
    await db.exec(`UPDATE public.imap_encounter_categories SET enabled = false, disabled_reason = 'test' WHERE key = 'moneytree';`);
  });

  await t.test('deleting a citizen removes their ledger rows (cascade) without tripping the guard', async () => {
    await db.query('DELETE FROM public.citizens WHERE id = $1', [C]);
    assert.equal((await ledger(C)).length, 0);
  });

  await t.test('the compatibility migration is a no-op when the leveling system exists', async () => {
    const before = await one('SELECT count(*)::int AS n FROM public.citizen_xp_ledger');
    await db.exec(read(COMPAT));
    assert.equal((await one('SELECT count(*)::int AS n FROM public.citizen_xp_ledger')).n, before.n);
    assert.equal(Number((await one("SELECT count(*)::int AS n FROM pg_policies WHERE policyname = 'citizen_receive_own_balance_signal'")).n), 1);
  });
});

test('Phase 5B on a database with the activity journal (production-like lap audit)', async (t) => {
  const db = await buildDb({ worldActivity: true });
  t.after(() => db.close());
  await db.query("SELECT public.imap_admin_set_payouts(true, 'owner-test', 'journal compatibility test', gen_random_uuid())");
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [UA]);
  for (let i = 0; i < 40; i++) {
    await db.query('INSERT INTO public.test_rolls(value) VALUES (9999)');
    await db.exec('SET ROLE authenticated');
    try {
      const s = (await db.query('SELECT public.imap_get_walk_state() AS v')).rows[0].v;
      const r = (await db.query('SELECT public.imap_take_step(gen_random_uuid(), $1, $2::date) AS v', [s.version, s.walk_day])).rows[0].v;
      assert.equal(r.result, 'moved');
    } finally { await db.exec('RESET ROLE'); }
  }
  const lap = (await db.query('SELECT reward_status FROM public.imap_lap_completions WHERE citizen_id = $1', [A])).rows[0];
  assert.equal(lap.reward_status, 'paid');
  assert.equal(Number((await db.query('SELECT balance FROM public.citizen_private WHERE citizen_id = $1', [A])).rows[0].balance), 62);
});
