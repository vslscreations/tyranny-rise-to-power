const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000022_tec_citizen_management_financial_activity.sql'), 'utf8');
const workstationMigration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000023_tec_citizen_management_workstation.sql'), 'utf8');
const OWNER='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', OWNER_AUTH='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const A='00000000-0000-4000-8000-000000000001', B='00000000-0000-4000-8000-000000000002';
const UA='cccccccc-cccc-4ccc-8ccc-000000000001';

async function fixture(t, count = 2) {
  const db=await PGlite.create(); t.after(()=>db.close());
  await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE SCHEMA citizen_reputation; CREATE TABLE citizen_reputation.accounts(citizen_id uuid primary key,score int);
    CREATE TABLE citizen_reputation.events(id bigint generated always as identity,citizen_id uuid,event_type text,source_id uuid,rule_points int,score_before int,score_after int,applied_at timestamptz default now());
    CREATE TABLE citizen_reputation.admin_audit(id bigint generated always as identity,actor_user_id uuid,operation text,subject text,reason text,previous_points int,new_points int,recorded_at timestamptz default now());
    CREATE TABLE citizens(id uuid primary key,auth_user_id uuid,public_name text,registration_date timestamptz default now());
    CREATE TABLE citizen_private(citizen_id uuid primary key,balance numeric(12,2) not null,profession text default 'Worker',social_class text default 'Middle',education text default 'No Diploma',account_status text default 'active');
    CREATE TABLE moneytree_owners(citizen_id uuid primary key);
    CREATE TABLE owner_balance_adjustments(id uuid primary key default gen_random_uuid(),owner_citizen_id uuid,target_citizen_id uuid,amount numeric(12,2),reason text,idempotency_key text,balance_before numeric(12,2),balance_after numeric(12,2),created_at timestamptz default now());
    CREATE TABLE world_activity(id bigint generated always as identity primary key,occurred_at timestamptz default now(),category text,action text,actor_id uuid,actor_name text,subject_id uuid,subject_name text,entity_type text,entity_id text,summary text,details jsonb default '{}');
    CREATE TABLE citizen_xp(citizen_id uuid primary key,total_xp bigint);
    CREATE TABLE imap_encounters(id uuid primary key,citizen_id uuid,category text,status text,choice_key text,settlement text,assigned_at timestamptz default now(),resolved_at timestamptz);
    CREATE TABLE imap_social_gifts(id uuid primary key,citizen_id uuid, giver_citizen_id uuid,recipient_citizen_id uuid,amount numeric,request_id uuid,giver_balance_after numeric,recipient_balance_after numeric,created_at timestamptz default now());
    CREATE TABLE lucky7_transaction_history(id uuid primary key,citizen_id uuid,game_type text,wager numeric,payout numeric,net_change numeric,status text,idempotency_key text);
    CREATE TABLE stock_market_trades(id bigint generated always as identity,citizen_id uuid,symbol text,side text,shares int,unit_price numeric,gross_amount numeric,fee numeric,net_amount numeric);
    CREATE TABLE store_purchases(id uuid primary key,citizen_id uuid,item_name text,quantity int,original_total numeric,tax_amount numeric,final_amount numeric,status text);
    CREATE TABLE imap_reward_ledger(id bigint generated always as identity,citizen_id uuid,kind text,encounter_id uuid,category text,status text,cash numeric,debit numeric,xp bigint);
    CREATE TABLE moneytree_reward_ledger(id uuid primary key,citizen_id uuid,contribution_key text,reward_category text,amount numeric);
    CREATE TABLE moneytree_clock_in_claims(id uuid primary key,citizen_id uuid,window_start timestamptz,reward_amount numeric);
    CREATE TABLE citizen_level_rewards(citizen_id uuid,level int,amount numeric,xp_event_id bigint);
    CREATE TABLE citizen_social_handles(citizen_id uuid unique,handle text);
    CREATE TABLE citizen_inventory(id uuid primary key default gen_random_uuid(),citizen_id uuid,item_name text,quantity int,granted_at timestamptz default now(),purchase_id uuid,is_active boolean default true);
    CREATE TABLE stock_market_positions(citizen_id uuid,symbol text,shares int,average_cost numeric,updated_at timestamptz default now());
    CREATE TABLE moneytree_contributions(id uuid primary key default gen_random_uuid(),citizen_id uuid,moderation_state text,moderated_at timestamptz,moderation_reason text,created_at timestamptz default now());
    CREATE TABLE owner_bulk_balance_adjustment_items(reference uuid,citizen_id uuid,adjustment_id uuid);
    CREATE TABLE world_activity_settings(singleton boolean primary key default true,recording_started_at timestamptz default now());
    INSERT INTO world_activity_settings DEFAULT VALUES;
    CREATE FUNCTION citizen_level_state(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('level',1) $$;
    INSERT INTO citizens(id,auth_user_id,public_name) VALUES ('${OWNER}','${OWNER_AUTH}','TEC Owner');
    INSERT INTO citizen_private(citizen_id,balance) VALUES ('${OWNER}',500);
    INSERT INTO moneytree_owners VALUES ('${OWNER}');
    INSERT INTO citizens(id,auth_user_id,public_name) SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,('cccccccc-cccc-4ccc-8ccc-'||lpad(n::text,12,'0'))::uuid,'Synthetic Citizen '||n FROM generate_series(1,${count}) n;
    INSERT INTO citizen_private(citizen_id,balance) SELECT id,100 FROM citizens WHERE id<>'${OWNER}';
    INSERT INTO citizen_reputation.accounts SELECT id,50 FROM citizens;
    INSERT INTO citizen_xp SELECT id,0 FROM citizens;`);
  await db.exec(migration);
  await db.exec(workstationMigration);
  await db.exec(`SET request.jwt.claim.sub='${OWNER_AUTH}'`);
  return db;
}

test('cutover preserves wallets and reconciles every captured balance change', async t=>{
  const db=await fixture(t);
  assert.equal((await db.query('SELECT sum(balance) n FROM citizen_private')).rows[0].n,'700.00');
  assert.equal((await db.query('SELECT count(*)::int n FROM tec_financial_opening_balances')).rows[0].n,3);
  const baseline=(await db.query('SELECT tec_reconcile_balance($1) result',[A])).rows[0].result;
  assert.equal(baseline.reconciled,true); assert.equal(baseline.discrepancy,0);

  await db.exec(`BEGIN; SELECT set_config('app.owner_balance_adjustment','on',true);
    INSERT INTO owner_balance_adjustments(owner_citizen_id,target_citizen_id,amount,reason,idempotency_key,balance_before,balance_after)
    VALUES ('${OWNER}','${A}',25,'approved adjustment','case-1',100,125);
    UPDATE citizen_private SET balance=125 WHERE citizen_id='${A}'; COMMIT;`);
  const report=(await db.query('SELECT tec_reconcile_balance($1) result',[A])).rows[0].result;
  assert.equal(report.authoritative_balance,125); assert.equal(report.reconstructed_balance,125); assert.equal(report.reconciled,true);
  const transactions=(await db.query('SELECT tec_financial_transactions($1) result',[A])).rows[0].result.items;
  const adjustment=transactions.find(x=>x.event_kind==='balance_change');
  assert.equal(transactions.length,2); assert.equal(adjustment.amount,25); assert.equal(adjustment.transaction_category,'administrative_adjustment');
  assert.ok(adjustment.settlement_reference);
  const breakdown=(await db.query('SELECT tec_financial_breakdown($1) result',[A])).rows[0].result;
  assert.equal(breakdown.credits,25); assert.equal(breakdown.net,25);
  const admin=(await db.query('SELECT tec_administrative_history($1) result',[A])).rows[0].result;
  assert.ok(admin.items.some(x=>x.type==='owner_adjustment' && x.details.reason==='approved adjustment'));

  await db.exec('ALTER TABLE citizen_private DISABLE TRIGGER tec_capture_wallet_changes');
  await db.query('UPDATE citizen_private SET balance=balance+7 WHERE citizen_id=$1',[A]);
  await db.exec('ALTER TABLE citizen_private ENABLE TRIGGER tec_capture_wallet_changes');
  const mismatch=(await db.query('SELECT tec_reconcile_balance($1) result',[A])).rows[0].result;
  assert.equal(mismatch.reconciled,false); assert.equal(mismatch.discrepancy,7);
});

test('post-cutover starting balances are opening snapshots, not fictional income', async t=>{
  const db=await fixture(t);
  const newCitizen='00000000-0000-4000-8000-000000000099';
  await db.query('INSERT INTO citizens(id,auth_user_id,public_name) VALUES($1,$2,$3)',[newCitizen,'cccccccc-cccc-4ccc-8ccc-000000000099','New Citizen']);
  await db.query('INSERT INTO citizen_private(citizen_id,balance) VALUES($1,37)',[newCitizen]);
  const reconciliation=(await db.query('SELECT tec_reconcile_balance($1) result',[newCitizen])).rows[0].result;
  assert.equal(reconciliation.reconciled,true); assert.equal(reconciliation.coverage_kind,'wallet_created_after_cutover');
  const history=(await db.query('SELECT tec_financial_transactions($1) result',[newCitizen])).rows[0].result.items;
  assert.equal(history.length,1); assert.equal(history[0].event_kind,'opening_balance');
  assert.equal(history[0].amount,37); assert.equal(history[0].monetary_effect,'opening_snapshot');
  const summary=(await db.query('SELECT tec_financial_breakdown($1) result',[newCitizen])).rows[0].result;
  assert.equal(summary.credits,0); assert.equal(summary.deductions,0);
});

test('transfers are conserved, related parties are visible, and private message events are excluded', async t=>{
  const db=await fixture(t);
  await db.exec(`BEGIN; SELECT set_config('app.imap_reward_credit','on',true);
    UPDATE citizen_private SET balance=balance-50 WHERE citizen_id='${A}';
    UPDATE citizen_private SET balance=balance+50 WHERE citizen_id='${B}';
    INSERT INTO imap_social_gifts(id,giver_citizen_id,recipient_citizen_id,amount,request_id)
    VALUES(gen_random_uuid(),'${A}','${B}',50,gen_random_uuid()); COMMIT;`);
  const rows=(await db.query("SELECT * FROM tec_financial_balance_events WHERE citizen_id IN ($1,$2) AND event_kind='balance_change' ORDER BY citizen_id",[A,B])).rows;
  assert.equal(rows.length,2); assert.deepEqual(rows.map(x=>x.amount),['-50.00','50.00']);
  assert.ok(rows.every(x=>x.transaction_category==='citizen_transfer' && x.related_citizen_id));
  assert.equal(Number(rows.reduce((sum,row)=>sum+Number(row.amount),0)),0);
  await db.exec(`INSERT INTO world_activity(category,action,actor_id,actor_name,entity_type,summary) VALUES
    ('messages','sent','${A}','A','messages','private message'),('social','created','${A}','A','social_posts','post');`);
  const timeline=(await db.query('SELECT tec_activity_timeline($1) result',[A])).rows[0].result.items;
  assert.equal(timeline.some(x=>x.entity_type==='messages'),false);
  assert.ok(timeline.some(x=>x.entity_type==='financial_transaction'));
  const related=(await db.query('SELECT tec_related_transfers($1) result',[A])).rows[0].result.items;
  assert.equal(related.length,1); assert.equal(related[0].recipient_citizen_id,B);
  const groups=(await db.query('SELECT tec_related_transfer_summary($1) result',[A])).rows[0].result.items;
  assert.equal(groups.length,1); assert.equal(groups[0].related_id,B); assert.equal(Number(groups[0].total_exchanged),50);
  const filtered=(await db.query("SELECT tec_activity_search($1,NULL,NULL,'imap','citizen_transfer') result",[A])).rows[0].result;
  assert.ok(filtered.items.some(x=>x.entity_type==='financial_transaction'));
});

test('existing settlement receipts attribute MoneyTree, iMap, casino, stock, Store, clock-in, level, and admin cash', async t=>{
  const db=await fixture(t);
  const cases=[
    [`INSERT INTO moneytree_reward_ledger VALUES(gen_random_uuid(),'${A}','contribution-1','reply',10)`,10,'moneytree_reward'],
    [`INSERT INTO lucky7_transaction_history VALUES(gen_random_uuid(),'${A}','slots',20,35,15,'posted','casino-1')`,15,'gambling_net'],
    [`INSERT INTO stock_market_trades(citizen_id,symbol,side,shares,unit_price,gross_amount,fee,net_amount) VALUES('${A}','CIV','buy',1,9,9,1,10)`,-10,'stock_purchase'],
    [`INSERT INTO store_purchases VALUES(gen_random_uuid(),'${A}','Transit pass',1,20,2,22,'completed')`,-22,'store_purchase'],
    [`INSERT INTO imap_reward_ledger(citizen_id,kind,category,status,cash,debit,xp) VALUES('${A}','encounter','trivia','paid',6,0,1)`,6,'walking_or_encounter_reward'],
    [`INSERT INTO imap_reward_ledger(citizen_id,kind,category,status,cash,debit,xp) VALUES('${A}','encounter','financial','settled',0,5,0)`,-5,'imap_investment_stake'],
    [`INSERT INTO moneytree_clock_in_claims VALUES(gen_random_uuid(),'${A}',now(),25)`,25,'daily_clock_in_reward'],
    [`INSERT INTO citizen_level_rewards VALUES('${A}',2,100,1)`,100,'level_reward'],
  ];
  for(let i=0;i<cases.length;i++){
    const [receipt,delta]=cases[i];
    const flag=cases[i][2]==='walking_or_encounter_reward'||cases[i][2]==='imap_investment_stake'?'app.imap_reward_credit':
      cases[i][2]==='level_reward'?'app.level_reward_credit':cases[i][2]==='daily_clock_in_reward'||cases[i][2]==='moneytree_reward'?'app.moneytree_reward_credit':'app.store_purchase_authorized';
    await db.exec(`BEGIN; SELECT set_config('${flag}','on',true); ${receipt};
      UPDATE citizen_private SET balance=balance+(${delta}) WHERE citizen_id='${A}'; COMMIT;`);
  }
  const rows=(await db.query("SELECT transaction_category,amount,monetary_effect,settlement_reference FROM tec_financial_balance_events WHERE citizen_id=$1 AND event_kind='balance_change' ORDER BY id",[A])).rows;
  assert.deepEqual(rows.map(x=>x.transaction_category),cases.map(x=>x[2]));
  assert.deepEqual(rows.map(x=>Number(x.amount)),cases.map(x=>x[1]));
  assert.ok(rows.every(x=>x.settlement_reference));
  assert.equal(rows.find(x=>x.transaction_category==='store_purchase').monetary_effect,'money_removal');
  assert.equal(rows.find(x=>x.transaction_category==='stock_purchase').monetary_effect,'asset_purchase');
  const finance=(await db.query('SELECT tec_financial_breakdown($1) result',[A])).rows[0].result;
  assert.equal(Number(finance.gross_gambling_wagers),20); assert.equal(Number(finance.gross_gambling_payouts),35);
  assert.equal(Number(finance.net_gambling_result),15); assert.equal(finance.realized_stock_profit_available,false);
  const searched=(await db.query("SELECT tec_financial_transaction_search($1,'casino-1','casino') result",[A])).rows[0].result;
  assert.equal(searched.items.length,1); assert.equal(searched.items[0].transaction_category,'gambling_net');
  const inspected=(await db.query('SELECT tec_inspect_financial_transaction($1) result',[searched.items[0].id])).rows[0].result;
  assert.equal(Number(inspected.detail.wager),20); assert.equal(Number(inspected.detail.payout),35);
});

test('owner-only search, summaries, access audit, pagination, and 1,000 synthetic citizens', async t=>{
  const db=await fixture(t,1000);
  const found=(await db.query("SELECT tec_search_citizens('Synthetic Citizen',100,0) result")).rows[0].result;
  assert.equal(found.items.length,100);
  assert.equal((await db.query('SELECT count(*)::int n FROM tec_investigation_access_audit')).rows[0].n,1);
  const summary=(await db.query('SELECT tec_citizen_summary($1) result',[A])).rows[0].result;
  assert.equal(summary.balance,100); assert.equal(summary.reconciliation.reconciled,true);
  const started=performance.now();
  await db.query(`UPDATE citizen_private SET balance=balance+1 WHERE citizen_id<>'${OWNER}'`);
  const elapsed=Math.round(performance.now()-started);
  assert.equal((await db.query("SELECT count(*)::int n FROM tec_financial_balance_events WHERE event_kind='balance_change'")).rows[0].n,1000);
  assert.equal((await db.query('SELECT (tec_reconcile_balance($1)->>\'reconciled\')::boolean value',[A])).rows[0].value,true);
  t.diagnostic(`1,000 synthetic wallet writes and change captures: ${elapsed} ms in PGlite`);
  assert.equal((await db.query('SELECT count(*)::int n FROM citizen_private')).rows[0].n,1001);
  const directoryStarted=performance.now();
  const directory=(await db.query("SELECT tec_directory_list('Synthetic Citizen','balance','desc',NULL,'reconciled',100,0) result")).rows[0].result;
  const directoryMs=Math.round(performance.now()-directoryStarted);
  assert.equal(directory.total,1000); assert.equal(directory.items.length,100);
  assert.equal(Number(directory.items[0].balance),101); assert.equal(directory.items[0].reconciliation_status,'reconciled');
  t.diagnostic(`1,000-citizen directory search/sort/filter/page: ${directoryMs} ms in PGlite`);
  await db.query('INSERT INTO citizen_social_handles(citizen_id,handle) VALUES($1,$2)',[A,'detective']);
  const profile=(await db.query('SELECT tec_profile_overview($1) result',[A])).rows[0].result;
  assert.equal(profile.handle,'detective'); assert.equal(profile.assets.store_inventory.length,0);
  assert.equal(profile.reconciliation.opening_balance,100);
  const pages=await db.query("SELECT tec_search_citizens('Synthetic Citizen',100,900) result");
  assert.equal(pages.rows[0].result.items.length,100);
  await db.query("SELECT set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-000000000002',false)");
  await assert.rejects(db.query("SELECT tec_search_citizens('Synthetic Citizen',100,0)"),/Owner access|required/i);
});
