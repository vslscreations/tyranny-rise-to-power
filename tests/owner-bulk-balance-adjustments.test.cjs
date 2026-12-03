const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { default: EmbeddedPostgres } = require('embedded-postgres');
const { PGlite } = require('@electric-sql/pglite');

const sql = (name) => fs.readFileSync(path.join(__dirname, '../supabase/migrations', name), 'utf8');
const migration = sql('20261203000016_owner_bulk_balance_adjustments.sql');
const OWNER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER_USER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

async function setup(t, citizens = 2) {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid primary key,email text); CREATE SCHEMA realtime;
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE TABLE realtime.messages(id bigint generated always as identity,topic text,extension text,payload jsonb,private boolean);
    CREATE TABLE realtime.sent(event text,topic text,private boolean);
    CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('realtime.topic',true),'') $$;
    CREATE FUNCTION realtime.send(payload jsonb,event text,topic text,private boolean) RETURNS void LANGUAGE sql AS $$ INSERT INTO realtime.sent VALUES(event,topic,private) $$;
    CREATE TABLE citizens(id uuid primary key,auth_user_id uuid,public_name text);
    CREATE TABLE citizen_private(citizen_id uuid primary key references citizens(id),balance numeric(12,2) not null);
    CREATE TABLE moneytree_owners(citizen_id uuid primary key);
    CREATE FUNCTION public.is_owner_for_authenticated_user(p uuid DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='${OWNER_USER}'::uuid $$;
    CREATE TABLE public.imap_admin_audit(id bigint generated always as identity primary key,at timestamptz not null default now(),
      request_id uuid not null unique,actor_citizen_id uuid not null,actor_auth_uid uuid not null,capability text not null,
      action text not null,domain text not null,target_id text,reason text not null,before jsonb,after jsonb,result jsonb not null,
      db_role text not null default current_user);
    CREATE TABLE owner_balance_adjustments(id uuid primary key default gen_random_uuid(),owner_citizen_id uuid,target_citizen_id uuid,
      amount numeric(12,2) CHECK(amount<>0),reason text,idempotency_key text,balance_before numeric(12,2),balance_after numeric(12,2));`);
  await db.exec(`INSERT INTO auth.users VALUES ('${OWNER_USER}','vslsphoto@gmail.com');`);
  await db.exec(sql('20261203000011_imap_live_events.sql'));
  await db.exec(sql('20261203000012_imap_event_management.sql'));
  await db.query(`INSERT INTO citizens VALUES ($1,$2,'Owner')`, [OWNER_ID, OWNER_USER]);
  await db.query(`INSERT INTO citizen_private VALUES ($1,100)`, [OWNER_ID]);
  await db.query(`INSERT INTO moneytree_owners VALUES ($1)`, [OWNER_ID]);
  await db.query(`INSERT INTO citizens(id,auth_user_id,public_name) SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,('cccccccc-cccc-4ccc-8ccc-'||lpad(n::text,12,'0'))::uuid,'Citizen '||n FROM generate_series(1,$1) n`, [citizens]);
  await db.exec(`INSERT INTO auth.users SELECT auth_user_id,'citizen@example.test' FROM citizens WHERE id <> '${OWNER_ID}'`);
  await db.exec(`INSERT INTO citizen_private SELECT id,50 FROM citizens WHERE id <> '${OWNER_ID}'`);
  await db.exec("UPDATE public.imap_events SET visible=true,status='active' WHERE id='race-to-million'");
  await db.exec(migration);
  await db.exec(`SET request.jwt.claim.sub='${OWNER_USER}'`);
  return db;
}

test('bulk adjustment applies atomically to 1,000 citizens, links ledger entries, and is exactly once', async (t) => {
  const db = await setup(t, 1000);
  const preview = await db.query(`SELECT owner_bulk_balance_preview('all',NULL,'add',10,false) AS result`);
  assert.equal(preview.rows[0].result.affected, 1000);
  assert.equal(Number(preview.rows[0].result.total_before), 50000);
  const expectedPreview = preview.rows[0].result;
  const args = ['all', null, 'add', 10, false, 'Beta launch grant', 'bulk-request-0001', expectedPreview];
  const first = await db.query(`SELECT owner_bulk_balance_apply($1,$2,$3,$4,$5,$6,$7,$8) AS result`, args);
  assert.equal(first.rows[0].result.affected_count, 1000);
  assert.equal(Number(first.rows[0].result.total_after), 60000);
  const linked = await db.query('SELECT count(*)::int AS n FROM owner_bulk_balance_adjustment_items WHERE reference=$1', [first.rows[0].result.reference]);
  assert.equal(linked.rows[0].n, 1000);
  const sync = await db.query("SELECT count(*)::int AS n FROM realtime.sent WHERE event='balance_changed' AND topic LIKE 'citizen-balance:%'");
  assert.equal(sync.rows[0].n, 1000, 'every changed citizen receives a private balance sync signal');
  const leaderboard = await db.query("SELECT count(*)::int AS n FROM realtime.sent WHERE event='leaderboard_changed' AND topic='imap-events:live'");
  assert.equal(leaderboard.rows[0].n, 1, 'the existing active Race to $1,000,000 signal fires once for the adjustment transaction');
  const duplicate = await db.query(`SELECT owner_bulk_balance_apply($1,$2,$3,$4,$5,$6,$7,$8) AS result`, args);
  assert.equal(duplicate.rows[0].result.reference, first.rows[0].result.reference);
  await assert.rejects(db.query(`SELECT owner_bulk_balance_apply($1,$2,$3,$4,$5,$6,$7,$8) AS result`,
    ['all', null, 'add', 10, false, 'Different reason for reused key', 'bulk-request-0001', expectedPreview]), (error) => error.code === 'PT409');
  const balances = await db.query(`SELECT min(balance) AS low,min(balance) FILTER (WHERE citizen_id='${OWNER_ID}') AS owner FROM citizen_private`);
  assert.equal(Number(balances.rows[0].low), 60);
  assert.equal(Number(balances.rows[0].owner), 100);
});

test('individual deduct and set operations preserve owner exclusion and audit inspection', async (t) => {
  const db = await setup(t, 1);
  const target = (await db.query(`SELECT id FROM citizens WHERE id <> '${OWNER_ID}'`)).rows[0].id;
  const individualPreview = await db.query(`SELECT owner_bulk_balance_preview('citizen',$1,'deduct',5,false) AS result`, [target]);
  assert.equal(individualPreview.rows[0].result.affected, 1);
  const individual = await db.query(`SELECT owner_bulk_balance_apply('citizen',$1,'deduct',5,false,'Correction approved','individual-0001',owner_bulk_balance_preview('citizen',$1,'deduct',5,false)) AS result`, [target]);
  assert.equal(Number(individual.rows[0].result.total_after), 45);
  const set = await db.query(`SELECT owner_bulk_balance_apply('citizen',$1,'set',25,false,'Reset test account','individual-0002',owner_bulk_balance_preview('citizen',$1,'set',25,false)) AS result`, [target]);
  assert.equal(Number(set.rows[0].result.total_after), 25);
  const detail = await db.query('SELECT owner_bulk_balance_inspect($1) AS result', [set.rows[0].result.reference]);
  assert.equal(detail.rows[0].result.items.length, 1);
  assert.equal(Number(detail.rows[0].result.items[0].after_balance), 25);
  const unchangedSet = await db.query(`SELECT owner_bulk_balance_apply('citizen',$1,'set',25,false,'Verify target balance','individual-0003',owner_bulk_balance_preview('citizen',$1,'set',25,false)) AS result`, [target]);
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
  await assert.rejects(db.query(`SELECT owner_bulk_balance_apply('all',NULL,'deduct',5,false,'Test insufficient balances','deduct-0001',$1)`, [preview.rows[0].result]), /Insufficient funds/);
  const state = await db.query(`SELECT count(*) FILTER(WHERE balance=3)::int AS unchanged,(SELECT count(*)::int FROM owner_bulk_balance_adjustments) AS audits FROM citizen_private WHERE citizen_id <> '${OWNER_ID}'`);
  assert.equal(state.rows[0].unchanged, 2);
  assert.equal(state.rows[0].audits, 0);
});

test('owner inclusion is opt-in and protected RPCs reject non-owners', async (t) => {
  const db = await setup(t, 1);
  const preview = (await db.query(`SELECT owner_bulk_balance_preview('all',NULL,'add',2,false) AS result`)).rows[0].result;
  const excluded = await db.query(`SELECT owner_bulk_balance_apply('all',NULL,'add',2,false,'Owner excluded by default','owner-excluded-0001',$1) AS result`, [preview]);
  const ownerBeforeOptIn = await db.query(`SELECT balance FROM citizen_private WHERE citizen_id='${OWNER_ID}'`);
  assert.equal(Number(excluded.rows[0].result.affected_count), 1);
  assert.equal(Number(ownerBeforeOptIn.rows[0].balance), 100);
  const optedPreview = (await db.query(`SELECT owner_bulk_balance_preview('all',NULL,'add',2,true) AS result`)).rows[0].result;
  const included = await db.query(`SELECT owner_bulk_balance_apply('all',NULL,'add',2,true,'Owner explicitly included','owner-included-0001',$1) AS result`, [optedPreview]);
  assert.equal(Number(included.rows[0].result.affected_count), 2);
  const ownerAfterOptIn = await db.query(`SELECT balance FROM citizen_private WHERE citizen_id='${OWNER_ID}'`);
  assert.equal(Number(ownerAfterOptIn.rows[0].balance), 102);
  await db.exec(`DELETE FROM moneytree_owners WHERE citizen_id='${OWNER_ID}'`);
  await assert.rejects(db.query(`SELECT owner_bulk_balance_history(25,0)`), (error) => error.code === '42501');
  await assert.rejects(db.query(`SELECT owner_bulk_balance_inspect($1)`, [included.rows[0].result.reference]), (error) => error.code === '42501');
});

test('concurrent citizen balance changes invalidate the preview with PT409 and require a fresh confirmation', async (t) => {
  const db = await setup(t, 1);
  const target = (await db.query(`SELECT id FROM citizens WHERE id <> '${OWNER_ID}'`)).rows[0].id;
  const oldPreview = (await db.query(`SELECT owner_bulk_balance_preview('citizen',$1,'add',5,false) AS result`, [target])).rows[0].result;
  await db.query('UPDATE citizen_private SET balance=balance+10 WHERE citizen_id=$1', [target]);
  await assert.rejects(db.query(`SELECT owner_bulk_balance_apply('citizen',$1,'add',5,false,'Concurrent update check','stale-request-0001',$2)`, [target, oldPreview]),
    (error) => error.code === 'PT409');
  const afterConflict = await db.query(`SELECT balance,(SELECT count(*) FROM owner_bulk_balance_adjustments) AS audits FROM citizen_private WHERE citizen_id=$1`, [target]);
  assert.equal(Number(afterConflict.rows[0].balance), 60);
  assert.equal(Number(afterConflict.rows[0].audits), 0);
  const freshPreview = (await db.query(`SELECT owner_bulk_balance_preview('citizen',$1,'add',5,false) AS result`, [target])).rows[0].result;
  const applied = await db.query(`SELECT owner_bulk_balance_apply('citizen',$1,'add',5,false,'Concurrent update check','fresh-request-0001',$2) AS result`, [target, freshPreview]);
  assert.equal(Number(applied.rows[0].result.total_before), 60);
  assert.equal(Number(applied.rows[0].result.total_after), 65);
});

test('real PostgreSQL concurrent retries execute once and concurrent wallet writes stale the preview', async (t) => {
  const port = 59000 + Math.floor(Math.random() * 1000);
  const server = new EmbeddedPostgres({ databaseDir: path.join(os.tmpdir(), `bulk-balance-${randomUUID()}`),
    user: 'postgres', password: 'postgres', port, persistent: false, onLog() {} });
  await server.initialise();
  await server.start();
  const sessions = [];
  t.after(async () => { await Promise.all(sessions.map((session) => session.end())); await server.stop(); });
  const connect = async () => {
    const client = new Client({ host: 'localhost', port, database: 'postgres', user: 'postgres', password: 'postgres' });
    await client.connect(); sessions.push(client); return client;
  };
  const db = await connect();
  await db.query(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid primary key,email text);
    CREATE SCHEMA realtime; CREATE TABLE realtime.messages(id bigint generated always as identity,topic text,extension text,payload jsonb,private boolean);
    CREATE TABLE realtime.sent(event text,topic text,private boolean);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('realtime.topic',true),'') $$;
    CREATE FUNCTION realtime.send(payload jsonb,event text,topic text,private boolean) RETURNS void LANGUAGE sql AS $$ INSERT INTO realtime.sent VALUES(event,topic,private) $$;
    CREATE TABLE public.citizens(id uuid primary key,auth_user_id uuid,public_name text);
    CREATE TABLE public.citizen_private(citizen_id uuid primary key,balance numeric(12,2) not null);
    CREATE TABLE public.moneytree_owners(citizen_id uuid primary key);
    CREATE FUNCTION public.is_owner_for_authenticated_user(p uuid DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='${OWNER_USER}'::uuid $$;
    CREATE TABLE public.imap_admin_audit(id bigint generated always as identity primary key,at timestamptz not null default now(),
      request_id uuid not null unique,actor_citizen_id uuid not null,actor_auth_uid uuid not null,capability text not null,
      action text not null,domain text not null,target_id text,reason text not null,before jsonb,after jsonb,result jsonb not null,
      db_role text not null default current_user);
    CREATE TABLE public.owner_balance_adjustments(id uuid primary key default gen_random_uuid(),owner_citizen_id uuid,target_citizen_id uuid,
      amount numeric(12,2) CHECK(amount<>0),reason text,idempotency_key text,balance_before numeric(12,2),balance_after numeric(12,2));`);
  await db.query(`INSERT INTO auth.users VALUES ('${OWNER_USER}','vslsphoto@gmail.com'),('cccccccc-cccc-4ccc-8ccc-000000000001','citizen@example.test');`);
  await db.query(`INSERT INTO citizens VALUES ('${OWNER_ID}','${OWNER_USER}','Owner'),('00000000-0000-4000-8000-000000000001','cccccccc-cccc-4ccc-8ccc-000000000001','Citizen One');
    INSERT INTO citizen_private VALUES ('${OWNER_ID}',100),('00000000-0000-4000-8000-000000000001',50);
    INSERT INTO moneytree_owners VALUES ('${OWNER_ID}');`);
  await db.query(sql('20261203000011_imap_live_events.sql'));
  await db.query(sql('20261203000012_imap_event_management.sql'));
  await db.query("UPDATE public.imap_events SET visible=true,status='active' WHERE id='race-to-million'");
  await db.query(migration);
  const clientA = await connect();
  const clientB = await connect();
  await Promise.all([clientA, clientB].map((client) => client.query(`SELECT set_config('request.jwt.claim.sub','${OWNER_USER}',false)`)));
  await clientA.query("SET application_name='bulk-balance-apply-a'");
  const preview = (await clientA.query(`SELECT owner_bulk_balance_preview('citizen','00000000-0000-4000-8000-000000000001','add',5,false) AS v`)).rows[0].v;
  const args = ['citizen','00000000-0000-4000-8000-000000000001','add',5,false,'Concurrent retry','concurrent-key-0001',preview];
  const request = `SELECT owner_bulk_balance_apply($1,$2,$3,$4,$5,$6,$7,$8) AS v`;
  const [one, two] = await Promise.all([clientA.query(request,args), clientB.query(request,args)]);
  assert.equal(one.rows[0].v.reference, two.rows[0].v.reference);
  assert.equal(Number((await db.query("SELECT balance FROM citizen_private WHERE citizen_id='00000000-0000-4000-8000-000000000001'")).rows[0].balance), 55);
  assert.equal(Number((await db.query('SELECT count(*) FROM owner_bulk_balance_adjustment_items')).rows[0].count), 1);

  const stale = (await clientA.query(`SELECT owner_bulk_balance_preview('citizen','00000000-0000-4000-8000-000000000001','add',5,false) AS v`)).rows[0].v;
  const pid = (await clientA.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  await clientB.query('BEGIN');
  await clientB.query("UPDATE citizen_private SET balance=balance+10 WHERE citizen_id='00000000-0000-4000-8000-000000000001'");
  const staleApply = clientA.query(request, ['citizen','00000000-0000-4000-8000-000000000001','add',5,false,'Stale concurrent preview','concurrent-key-0002',stale]);
  let waitingForLock = false;
  for (let attempt=0; attempt<100; attempt++) {
    const activity = await db.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1', [pid]);
    if (activity.rows[0]?.wait_event_type === 'Lock') { waitingForLock=true; break; }
    await new Promise((resolve) => setTimeout(resolve,20));
  }
  assert.equal(waitingForLock,true,'apply waits for the concurrent citizen balance transaction');
  await clientB.query('COMMIT');
  await assert.rejects(staleApply, (error) => error.code === 'PT409');
  assert.equal(Number((await db.query("SELECT balance FROM citizen_private WHERE citizen_id='00000000-0000-4000-8000-000000000001'")).rows[0].balance), 65);
  assert.equal(Number((await db.query('SELECT count(*) FROM owner_bulk_balance_adjustment_items')).rows[0].count), 1);
});
