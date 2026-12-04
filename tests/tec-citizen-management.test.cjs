const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000022_tec_citizen_management_financial_activity.sql'), 'utf8');
const workstationMigration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000023_tec_citizen_management_workstation.sql'), 'utf8');
const securityMigration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000024_tec_security_intelligence.sql'), 'utf8');
const enforcementMigration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000025_tec_enforcement_approvals.sql'), 'utf8');
const enforcementPrivacyMigration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000026_tec_enforcement_private_realtime_status.sql'), 'utf8');
const sessionReceiptMigration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000027_tec_test_session_revoke_server_receipt.sql'), 'utf8');
const financialSerializationMigration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000028_tec_financial_restriction_serialization.sql'), 'utf8');
const moderatorIntegrationMigration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000029_tec_moderator_app_citizen_management.sql'), 'utf8');
const OWNER='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', OWNER_AUTH='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const A='00000000-0000-4000-8000-000000000001', B='00000000-0000-4000-8000-000000000002';
const UA='cccccccc-cccc-4ccc-8ccc-000000000001';

async function fixture(t, count = 2) {
  const db=await PGlite.create(); t.after(()=>db.close());
  await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role; CREATE ROLE authenticator;
    CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.role',true),'') $$;
    CREATE SCHEMA realtime; CREATE TABLE realtime.messages(extension text,topic text);
    CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('realtime.topic',true) $$;
    CREATE FUNCTION realtime.send(jsonb,text,text,boolean) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
    CREATE POLICY citizen_receive_own_balance_signal ON realtime.messages FOR SELECT TO authenticated USING (true);
    CREATE POLICY imap_walk_receive_own_signal ON realtime.messages FOR SELECT TO authenticated USING (true);
    CREATE POLICY imap_events_receive_live ON realtime.messages FOR SELECT TO authenticated USING (true);
    CREATE POLICY imap_presence_receive_live_city ON realtime.messages FOR SELECT TO authenticated USING (true);
    CREATE POLICY imap_building_chat_receive ON realtime.messages FOR SELECT TO authenticated USING (true);
    CREATE SCHEMA citizen_reputation; CREATE TABLE citizen_reputation.accounts(citizen_id uuid primary key,score int);
    CREATE TABLE citizen_reputation.events(id bigint generated always as identity,citizen_id uuid,event_type text,source_id uuid,rule_points int,score_before int,score_after int,applied_at timestamptz default now());
    CREATE TABLE citizen_reputation.admin_audit(id bigint generated always as identity,actor_user_id uuid,operation text,subject text,reason text,previous_points int,new_points int,recorded_at timestamptz default now());
    CREATE TABLE citizens(id uuid primary key,auth_user_id uuid,public_name text,registration_date timestamptz default now());
    CREATE TABLE citizen_private(citizen_id uuid primary key,balance numeric(12,2) not null,profession text default 'Worker',social_class text default 'Middle',education text default 'No Diploma',account_status text default 'active');
    CREATE TABLE moneytree_owners(citizen_id uuid primary key);
    CREATE TABLE moneytree_moderators(citizen_id uuid primary key);
    CREATE TABLE owner_balance_adjustments(id uuid primary key default gen_random_uuid(),owner_citizen_id uuid,target_citizen_id uuid,amount numeric(12,2),reason text,idempotency_key text,balance_before numeric(12,2),balance_after numeric(12,2),created_at timestamptz default now());
    CREATE TABLE world_activity(id bigint generated always as identity primary key,occurred_at timestamptz default now(),category text,action text,actor_id uuid,actor_name text,subject_id uuid,subject_name text,entity_type text,entity_id text,summary text,details jsonb default '{}');
    CREATE TABLE citizen_xp(citizen_id uuid primary key,total_xp bigint);
    CREATE TABLE imap_encounters(id uuid primary key,citizen_id uuid,category text,status text,choice_key text,settlement text,assigned_at timestamptz default now(),resolved_at timestamptz,
      definition_id uuid,version integer,presentation jsonb default '{}',target_citizen_id uuid,resolve_request_id uuid,outcome jsonb);
    CREATE TABLE imap_presence_sessions(session_id uuid,citizen_id uuid,ended_at timestamptz,last_seen_at timestamptz,building_key text,location_kind text);
    CREATE TABLE imap_buildings(key text);
    CREATE FUNCTION imap_catalog_feature_enabled(text,text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE TABLE imap_walk_state(citizen_id uuid primary key,version bigint default 1,walk_day date default current_date,updated_at timestamptz default now());
    CREATE TABLE imap_walk_blocks(citizen_id uuid,reference_id uuid,resolved_at timestamptz);
    CREATE TABLE imap_encounter_choices(definition_id uuid,version integer,choice_key text,is_correct boolean,result_text text,outcome jsonb);
    CREATE TABLE imap_encounter_versions(definition_id uuid,version integer,kind text);
    CREATE FUNCTION imap_walk_state_json(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
    CREATE FUNCTION imap_encounter_public(imap_encounters) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
    CREATE FUNCTION imap_moneytree_valid_for_citizen(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
    CREATE FUNCTION emit_game_notification(uuid,text,text,text,text,uuid,text,uuid,jsonb) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
    CREATE TABLE imap_social_gifts(id uuid primary key,citizen_id uuid, giver_citizen_id uuid,recipient_citizen_id uuid,amount numeric,request_id uuid,giver_balance_after numeric,recipient_balance_after numeric,created_at timestamptz default now());
    ALTER TABLE imap_social_gifts ADD COLUMN encounter_id uuid UNIQUE;
    CREATE TABLE lucky7_transaction_history(id uuid primary key,citizen_id uuid,game_type text,wager numeric,payout numeric,net_change numeric,status text,idempotency_key text,balance_after numeric,result jsonb default '{}',created_at timestamptz default now());
    CREATE TABLE stock_market_trades(id bigint generated always as identity,citizen_id uuid,symbol text,side text,shares int,unit_price numeric,gross_amount numeric,fee numeric,net_amount numeric,balance_after numeric,created_at timestamptz default now());
    CREATE TABLE store_purchases(id uuid primary key,citizen_id uuid,item_name text,quantity int,original_total numeric,tax_amount numeric,final_amount numeric,status text);
    CREATE TABLE imap_reward_ledger(id bigint generated always as identity,citizen_id uuid,kind text,encounter_id uuid,category text,status text,cash numeric,debit numeric,xp bigint,tier text,walk_day date,lap_number smallint,config_version int default 1,created_at timestamptz default now());
    CREATE TABLE moneytree_reward_ledger(id uuid primary key,citizen_id uuid,contribution_key text,reward_category text,amount numeric,created_at timestamptz default now());
    CREATE TABLE moneytree_clock_in_claims(id uuid primary key,citizen_id uuid,window_start timestamptz,reward_amount numeric);
    CREATE TABLE citizen_level_rewards(citizen_id uuid,level int,amount numeric,xp_event_id bigint);
    CREATE TABLE citizen_social_handles(citizen_id uuid unique,handle text);
    CREATE TABLE citizen_inventory(id uuid primary key default gen_random_uuid(),citizen_id uuid,item_name text,quantity int,granted_at timestamptz default now(),purchase_id uuid,is_active boolean default true);
    CREATE TABLE stock_market_positions(citizen_id uuid,symbol text,shares int,average_cost numeric,updated_at timestamptz default now());
    CREATE TABLE moneytree_contributions(id uuid primary key default gen_random_uuid(),citizen_id uuid,moderation_state text,moderated_at timestamptz,moderation_reason text,created_at timestamptz default now(),content text default 'fixture text',word_count int default 0,contribution_type text default 'reply');
    CREATE TABLE imap_reward_settings(singleton boolean primary key default true,lap_cash numeric default 20);
    INSERT INTO imap_reward_settings DEFAULT VALUES;
    CREATE TABLE imap_reward_tiers(tier text primary key,cash numeric);
    INSERT INTO imap_reward_tiers VALUES('common',3),('moderate',6),('high',15),('exceptional',50);
    CREATE TABLE imap_lap_completions(citizen_id uuid,walk_day date,lap_number smallint,step_id bigint);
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
  await db.exec(securityMigration);
  await db.exec(enforcementMigration);
  await db.exec(enforcementPrivacyMigration);
  await db.exec(sessionReceiptMigration);
  await db.exec(financialSerializationMigration);
  await db.exec(moderatorIntegrationMigration);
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

test('Moderator App integration grants only explicit security navigation and keeps owner audit history complete', async t=>{
  const db=await fixture(t);
  const delegateAuth='cccccccc-cccc-4ccc-8ccc-000000000001';
  await db.query(`INSERT INTO tec_security_delegations(auth_user_id,scopes,granted_by,grant_reason)
    VALUES ($1,ARRAY['read_flags']::text[],$2,'authorized investigation access')`,[delegateAuth,OWNER_AUTH]);
  await db.exec(`SET request.jwt.claim.sub='${delegateAuth}'`);
  const delegate=(await db.query('SELECT tec_security_self_capabilities() capabilities')).rows[0].capabilities;
  assert.equal(delegate.allowed,true); assert.equal(delegate.is_owner,false); assert.equal(delegate.scopes.read_flags,true);
  assert.equal((await db.query('SELECT can_access_moderator_app() allowed')).rows[0].allowed,true);

  const citizenAuth='cccccccc-cccc-4ccc-8ccc-000000000002';
  await db.query('INSERT INTO moneytree_moderators(citizen_id) VALUES ($1)',[B]);
  await db.exec(`SET request.jwt.claim.sub='${citizenAuth}'`);
  const citizen=(await db.query('SELECT tec_security_self_capabilities() capabilities')).rows[0].capabilities;
  assert.equal(citizen.allowed,false); assert.equal(citizen.is_moderator,true);
  assert.equal((await db.query('SELECT can_access_moderator_app() allowed')).rows[0].allowed,true,'existing moderation access remains intact');
  await assert.rejects(db.query('SELECT tec_administrative_history($1)',[A]),/owner/i);

  await db.exec(`SET request.jwt.claim.sub='${OWNER_AUTH}'`);
  await db.query(`INSERT INTO tec_enforcement_audit(actor_auth_user_id,actor_kind,operation,subject_citizen_id,reason,previous_state,resulting_state)
    VALUES ($1,'owner','warning_issued',$2,'documented warning','{}','{"warning":"active"}')`,[OWNER_AUTH,A]);
  const history=(await db.query('SELECT tec_administrative_history($1) result',[A])).rows[0].result;
  assert.ok(history.items.some(item=>item.type==='enforcement:warning_issued'));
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
  const financeStarted=performance.now();
  const financial=(await db.query('SELECT tec_financial_breakdown($1) result',[A])).rows[0].result;
  const financialPage=(await db.query("SELECT tec_financial_transaction_search($1,'','all',NULL,NULL,100,0) result",[A])).rows[0].result;
  const financeMs=Math.round(performance.now()-financeStarted);
  assert.equal(Number(financial.net),1); assert.equal(financialPage.items.length,2);
  t.diagnostic(`1,000-citizen financial breakdown and transaction page: ${financeMs} ms in PGlite`);
  const directoryStarted=performance.now();
  const directory=(await db.query("SELECT tec_directory_list('Synthetic Citizen','balance','desc',NULL,'reconciled',100,0) result")).rows[0].result;
  const directoryMs=Math.round(performance.now()-directoryStarted);
  assert.equal(directory.total,1000); assert.equal(directory.items.length,100);
  assert.equal(Number(directory.items[0].balance),101); assert.equal(directory.items[0].reconciliation_status,'reconciled');
  t.diagnostic(`1,000-citizen directory search/sort/filter/page: ${directoryMs} ms in PGlite`);
  const scanStarted=performance.now();
  const firstScan=(await db.query('SELECT tec_security_scan(NULL,500) result')).rows[0].result;
  const secondScan=(await db.query('SELECT tec_security_scan(NULL,500) result')).rows[0].result;
  const scanMs=Math.round(performance.now()-scanStarted);
  assert.equal(firstScan.status,'completed'); assert.equal(secondScan.status,'completed');
  assert.equal(firstScan.scanned_citizens+secondScan.scanned_citizens,1000);
  assert.equal((await db.query("SELECT count(*)::int n FROM tec_security_flags WHERE rule_key='financial_unverified_wallet_change'")).rows[0].n,1000);
  t.diagnostic(`1,000-citizen incremental security scan with 1,000 synthetic wallet events: ${scanMs} ms in PGlite`);
  await db.query('INSERT INTO citizen_social_handles(citizen_id,handle) VALUES($1,$2)',[A,'detective']);
  const profile=(await db.query('SELECT tec_profile_overview($1) result',[A])).rows[0].result;
  assert.equal(profile.handle,'detective'); assert.equal(profile.assets.store_inventory.length,0);
  assert.equal(profile.reconciliation.opening_balance,100);
  const pages=await db.query("SELECT tec_search_citizens('Synthetic Citizen',100,900) result");
  assert.equal(pages.rows[0].result.items.length,100);
  await db.query("SELECT set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-000000000002',false)");
  await assert.rejects(db.query("SELECT tec_search_citizens('Synthetic Citizen',100,0)"),/Owner access|required/i);
});

test('security scans detect unverified wallet changes, suppress duplicates, and keep delegated authority narrow', async t=>{
  const db=await fixture(t);
  await db.query('UPDATE citizen_private SET balance=balance+9 WHERE citizen_id=$1',[A]);
  const casino=(await db.query(`INSERT INTO lucky7_transaction_history(id,citizen_id,game_type,wager,payout,net_change,status,idempotency_key,balance_after)
    VALUES(gen_random_uuid(),$1,'slots',20,35,99,'posted','security-fixture',109) RETURNING id`,[A])).rows[0].id;
  await db.query(`INSERT INTO tec_financial_balance_events(source_xid,citizen_id,event_kind,amount,previous_balance,resulting_balance,source_application,transaction_category,settlement_reference,attribution)
    VALUES(pg_current_xact_id()::xid,$1,'balance_change',99,10,109,'casino','gambling_net',$2,'source_ledger')`,[A,String(casino)]);
  const encounter='dddddddd-dddd-4ddd-8ddd-000000000001';
  await db.query("INSERT INTO imap_encounters(id,citizen_id,status) VALUES($1,$2,'resolved')",[encounter,A]);
  await db.query(`INSERT INTO imap_reward_ledger(citizen_id,kind,encounter_id,category,status,cash,debit,xp,tier,created_at)
    VALUES($1,'encounter',$2,'trivia','paid',99,0,1,'common',now()),($1,'encounter',$2,'trivia','paid',99,0,1,'common',now())`,[A,encounter]);
  await db.query(`INSERT INTO moneytree_reward_ledger(id,citizen_id,contribution_key,reward_category,amount,created_at)
    VALUES(gen_random_uuid(),$1,'missing-approved-source','reply',10,now())`,[A]);
  for(let n=0;n<6;n++) await db.query(`INSERT INTO imap_social_gifts(id,giver_citizen_id,recipient_citizen_id,amount,request_id,created_at)
    VALUES(gen_random_uuid(),$1,$2,1,gen_random_uuid(),now())`,[A,B]);
  for(let n=0;n<3;n++) await db.query(`INSERT INTO imap_social_gifts(id,giver_citizen_id,recipient_citizen_id,amount,request_id,created_at)
    VALUES(gen_random_uuid(),$1,$2,200,gen_random_uuid(),now())`,[B,A]);
  const scanned=(await db.query('SELECT tec_security_scan($1,10) result',[A])).rows[0].result;
  const scanFailure=(await db.query('SELECT failure FROM tec_security_scan_runs WHERE scan_id=$1',[scanned.scan_id])).rows[0]?.failure;
  assert.equal(scanned.status,'completed',scanFailure||''); assert.equal(scanned.scanned_citizens,1);
  const flags=(await db.query("SELECT * FROM tec_security_flags WHERE citizen_id=$1 AND rule_key='financial_unverified_wallet_change'",[A])).rows;
  assert.equal(flags.length,1); assert.equal(flags[0].evidence_quality,'statistical_anomaly');
  assert.equal(flags[0].evidence.attribution,'unclassified');
  const ruleKeys=(await db.query('SELECT DISTINCT rule_key FROM tec_security_flags')).rows.map(x=>x.rule_key);
  assert.ok(ruleKeys.includes('casino_settlement_mismatch'));
  assert.ok(ruleKeys.includes('gameplay_reward_configuration_mismatch'));
  assert.ok(ruleKeys.includes('gameplay_duplicate_encounter_payment'));
  assert.ok(ruleKeys.includes('moneytree_reward_without_approved_submission'));
  assert.ok(ruleKeys.includes('transfers_repeated_pair'));
  assert.ok(ruleKeys.includes('transfers_gift_concentration'));
  await db.query('SELECT tec_security_scan($1,10)',[A]);
  assert.equal((await db.query("SELECT count(*)::int n FROM tec_security_flags WHERE citizen_id=$1 AND rule_key='financial_unverified_wallet_change'",[A])).rows[0].n,1);
  const dashboard=(await db.query("SELECT tec_security_dashboard(NULL,NULL,NULL,'open',NULL,NULL,50,0) result")).rows[0].result;
  assert.ok(dashboard.items.some(x=>x.rule_key==='financial_unverified_wallet_change'));
  const flagId=flags[0].flag_id;
  const inspected=(await db.query('SELECT tec_security_flag_inspect($1) result',[flagId])).rows[0].result;
  assert.equal(inspected.evidence.transaction_id,Number(flags[0].evidence.transaction_id));
  const sourceEvidence=(await db.query('SELECT tec_security_flag_evidence($1) result',[flagId])).rows[0].result;
  assert.ok(sourceEvidence.sources.some(x=>x.source==='financial_transaction'));
  const config=(await db.query("SELECT tec_security_rule_config_set('transfers_frequency',true,'{\"gifts_per_pair_24h\":7,\"gifts_per_citizen_24h\":14}'::jsonb,1,'Conservative synthetic review update') result")).rows[0].result;
  assert.equal(config.rule_version,2);
  await db.query('SELECT tec_security_delegate($1,$2,now()+interval \'1 day\',$3)',[UA,['read_flags','read_evidence','draft_cases','append_findings','scan'],'Temporary security review delegation']);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[UA]);
  const delegated=(await db.query("SELECT tec_security_dashboard(NULL,NULL,NULL,'open',NULL,NULL,50,0) result")).rows[0].result;
  assert.ok(delegated.items.some(x=>x.flag_id===flagId));
  const created=(await db.query('SELECT tec_security_case_create($1,$2,$3,$4,$5) result',[A,flagId,[B],JSON.stringify([{type:'financial_transaction',id:flags[0].evidence.transaction_id}]),'Review unexplained wallet event'])).rows[0].result;
  const caseId=created.case_id;
  await db.query("SELECT tec_security_case_append($1,'recommendation',$2,$3,'awaiting_owner_review')",[caseId,'Recommend owner review after source verification.',JSON.stringify([{type:'financial_transaction',id:flags[0].evidence.transaction_id}])]);
  await assert.rejects(db.query("SELECT tec_security_case_append($1,'status_changed','Dismissed by delegate','[]'::jsonb,'dismissed')",[caseId]),/Only the owner can resolve or dismiss/i);
  await assert.rejects(db.query('SELECT tec_security_rule_config_set($1,true,$2::jsonb,2,$3)', ['transfers_frequency','{}','forbidden delegate update']),/Owner access required/i);
  const detail=(await db.query('SELECT tec_security_case_detail($1) result',[caseId])).rows[0].result;
  assert.equal(detail.status,'awaiting_owner_review'); assert.equal(detail.history.length,2);
  assert.equal((await db.query("SELECT has_table_privilege('authenticated','public.tec_security_flags','SELECT') value")).rows[0].value,false);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[OWNER_AUTH]);
  await db.query("SELECT tec_security_case_append($1,'status_changed','Owner reviewed and resolved with source explanation.','[]'::jsonb,'resolved')",[caseId]);
  const resolved=(await db.query('SELECT tec_security_case_detail($1) result',[caseId])).rows[0].result;
  assert.equal(resolved.status,'resolved');
  await db.query('SELECT tec_security_revoke_delegate($1,$2)',[UA,'Delegation test complete']);
  await db.query("SELECT set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-000000000002',false)");
  await assert.rejects(db.query("SELECT tec_security_dashboard(NULL,NULL,NULL,'open',NULL,NULL,50,0)"),/access denied/i);
  assert.ok((await db.query('SELECT count(*)::int n FROM tec_security_access_audit')).rows[0].n>=8);
  assert.doesNotMatch(securityMigration,/SELECT\s+cron\.schedule\('tec-security-incremental'/i);
});

test('approved enforcement proposals are version-bound, owner-only, auditable, and fail closed', async t=>{
  const db=await fixture(t);
  await db.exec(`CREATE FUNCTION test_authorized_outflow(uuid,numeric) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN PERFORM set_config('app.store_purchase_authorized','on',true); UPDATE citizen_private SET balance=balance-$2 WHERE citizen_id=$1; PERFORM set_config('app.store_purchase_authorized','off',true); END $$;
    CREATE FUNCTION test_incoming_credit(uuid,numeric) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN PERFORM set_config('app.imap_reward_credit','on',true); UPDATE citizen_private SET balance=balance+$2 WHERE citizen_id=$1; PERFORM set_config('app.imap_reward_credit','off',true); END $$;`);
  const expires=()=>new Date(Date.now()+86400000).toISOString();
  const proposal=async(action,parameters={},duration=null,consequences='This action changes only the named subject enforcement state.')=>{
    return (await db.query('SELECT tec_action_proposal_create(NULL,$1,$2,$3,$4,$5,$6,$7,$8) result',[
      A,action,JSON.stringify(parameters),'[]',`Evidence-backed recommendation to ${action.replaceAll('_',' ')} after investigation.`,duration,consequences,expires(),
    ])).rows[0].result;
  };
  const submit=async(id)=>db.query('SELECT tec_action_proposal_submit($1)',[id]);
  const approve=async(id,version=1)=>db.query("SELECT tec_action_proposal_review($1,$2,'approved','Owner reviewed evidence and approves this exact action.')",[id,version]);

  await db.query('SELECT tec_security_delegate($1,$2,now()+interval \'1 day\',$3)',[UA,['read_flags','read_evidence','scan','draft_cases','append_findings','submit_actions'],'Phase 4 synthetic proposal access']);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[UA]);
  const financial=await proposal('financial_restriction',{scope:'new_outflows'},3600,'Blocks new outgoing activity for one hour; incoming credits and pre-existing pending settlements remain allowed.');
  await submit(financial.proposal_id);
  const ownQueue=(await db.query("SELECT tec_action_proposal_search('all',50,0) result")).rows[0].result;
  assert.equal(ownQueue.total,1); assert.equal(ownQueue.items[0].proposal_id,financial.proposal_id);
  await assert.rejects(db.query("SELECT tec_action_proposal_review($1,1,'approved','Unauthorized decision attempt.')",[financial.proposal_id]),/Owner access required/i);
  await assert.rejects(db.query('SELECT tec_action_proposal_execute($1,1)',[financial.proposal_id]),/Owner access required/i);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[OWNER_AUTH]);
  await assert.rejects(db.query("SELECT tec_action_proposal_review($1,2,'approved','Stale version.')",[financial.proposal_id]),/stale|expired|awaiting approval/i);
  await approve(financial.proposal_id);
  await db.query('UPDATE tec_action_proposals SET action_parameters=$2::jsonb WHERE proposal_id=$1',[financial.proposal_id,JSON.stringify({scope:'all_wallet_changes'})]);
  await assert.rejects(db.query('SELECT tec_action_proposal_execute($1,1)',[financial.proposal_id]),/Approval is stale/i);
  await db.query('UPDATE tec_action_proposals SET action_parameters=$2::jsonb WHERE proposal_id=$1',[financial.proposal_id,JSON.stringify({scope:'new_outflows'})]);
  const applied=(await db.query('SELECT tec_action_proposal_execute($1,1) result',[financial.proposal_id])).rows[0].result;
  assert.equal(applied.status,'executed');
  const replay=(await db.query('SELECT tec_action_proposal_execute($1,1) result',[financial.proposal_id])).rows[0].result;
  assert.equal(replay.replayed,true);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[UA]);
  await assert.rejects(db.query('SELECT test_authorized_outflow($1,1)',[A]),/New outgoing financial activity is temporarily restricted/i);
  const balanceBefore=(await db.query('SELECT balance FROM citizen_private WHERE citizen_id=$1',[A])).rows[0].balance;
  await db.query('SELECT test_incoming_credit($1,5)',[A]);
  assert.equal(Number((await db.query('SELECT balance FROM citizen_private WHERE citizen_id=$1',[A])).rows[0].balance),Number(balanceBefore)+5);
  await assert.doesNotReject(db.query('SELECT tec_enforcement_assert_active()')); // Financial restriction alone does not suspend app access.
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[OWNER_AUTH]);

  const warning=await proposal('official_warning',{},null,'A warning informs the citizen and makes no change to access, balance, or assets.');
  await submit(warning.proposal_id); await approve(warning.proposal_id);
  const warningResult=(await db.query('SELECT tec_action_proposal_execute($1,1) result',[warning.proposal_id])).rows[0].result;
  assert.equal(warningResult.status,'executed'); assert.equal((await db.query('SELECT count(*)::int n FROM tec_official_warnings WHERE proposal_id=$1',[warning.proposal_id])).rows[0].n,1);

  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[UA]);
  const suspension=await proposal('account_suspension',{mode:'temporary'},3600,'Blocks all authenticated app API access until restored or the period expires.');
  await submit(suspension.proposal_id);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[OWNER_AUTH]); await approve(suspension.proposal_id);
  const suspended=(await db.query('SELECT tec_action_proposal_execute($1,1) result',[suspension.proposal_id])).rows[0].result;
  assert.equal(suspended.status,'executed');
  assert.equal((await db.query('SELECT account_status FROM citizen_private WHERE citizen_id=$1',[A])).rows[0].account_status,'suspended');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[UA]);
  await assert.rejects(db.query('SELECT tec_enforcement_assert_active()'),/Account access is suspended/i);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",["cccccccc-cccc-4ccc-8ccc-000000000002"]);
  assert.equal((await db.query('SELECT tec_enforcement_is_suspended($1) suspended',[UA])).rows[0].suspended,false,
    'an active citizen cannot probe another citizen suspension state');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[UA]);
  assert.equal((await db.query('SELECT tec_enforcement_is_suspended($1) suspended',[UA])).rows[0].suspended,true,
    'Realtime authorization can still inspect the caller account status');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[OWNER_AUTH]);
  await db.query("UPDATE tec_enforcement_state SET suspended_until=clock_timestamp()-interval '1 second' WHERE citizen_id=$1",[A]);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[UA]);
  await db.query('SELECT tec_enforcement_assert_active()');
  assert.equal((await db.query('SELECT account_status FROM citizen_private WHERE citizen_id=$1',[A])).rows[0].account_status,'active');
  assert.ok((await db.query("SELECT count(*)::int n FROM tec_enforcement_audit WHERE operation='suspension_expired'")).rows[0].n===1);

  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[UA]);
  const sessions=await proposal('revoke_sessions',{},null,'Globally revokes refresh sessions; existing access tokens can persist until expiration.');
  await submit(sessions.proposal_id);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[OWNER_AUTH]); await approve(sessions.proposal_id);
  await db.query('SET ROLE authenticated');
  await assert.rejects(db.query('SELECT tec_action_session_revoke_begin($1,1) result',[sessions.proposal_id]),/permission denied/i,
    'the owner browser role cannot forge a TEST Auth Admin receipt');
  await db.query('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
  const start=(await db.query('SELECT tec_action_session_revoke_begin_server($1,1,$2) result',[sessions.proposal_id,OWNER_AUTH])).rows[0].result;
  assert.equal(start.status,'started'); assert.equal(start.auth_user_id,UA);
  const finished=(await db.query('SELECT tec_action_session_revoke_finish_server($1,1,$2,true,$3::jsonb,$4) result',[
    sessions.proposal_id,start.attempt_id,JSON.stringify({status:'revoked',scope:'global_refresh_sessions'}),OWNER_AUTH,
  ])).rows[0].result;
  assert.equal(finished.status,'executed');
  const sessionReplay=(await db.query('SELECT tec_action_session_revoke_begin_server($1,1,$2) result',[sessions.proposal_id,OWNER_AUTH])).rows[0].result;
  assert.equal(sessionReplay.replayed,true);
  assert.ok((await db.query('SELECT count(*)::int n FROM tec_enforcement_audit WHERE operation IN (\'action_executed\',\'sessions_revoked\')')).rows[0].n>=3);
  assert.match(enforcementMigration,/ALTER ROLE authenticator SET pgrst\.db_pre_request/);
  assert.match(financialSerializationMigration,/FOR UPDATE/);
  assert.match(sessionReceiptMigration,/GRANT EXECUTE ON FUNCTION public\.tec_action_session_revoke_begin_server[\s\S]+TO service_role/);
});
