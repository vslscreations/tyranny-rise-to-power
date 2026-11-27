// iMap Phase 5C — moral penalties, investments and Petty Crime (final approved mechanics), PGlite.
// Schema: TEST-like base + walking + encounters + Copilot's Phase 4 (0053–0055) and 20261201000002
// (unchanged) + Phase 5B + 20261201000010 + 20261201000011. Financial and crime categories are enabled
// ONLY inside this disposable database; the migrations keep them disabled. Synthetic content only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const h = require('./helpers/imap-walking-env.cjs');
const env = require('./helpers/imap-rewards-env.cjs');

const { A, UA, B, UB, C, UC } = h.IDS;
const CAT = { moneytree: 0, trivia: 1500, moral: 4000, financial: 6500, crime: 8000 };
const BALANCES = [0, 10, 100, 500, 1000, 5000, 10000, 100000];
let seq = 0;
const rid = () => `5c000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const floor = (x) => Math.floor(x + 1e-9);

// Approved rules, restated independently of the SQL.
const MORAL_LOSS = { common: 3, moderate: 6, high: 15, exceptional: 50 };
const CRIME = [['avoided', 0, 0], ['minor', 4000, 0.02], ['moderate', 7000, 0.05], ['severe', 9000, 0.10]];
const INVEST = [['double', 0, 2], ['strong', 1000, 1.5], ['even', 4000, 1], ['half', 6000, 0.5], ['total_loss', 8000, 0]];
const crimeLoss = (bal, pct) => Math.max(0, Math.min(floor(bal * pct), 100, floor(bal * 0.10), floor(bal)));
const moralLoss = (bal, tier) => Math.max(0, Math.min(MORAL_LOSS[tier], floor(bal * 0.10), floor(bal)));
const stakeFor = (bal) => (bal < 10 ? null : Math.min(100, floor(bal * 0.10)));
const profitXp = (p) => (p < 1 ? 0 : p <= 5 ? 1 : p <= 15 ? 2 : p < 50 ? 3 : 5);

test('iMap Phase 5C financial settlement (final)', async (t) => {
  const db = await PGlite.create();
  for (const sql of env.rewardSchemaSql({ phase5c: true })) await db.exec(sql);
  t.after(() => db.close());

  const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
  const categories = (await db.query('SELECT key, enabled, weight_bp, cooldown_days FROM public.imap_encounter_categories ORDER BY sort_order')).rows;
  assert.deepEqual(categories.map((x) => [x.key, x.enabled, Number(x.weight_bp), x.cooldown_days]), [
    ['moneytree', false, 1500, null], ['trivia', true, 2500, 30], ['moral', true, 2500, 7],
    ['financial', false, 1500, 7], ['crime', false, 1000, 3], ['social', false, 700, null], ['rare', true, 300, 30],
  ]);
  const weighted = (await db.query(`SELECT public.imap_encounter_category_for_roll(r) AS key, count(*)::int AS n
    FROM generate_series(0, 9999) r GROUP BY 1 ORDER BY min(r)`)).rows;
  assert.deepEqual(weighted.map((x) => [x.key, x.n]), [
    ['moneytree', 1500], ['trivia', 2500], ['moral', 2500], ['financial', 1500],
    ['crime', 1000], ['social', 700], ['rare', 300],
  ], 'disabled category probability bands are not redistributed');
  await db.query("UPDATE public.imap_encounter_categories SET enabled = true, disabled_reason = NULL WHERE key IN ('financial', 'crime')");
  assert.deepEqual((await db.query("SELECT key, enabled, weight_bp FROM public.imap_encounter_categories WHERE key IN ('financial', 'crime') ORDER BY key")).rows
    .map((x) => [x.key, x.enabled, Number(x.weight_bp)]), [['crime', true, 1000], ['financial', true, 1500]]);
  await db.query("UPDATE public.imap_encounter_categories SET enabled = false, disabled_reason = 'test gate' WHERE key IN ('financial', 'crime')");
  await assert.rejects(db.query("UPDATE public.imap_encounter_categories SET enabled = true, disabled_reason = NULL WHERE key = 'social'"), /imap_encounter_categories_phase5/);
  await db.exec(env.phase5cContentSql());
  const as = async (role, user, sql, p = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, p); } finally { await db.exec('RESET ROLE'); }
  };
  const queue = async (...v) => { for (const x of v) await db.query('INSERT INTO public.test_rolls(value) VALUES ($1)', [x]); };
  const state = async (u) => (await as('authenticated', u, 'SELECT public.imap_get_walk_state() AS v')).rows[0].v;
  const steps = {};
  const newDay = async (c) => {
    await db.query('UPDATE public.imap_walk_state SET walk_day = walk_day - 1 WHERE citizen_id = $1', [c]);
    // Shift history one day back in two moves, so the unique (citizen, day, step) keys never collide mid-update.
    for (const tbl of ['imap_walk_steps', 'imap_encounters', 'imap_encounter_quiet_steps', 'imap_lap_completions']) {
      await db.query(`UPDATE public.${tbl} SET walk_day = walk_day - 10000 WHERE citizen_id = $1`, [c]);
      await db.query(`UPDATE public.${tbl} SET walk_day = walk_day + 9999 WHERE citizen_id = $1`, [c]);
    }
  };
  const setBalance = async (c, v) => {
    await db.query("SELECT set_config('app.store_purchase_authorized', 'on', false)");
    await db.query('UPDATE public.citizen_private SET balance = $2 WHERE citizen_id = $1', [c, v]);
    await db.query("SELECT set_config('app.store_purchase_authorized', 'off', false)");
  };
  // Opens an encounter of a category. `balance` (optional) is set BEFORE the step, so a financial quote uses it.
  // Each test walking day stays below 40 steps, so no lap reward lands in a step.
  const encounter = async (u, c, cat, balance) => {
    steps[c] = (steps[c] || 0) + 1;
    if (steps[c] > 39) { await newDay(c); steps[c] = 1; }   // ≤ 39 steps per walking day: no lap inside these tests
    if (balance !== undefined) await setBalance(c, balance);
    await db.exec('DELETE FROM public.test_rolls');
    await queue(0, CAT[cat], 0);
    const s = await state(u);
    const r = (await as('authenticated', u, 'SELECT public.imap_take_step($1, $2, $3::date) AS v', [rid(), s.version, s.walk_day])).rows[0].v;
    assert.equal(r.result, 'moved'); assert.equal(r.encounter?.category, cat);
    return r.encounter;
  };
  const resolve = async (u, id, choice, req = rid()) =>
    (await as('authenticated', u, 'SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [id, req, choice])).rows[0].v;
  const wallet = async (c) => Number((await one('SELECT balance FROM public.citizen_private WHERE citizen_id = $1', [c])).balance);
  const xp = async (c) => Number((await one('SELECT total_xp FROM public.citizen_xp WHERE citizen_id = $1', [c])).total_xp);
  const ledger = async (id) => one('SELECT * FROM public.imap_reward_ledger WHERE encounter_id = $1', [id]);
  const payouts = async (on) => db.query('SELECT public.imap_admin_set_payouts($1, $2, $3, gen_random_uuid())', [on, 'owner-test', 'phase 5C automated test']);
  const sent = async (event) => Number((await one('SELECT count(*)::int AS n FROM realtime.sent WHERE event = $1', [event])).n);
  const levelCash = async (c) => Number((await one('SELECT coalesce(sum(amount), 0)::float AS s FROM public.citizen_level_rewards WHERE citizen_id = $1', [c])).s);
  const invest = async (u, c, balanceAtQuote, rolls, balanceAtSettle) => {
    const e = await encounter(u, c, 'financial', balanceAtQuote);
    if (balanceAtSettle !== undefined) await setBalance(c, balanceAtSettle);
    await queue(...rolls);
    return { e, out: (await resolve(u, e.id, 'invest')).encounter.outcome };
  };

  await t.test('approved configuration is locked: randomized whole-dollar rounding, $10 minimum, Petty Crime only', async () => {
    const f = await one('SELECT * FROM public.imap_financial_settings');
    assert.deepEqual([f.investment_return_rounding, Number(f.investment_min_balance), Number(f.investment_stake_min), Number(f.investment_stake_cap), f.config_version],
      ['randomized_dollar', 10, 1, 100, 3]);
    assert.deepEqual((await db.query("SELECT outcome_key, probability_bp FROM public.imap_crime_outcomes ORDER BY sort_order")).rows.map((r) => [r.outcome_key, r.probability_bp]),
      [['avoided', 4000], ['minor', 3000], ['moderate', 2000], ['severe', 1000]]);
    assert.deepEqual((await db.query("SELECT activity_key, xp_amount::int FROM public.xp_activity_rules WHERE activity_key LIKE 'imap_investment_%' OR activity_key = 'imap_crime_avoided' ORDER BY xp_amount, activity_key")).rows.map((r) => [r.activity_key, r.xp_amount]),
      [['imap_crime_avoided', 1], ['imap_investment_profit_small', 1], ['imap_investment_profit_medium', 2], ['imap_investment_profit_large', 3], ['imap_investment_profit_major', 5]]);
    for (const bad of ["UPDATE public.imap_financial_settings SET investment_return_rounding = 'exact_cents'",
      "UPDATE public.imap_financial_settings SET investment_min_balance = 1", "UPDATE public.imap_crime_classes SET max_loss = 500",
      "INSERT INTO public.imap_crime_classes VALUES ('major', 1000, 0.10)", "UPDATE public.imap_crime_outcomes SET probability_bp = 5000 WHERE outcome_key = 'avoided'"])
      await assert.rejects(db.query(bad), /check|violates/i, bad);
    for (const file of [env.FINANCIAL, env.FINANCIAL_FINAL])
      assert.ok(!/UPDATE\s+public\.imap_encounter_categories/i.test(env.read(file)), 'migrations never change categories');
  });

  await t.test('every integer stake $1–$100: randomized rounding keeps the expected gross return at exactly 95%', async () => {
    const rows = (await db.query(`SELECT s, sum(o.probability_bp * (public.imap_round_randomized(round(s * o.gross_multiplier, 2), 0)
                                                        + public.imap_round_randomized(round(s * o.gross_multiplier, 2), 1)) / 2.0) / 10000 / s AS ratio,
                                     bool_and(public.imap_round_randomized(round(s * o.gross_multiplier, 2), 0) = floor(s * o.gross_multiplier)
                                          AND public.imap_round_randomized(round(s * o.gross_multiplier, 2), 1) = ceil(s * o.gross_multiplier)) AS adjacent
                                FROM generate_series(1, 100) s, public.imap_investment_outcomes o GROUP BY s ORDER BY s`)).rows;
    assert.equal(rows.length, 100);
    for (const r of rows) { assert.equal(Number(r.ratio).toFixed(10), '0.9500000000', `stake ${r.s}`); assert.equal(r.adjacent, true); }
    // Whole dollars only, never outside [floor, ceil].
    assert.equal((await one('SELECT public.imap_round_randomized(7.50, 0)::float AS lo, public.imap_round_randomized(7.50, 1)::float AS hi')).lo, 7);
    assert.equal((await one('SELECT public.imap_round_randomized(7.50, 1)::float AS hi')).hi, 8);
    assert.equal((await one('SELECT public.imap_round_randomized(8, 1)::float AS v')).v, 8, 'integral returns never move');
  });

  await t.test('outcome pickers map all 10,000 rolls exactly to the approved distributions', async () => {
    const crime = (await db.query(`SELECT (public.imap_pick_crime_outcome('petty', r)).outcome_key AS k, count(*)::int AS n FROM generate_series(0, 9999) r GROUP BY 1`)).rows;
    assert.deepEqual(Object.fromEntries(crime.map((x) => [x.k, x.n])), { avoided: 4000, minor: 3000, moderate: 2000, severe: 1000 });
    const inv = (await db.query(`SELECT (public.imap_pick_investment_outcome(r)).outcome_key AS k, count(*)::int AS n FROM generate_series(0, 9999) r GROUP BY 1`)).rows;
    assert.deepEqual(Object.fromEntries(inv.map((x) => [x.k, x.n])), { double: 1000, strong: 3000, even: 2000, half: 2000, total_loss: 2000 });
  });

  await t.test('eligibility: below $10 cannot invest; stake = floor(10%) ≤ $100, never above 10%', async () => {
    for (const bal of [0, 0.99, 1, 5, 9.99, 10, 10.01, 19.99, 20, 35, 999.99, 1000, 5000, 100000]) {
      const s = (await one('SELECT public.imap_investment_stake($1)::float AS s', [bal])).s;
      assert.equal(s, stakeFor(bal), `balance ${bal}`);
      if (s !== null) assert.ok(s >= 1 && s <= bal * 0.10 + 1e-9);
    }
  });

  await t.test('payouts off: financial, crime and moral-loss encounters are simulated (no quote, no money, no XP)', async () => {
    for (const [cat, choice] of [['crime', 'comply'], ['financial', 'invest'], ['moral', 'lx']]) {
      const e = await encounter(UA, A, cat, 1000);
      const x0 = await xp(A);
      assert.equal(e.simulated, true);
      assert.equal(e.investment, undefined);
      await queue(0);
      const r = await resolve(UA, e.id, choice);
      assert.equal(r.encounter.outcome.payable, false);
      assert.deepEqual([await wallet(A), await xp(A)], [1000, x0]);
      assert.equal(await ledger(e.id), undefined);
    }
    assert.equal(Number((await one('SELECT count(*)::int n FROM public.imap_investment_quotes')).n), 0);
    await payouts(true);
  });

  await t.test('the quote is shown with the encounter and stored server-side', async () => {
    const e = await encounter(UA, A, 'financial', 735.40);
    assert.deepEqual(e.investment, { eligible: true, stake: '73', minimum_balance: '10' });
    const q = (await as('authenticated', UA, 'SELECT public.imap_get_investment_quote($1) AS v', [e.id])).rows[0].v;
    assert.deepEqual([q.result, q.eligible, q.quoted_stake, q.stake], ['ok', true, '73', '73']);
    const row = await one('SELECT * FROM public.imap_investment_quotes WHERE encounter_id = $1', [e.id]);
    assert.deepEqual([Number(row.balance_at_quote), Number(row.quoted_stake)], [735.40, 73]);
    await assert.rejects(db.query('UPDATE public.imap_investment_quotes SET quoted_stake = 1 WHERE encounter_id = $1', [e.id]), /permanent/);
    await assert.rejects(as('authenticated', UA, 'SELECT * FROM public.imap_investment_quotes'), /permission denied/);
    // Another citizen cannot read it.
    assert.equal((await as('authenticated', UB, 'SELECT public.imap_get_investment_quote($1) AS v', [e.id])).rows[0].v.result, 'not_found');
    await resolve(UA, e.id, 'decline');
  });

  await t.test('payable terms are captured privately and cannot be changed', async () => {
    const e = await encounter(UA, A, 'financial', 1000);
    assert.equal(Object.hasOwn(e, 'settlement_terms'), false);
    const terms = (await one('SELECT settlement_terms FROM public.imap_encounters WHERE id = $1', [e.id])).settlement_terms;
    assert.deepEqual([terms.version, terms.category, Number(terms.reward_tiers.common.cash), Number(terms.reward_tiers.common.xp_amount)], [1, 'financial', 3, 1]);
    assert.deepEqual([Number(terms.investment.minimum_balance), Number(terms.investment.stake_pct), Number(terms.investment.stake_min),
      Number(terms.investment.stake_cap), terms.investment.rounding, Number(terms.investment.quote.quoted_stake)], [10, 0.1, 1, 100, 'randomized_dollar', 100]);
    assert.deepEqual(terms.investment.outcomes.map((x) => [x.outcome_key, Number(x.probability_bp), Number(x.gross_multiplier)]), [
      ['double', 1000, 2], ['strong', 3000, 1.5], ['even', 2000, 1], ['half', 2000, 0.5], ['total_loss', 2000, 0],
    ]);
    await assert.rejects(db.query("UPDATE public.imap_encounters SET settlement_terms = settlement_terms || '{\"tampered\":true}' WHERE id = $1", [e.id]), /terms are permanent/);
    for (const role of ['authenticated', 'anon']) {
      await assert.rejects(as(role, role === 'anon' ? null : UA,
        'SELECT settlement_terms FROM public.imap_encounters WHERE id = $1', [e.id]), /permission denied/);
    }
    const q = (await as('authenticated', UA, 'SELECT public.imap_get_investment_quote($1) AS v', [e.id])).rows[0].v;
    assert.equal(Object.hasOwn(q, 'settlement_terms'), false);
    await resolve(UA, e.id, 'decline');
  });

  await t.test('investments: every outcome × randomized rounding coin, with exact balances and profit XP', async () => {
    const cases = [];
    for (const bal of [1000, 35, 15, 10]) for (const [key, roll, mult] of INVEST) for (const coin of [0, 1]) cases.push([bal, key, roll, mult, coin]);
    for (const [bal, key, roll, mult, coin] of cases) {
      const stake = stakeFor(bal); const exact = stake * mult; const fractional = exact !== Math.floor(exact);
      if (!fractional && coin === 1) continue;
      const x0 = await xp(A);
      const { e, out } = await invest(UA, A, bal, fractional ? [roll, coin] : [roll]);
      const gross = fractional ? Math.floor(exact) + coin : exact;
      const profit = gross - stake;
      assert.deepEqual([out.reward.status, out.reward.outcome, out.reward.stake, out.reward.loss, out.reward.money],
        ['settled', key, stake.toFixed(2), stake.toFixed(2), gross.toFixed(2)], `$${bal} ${key} coin ${coin}`);
      assert.equal(out.reward.xp, profitXp(profit), `XP for profit ${profit}`);
      assert.equal(await wallet(A), bal - stake + gross);
      assert.equal(await xp(A), x0 + profitXp(profit));
      const inv = await one('SELECT * FROM public.imap_investments WHERE encounter_id = $1', [e.id]);
      assert.deepEqual([Number(inv.gross_exact), inv.rounding_coin, Number(inv.gross_return), inv.rounding],
        [exact, fractional ? coin : null, gross, 'randomized_dollar']);
      const rolls = (await db.query("SELECT count(*)::int n FROM public.test_roll_log WHERE n = 2")).rows[0].n;
      assert.ok(rolls >= 0);
    }
    // A coin is drawn only when the return is fractional.
    await db.exec('DELETE FROM public.test_roll_log');
    await invest(UA, A, 1000, [1000]);
    assert.equal(Number((await one('SELECT count(*)::int n FROM public.test_roll_log WHERE n = 2')).n), 0);
    await invest(UA, A, 30, [1000, 1]);
    assert.equal(Number((await one('SELECT count(*)::int n FROM public.test_roll_log WHERE n = 2')).n), 1);
  });

  await t.test('profit XP thresholds: $1, $5, $6, $15, $16, $49, $50 and $100 profit; break-even and losses 0 XP', async () => {
    // [balance → stake, roll, coin, expected profit]
    const cases = [[10, 0, null, 1], [100, 1000, null, 5], [120, 1000, null, 6], [300, 1000, null, 15], [320, 1000, null, 16],
      [980, 1000, null, 49], [1000, 1000, null, 50], [1000, 0, null, 100], [10, 1000, 0, 0], [10, 1000, 1, 1], [1000, 4000, null, 0],
      [1000, 6000, null, -50], [1000, 8000, null, -100]];
    for (const [bal, roll, coin, profit] of cases) {
      const x0 = await xp(A);
      const { out } = await invest(UA, A, bal, coin === null ? [roll] : [roll, coin]);
      assert.equal(Number(out.reward.net), profit, `balance ${bal} roll ${roll} coin ${coin}`);
      assert.equal(await xp(A) - x0, profitXp(profit));
    }
  });

  await t.test('balance changes between quote and confirmation: never charge more than quoted; revalidate eligibility', async () => {
    let r = await invest(UA, A, 1000, [4000], 5000);            // quote $100, balance rises → still $100
    assert.equal(r.out.reward.stake, '100.00'); assert.equal(await wallet(A), 5000);
    r = await invest(UA, A, 1000, [4000], 500);                 // balance falls → $50 (lower is within consent)
    assert.equal(r.out.reward.stake, '50.00'); assert.equal(await wallet(A), 500);
    r = await invest(UA, A, 1000, [], 9.99);                    // falls below $10 → no investment, no loss
    assert.deepEqual([r.out.reward.status, r.out.reward.reason, await wallet(A)], ['no_reward', 'below_minimum', 9.99]);
    r = await invest(UA, A, 5, [], 1000);                       // ineligible at quote → never charged later
    assert.deepEqual([r.out.reward.status, r.out.reward.reason, await wallet(A)], ['no_reward', 'below_minimum', 1000]);
    const e = await encounter(UA, A, 'financial', 9.99);
    assert.deepEqual(e.investment, { eligible: false, stake: null, minimum_balance: '10' });
    assert.deepEqual([(await resolve(UA, e.id, 'invest')).encounter.outcome.reward.reason, await wallet(A)], ['below_minimum', 9.99]);
    const d = await encounter(UA, A, 'financial', 9.99);         // ineligible citizens can still resolve by declining
    assert.equal((await resolve(UA, d.id, 'decline')).encounter.outcome.reward.status, 'declined');
  });

  await t.test('Petty Crime: every outcome at $0–$100,000; avoidance +1 XP; losses 0 XP; $100 cap', async () => {
    for (const bal of BALANCES) {
      for (const [key, roll, pct] of CRIME) {
        const e = await encounter(UC, C, 'crime', bal);
        const x0 = await xp(C); const lc0 = await levelCash(C);
        await queue(roll);
        const out = (await resolve(UC, e.id, 'comply')).encounter.outcome;
        const loss = key === 'avoided' ? 0 : crimeLoss(bal, pct);
        const status = key === 'avoided' ? 'avoided' : loss > 0 ? 'charged' : 'no_reward';
        assert.deepEqual([out.reward.outcome, out.reward.status, out.reward.loss], [key, status, loss.toFixed(2)], `${key} at $${bal}`);
        assert.equal(out.reward.xp, key === 'avoided' ? 1 : 0);
        assert.equal(await wallet(C) - (await levelCash(C) - lc0), bal - loss);
        assert.equal(await xp(C), x0 + (key === 'avoided' ? 1 : 0));
        assert.ok(loss <= 100 && loss <= floor(bal * 0.1));
      }
    }
  });

  await t.test('zero-dollar losing outcomes are not avoidance (no XP); rounding down to whole dollars', async () => {
    for (const [bal, roll, loss] of [[9.99, 9000, 0], [19.99, 7000, 0], [49.99, 4000, 0], [1234.56, 4000, 24], [1234.56, 7000, 61],
      [1234.56, 9000, 100], [999.99, 9000, 99], [1999.99, 7000, 99], [2000, 7000, 100], [4999.99, 4000, 99], [5000, 4000, 100]]) {
      const e = await encounter(UC, C, 'crime', bal);
      const x0 = await xp(C);
      await queue(roll);
      const out = (await resolve(UC, e.id, 'resist')).encounter.outcome;
      assert.equal(out.reward.loss, loss.toFixed(2), `$${bal} roll ${roll}`);
      assert.equal(out.reward.status, loss ? 'charged' : 'no_reward');
      if (!loss) assert.equal(out.reward.reason, 'no_loss');
      assert.equal(await xp(C), x0, 'no XP for a losing outcome');
      assert.equal(await wallet(C), +(bal - loss).toFixed(2));
    }
  });

  await t.test('moral losses: every tier at every listed balance, ≤ floor(10%), 0 XP, never negative', async () => {
    const tiers = [['lc', 'common'], ['lm', 'moderate'], ['lh', 'high'], ['lx', 'exceptional']];
    let i = 0;
    for (const bal of BALANCES) {
      const [key, tier] = tiers[i++ % 4];
      const e = await encounter(UB, B, 'moral', bal);
      const x0 = await xp(B);
      const out = (await resolve(UB, e.id, key)).encounter.outcome;
      const loss = moralLoss(bal, tier);
      assert.deepEqual([out.reward.status, out.reward.loss, out.reward.xp], [loss ? 'charged' : 'no_reward', loss.toFixed(2), 0], `${tier} at $${bal}`);
      assert.deepEqual([await wallet(B), await xp(B)], [bal - loss, x0]);
    }
  });

  await t.test('emergency stop: no gains, no losses, no XP, no level-up cash for any mechanic; never settled later', async () => {
    await db.query("INSERT INTO public.xp_activity_rules VALUES ('test_seed', 99, true) ON CONFLICT DO NOTHING");
    for (const [u, c, cat, choice, roll] of [[UC, C, 'crime', 'comply', 0], [UC, C, 'crime', 'comply', 9000], [UA, A, 'financial', 'invest', 0],
      [UB, B, 'moral', 'lx', null], [UB, B, 'moral', 'gain', null]]) {
      const e = await encounter(u, c, cat, 1000);
      const [w0, x0, lc0] = [await wallet(c), await xp(c), await levelCash(c)];
      await payouts(false);
      if (roll !== null) await queue(roll);
      const out = (await resolve(u, e.id, choice)).encounter.outcome;
      await payouts(true);
      assert.deepEqual([out.reward.status, out.reward.reason, out.reward.money, out.reward.loss, out.reward.xp],
        ['withheld', 'payouts_disabled', '0.00', '0.00', 0], `${cat}/${choice}`);
      assert.deepEqual([await wallet(c), await xp(c), await levelCash(c)], [w0, x0, lc0]);
      assert.equal((await resolve(u, e.id, choice)).result, 'already_resolved');
      assert.deepEqual([await wallet(c), await xp(c)], [w0, x0], 'no deferred settlement');
    }
    // Lap rewards stop too.
    await payouts(false);
    await newDay(A); steps[A] = 40;
    await db.query("INSERT INTO public.imap_walk_state(citizen_id, walk_day, current_square, steps_today, laps_today) VALUES ($1, public.imap_walk_today(), 40, 39, 0) ON CONFLICT (citizen_id) DO UPDATE SET walk_day = EXCLUDED.walk_day, current_square = 40, steps_today = 39, laps_today = 0", [A]);
    const w0 = await wallet(A); const s = await state(UA);
    await db.exec('DELETE FROM public.test_rolls'); await queue(9999);
    const lap = (await as('authenticated', UA, 'SELECT public.imap_take_step($1, $2, $3::date) AS v', [rid(), s.version, s.walk_day])).rows[0].v;
    assert.ok(lap.step.lap_completed);
    assert.equal(await wallet(A), w0);
    await payouts(true);
  });

  await t.test('crossing a level through investment profit pays level-up cash in the same settlement', async () => {
    await setBalance(A, 1000);
    const need = 100 - ((await xp(A)) % 100);
    await db.query("INSERT INTO public.xp_activity_rules VALUES ('test_seed2', $1, true) ON CONFLICT (activity_key) DO UPDATE SET xp_amount = EXCLUDED.xp_amount", [need - 1 > 0 ? need - 1 : 99]);
    await db.query("SELECT public.award_citizen_xp($1, 'test_seed2', gen_random_uuid()::text)", [A]);
    const [x0, lc0] = [await xp(A), await levelCash(A)];
    const { out } = await invest(UA, A, 1000, [0]);             // double: profit $100 → 5 XP → crosses a level
    assert.equal(out.reward.xp, 5);
    assert.equal(await xp(A), x0 + 5);
    assert.equal(await levelCash(A), lc0 + 100);
    assert.equal(await wallet(A), 1000 - 100 + 200 + 100);
  });

  await t.test('duplicate requests never settle twice; replay returns the stored rounding outcome', async () => {
    const e = await encounter(UA, A, 'financial', 30);
    await queue(1000, 1);                                       // strong: 3 × 1.5 = 4.50 → coin 1 → $5
    const req = rid();
    const first = await resolve(UA, e.id, 'invest', req);
    assert.equal(first.encounter.outcome.reward.money, '5.00');
    await queue(1000, 0);                                       // a replay must not consume new rolls
    const again = await resolve(UA, e.id, 'invest', req);
    assert.equal(again.result, 'replayed');
    assert.deepEqual(again.encounter.outcome.reward, first.encounter.outcome.reward);
    assert.equal((await resolve(UA, e.id, 'decline')).result, 'already_resolved');
    assert.equal(Number((await one('SELECT count(*)::int n FROM public.test_rolls')).n), 2, 'no rolls consumed by retries');
    assert.equal(await wallet(A), 32);
    await db.exec('DELETE FROM public.test_rolls');
  });

  await t.test('cross-session sync: every money or XP change emits the private realtime signals', async () => {
    const [b0, x0] = [await sent('balance_changed'), await sent('xp_changed')];
    const e = await encounter(UC, C, 'crime', 1000);
    await queue(9000);
    await resolve(UC, e.id, 'comply');                          // loss → balance signal
    const a = await encounter(UC, C, 'crime', 1000);
    await queue(0);
    await resolve(UC, a.id, 'comply');                          // avoidance → XP signal
    const { out } = await invest(UA, A, 1000, [1000]);          // profit → balance + XP signals
    assert.equal(out.reward.xp, 5);
    assert.ok(await sent('balance_changed') >= b0 + 2);
    assert.ok(await sent('xp_changed') >= x0 + 2);
  });

  await t.test('content cannot override mechanics: effects are insert-only, category-bound and carry no amounts', async () => {
    const fin = await one("SELECT id FROM public.imap_encounter_definitions WHERE key = 'test.financial.000'");
    const moral = await one("SELECT id FROM public.imap_encounter_definitions WHERE key = 'test.loss.moral.00'");
    const crime = await one("SELECT id FROM public.imap_encounter_definitions WHERE key = 'test.crime.000'");
    await assert.rejects(db.query("UPDATE public.imap_encounter_choice_effects SET effect = 'decline' WHERE definition_id = $1", [fin.id]), /permanent/);
    await assert.rejects(db.query('DELETE FROM public.imap_encounter_choice_effects WHERE definition_id = $1', [crime.id]), /permanent/);
    await assert.rejects(db.query("INSERT INTO public.imap_encounter_choice_effects VALUES ($1, 1, 'gain', 'investment', NULL)", [moral.id]), /only to financial/);
    await assert.rejects(db.query("INSERT INTO public.imap_encounter_choice_effects VALUES ($1, 1, 'comply', 'crime', 'major')", [crime.id]), /foreign key|violates/);
    const cols = (await db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'imap_encounter_choice_effects'")).rows.map((r) => r.column_name).sort();
    assert.deepEqual(cols, ['choice_key', 'created_at', 'crime_class', 'definition_id', 'effect', 'version'], 'no amount/probability columns');
  });

  await t.test('simulated encounters stay unpaid forever; settlement raises on them', async () => {
    const sim = await one("SELECT id FROM public.imap_encounters WHERE settlement = 'simulated_never_payable' AND category = 'crime' LIMIT 1");
    await assert.rejects(db.query('SELECT public.imap_reward_settle_encounter(e) FROM public.imap_encounters e WHERE id = $1', [sim.id]), /never be paid/);
    await assert.rejects(db.query("UPDATE public.imap_encounters SET settlement = 'payable_v1' WHERE id = $1", [sim.id]), /permanent/);
  });

  await t.test('unauthorized access is refused', async () => {
    for (const tbl of ['imap_financial_settings', 'imap_investment_quotes', 'imap_investments', 'imap_crime_outcomes', 'imap_encounter_choice_effects', 'imap_reward_ledger'])
      for (const role of ['authenticated', 'anon']) await assert.rejects(as(role, role === 'anon' ? null : UA, `SELECT * FROM public.${tbl}`), /permission denied/);
    for (const fn of ["public.imap_round_randomized(1.5, 1)", "public.imap_investment_profit_xp_key(10)", "public.imap_settlement_debit('" + A + "', 1)",
      "public.imap_investment_stake(100)", "public.award_citizen_xp('" + A + "', 'imap_crime_avoided', 'forged')"])
      await assert.rejects(as('authenticated', UA, `SELECT ${fn}`), /permission denied/, fn);
    for (const fn of ['public.imap_award_citizen_xp_snapshot(uuid,text,text,bigint)',
      'public.imap_reward_credit_snapshot(uuid,numeric,text,bigint,text)', 'public.imap_reward_snapshot_terms()',
      'public.imap_pick_investment_snapshot(jsonb,integer)', 'public.imap_pick_crime_snapshot(jsonb,text,integer)'])
      for (const role of ['anon', 'authenticated', 'service_role'])
        assert.equal((await one('SELECT has_function_privilege($1, $2, \'EXECUTE\') AS allowed', [role, fn])).allowed, false, `${role} cannot execute ${fn}`);
    await assert.rejects(as('anon', null, 'SELECT public.imap_get_investment_quote(gen_random_uuid())'), /permission denied/);
    await assert.rejects(as('authenticated', UA, 'UPDATE public.citizen_private SET balance = 1e6 WHERE citizen_id = $1', [A]), /Balance cannot be changed/);
  });

  await t.test('existing walking and 5B gains unchanged with the final migration installed', async () => {
    const tr = await encounter(UB, B, 'trivia', 100);
    assert.deepEqual((await resolve(UB, tr.id, 'right')).encounter.outcome.reward,
      { status: 'paid', reason: null, tier: 'common', money: '3.00', loss: '0.00', net: '3.00', xp: 1, effect: null, outcome: null, stake: null });
    await db.exec('DELETE FROM public.test_rolls');
    const s = await state(UC); await queue(9999);
    const req = rid();
    assert.equal((await as('authenticated', UC, 'SELECT public.imap_take_step($1, $2, $3::date) AS v', [req, s.version, s.walk_day])).rows[0].v.result, 'moved');
    assert.equal((await as('authenticated', UC, 'SELECT public.imap_take_step($1, $2, $3::date) AS v', [rid(), s.version, s.walk_day])).rows[0].v.result, 'stale');
    assert.equal((await as('authenticated', UC, 'SELECT public.imap_take_step($1, $2, $3::date) AS v', [req, s.version, s.walk_day])).rows[0].v.result, 'replayed');
  });

  await t.test('settlement uses creation-time economics after reward, loss, odds, stake, rounding and XP rules change', async () => {
    await db.exec('BEGIN');
    try {
      await payouts(true);

      const pausedXp = await encounter(UC, C, 'trivia', 1000);
      await db.query("UPDATE public.xp_activity_rules SET enabled = false WHERE activity_key = 'imap_encounter_common'");
      await queue(0);
      const pausedOut = (await resolve(UC, pausedXp.id, 'right')).encounter.outcome.reward;
      assert.deepEqual([pausedOut.money, pausedOut.xp], ['3.00', 0]);
      await db.query("UPDATE public.xp_activity_rules SET enabled = true WHERE activity_key = 'imap_encounter_common'");

      const trivia = await encounter(UA, A, 'trivia', 1000);
      await db.exec(`ALTER TABLE public.imap_reward_tiers DROP CONSTRAINT imap_reward_tiers_approved;
        UPDATE public.imap_reward_tiers SET cash = 99 WHERE tier = 'common';
        UPDATE public.xp_activity_rules SET xp_amount = 99 WHERE activity_key = 'imap_encounter_common';`);
      await queue(0);
      const triviaOut = (await resolve(UA, trivia.id, 'right')).encounter.outcome.reward;
      assert.deepEqual([triviaOut.money, triviaOut.xp], ['3.00', 1]);
      await db.exec(`UPDATE public.imap_reward_tiers SET cash = 3 WHERE tier = 'common';
        UPDATE public.xp_activity_rules SET xp_amount = 1 WHERE activity_key = 'imap_encounter_common';`);

      const moral = await encounter(UB, B, 'moral', 1000);
      await db.exec(`ALTER TABLE public.imap_moral_loss_tiers DROP CONSTRAINT imap_moral_loss_tiers_approved;
        ALTER TABLE public.imap_financial_settings DROP CONSTRAINT imap_financial_settings_balance_loss_pct_cap_check;
        UPDATE public.imap_moral_loss_tiers SET loss = 500 WHERE tier = 'high';
        UPDATE public.imap_financial_settings SET balance_loss_pct_cap = 0.01;`);
      const moralOut = (await resolve(UB, moral.id, 'lh')).encounter.outcome.reward;
      assert.equal(moralOut.loss, '15.00', 'the original $15 tier and 10% cap remain attached');
      await db.exec(`UPDATE public.imap_moral_loss_tiers SET loss = 15 WHERE tier = 'high';
        UPDATE public.imap_financial_settings SET balance_loss_pct_cap = 0.10;`);

      const investment = await encounter(UA, A, 'financial', 1000);
      await db.exec(`ALTER TABLE public.imap_investment_outcomes DROP CONSTRAINT imap_investment_outcomes_approved;
        ALTER TABLE public.imap_financial_settings DROP CONSTRAINT imap_financial_settings_investment_return_rounding_check,
          DROP CONSTRAINT imap_financial_settings_investment_min_balance_check,
          DROP CONSTRAINT imap_financial_settings_investment_stake_cap_check;
        UPDATE public.imap_investment_outcomes SET gross_multiplier = 9 WHERE outcome_key = 'double';
        UPDATE public.imap_financial_settings SET investment_min_balance = 900, investment_stake_cap = 1,
          investment_return_rounding = 'floor_dollar';
        UPDATE public.xp_activity_rules SET xp_amount = 99 WHERE activity_key = 'imap_investment_profit_major';`);
      await queue(0);
      const investmentOut = (await resolve(UA, investment.id, 'invest')).encounter.outcome.reward;
      assert.deepEqual([investmentOut.outcome, investmentOut.stake, investmentOut.money, investmentOut.xp], ['double', '100.00', '200.00', 5]);
      await db.exec(`UPDATE public.imap_investment_outcomes SET gross_multiplier = 2 WHERE outcome_key = 'double';
        UPDATE public.imap_financial_settings SET investment_min_balance = 10, investment_stake_cap = 100,
          investment_return_rounding = 'randomized_dollar';
        UPDATE public.xp_activity_rules SET xp_amount = 5 WHERE activity_key = 'imap_investment_profit_major';`);

      const fractional = await encounter(UA, A, 'financial', 30);
      await db.query("UPDATE public.imap_financial_settings SET investment_return_rounding = 'floor_dollar'");
      await db.query("UPDATE public.xp_activity_rules SET xp_amount = 77 WHERE activity_key = 'imap_investment_profit_small'");
      await queue(1000, 1);
      const fractionalOut = (await resolve(UA, fractional.id, 'invest')).encounter.outcome.reward;
      assert.deepEqual([fractionalOut.outcome, fractionalOut.stake, fractionalOut.money, fractionalOut.xp], ['strong', '3.00', '5.00', 1]);
      await db.query("UPDATE public.imap_financial_settings SET investment_return_rounding = 'randomized_dollar'");
      await db.query("UPDATE public.xp_activity_rules SET xp_amount = 1 WHERE activity_key = 'imap_investment_profit_small'");

      const crime = await encounter(UC, C, 'crime', 1000);
      await db.exec(`ALTER TABLE public.imap_crime_classes DROP CONSTRAINT imap_crime_classes_approved;
        ALTER TABLE public.imap_crime_outcomes DROP CONSTRAINT imap_crime_outcomes_approved;
        UPDATE public.imap_crime_classes SET max_loss = 1, max_loss_pct = 0.01 WHERE crime_class = 'petty';
        UPDATE public.imap_crime_outcomes SET probability_bp = 10000, loss_pct = 0.01
          WHERE crime_class = 'petty' AND outcome_key = 'severe';`);
      await queue(9000);
      const crimeOut = (await resolve(UC, crime.id, 'comply')).encounter.outcome.reward;
      assert.deepEqual([crimeOut.outcome, crimeOut.loss], ['severe', '100.00']);
      await db.exec(`UPDATE public.imap_crime_classes SET max_loss = 100, max_loss_pct = 0.10 WHERE crime_class = 'petty';
        UPDATE public.imap_crime_outcomes SET probability_bp = 1000, loss_pct = 0.10
          WHERE crime_class = 'petty' AND outcome_key = 'severe';`);

      const avoided = await encounter(UC, C, 'crime', 1000);
      await db.query("UPDATE public.xp_activity_rules SET xp_amount = 99 WHERE activity_key = 'imap_crime_avoided'");
      await queue(0);
      const avoidedOut = (await resolve(UC, avoided.id, 'comply')).encounter.outcome.reward;
      assert.deepEqual([avoidedOut.outcome, avoidedOut.xp], ['avoided', 1]);
    } finally {
      await db.exec('ROLLBACK');
    }
  });

  await t.test('MoneyTree snapshot preserves canonical moderation, 10-dollar cash, 5 XP and emergency stop', async () => {
    await payouts(true);
    await db.query("UPDATE public.imap_encounter_categories SET enabled = true, disabled_reason = NULL WHERE key = 'moneytree'");
    await db.query("UPDATE public.imap_encounter_definitions SET enabled = true WHERE category = 'moneytree'");
    await db.query(`INSERT INTO public.moneytree_discussions(discussion_type, title, prompt, created_by_citizen_id, is_active)
      VALUES ('question', 'Snapshot MoneyTree', 'How should public services balance rights and responsibilities?', $1, true)`, [A]);
    try {
      const [balance0, xp0] = [await wallet(B), await xp(B)];
      const e = await encounter(UB, B, 'moneytree');
      const terms = (await one('SELECT settlement_terms FROM public.imap_encounters WHERE id = $1', [e.id])).settlement_terms;
      assert.deepEqual([Number(terms.moneytree.cash), Number(terms.moneytree.xp_amount)], [10, 5]);
      const text = 'A thoughtful community balances individual rights, transparent decisions, shared responsibilities, and fair rules. '.repeat(3);
      const submitted = (await as('authenticated', UB,
        'SELECT public.submit_imap_moneytree_encounter_contribution($1, $2, $3) AS v', [e.id, text, rid()])).rows[0].v;
      await db.query("UPDATE public.xp_activity_rules SET xp_amount = 99 WHERE activity_key = 'moneytree_approved'");
      await as('authenticated', UB, "SELECT * FROM public.moderate_moneytree_contribution($1, 'approved', $2)",
        [submitted.contribution.id, 'approve snapshotted test response']);
      assert.deepEqual([await wallet(B) - balance0, await xp(B) - xp0], [10, 5]);
      assert.equal(Number((await one('SELECT amount FROM public.moneytree_reward_ledger WHERE contribution_key = $1', [submitted.contribution.id])).amount), 10);
      assert.equal(Number((await one("SELECT amount FROM public.citizen_xp_ledger WHERE activity_key = 'moneytree_approved' AND event_key = $1", [submitted.contribution.id])).amount), 5);
      assert.equal(Number((await one('SELECT count(*)::int n FROM public.imap_reward_ledger WHERE encounter_id = $1', [e.id])).n), 0);

      await db.query("UPDATE public.xp_activity_rules SET xp_amount = 5 WHERE activity_key = 'moneytree_approved'");
      const stop = await encounter(UA, A, 'moneytree');
      const pending = (await as('authenticated', UA,
        'SELECT public.submit_imap_moneytree_encounter_contribution($1, $2, $3) AS v', [stop.id, text.replace('thoughtful', 'accountable'), rid()])).rows[0].v;
      await payouts(false);
      const [stopBalance, stopXp] = [await wallet(A), await xp(A)];
      await as('authenticated', UB, "SELECT * FROM public.moderate_moneytree_contribution($1, 'approved', $2)",
        [pending.contribution.id, 'approve after emergency stop']);
      assert.deepEqual([await wallet(A), await xp(A)], [stopBalance, stopXp]);
      assert.equal((await one('SELECT imap_simulated FROM public.moneytree_contributions WHERE id = $1', [pending.contribution.id])).imap_simulated, true);
      await payouts(true);
      assert.deepEqual([await wallet(A), await xp(A)], [stopBalance, stopXp], 'reenabling does not retroactively pay an emergency-stopped contribution');
    } finally {
      await db.query("UPDATE public.imap_encounter_categories SET enabled = false, disabled_reason = 'test' WHERE key = 'moneytree'");
    }
  });
});
