const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const sql = (name) => fs.readFileSync(path.join(__dirname, '../supabase/migrations', name), 'utf8');
const migration = sql('20261203000014_owner_bulk_balance_adjustments.sql');
const OWNER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER_USER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

async function setup(t, citizens = 2) {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`CREATE SCHEMA auth; CREATE SCHEMA realtime;
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE FUNCTION realtime.send(jsonb,text,text,boolean) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE TABLE citizens(id uuid primary key,auth_user_id uuid,public_name text);
    CREATE TABLE citizen_private(citizen_id uuid primary key references citizens(id),balance numeric(12,2) not null);
    CREATE TABLE moneytree_owners(citizen_id uuid primary key);
    CREATE TABLE owner_balance_adjustments(id uuid primary key default gen_random_uuid(),owner_citizen_id uuid,target_citizen_id uuid,
      amount numeric(12,2) CHECK(amount<>0),reason text,idempotency_key text,balance_before numeric(12,2),balance_after numeric(12,2));`);
  await db.exec(migration);
  await db.query(`INSERT INTO citizens VALUES ($1,$2,'Owner')`, [OWNER_ID, OWNER_USER]);
  await db.query(`INSERT INTO citizen_private VALUES ($1,100)`, [OWNER_ID]);
  await db.query(`INSERT INTO moneytree_owners VALUES ($1)`, [OWNER_ID]);
  await db.query(`INSERT INTO citizens(id,public_name) SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Citizen '||n FROM generate_series(1,$1) n`, [citizens]);
  await db.exec(`INSERT INTO citizen_private SELECT id,50 FROM citizens WHERE id <> '${OWNER_ID}'`);
  await db.exec(`SET request.jwt.claim.sub='${OWNER_USER}'`);
  return db;
}

test('bulk adjustment applies atomically to 1,000 citizens, links ledger entries, and is exactly once', async (t) => {
  const db = await setup(t, 1000);
  const preview = await db.query(`SELECT owner_bulk_balance_preview('all',NULL,'add',10,false) AS result`);
  assert.equal(preview.rows[0].result.affected, 1000);
  assert.equal(Number(preview.rows[0].result.total_before), 50000);
  const args = ['all', null, 'add', 10, false, 'Beta launch grant', 'bulk-request-0001'];
  const first = await db.query(`SELECT owner_bulk_balance_apply($1,$2,$3,$4,$5,$6,$7) AS result`, args);
  assert.equal(first.rows[0].result.affected_count, 1000);
  assert.equal(Number(first.rows[0].result.total_after), 60000);
  const linked = await db.query('SELECT count(*)::int AS n FROM owner_bulk_balance_adjustment_items WHERE reference=$1', [first.rows[0].result.reference]);
  assert.equal(linked.rows[0].n, 1000);
  const duplicate = await db.query(`SELECT owner_bulk_balance_apply($1,$2,$3,$4,$5,$6,$7) AS result`, args);
  assert.equal(duplicate.rows[0].result.reference, first.rows[0].result.reference);
  const balances = await db.query(`SELECT min(balance) AS low,min(balance) FILTER (WHERE citizen_id='${OWNER_ID}') AS owner FROM citizen_private`);
  assert.equal(Number(balances.rows[0].low), 60);
  assert.equal(Number(balances.rows[0].owner), 100);
});

test('individual deduct and set operations preserve owner exclusion and audit inspection', async (t) => {
  const db = await setup(t, 1);
  const target = (await db.query(`SELECT id FROM citizens WHERE id <> '${OWNER_ID}'`)).rows[0].id;
  const individualPreview = await db.query(`SELECT owner_bulk_balance_preview('citizen',$1,'deduct',5,false) AS result`, [target]);
  assert.equal(individualPreview.rows[0].result.affected, 1);
  const individual = await db.query(`SELECT owner_bulk_balance_apply('citizen',$1,'deduct',5,false,'Correction approved','individual-0001') AS result`, [target]);
  assert.equal(Number(individual.rows[0].result.total_after), 45);
  const set = await db.query(`SELECT owner_bulk_balance_apply('citizen',$1,'set',25,false,'Reset test account','individual-0002') AS result`, [target]);
  assert.equal(Number(set.rows[0].result.total_after), 25);
  const detail = await db.query('SELECT owner_bulk_balance_inspect($1) AS result', [set.rows[0].result.reference]);
  assert.equal(detail.rows[0].result.items.length, 1);
  assert.equal(Number(detail.rows[0].result.items[0].after_balance), 25);
  const unchangedSet = await db.query(`SELECT owner_bulk_balance_apply('citizen',$1,'set',25,false,'Verify target balance','individual-0003') AS result`, [target]);
  const zeroDelta = await db.query('SELECT amount FROM owner_balance_adjustments WHERE idempotency_key LIKE $1', [`owner-bulk-balance:individual-0003:%`]);
  assert.equal(Number(unchangedSet.rows[0].result.total_after), 25);
  assert.equal(Number(zeroDelta.rows[0].amount), 0);
  const history = await db.query('SELECT owner_bulk_balance_history(25,0) AS result');
  assert.equal(history.rows[0].result.length, 3);
});

test('insufficient funds reject the complete deduction without changing any balance', async (t) => {
  const db = await setup(t, 2);
  await db.exec(`UPDATE citizen_private SET balance=3 WHERE citizen_id <> '${OWNER_ID}'`);
  const preview = await db.query(`SELECT owner_bulk_balance_preview('all',NULL,'deduct',5,false) AS result`);
  assert.equal(preview.rows[0].result.insufficient, 2);
  await assert.rejects(db.query(`SELECT owner_bulk_balance_apply('all',NULL,'deduct',5,false,'Test insufficient balances','deduct-0001')`), /Insufficient funds/);
  const state = await db.query(`SELECT count(*) FILTER(WHERE balance=3)::int AS unchanged,(SELECT count(*)::int FROM owner_bulk_balance_adjustments) AS audits FROM citizen_private WHERE citizen_id <> '${OWNER_ID}'`);
  assert.equal(state.rows[0].unchanged, 2);
  assert.equal(state.rows[0].audits, 0);
});
