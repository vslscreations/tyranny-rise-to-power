const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { default: EmbeddedPostgres } = require('embedded-postgres');
const migration = fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261203000028_tec_financial_restriction_serialization.sql'),'utf8');

const citizen = '00000000-0000-4000-8000-000000000001';
const authUser = 'cccccccc-cccc-4ccc-8ccc-000000000001';

test('wallet outflow and owner restriction serialize on a citizen without losing or racing a settlement', async (t) => {
  const port = 60000 + Math.floor(Math.random() * 1000);
  const server = new EmbeddedPostgres({ databaseDir:path.join(os.tmpdir(),`tec-enforcement-${randomUUID()}`),
    user:'postgres',password:'postgres',port,persistent:false,onLog(){} });
  await server.initialise(); await server.start();
  const clients=[];
  t.after(async()=>{await Promise.all(clients.map(c=>c.end()));await server.stop();});
  const connect=async()=>{const c=new Client({host:'localhost',port,database:'postgres',user:'postgres',password:'postgres'});await c.connect();clients.push(c);return c;};
  const owner=await connect();
  await owner.query(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE TABLE citizens(id uuid primary key,auth_user_id uuid unique);
    CREATE TABLE tec_enforcement_state(citizen_id uuid primary key,financial_restricted_since timestamptz,financial_restricted_until timestamptz);
    CREATE TABLE citizen_private(citizen_id uuid primary key,balance numeric(12,2) not null);
    INSERT INTO citizens VALUES ('${citizen}','${authUser}'); INSERT INTO citizen_private VALUES ('${citizen}',100);
    INSERT INTO tec_enforcement_state(citizen_id) VALUES ('${citizen}');`);
  await owner.query(migration);
  await owner.query(`CREATE TRIGGER tec_enforcement_block_new_outflows BEFORE UPDATE OF balance ON citizen_private
    FOR EACH ROW WHEN (NEW.balance<OLD.balance) EXECUTE FUNCTION public.tec_enforcement_guard_outflow()`);
  const enforcement=await connect(),wallet=await connect();
  await wallet.query(`SELECT set_config('request.jwt.claim.sub',$1,false)`,[authUser]);
  const pid=(await wallet.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  await enforcement.query('BEGIN');
  await enforcement.query(`UPDATE tec_enforcement_state SET financial_restricted_since=clock_timestamp(),
    financial_restricted_until=clock_timestamp()+interval '1 hour' WHERE citizen_id=$1`,[citizen]);
  await wallet.query('BEGIN');
  const pendingOutflow=wallet.query('UPDATE citizen_private SET balance=balance-1 WHERE citizen_id=$1',[citizen]);
  let waiting=false;
  for(let i=0;i<100;i++){
    const state=await owner.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[pid]);
    if(state.rows[0]?.wait_event_type==='Lock'){waiting=true;break;}
    await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.equal(waiting,true,'wallet write waits for the enforcement row lock');
  await enforcement.query('COMMIT');
  await assert.rejects(pendingOutflow,error=>error.code==='42501');
  await wallet.query('ROLLBACK');
  assert.equal(Number((await owner.query('SELECT balance FROM citizen_private WHERE citizen_id=$1',[citizen])).rows[0].balance),100,
    'outflow rejected after restriction commit and wallet remains unchanged');
});
