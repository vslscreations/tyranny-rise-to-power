const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { Client } = require('pg');
const { default: EmbeddedPostgres } = require('embedded-postgres');
const h = require('./helpers/imap-walking-env.cjs');
const env = require('./helpers/imap-rewards-env.cjs');

const root = path.join(__dirname, '..');
const read = (file) => require('node:fs').readFileSync(path.join(root, file), 'utf8');
const PARALLEL = 12;

test('economic admin RPCs serialize duplicate and conflicting requests in PostgreSQL', async (t) => {
  const port = 56000 + Math.floor(Math.random() * 1000);
  const directory = path.join(os.tmpdir(), `imap-admin-pg-${process.pid}-${Date.now()}`);
  const server = new EmbeddedPostgres({ databaseDir: directory, user: 'postgres', password: 'postgres', port, persistent: false, onLog: () => {} });
  const clients = [];
  let admin;
  let started = false;
  t.after(async () => {
    await Promise.all(clients.map((client) => client.end().catch(() => {})));
    await admin?.end().catch(() => {});
    if (started) await server.stop();
  });

  await server.initialise();
  await server.start();
  started = true;
  const connect = async (service = false) => {
    const client = new Client({ host: 'localhost', port, user: 'postgres', password: 'postgres', database: 'postgres' });
    await client.connect();
    clients.push(client);
    if (service) await client.query('SET ROLE service_role');
    return client;
  };
  admin = await connect();
  for (const sql of env.rewardSchemaSql({ phase5c: true })) await admin.query(sql);
  await admin.query(read('supabase/migrations/20261201000014_imap_audited_restricted_category_activation.sql'));
  const operators = await Promise.all(Array.from({ length: PARALLEL }, () => connect(true)));
  const one = async (sql, params = []) => (await admin.query(sql, params)).rows[0];
  const categoryCall = (client, enabled, requestId) => client.query(
    'SELECT public.imap_admin_set_restricted_category($1,$2,$3,$4,$5) AS v',
    ['financial', enabled, 'postgres-test-operator', 'Concurrent category verification', requestId]);
  const payoutCall = (client, enabled, requestId) => client.query(
    'SELECT public.imap_admin_set_payouts($1,$2,$3,$4) AS v',
    [enabled, 'postgres-test-operator', 'Concurrent payout verification', requestId]);

  await t.test('identical concurrent category request IDs apply once and replay to every caller', async () => {
    const requestId = randomUUID();
    const results = await Promise.all(operators.map((client) => categoryCall(client, true, requestId)));
    const values = results.map((result) => result.rows[0].v);
    assert.equal(values.filter((value) => value.result === 'updated').length, 1);
    assert.equal(values.filter((value) => value.result === 'replayed').length, PARALLEL - 1);
    assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.imap_category_admin_audit WHERE request_id=$1', [requestId])).n), 1);
    assert.equal((await one("SELECT enabled FROM public.imap_encounter_categories WHERE key='financial'")).enabled, true);
  });

  await t.test('opposing concurrent category changes serialize into a valid audit history', async () => {
    const requestIds = Array.from({ length: PARALLEL }, () => randomUUID());
    const results = await Promise.all(operators.map((client, index) => categoryCall(client, index % 2 === 0, requestIds[index])));
    assert.equal(results.length, PARALLEL);
    const history = (await admin.query(
      'SELECT previous_enabled,enabled FROM public.imap_category_admin_audit WHERE request_id=ANY($1::uuid[]) ORDER BY id', [requestIds])).rows;
    assert.equal(history.length, PARALLEL);
    let enabled = true;
    for (const row of history) {
      assert.equal(row.previous_enabled, enabled);
      enabled = row.enabled;
    }
    assert.equal((await one("SELECT enabled FROM public.imap_encounter_categories WHERE key='financial'")).enabled, enabled);
  });

  await t.test('identical concurrent payout request IDs apply once and replay to every caller', async () => {
    const requestId = randomUUID();
    const results = await Promise.all(operators.map((client) => payoutCall(client, true, requestId)));
    const values = results.map((result) => result.rows[0].v);
    assert.equal(values.filter((value) => value.result === 'updated').length, 1);
    assert.equal(values.filter((value) => value.result === 'replayed').length, PARALLEL - 1);
    assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.imap_reward_admin_audit WHERE request_id=$1', [requestId])).n), 1);
  });

  await t.test('opposing concurrent payout changes serialize into a valid audit history', async () => {
    const requestIds = Array.from({ length: PARALLEL }, () => randomUUID());
    const results = await Promise.all(operators.map((client, index) => payoutCall(client, index % 2 === 0, requestIds[index])));
    assert.equal(results.length, PARALLEL);
    const history = (await admin.query(
      'SELECT previous_enabled,payouts_enabled FROM public.imap_reward_admin_audit WHERE request_id=ANY($1::uuid[]) ORDER BY id', [requestIds])).rows;
    assert.equal(history.length, PARALLEL);
    let enabled = true;
    for (const row of history) {
      assert.equal(row.previous_enabled, enabled);
      enabled = row.payouts_enabled;
    }
    assert.equal((await one('SELECT payouts_enabled FROM public.imap_reward_settings WHERE singleton')).payouts_enabled, enabled);
  });

  await t.test('concurrent general contribution after assignment cannot bypass MoneyTree cooldown', async () => {
    await admin.query(`INSERT INTO public.moneytree_discussions(
        discussion_type,title,prompt,created_by_citizen_id,is_active)
      VALUES ('question','Eligibility race question','A public question for a concurrency regression.', $1, true),
             ('open_chat','Eligibility race chat','An open chat for a concurrency regression.', $1, true)`, [h.IDS.B]);
    await admin.query("UPDATE public.imap_encounter_categories SET enabled=true,disabled_reason=NULL WHERE key='moneytree'");
    await admin.query('INSERT INTO public.test_rolls(value) VALUES (0),(0)');

    const asCitizen = async () => {
      const client = await connect();
      await client.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [h.IDS.UA]);
      await client.query('SET ROLE authenticated');
      return client;
    };
    const playerOne = await asCitizen();
    const playerTwo = await asCitizen();
    const walkState = (await playerOne.query('SELECT public.imap_get_walk_state() AS v')).rows[0].v;
    const walked = (await playerOne.query('SELECT public.imap_take_step($1,$2,$3::date) AS v',
      [randomUUID(), walkState.version, walkState.walk_day])).rows[0].v;
    assert.equal(walked.encounter?.category, 'moneytree');

    const race = await Promise.allSettled([
      playerOne.query('SELECT public.submit_imap_moneytree_encounter_contribution($1,$2,$3) AS v', [
        walked.encounter.id,
        `Encounter answer ${randomUUID()} meets the minimum by discussing public needs, transparent choices, fair participation, clear responsibilities, measurable outcomes, and community feedback over time.`,
        randomUUID(),
      ]),
      playerTwo.query('SELECT * FROM public.submit_moneytree_contribution($1,$2,NULL,$3,$4)', [
        (await admin.query("SELECT id FROM public.moneytree_discussions WHERE title='Eligibility race chat'")).rows[0].id,
        'open_discussion',
        `Concurrent open-chat response ${randomUUID()} explains public priorities, shared responsibility, transparent decisions, equal participation, practical alternatives, and review of measurable outcomes for the community.`,
        randomUUID(),
      ]),
    ]);
    await Promise.all([playerOne.end(), playerTwo.end()]);

    const resolved = race[0].status === 'fulfilled' && race[0].value.rows[0].v.result === 'resolved';
    const ordinaryAccepted = race[1].status === 'fulfilled';
    assert.notEqual(resolved, ordinaryAccepted, 'exactly one transaction may pass the shared cooldown');
    if (resolved) {
      assert.equal(race[1].status, 'rejected');
      assert.equal(race[1].reason.code, '23514');
      assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.moneytree_contributions WHERE imap_encounter_id=$1', [walked.encounter.id])).n), 1);
    } else {
      assert.equal(race[0].status, 'rejected');
      assert.equal(race[0].reason.code, '23514');
      assert.equal((await one('SELECT status FROM public.imap_encounters WHERE id=$1', [walked.encounter.id])).status, 'open');
      assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.moneytree_contributions WHERE imap_encounter_id=$1', [walked.encounter.id])).n), 0);
    }
    assert.equal(Number((await one("SELECT count(*)::int AS n FROM public.moneytree_contributions WHERE citizen_id=$1 AND created_at>=clock_timestamp()-interval '2 minutes'", [h.IDS.A])).n), 1);
  });
});