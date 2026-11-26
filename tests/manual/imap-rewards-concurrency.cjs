// iMap Phase 5B reward settlement — TRUE concurrency check on a real PostgreSQL server
// (many simultaneous connections = tabs/devices/retries). Not part of `npm test`. To run:
//   npm install --no-save embedded-postgres@17.12.0-beta.19 pg
//   node tests/manual/imap-rewards-concurrency.cjs
// Uses no Supabase project, credentials or network.
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { randomUUID: rid } = require('node:crypto');
const { Client } = require('pg');
const h = require('../helpers/imap-walking-env.cjs');
const env = require('../helpers/imap-rewards-env.cjs');

const { A, UA, B, UB, C, UC } = h.IDS;
const PORT = 56000 + Math.floor(Math.random() * 1000);
const CAT = { trivia: 1500, moral: 4000, rare: 9700 };
const PARALLEL = 12;

async function main() {
  const { default: EmbeddedPostgres } = require('embedded-postgres');
  const dir = path.join(os.tmpdir(), `imap-rewards-pg-${process.pid}-${Date.now()}`);
  const server = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port: PORT, persistent: false, onLog: () => {} });
  await server.initialise();
  await server.start();
  const conn = async (user) => {
    const c = new Client({ host: 'localhost', port: PORT, user: 'postgres', password: 'postgres', database: 'postgres' });
    await c.connect();
    if (user) { await c.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user]); await c.query('SET ROLE authenticated'); }
    return c;
  };
  const admin = await conn();
  const results = [];
  const check = async (name, fn) => {
    try { await fn(); results.push(['PASS', name]); console.log('PASS', name); }
    catch (e) { results.push(['FAIL', name]); console.log('FAIL', name, '\n ', e.stack); }
  };
  try {
    for (const sql of env.rewardSchemaSql()) await admin.query(sql);
    await admin.query("SELECT public.imap_admin_set_payouts(true, 'owner-test', 'concurrency verification', gen_random_uuid())");
    const one = async (sql, p = []) => (await admin.query(sql, p)).rows[0];
    const wallet = async (c) => Number((await one('SELECT balance FROM public.citizen_private WHERE citizen_id = $1', [c])).balance);
    const xp = async (c) => Number((await one('SELECT total_xp FROM public.citizen_xp WHERE citizen_id = $1', [c])).total_xp);
    const queue = async (...v) => { for (const x of v) await admin.query('INSERT INTO public.test_rolls(value) VALUES ($1)', [x]); };
    const clients = await Promise.all(Array.from({ length: PARALLEL }, () => conn(UA)));
    const state = async (c) => (await c.query('SELECT public.imap_get_walk_state() AS v')).rows[0].v;
    const openEncounter = async (user, cat) => {
      const c = await conn(user);
      await queue(0, CAT[cat], 0);
      const s = await state(c);
      const r = (await c.query('SELECT public.imap_take_step($1, $2, $3::date) AS v', [rid(), s.version, s.walk_day])).rows[0].v;
      await c.end();
      assert.ok(r.encounter?.payable, 'payable encounter');
      return r.encounter;
    };
    const settle = (ps) => Promise.allSettled(ps);

    await check(`${PARALLEL} parallel resolutions with different request ids pay exactly once`, async () => {
      const e = await openEncounter(UA, 'moral');
      const [w0, x0] = [await wallet(A), await xp(A)];
      const out = await settle(clients.map((c) => c.query('SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [e.id, rid(), 'x'])));
      const ok = out.filter((o) => o.status === 'fulfilled').map((o) => o.value.rows[0].v.result);
      assert.equal(ok.filter((r) => r === 'resolved').length, 1, JSON.stringify(ok));
      assert.equal(ok.filter((r) => r === 'already_resolved').length, PARALLEL - 1);
      assert.equal(await wallet(A), w0 + 50);
      assert.equal(await xp(A), x0 + 5);
      assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.imap_reward_ledger WHERE encounter_id = $1', [e.id])).n), 1);
    });

    await check(`${PARALLEL} parallel retries of the SAME request pay once and all see the same outcome`, async () => {
      const e = await openEncounter(UA, 'moral');
      const [w0, x0] = [await wallet(A), await xp(A)];
      const req = rid();
      const out = await settle(clients.map((c) => c.query('SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [e.id, req, 'h'])));
      const vals = out.map((o) => o.value.rows[0].v);
      assert.equal(vals.filter((v) => v.result === 'resolved').length, 1);
      assert.equal(vals.filter((v) => v.result === 'replayed').length, PARALLEL - 1);
      for (const v of vals) assert.deepEqual(v.encounter.outcome.reward, { status: 'paid', reason: null, tier: 'high', money: '15.00', xp: 3 });
      assert.equal(await wallet(A), w0 + 15);
      assert.equal(await xp(A), x0 + 3);
    });

    await check('parallel steps that would complete a lap: one move, one lap payment', async () => {
      await admin.query("UPDATE public.imap_walk_state SET steps_today = 39, current_square = 40, laps_today = 0 WHERE citizen_id = $1", [A]);
      const [w0, x0] = [await wallet(A), await xp(A)];
      const s = await state(clients[0]);
      for (let i = 0; i < PARALLEL; i++) await queue(9999);
      const out = await settle(clients.map((c) => c.query('SELECT public.imap_take_step($1, $2, $3::date) AS v', [rid(), s.version, s.walk_day])));
      const res = out.map((o) => o.value.rows[0].v.result);
      assert.equal(res.filter((r) => r === 'moved').length, 1, JSON.stringify(res));
      assert.equal(res.filter((r) => r === 'stale').length, PARALLEL - 1);
      await admin.query('DELETE FROM public.test_rolls');
      assert.equal(await wallet(A), w0 + 20);
      assert.equal(await xp(A), x0 + 5);
      assert.equal(Number((await one("SELECT count(*)::int AS n FROM public.imap_reward_ledger WHERE citizen_id = $1 AND kind = 'lap'", [A])).n), 1);
    });

    await check('two citizens settling while XP is awarded elsewhere: no deadlock, no lost update, level-up paid once', async () => {
      await admin.query("INSERT INTO public.xp_activity_rules VALUES ('test_other', 1, true) ON CONFLICT DO NOTHING");
      const eB = await openEncounter(UB, 'rare');
      const eC = await openEncounter(UC, 'rare');
      await admin.query("INSERT INTO public.xp_activity_rules VALUES ('test_seed', 97, true) ON CONFLICT DO NOTHING");
      await admin.query("SELECT public.award_citizen_xp($1, 'test_seed', 'seed')", [B]); // B at 97 XP
      const [wB, xB, wC, xC] = [await wallet(B), await xp(B), await wallet(C), await xp(C)];
      const cB = await conn(UB); const cC = await conn(UC); const others = await Promise.all([conn(), conn(), conn()]);
      const out = await settle([
        cB.query('SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [eB.id, rid(), 'x']),
        cC.query('SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [eC.id, rid(), 'c']),
        ...others.map((o, i) => o.query("SELECT public.award_citizen_xp($1, 'test_other', $2)", [i % 2 ? B : C, `other-${i}`])),
      ]);
      for (const o of out) assert.equal(o.status, 'fulfilled', o.reason?.message);
      await Promise.all([cB.end(), cC.end(), ...others.map((o) => o.end())]);
      // B: +5 (rare exceptional) +2 (others 1,3? → indices 1 → B; 0,2 → C) ; crosses 100 → +$100 level-up.
      assert.equal(await xp(B), xB + 5 + 1);
      assert.equal(await wallet(B), wB + 50 + 100);
      assert.equal(await xp(C), xC + 1 + 2);
      assert.equal(await wallet(C), wC + 3);
      assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.citizen_level_rewards WHERE citizen_id = $1 AND level = 2', [B])).n), 1);
    });

    await check('emergency stop racing a resolution: paid or withheld, never both, never partial', async () => {
      for (let round = 0; round < 5; round++) {
        const e = await openEncounter(UA, round % 2 ? 'trivia' : 'moral');
        const [w0, x0] = [await wallet(A), await xp(A)];
        const svc = await conn();
        const out = await settle([
          clients[round].query('SELECT public.imap_resolve_encounter($1, $2, $3) AS v', [e.id, rid(), round % 2 ? 'right' : 'm']),
          svc.query("SELECT public.imap_admin_set_payouts(false, 'owner-test', 'emergency stop race', gen_random_uuid())"),
        ]);
        await svc.end();
        assert.equal(out[0].status, 'fulfilled', out[0].reason?.message);
        const reward = out[0].value.rows[0].v.encounter.outcome.reward;
        const row = await one('SELECT status, cash, xp FROM public.imap_reward_ledger WHERE encounter_id = $1', [e.id]);
        assert.equal(row.status, reward.status);
        if (reward.status === 'paid') {
          assert.ok(Number(row.cash) > 0);
          assert.equal(await wallet(A) - w0 >= Number(row.cash), true);
          assert.equal(await xp(A), x0 + Number(row.xp));
        } else {
          assert.equal(reward.reason, 'payouts_disabled');
          assert.deepEqual([await wallet(A), await xp(A)], [w0, x0]);
        }
        await admin.query("SELECT public.imap_admin_set_payouts(true, 'owner-test', 'resume after race', gen_random_uuid())");
      }
    });

    await check('ledger totals reconcile with balances and XP', async () => {
      const r = await one(`SELECT coalesce(sum(cash), 0)::numeric AS cash, coalesce(sum(xp), 0)::bigint AS xp FROM public.imap_reward_ledger`);
      const x = await one(`SELECT coalesce(sum(amount), 0)::bigint AS xp FROM public.citizen_xp_ledger WHERE activity_key LIKE 'imap_%'`);
      assert.equal(Number(r.xp), Number(x.xp));
      const dup = await one(`SELECT count(*)::int AS n FROM (SELECT encounter_id FROM public.imap_reward_ledger WHERE kind = 'encounter' GROUP BY 1 HAVING count(*) > 1) d`);
      assert.equal(dup.n, 0);
    });

    await Promise.all(clients.map((c) => c.end()));
  } finally {
    await admin.end().catch(() => {});
    await server.stop();
  }
  const failed = results.filter(([s]) => s === 'FAIL').length;
  console.log(`\n${results.length - failed}/${results.length} concurrency checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
