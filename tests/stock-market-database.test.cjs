const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const migration=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261201000017_stock_exchange.sql'),'utf8');
const owner='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002';
const user='10000000-0000-0000-0000-000000000001';
test('stock market quote, portfolio, fees, wallet security and retry handling',async t=>{
  const db=await PGlite.create();t.after(()=>db.close());
  await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE SCHEMA realtime;CREATE TABLE realtime.events(payload jsonb,event text,topic text,private boolean);
    CREATE FUNCTION realtime.send(jsonb,text,text,boolean) RETURNS void LANGUAGE sql AS $$ INSERT INTO realtime.events VALUES($1,$2,$3,$4) $$;
    CREATE TABLE citizens(id uuid PRIMARY KEY,auth_user_id uuid NOT NULL,public_name text,registration_date timestamptz DEFAULT now());
    CREATE TABLE citizen_private(citizen_id uuid PRIMARY KEY REFERENCES citizens(id),balance numeric(12,2) DEFAULT 500,
      profession text DEFAULT 'Civilian',social_class text DEFAULT 'Homeless',education text DEFAULT 'No Diploma',account_status text DEFAULT 'active',privileges jsonb DEFAULT '[]');
    INSERT INTO citizens VALUES('${owner}','${user}','Stock Test Citizen',now()),('${other}','20000000-0000-0000-0000-000000000002','Other Citizen',now());
    INSERT INTO citizen_private(citizen_id,balance) VALUES('${owner}',500),('${other}',500);
    CREATE FUNCTION prevent_protected_citizen_changes() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF new.balance IS DISTINCT FROM old.balance AND NOT(current_user='postgres' AND current_setting('app.store_purchase_authorized',true)='on') THEN RAISE EXCEPTION 'Balance cannot be changed by browser clients.'; END IF;RETURN new;END $$;
    CREATE TRIGGER wallet_guard BEFORE UPDATE ON citizen_private FOR EACH ROW EXECUTE FUNCTION prevent_protected_citizen_changes();
    CREATE FUNCTION emit_game_notification(uuid,text,text,text,text,uuid,text,uuid DEFAULT NULL,jsonb DEFAULT '{}'::jsonb) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
    CREATE TABLE xp_activity_rules(activity_key text PRIMARY KEY,xp_amount integer NOT NULL,enabled boolean NOT NULL);
    CREATE TABLE citizen_xp_ledger(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,citizen_id uuid,activity_key text,event_key text,UNIQUE(citizen_id,activity_key,event_key));
    CREATE FUNCTION award_citizen_xp(uuid,text,text) RETURNS jsonb LANGUAGE plpgsql AS $$
      BEGIN INSERT INTO public.citizen_xp_ledger(citizen_id,activity_key,event_key) VALUES($1,$2,$3) ON CONFLICT DO NOTHING;
      RETURN jsonb_build_object('awarded_xp','1'); END $$;
    GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon,authenticated,service_role;`);
  await db.exec(migration);
  await db.exec(require('node:fs').readFileSync(require('node:path').join(__dirname,'..','supabase/migrations/20261203000014_conflict_errcode_pt409.sql'),'utf8'));   // conflicts raise PT409
  const q=async(sql,params=[])=>db.query(sql,params);
  const value=async(sql,params=[])=>((await q(sql,params)).rows[0]||{}).value;
  const as=async(role,sql,params=[])=>{await db.exec(`SET ROLE ${role}`);try{return await q(sql,params);}finally{await db.exec('RESET ROLE');}};
  await t.test('six fictional companies load and only authenticated citizens may fetch market data',async()=>{
    await q("SELECT set_config('request.jwt.claim.sub',$1,false)",[user]);
    const response=(await as('authenticated','SELECT get_stock_market() AS value')).rows[0].value;
    assert.equal(response.companies.length,6);assert.equal(response.positions.length,0);assert.equal(response.balance,500);
    assert.equal(await value("SELECT xp_amount AS value FROM xp_activity_rules WHERE activity_key='stock_trade'"),1);
    for(const table of ['stock_market_companies','stock_market_positions','stock_market_trades']){
      assert.equal(await value(`SELECT has_table_privilege('authenticated','${table}','SELECT,INSERT,UPDATE,DELETE') AS value`),false);
    }
    assert.equal(await value("SELECT has_function_privilege('anon','quote_stock(text,text,integer)','EXECUTE') AS value"),false);
    assert.equal(await value("SELECT has_function_privilege('authenticated','trade_stock(text,text,integer,numeric,uuid)','EXECUTE') AS value"),true);
  });
  await t.test('quotes and buy orders use server prices, 1 percent fee with $1 minimum, and average cost',async()=>{
    const quote=(await as('authenticated','SELECT quote_stock($1,$2,$3) AS value',['CIV','buy',2])).rows[0].value;
    assert.equal(quote.unit_price,42);assert.equal(quote.gross_amount,84);assert.equal(quote.fee,1);assert.equal(quote.cash_amount,85);
    const request='30000000-0000-0000-0000-000000000001';
    const trade=(await as('authenticated','SELECT trade_stock($1,$2,$3,$4,$5) AS value',['CIV','buy',2,42,request])).rows[0].value;
    assert.equal(Number(trade.balance_after),415);assert.equal(Number(await value('SELECT balance AS value FROM citizen_private WHERE citizen_id=$1',[owner])),415);
    let portfolio=(await as('authenticated','SELECT get_stock_market() AS value')).rows[0].value;
    assert.equal(portfolio.positions[0].shares,2);assert.equal(portfolio.positions[0].average_cost,42.5);
    assert.equal(portfolio.portfolio_value,84);assert.equal(portfolio.unrealized_pl,-1);
    assert.equal(await value("SELECT count(*)::integer AS value FROM citizen_xp_ledger WHERE citizen_id=$1 AND activity_key='stock_trade'",[owner]),1);
  });
  await t.test('sell quotes validate holdings and fees, sale clears a position and credits the wallet',async()=>{
    const quote=(await as('authenticated','SELECT quote_stock($1,$2,$3) AS value',['CIV','sell',1])).rows[0].value;
    assert.equal(quote.cash_amount,41);
    await as('authenticated','SELECT trade_stock($1,$2,$3,$4,$5)',[
      'CIV','sell',1,42,'30000000-0000-0000-0000-000000000002']);
    assert.equal(Number(await value('SELECT balance AS value FROM citizen_private WHERE citizen_id=$1',[owner])),456);
    await assert.rejects(as('authenticated','SELECT quote_stock($1,$2,$3)',['CIV','sell',2]),e=>e.code==='23514');
    await as('authenticated','SELECT trade_stock($1,$2,$3,$4,$5)',[
      'CIV','sell',1,42,'30000000-0000-0000-0000-000000000003']);
    assert.equal(Number(await value('SELECT balance AS value FROM citizen_private WHERE citizen_id=$1',[owner])),497);
    assert.equal(await value('SELECT count(*)::integer AS value FROM stock_market_positions WHERE citizen_id=$1',[owner]),0);
    assert.equal((await as('authenticated','SELECT get_stock_market() AS value')).rows[0].value.history.length,3);
    assert.equal(await value("SELECT count(*)::integer AS value FROM citizen_xp_ledger WHERE citizen_id=$1 AND activity_key='stock_trade'",[owner]),3);
  });
  await t.test('stale quotes, low balances, forged prices and unrelated citizens cannot change the wallet',async()=>{
    await assert.rejects(as('authenticated','SELECT trade_stock($1,$2,$3,$4,$5)',[
      'CIV','buy',1,99,'30000000-0000-0000-0000-000000000004']),e=>e.code==='PT409');
    await assert.rejects(as('authenticated','SELECT trade_stock($1,$2,$3,$4,$5)',[
      'CIV','buy',1000,42,'30000000-0000-0000-0000-000000000005']),e=>e.code==='23514');
    assert.equal(Number(await value('SELECT balance AS value FROM citizen_private WHERE citizen_id=$1',[owner])),497);
    await db.exec('GRANT UPDATE ON citizen_private TO authenticated');
    await q("SELECT set_config('app.store_purchase_authorized','on',false)");
    await assert.rejects(as('authenticated','UPDATE citizen_private SET balance=999999 WHERE citizen_id=$1',[other]),/permission denied|Balance cannot be changed/);
    await q("SELECT set_config('app.store_purchase_authorized','off',false)");
    await db.exec('REVOKE UPDATE ON citizen_private FROM authenticated');
    assert.equal(Number(await value('SELECT balance AS value FROM citizen_private WHERE citizen_id=$1',[other])),500);
  });
  await t.test('retrying one request is exactly-once, conflicting retry is rejected, and live balance event is private',async()=>{
    const request='30000000-0000-0000-0000-000000000006';
    const run=()=>as('authenticated','SELECT trade_stock($1,$2,$3,$4,$5) AS value',['CIV','buy',1,42,request]);
    const first=(await run()).rows[0].value;const balance=first.balance_after;
    const again=(await run()).rows[0].value;assert.equal(again.duplicate,true);assert.equal(again.balance_after,balance);
    await assert.rejects(as('authenticated','SELECT trade_stock($1,$2,$3,$4,$5)',[
      'CIV','buy',2,42,request]),e=>e.code==='23505');
    assert.equal(Number(await value('SELECT balance AS value FROM citizen_private WHERE citizen_id=$1',[owner])),Number(balance));
    assert.equal(await value("SELECT count(*)::integer AS value FROM realtime.events WHERE event='balance_changed' AND private"),4);
    assert.equal(await value("SELECT count(*)::integer AS value FROM citizen_xp_ledger WHERE citizen_id=$1 AND activity_key='stock_trade'",[owner]),4);
  });
  await t.test('scheduled market changes update quotes and daily baselines without client access',async()=>{
    assert.equal(await value('SELECT advance_stock_market() AS value'),6);
    assert.equal(await value('SELECT count(*)::integer AS value FROM stock_market_companies WHERE price>=0.01'),6);
    assert.equal(await value("SELECT has_function_privilege('authenticated','advance_stock_market()','EXECUTE') AS value"),false);
    assert.equal(await value("SELECT has_function_privilege('service_role','advance_stock_market()','EXECUTE') AS value"),false);
  });
});
