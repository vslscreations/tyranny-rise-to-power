// iMap Phase 5C (final) — TRUE concurrency and RNG-distribution check on a real PostgreSQL server.
// Not part of `npm test`. To run:
//   npm install --no-save embedded-postgres@17.12.0-beta.19 pg
//   node tests/manual/imap-financial-concurrency.cjs
// Uses no Supabase project, credentials or network. Financial/crime categories are enabled
// only inside this disposable database.
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { randomUUID: rid } = require('node:crypto');
const { Client } = require('pg');
const h = require('../helpers/imap-walking-env.cjs');
const env = require('../helpers/imap-rewards-env.cjs');

const { A, UA, B, UB } = h.IDS;
const PORT = 57000 + Math.floor(Math.random() * 1000);
const CAT = { financial: 6500, crime: 8000 };
const PARALLEL = 12;

async function main() {
  const { default: EmbeddedPostgres } = require('embedded-postgres');
  const server = new EmbeddedPostgres({ databaseDir: path.join(os.tmpdir(), `imap-fin-pg-${process.pid}-${Date.now()}`),
    user: 'postgres', password: 'postgres', port: PORT, persistent: false, onLog: () => {} });
  await server.initialise(); await server.start();
  const conn = async (user) => {
    const c = new Client({ host: 'localhost', port: PORT, user: 'postgres', password: 'postgres', database: 'postgres' });
    await c.connect();
    if (user) { await c.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user]); await c.query('SET ROLE authenticated'); }
    return c;
  };
  const admin = await conn();
  const results = [];
  const check = async (name, fn) => {
    try { await fn(); results.push('PASS'); console.log('PASS', name); }
    catch (e) { results.push('FAIL'); console.log('FAIL', name, '\n ', e.stack); }
  };
  try {
    for (const sql of env.rewardSchemaSql({ phase5c: true })) await admin.query(sql);
    await admin.query(env.phase5cContentSql());
    // Test-only spending path (stands in for store/casino debits): locks the wallet, refuses overdraft.
    await admin.query(`CREATE FUNCTION public.test_spend(p_citizen uuid, p_amount numeric) RETURNS boolean
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
      DECLARE bal numeric;
      BEGIN
        SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = p_citizen FOR UPDATE;
        PERFORM pg_sleep(0.01);
        IF bal < p_amount THEN RETURN false; END IF;
        PERFORM set_config('app.store_purchase_authorized', 'on', true);
        UPDATE public.citizen_private SET balance = balance - p_amount WHERE citizen_id = p_citizen;
        PERFORM set_config('app.store_purchase_authorized', 'off', true);
        RETURN true;
      END $f$;`);
    await admin.query("SELECT public.imap_admin_set_payouts(true, 'owner-test', 'concurrency verification', gen_random_uuid())");

    const one = async (sql, p = []) => (await admin.query(sql, p)).rows[0];
    const wallet = async (c) => Number((await one('SELECT balance FROM public.citizen_private WHERE citizen_id = $1', [c])).balance);
    const setBalance = async (c, v) => {
      await admin.query("SELECT set_config('app.store_purchase_authorized', 'on', false)");
      await admin.query('UPDATE public.citizen_private SET balance = $2 WHERE citizen_id = $1', [c, v]);
      await admin.query("SELECT set_config('app.store_purchase_authorized', 'off', false)");
    };
    const queue = async (...v) => { for (const x of v) await admin.query('INSERT INTO public.test_rolls(value) VALUES ($1)', [x]); };
    const walker = { [A]: await conn(UA), [B]: await conn(UB) };
    const stepCount = { [A]: 0, [B]: 0 };
    const openEncounter = async (citizen, cat, balance) => {
      if (balance !== undefined) await setBalance(citizen, balance);   // before the step: financial quotes use it
      if (++stepCount[citizen] > 39) {
        stepCount[citizen] = 1;
        await admin.query('UPDATE public.imap_walk_state SET walk_day = walk_day - 1 WHERE citizen_id = $1', [citizen]);
        for (const t of ['imap_walk_steps', 'imap_encounters', 'imap_encounter_quiet_steps', 'imap_lap_completions']) {
          await admin.query(`UPDATE public.${t} SET walk_day = walk_day - 10000 WHERE citizen_id = $1`, [citizen]);
          await admin.query(`UPDATE public.${t} SET walk_day = walk_day + 9999 WHERE citizen_id = $1`, [citizen]);
        }
      }
      await admin.query('DELETE FROM public.test_rolls');
      await queue(0, CAT[cat], 0);
      const c = walker[citizen];
      const s = (await c.query('SELECT public.imap_get_walk_state() AS v')).rows[0].v;
      const r = (await c.query('SELECT public.imap_take_step($1, $2, $3::date) AS v', [rid(), s.version, s.walk_day])).rows[0].v;
      assert.equal(r.encounter?.category, cat);
      return r.encounter;
    };
    const clients = await Promise.all(Array.from({ length: PARALLEL }, () => conn(UA)));
    const settle = (ps) => Promise.allSettled(ps);

    await check('crime settlement racing a large purchase: serialized, never negative, loss uses the balance at settlement', async () => {
      for (let round = 0; round < 8; round++) {
        const e = await openEncounter(A, 'crime', 1000);
        await queue(9000);                                         // severe: 10%, capped at $100
        const svc = await conn();
        const [res, spend] = await settle([
          clients[round].query('SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [e.id, rid(), 'comply']),
          svc.query('SELECT public.test_spend($1, 950) AS ok', [A])]);
        await svc.end();
        assert.equal(res.status, 'fulfilled', res.reason?.message); assert.equal(spend.status, 'fulfilled', spend.reason?.message);
        const loss = Number(res.value.rows[0].v.encounter.outcome.reward.loss);
        const spent = spend.value.rows[0].ok;
        const final = await wallet(A);
        assert.ok(final >= 0);
        if (spent) assert.deepEqual([loss, final], [5, 45]);       // purchase first: 10% of $50
        else assert.deepEqual([loss, final], [100, 900]);          // crime first: purchase refused
      }
    });

    await check('investment settlement racing a purchase: stake re-validated at settlement, never above the quote, never negative', async () => {
      for (let round = 0; round < 6; round++) {
        const e = await openEncounter(A, 'financial', 1000);    // quote: $100
        await queue(4000);                                       // even: ×1.00
        const svc = await conn();
        const [res, spend] = await settle([
          clients[round].query('SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [e.id, rid(), 'invest']),
          svc.query('SELECT public.test_spend($1, 950) AS ok', [A])]);
        await svc.end();
        assert.equal(res.status, 'fulfilled', res.reason?.message);
        const stake = Number(res.value.rows[0].v.encounter.outcome.reward.stake);
        assert.ok(stake === 100 || stake === 5, `stake ${stake}`);   // before the purchase: $100; after: 10% of $50
        assert.equal(spend.value.rows[0].ok, true);
        assert.equal(await wallet(A), 50);
      }
    });

    await check(`${PARALLEL} parallel investment acceptances (different request ids): one settlement`, async () => {
      const e = await openEncounter(A, 'financial', 1000);      // quote: $100
      await queue(1000);                                         // strong: ×1.50
      const out = await settle(clients.map((c) => c.query('SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [e.id, rid(), 'invest'])));
      const r = out.map((o) => (o.status === 'fulfilled' ? o.value.rows[0].v.result : o.reason.message));
      assert.equal(r.filter((x) => x === 'resolved').length, 1, JSON.stringify(r));
      assert.equal(r.filter((x) => x === 'already_resolved').length, PARALLEL - 1);
      assert.equal(await wallet(A), 1050);
      assert.equal(Number((await one('SELECT count(*)::int n FROM public.imap_investments WHERE encounter_id = $1', [e.id])).n), 1);
    });

    await check('investment settlement racing live configuration changes: creation-time multiplier and XP remain authoritative', async () => {
      const e = await openEncounter(A, 'financial', 1000);      // quote: $100; saved double multiplier is 2×
      await queue(0);                                            // double
      await admin.query('ALTER TABLE public.imap_investment_outcomes DROP CONSTRAINT imap_investment_outcomes_approved');
      try {
        await admin.query("UPDATE public.imap_investment_outcomes SET gross_multiplier = 9 WHERE outcome_key = 'double'");
        const [res, changed] = await Promise.allSettled([
          clients[0].query('SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [e.id, rid(), 'invest']),
          admin.query("UPDATE public.imap_investment_outcomes SET gross_multiplier = 8 WHERE outcome_key = 'double'")]);
        assert.equal(res.status, 'fulfilled', res.reason?.message);
        assert.equal(changed.status, 'fulfilled', changed.reason?.message);
        const reward = res.value.rows[0].v.encounter.outcome.reward;
        assert.deepEqual([reward.outcome, reward.stake, reward.money, reward.xp], ['double', '100.00', '200.00', 5]);
        assert.equal(await wallet(A), 1100);
        assert.equal(Number((await one('SELECT gross_return FROM public.imap_investments WHERE encounter_id = $1', [e.id])).gross_return), 200);
      } finally {
        await admin.query("UPDATE public.imap_investment_outcomes SET gross_multiplier = 2 WHERE outcome_key = 'double'");
        await admin.query(`ALTER TABLE public.imap_investment_outcomes ADD CONSTRAINT imap_investment_outcomes_approved CHECK ((outcome_key, sort_order, probability_bp, gross_multiplier) IN (
          ('double', 1, 1000, 2.00), ('strong', 2, 3000, 1.50), ('even', 3, 2000, 1.00),
          ('half', 4, 2000, 0.50), ('total_loss', 5, 2000, 0.00)))`);
      }
    });

    await check(`${PARALLEL} parallel retries of the SAME crime request: one loss, identical outcomes`, async () => {
      const e = await openEncounter(A, 'crime', 500);
      await queue(7000);                                         // moderate: 5% → $25
      const req = rid();
      const out = await settle(clients.map((c) => c.query('SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [e.id, req, 'resist'])));
      const vals = out.map((o) => o.value.rows[0].v);
      assert.equal(vals.filter((v) => v.result === 'resolved').length, 1);
      for (const v of vals) assert.equal(v.encounter.outcome.reward.loss, '25.00');
      assert.equal(await wallet(A), 475);
    });

    await check('emergency stop racing crime and investment settlement: settled or withheld, never partial', async () => {
      for (let round = 0; round < 6; round++) {
        const cat = round % 2 ? 'financial' : 'crime';
        const e = await openEncounter(B, cat, 1000);
        await queue(round % 2 ? 8000 : 9000);                    // total loss / severe crime
        const svc = await conn(); const cB = await conn(UB);
        const [res] = await settle([
          cB.query('SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [e.id, rid(), cat === 'crime' ? 'comply' : 'invest']),
          svc.query("SELECT public.imap_admin_set_payouts(false, 'owner-test', 'emergency stop race', gen_random_uuid())")]);
        await Promise.all([svc.end(), cB.end()]);
        assert.equal(res.status, 'fulfilled', res.reason?.message);
        const rw = res.value.rows[0].v.encounter.outcome.reward;
        const final = await wallet(B);
        if (rw.status === 'withheld') assert.equal(final, 1000);
        else assert.equal(final, 1000 - 100, JSON.stringify(rw));  // both severe crime and total-loss investment cost $100
        await admin.query("SELECT public.imap_admin_set_payouts(true, 'owner-test', 'resume after race', gen_random_uuid())");
      }
    });

    await check('real CSPRNG: rounding coin is fair and full investment settlement math returns 95% (200,000 draws)', async () => {
      const coin = (await admin.query('SELECT public.imap_encounter_roll_real(2) v, count(*)::int n FROM generate_series(1, 100000) GROUP BY 1')).rows;
      const c = coin.reduce((s, r) => s + (r.n - 50000) ** 2 / 50000, 0);
      const sim = await one(`WITH d AS (
          SELECT 1 + public.imap_encounter_roll_real(100) AS stake, public.imap_pick_investment_outcome(public.imap_encounter_roll_real(10000)) AS o
            FROM generate_series(1, 200000))
        SELECT avg(public.imap_round_randomized(round(stake * (o).gross_multiplier, 2), public.imap_encounter_roll_real(2)) / stake)::float AS ratio,
               bool_and(public.imap_round_randomized(round(stake * (o).gross_multiplier, 2), public.imap_encounter_roll_real(2)) = trunc(stake * (o).gross_multiplier + 0.5)
                        OR public.imap_round_randomized(round(stake * (o).gross_multiplier, 2), 0) = floor(stake * (o).gross_multiplier)) AS whole
          FROM d`);
      console.log('   coin', JSON.stringify(coin), 'chi2', c.toFixed(2), '| mean gross/stake', sim.ratio.toFixed(4));
      assert.ok(c < 10.83, `coin chi-square ${c} (df=1, p=0.001)`);
      assert.ok(Math.abs(sim.ratio - 0.95) < 0.006, `mean ${sim.ratio}`);
    });

    await check('real CSPRNG + pickers reproduce the approved distributions (100,000 draws each, chi-square)', async () => {
      const crime = (await admin.query(`SELECT (public.imap_pick_crime_outcome('petty', public.imap_encounter_roll_real(10000))).outcome_key k, count(*)::int n
        FROM generate_series(1, 100000) GROUP BY 1`)).rows;
      const inv = (await admin.query(`SELECT (public.imap_pick_investment_outcome(public.imap_encounter_roll_real(10000))).outcome_key k, count(*)::int n
        FROM generate_series(1, 100000) GROUP BY 1`)).rows;
      const chi = (rows, exp) => rows.reduce((s, r) => s + (r.n - exp[r.k]) ** 2 / exp[r.k], 0);
      const c = chi(crime, { avoided: 40000, minor: 30000, moderate: 20000, severe: 10000 });
      const i = chi(inv, { double: 10000, strong: 30000, even: 20000, half: 20000, total_loss: 20000 });
      console.log('   crime', JSON.stringify(crime), 'chi2', c.toFixed(2), '| investment', JSON.stringify(inv), 'chi2', i.toFixed(2));
      assert.ok(c < 16.27, `crime chi-square ${c} (df=3, p=0.001)`);
      assert.ok(i < 18.47, `investment chi-square ${i} (df=4, p=0.001)`);
    });

    await check('ledger reconciles: no duplicate settlements, no negative balances, no XP on losses, break-even or negative investments', async () => {
      assert.equal((await one(`SELECT count(*)::int n FROM (SELECT encounter_id FROM public.imap_reward_ledger WHERE kind = 'encounter' GROUP BY 1 HAVING count(*) > 1) d`)).n, 0);
      assert.equal((await one('SELECT count(*)::int n FROM public.citizen_private WHERE balance < 0')).n, 0);
      assert.equal((await one("SELECT coalesce(sum(xp), 0)::int n FROM public.imap_reward_ledger WHERE status = 'charged' OR (status = 'settled' AND cash <= debit)")).n, 0);
      assert.equal((await one("SELECT count(*)::int n FROM public.imap_investments WHERE gross_return <> trunc(gross_return)")).n, 0, 'whole dollars only');
      assert.equal((await one("SELECT count(*)::int n FROM public.imap_investments WHERE status = 'open'")).n, 0);
    });
    await Promise.all([...clients, ...Object.values(walker)].map((c) => c.end()));
  } finally {
    await admin.end().catch(() => {});
    await server.stop();
  }
  const failed = results.filter((r) => r === 'FAIL').length;
  console.log(`\n${results.length - failed}/${results.length} Phase 5C concurrency checks passed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
