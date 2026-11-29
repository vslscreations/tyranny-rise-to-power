BEGIN;
CREATE TABLE public.stock_market_companies (
  symbol text PRIMARY KEY CHECK(symbol ~ '^[A-Z]{2,5}$'),
  name text NOT NULL,
  sector text NOT NULL,
  description text NOT NULL,
  price numeric(12,2) NOT NULL CHECK(price>=0.01),
  previous_close numeric(12,2) NOT NULL CHECK(previous_close>=0.01),
  market_day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.stock_market_companies(symbol,name,sector,description,price,previous_close) VALUES
 ('CIV','Civic Grid','Infrastructure','Power and transit for the cities shaping tomorrow.',42,42),
 ('NVA','Novara Health','Healthcare','A research network expanding access to care.',76,76),
 ('MRD','Meridian Freight','Logistics','Moving goods through a fast-growing economy.',31,31),
 ('AUR','Auric Systems','Technology','Security and software for a more connected world.',118,118),
 ('HBR','Harbor & Stone','Consumer','A familiar name in homes, retail, and everyday life.',54,54),
 ('VST','Vantage Energy','Energy','Modern power projects with room to grow.',88,88);

CREATE TABLE public.stock_market_positions (
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  symbol text NOT NULL REFERENCES public.stock_market_companies(symbol) ON DELETE RESTRICT,
  shares integer NOT NULL CHECK(shares>0),
  average_cost numeric(12,4) NOT NULL CHECK(average_cost>=0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(citizen_id,symbol)
);
CREATE TABLE public.stock_market_trades (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  symbol text NOT NULL REFERENCES public.stock_market_companies(symbol) ON DELETE RESTRICT,
  side text NOT NULL CHECK(side IN ('buy','sell')),
  shares integer NOT NULL CHECK(shares BETWEEN 1 AND 1000),
  unit_price numeric(12,2) NOT NULL CHECK(unit_price>0),
  gross_amount numeric(12,2) NOT NULL CHECK(gross_amount>0),
  fee numeric(12,2) NOT NULL CHECK(fee>=1),
  net_amount numeric(12,2) NOT NULL CHECK(net_amount>0),
  balance_after numeric(12,2) NOT NULL CHECK(balance_after>=0),
  request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(citizen_id,request_id)
);
CREATE INDEX stock_market_trades_citizen_recent ON public.stock_market_trades(citizen_id,id DESC);
DO $$ BEGIN
  IF to_regclass('public.xp_activity_rules') IS NOT NULL THEN
    INSERT INTO public.xp_activity_rules(activity_key,xp_amount,enabled)
      VALUES('stock_trade',1,true) ON CONFLICT(activity_key) DO NOTHING;
  END IF;
END; $$;
ALTER TABLE public.stock_market_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_market_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_market_trades ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stock_market_companies,public.stock_market_positions,public.stock_market_trades FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.stock_market_trades_id_seq FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.get_stock_market() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE citizen uuid; result jsonb; cash numeric(12,2);
BEGIN
  SELECT id INTO citizen FROM public.citizens WHERE auth_user_id=auth.uid();
  IF citizen IS NULL THEN RAISE EXCEPTION 'A signed-in citizen is required.' USING ERRCODE='42501'; END IF;
  SELECT balance INTO cash FROM public.citizen_private WHERE citizen_id=citizen;
  IF cash IS NULL THEN RAISE EXCEPTION 'Citizen wallet not found.' USING ERRCODE='P0002'; END IF;
  SELECT jsonb_build_object(
    'server_time',now(),
    'balance',cash,
    'companies',coalesce((SELECT jsonb_agg(jsonb_build_object('symbol',c.symbol,'name',c.name,'sector',c.sector,
      'description',c.description,'price',c.price,'change_percent',round((c.price-c.previous_close)*100/c.previous_close,2),
      'updated_at',c.updated_at) ORDER BY c.symbol) FROM public.stock_market_companies c),'[]'::jsonb),
    'positions',coalesce((SELECT jsonb_agg(jsonb_build_object('symbol',p.symbol,'shares',p.shares,'average_cost',p.average_cost,
      'market_value',round(p.shares*c.price,2),'unrealized_pl',round(p.shares*(c.price-p.average_cost),2)) ORDER BY p.symbol)
      FROM public.stock_market_positions p JOIN public.stock_market_companies c USING(symbol) WHERE p.citizen_id=citizen),'[]'::jsonb),
    'portfolio_value',coalesce((SELECT round(sum(p.shares*c.price),2) FROM public.stock_market_positions p
      JOIN public.stock_market_companies c USING(symbol) WHERE p.citizen_id=citizen),0),
    'unrealized_pl',coalesce((SELECT round(sum(p.shares*(c.price-p.average_cost)),2) FROM public.stock_market_positions p
      JOIN public.stock_market_companies c USING(symbol) WHERE p.citizen_id=citizen),0),
    'history',coalesce((SELECT jsonb_agg(jsonb_build_object('id',q.id::text,'symbol',q.symbol,'side',q.side,'shares',q.shares,
      'unit_price',q.unit_price,'gross_amount',q.gross_amount,'fee',q.fee,'net_amount',q.net_amount,'balance_after',q.balance_after,'created_at',q.created_at)
      ORDER BY q.id DESC) FROM (SELECT * FROM public.stock_market_trades WHERE citizen_id=citizen ORDER BY id DESC LIMIT 25) q),'[]'::jsonb)
  ) INTO result;
  RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.get_stock_market() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_stock_market() TO authenticated;

CREATE FUNCTION public.quote_stock(p_symbol text,p_side text,p_shares integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE citizen uuid; cash numeric(12,2); company public.stock_market_companies; owned integer; gross numeric(12,2); fee numeric(12,2);
BEGIN
  SELECT id INTO citizen FROM public.citizens WHERE auth_user_id=auth.uid();
  IF citizen IS NULL THEN RAISE EXCEPTION 'A signed-in citizen is required.' USING ERRCODE='42501'; END IF;
  IF p_symbol IS NULL OR p_side IS NULL OR p_side NOT IN ('buy','sell') OR p_shares IS NULL OR p_shares NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Select a listed company, order side, and whole shares (1–1,000).' USING ERRCODE='22023'; END IF;
  SELECT balance INTO cash FROM public.citizen_private WHERE citizen_id=citizen;
  SELECT * INTO company FROM public.stock_market_companies WHERE symbol=p_symbol;
  IF company.symbol IS NULL THEN RAISE EXCEPTION 'Company is not listed.' USING ERRCODE='22023'; END IF;
  SELECT shares INTO owned FROM public.stock_market_positions WHERE citizen_id=citizen AND symbol=p_symbol;
  IF p_side='buy' AND cash<round(company.price*p_shares,2)+greatest(1.00::numeric,round(company.price*p_shares*0.01,2)) THEN
    RAISE EXCEPTION 'Insufficient balance for this order and fee.' USING ERRCODE='23514'; END IF;
  IF p_side='sell' AND coalesce(owned,0)<p_shares THEN RAISE EXCEPTION 'Not enough shares to sell.' USING ERRCODE='23514'; END IF;
  gross:=round(company.price*p_shares,2);fee:=greatest(1.00::numeric,round(gross*0.01,2));
  IF p_side='sell' AND gross-fee<=0 THEN RAISE EXCEPTION 'Sale value is too small after the trading fee.' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('symbol',p_symbol,'side',p_side,'shares',p_shares,'unit_price',company.price,
    'gross_amount',gross,'fee',fee,'cash_amount',CASE WHEN p_side='buy' THEN gross+fee ELSE gross-fee END,
    'expires_at',company.updated_at+interval '15 minutes');
END; $$;
REVOKE ALL ON FUNCTION public.quote_stock(text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.quote_stock(text,text,integer) TO authenticated;

CREATE FUNCTION public.trade_stock(p_symbol text,p_side text,p_shares integer,p_expected_price numeric,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE citizen uuid;existing public.stock_market_trades;wallet public.citizen_private;company public.stock_market_companies;
  position public.stock_market_positions;gross numeric(12,2);fee numeric(12,2);cashflow numeric(12,2);
  next_balance numeric(12,2);next_shares integer;next_cost numeric(12,4);flag text;result jsonb;trade_id bigint;
BEGIN
  SELECT id INTO citizen FROM public.citizens WHERE auth_user_id=auth.uid();
  IF citizen IS NULL THEN RAISE EXCEPTION 'A signed-in citizen is required.' USING ERRCODE='42501'; END IF;
  IF p_symbol IS NULL OR p_side IS NULL OR p_side NOT IN ('buy','sell') OR p_shares IS NULL OR p_shares NOT BETWEEN 1 AND 1000 OR p_expected_price IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'Select a listed company, order side, whole shares (1–1,000), confirmed price, and request ID.' USING ERRCODE='22023'; END IF;
  SELECT * INTO existing FROM public.stock_market_trades WHERE citizen_id=citizen AND request_id=p_request_id;
  IF FOUND THEN
    IF (existing.symbol,existing.side,existing.shares) IS DISTINCT FROM (p_symbol,p_side,p_shares) THEN
      RAISE EXCEPTION 'This request ID was already used for a different trade.' USING ERRCODE='23505'; END IF;
    RETURN jsonb_build_object('duplicate',true,'symbol',existing.symbol,'side',existing.side,'shares',existing.shares,
      'unit_price',existing.unit_price,'fee',existing.fee,'net_amount',existing.net_amount,'balance_after',existing.balance_after);
  END IF;
  -- Lock wallet before position so simultaneous orders cannot overspend or sell twice.
  SELECT * INTO wallet FROM public.citizen_private WHERE citizen_id=citizen FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Citizen wallet not found.' USING ERRCODE='P0002'; END IF;
  -- Another request with the same idempotency key may have committed while this
  -- request waited for the wallet lock. Return it without applying cash again.
  SELECT * INTO existing FROM public.stock_market_trades WHERE citizen_id=citizen AND request_id=p_request_id;
  IF FOUND THEN
    IF (existing.symbol,existing.side,existing.shares) IS DISTINCT FROM (p_symbol,p_side,p_shares) THEN RAISE EXCEPTION 'This request ID was already used for a different trade.' USING ERRCODE='23505'; END IF;
    RETURN jsonb_build_object('duplicate',true,'symbol',existing.symbol,'side',existing.side,'shares',existing.shares,
      'unit_price',existing.unit_price,'fee',existing.fee,'net_amount',existing.net_amount,'balance_after',existing.balance_after);
  END IF;
  SELECT * INTO company FROM public.stock_market_companies WHERE symbol=p_symbol FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Company is not listed.' USING ERRCODE='22023'; END IF;
  IF company.price<>p_expected_price THEN RAISE EXCEPTION 'The market price changed. Review the new quote before trading.' USING ERRCODE='40001'; END IF;
  SELECT * INTO position FROM public.stock_market_positions WHERE citizen_id=citizen AND symbol=p_symbol FOR UPDATE;
  gross:=round(company.price*p_shares,2);
  fee:=greatest(1.00::numeric,round(gross*0.01,2));
  IF p_side='buy' THEN
    cashflow:=gross+fee;
    IF wallet.balance<cashflow THEN RAISE EXCEPTION 'Insufficient balance for this order and fee.' USING ERRCODE='23514'; END IF;
    next_balance:=round(wallet.balance-cashflow,2);
    next_shares:=coalesce(position.shares,0)+p_shares;
    next_cost:=round((coalesce(position.average_cost,0)*coalesce(position.shares,0)+cashflow)/next_shares,4);
  ELSE
    IF position.shares IS NULL OR position.shares<p_shares THEN RAISE EXCEPTION 'Not enough shares to sell.' USING ERRCODE='23514'; END IF;
    cashflow:=gross-fee;
    IF cashflow<=0 THEN RAISE EXCEPTION 'Sale value is too small after the trading fee.' USING ERRCODE='23514'; END IF;
    next_balance:=round(wallet.balance+cashflow,2);
    next_shares:=position.shares-p_shares;
    next_cost:=position.average_cost;
  END IF;
  IF next_balance>9999999999.99 THEN RAISE EXCEPTION 'Wallet balance limit exceeded.' USING ERRCODE='22003'; END IF;
  flag:=current_setting('app.store_purchase_authorized',true);
  PERFORM set_config('app.store_purchase_authorized','on',true);
  UPDATE public.citizen_private SET balance=next_balance WHERE citizen_id=citizen;
  PERFORM set_config('app.store_purchase_authorized',coalesce(flag,'off'),true);
  IF p_side='buy' THEN
    INSERT INTO public.stock_market_positions(citizen_id,symbol,shares,average_cost) VALUES(citizen,p_symbol,next_shares,next_cost)
      ON CONFLICT(citizen_id,symbol) DO UPDATE SET shares=excluded.shares,average_cost=excluded.average_cost,updated_at=now();
  ELSIF next_shares=0 THEN DELETE FROM public.stock_market_positions WHERE citizen_id=citizen AND symbol=p_symbol;
  ELSE UPDATE public.stock_market_positions SET shares=next_shares,updated_at=now() WHERE citizen_id=citizen AND symbol=p_symbol;
  END IF;
  INSERT INTO public.stock_market_trades(citizen_id,symbol,side,shares,unit_price,gross_amount,fee,net_amount,balance_after,request_id)
    VALUES(citizen,p_symbol,p_side,p_shares,company.price,gross,fee,cashflow,next_balance,p_request_id) RETURNING id INTO trade_id;
  IF to_regprocedure('public.award_citizen_xp(uuid,text,text)') IS NOT NULL THEN
    PERFORM 1 FROM public.xp_activity_rules WHERE activity_key='stock_trade' AND enabled FOR SHARE;
    IF FOUND THEN PERFORM public.award_citizen_xp(citizen,'stock_trade',trade_id::text); END IF;
  END IF;
  result:=jsonb_build_object('duplicate',false,'symbol',p_symbol,'side',p_side,'shares',p_shares,
    'unit_price',company.price,'gross_amount',gross,'fee',fee,'net_amount',cashflow,'balance_after',next_balance);
  IF to_regprocedure('public.emit_game_notification(uuid,text,text,text,text,uuid,text,uuid,jsonb)') IS NOT NULL THEN
    PERFORM public.emit_game_notification(citizen,'account'::text,CASE WHEN p_side='buy' THEN 'Stock purchase complete' ELSE 'Shares sold' END,
      p_side||' '||p_shares||' shares of '||p_symbol||' at $'||company.price||'. Trading fee: $'||fee||'.',
      'stockmarket'::text,NULL::uuid,'stock-trade:'||trade_id::text);
  END IF;
  IF to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN
    PERFORM realtime.send(jsonb_build_object('trade',true),'balance_changed','citizen-balance:'||(SELECT auth_user_id FROM public.citizens WHERE id=citizen)::text,true);
  END IF;
  RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.trade_stock(text,text,integer,numeric,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.trade_stock(text,text,integer,numeric,uuid) TO authenticated;

CREATE FUNCTION public.advance_stock_market() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE changed integer;
BEGIN
  UPDATE public.stock_market_companies SET
    previous_close=CASE WHEN market_day<(now() AT TIME ZONE 'UTC')::date THEN price ELSE previous_close END,
    market_day=(now() AT TIME ZONE 'UTC')::date,
    price=greatest(0.01,round((price*(1+(random()*0.06-0.03)))::numeric,2)),updated_at=now();
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN changed;
END; $$;
REVOKE ALL ON FUNCTION public.advance_stock_market() FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    PERFORM cron.schedule('tyranny-stock-market','*/15 * * * *','SELECT public.advance_stock_market()');
  END IF;
END; $$;
DO $$ BEGIN
  IF to_regprocedure('public.capture_world_activity()') IS NOT NULL THEN
    CREATE TRIGGER audit_world_activity AFTER INSERT ON public.stock_market_trades
      FOR EACH ROW EXECUTE FUNCTION public.capture_world_activity('economy','Stock market trade','symbol,side,shares,unit_price,gross_amount,fee','');
  END IF;
END; $$;
COMMIT;
