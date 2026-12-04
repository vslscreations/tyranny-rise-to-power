-- TEC Citizen Management Phase 1: forward financial change capture and owner-only investigation RPCs.
-- No existing balances are changed. Existing wallets receive a verified cutover snapshot;
-- every wallet mutation after this migration is recorded from citizen_private itself.
BEGIN;

CREATE TABLE public.tec_financial_balance_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_xid xid NOT NULL,
  citizen_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  event_kind text NOT NULL CHECK (event_kind IN ('opening_balance','balance_change')),
  amount numeric(12,2) NOT NULL,
  previous_balance numeric(12,2),
  resulting_balance numeric(12,2) NOT NULL,
  source_application text NOT NULL DEFAULT 'unclassified',
  transaction_category text NOT NULL DEFAULT 'unclassified_cash_change',
  monetary_effect text NOT NULL DEFAULT 'unclassified' CHECK (monetary_effect IN
    ('opening_snapshot','money_creation','money_removal','citizen_transfer','gambling_net','asset_purchase','asset_sale_proceeds','unclassified')),
  settlement_reference text,
  related_citizen_id uuid,
  administrative_adjustment_reference uuid,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail)='object'),
  attribution text NOT NULL DEFAULT 'unclassified' CHECK (attribution IN ('source_ledger','opening_snapshot','unclassified'))
);
CREATE INDEX tec_financial_events_citizen_page ON public.tec_financial_balance_events(citizen_id,id DESC);
CREATE INDEX tec_financial_events_citizen_date ON public.tec_financial_balance_events(citizen_id,occurred_at DESC,id DESC);
CREATE INDEX tec_financial_events_date ON public.tec_financial_balance_events(occurred_at DESC,id DESC);
ALTER TABLE public.tec_financial_balance_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tec_financial_balance_events FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE public.tec_financial_opening_balances (
  citizen_id uuid PRIMARY KEY,
  balance numeric(12,2) NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  through_event_id bigint NOT NULL DEFAULT 0,
  coverage_kind text NOT NULL DEFAULT 'verified_cutover_snapshot'
    CHECK (coverage_kind IN ('verified_cutover_snapshot','wallet_created_after_cutover'))
);
ALTER TABLE public.tec_financial_opening_balances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tec_financial_opening_balances FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE public.tec_investigation_access_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  requester_citizen_id uuid NOT NULL,
  requester_auth_user_id uuid NOT NULL,
  operation text NOT NULL,
  target_citizen_id uuid,
  filter_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  db_role text NOT NULL DEFAULT current_user
);
CREATE INDEX tec_access_audit_target_page ON public.tec_investigation_access_audit(target_citizen_id,id DESC);
ALTER TABLE public.tec_investigation_access_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tec_investigation_access_audit FROM PUBLIC,anon,authenticated,service_role;

CREATE INDEX IF NOT EXISTS tec_citizen_name_prefix ON public.citizens(lower(public_name) text_pattern_ops);
CREATE INDEX IF NOT EXISTS tec_world_activity_actor_page ON public.world_activity(actor_id,id DESC);
CREATE INDEX IF NOT EXISTS tec_world_activity_subject_page ON public.world_activity(subject_id,id DESC);
CREATE INDEX IF NOT EXISTS tec_imap_encounter_citizen_time ON public.imap_encounters(citizen_id,(coalesce(resolved_at,assigned_at)) DESC,id DESC);
CREATE INDEX IF NOT EXISTS tec_imap_gifts_giver_page ON public.imap_social_gifts(giver_citizen_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS tec_imap_gifts_recipient_page ON public.imap_social_gifts(recipient_citizen_id,created_at DESC,id DESC);

CREATE FUNCTION public.tec_capture_balance_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO public.tec_financial_balance_events(source_xid,citizen_id,event_kind,amount,previous_balance,resulting_balance,
    source_application,transaction_category,monetary_effect,detail,attribution)
  VALUES(pg_current_xact_id()::xid,NEW.citizen_id,'opening_balance',NEW.balance,NULL,NEW.balance,
    'account','opening_balance','opening_snapshot',jsonb_build_object('coverage','wallet_created_after_cutover'),'opening_snapshot');
  RETURN NEW;
END; $$;

CREATE FUNCTION public.tec_capture_balance_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE delta numeric(12,2); app_name text; category_name text;
BEGIN
  delta:=NEW.balance-OLD.balance;
  IF delta=0 THEN RETURN NEW; END IF;
  IF current_setting('app.owner_balance_adjustment',true)='on' THEN
    app_name:='administration'; category_name:='administrative_adjustment';
  ELSIF current_setting('app.level_reward_credit',true)='on' THEN
    app_name:='leveling'; category_name:='level_reward';
  ELSIF current_setting('app.moneytree_reward_credit',true)='on' THEN
    app_name:='moneytree'; category_name:='reward_credit';
  ELSIF current_setting('app.imap_reward_credit',true)='on' THEN
    app_name:='imap'; category_name:='encounter_settlement_or_transfer';
  ELSIF current_setting('app.store_purchase_authorized',true)='on' THEN
    app_name:='authorized_economy'; category_name:='store_casino_or_stock_settlement';
  ELSE
    app_name:='server'; category_name:='unclassified_cash_change';
  END IF;
  INSERT INTO public.tec_financial_balance_events(source_xid,citizen_id,event_kind,amount,previous_balance,resulting_balance,
    source_application,transaction_category,detail)
  VALUES(pg_current_xact_id()::xid,NEW.citizen_id,'balance_change',delta,OLD.balance,NEW.balance,app_name,category_name,
    jsonb_build_object('context_flag',CASE
      WHEN current_setting('app.owner_balance_adjustment',true)='on' THEN 'owner_balance_adjustment'
      WHEN current_setting('app.level_reward_credit',true)='on' THEN 'level_reward_credit'
      WHEN current_setting('app.moneytree_reward_credit',true)='on' THEN 'moneytree_reward_credit'
      WHEN current_setting('app.imap_reward_credit',true)='on' THEN 'imap_reward_credit'
      WHEN current_setting('app.store_purchase_authorized',true)='on' THEN 'store_purchase_authorized'
      ELSE NULL END));
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.tec_capture_balance_insert(),public.tec_capture_balance_update() FROM PUBLIC,anon,authenticated,service_role;

-- Hold wallet writes while installing capture and snapshotting the already-existing balance.
LOCK TABLE public.citizen_private IN ACCESS EXCLUSIVE MODE;
CREATE TRIGGER tec_capture_wallet_opening AFTER INSERT ON public.citizen_private
  FOR EACH ROW EXECUTE FUNCTION public.tec_capture_balance_insert();
CREATE TRIGGER tec_capture_wallet_changes AFTER UPDATE OF balance ON public.citizen_private
  FOR EACH ROW WHEN (OLD.balance IS DISTINCT FROM NEW.balance)
  EXECUTE FUNCTION public.tec_capture_balance_update();
INSERT INTO public.tec_financial_balance_events(source_xid,citizen_id,event_kind,amount,previous_balance,resulting_balance,
  source_application,transaction_category,monetary_effect,detail,attribution)
SELECT pg_current_xact_id()::xid,cp.citizen_id,'opening_balance',0,NULL,cp.balance,'account','opening_balance','opening_snapshot',
  jsonb_build_object('coverage','verified_cutover_snapshot'),'opening_snapshot' FROM public.citizen_private cp;
INSERT INTO public.tec_financial_opening_balances(citizen_id,balance,verified_at,through_event_id)
SELECT cp.citizen_id,cp.balance,clock_timestamp(),coalesce((SELECT max(e.id) FROM public.tec_financial_balance_events e WHERE e.citizen_id=cp.citizen_id),0)
FROM public.citizen_private cp;

-- At transaction end, join the captured wallet delta to the authoritative settlement receipt
-- written by the same database transaction. This avoids maintaining duplicate financial ledgers.
CREATE FUNCTION public.tec_attribute_financial_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record;
BEGIN
  IF NEW.event_kind='opening_balance' THEN RETURN NULL; END IF;
  SELECT x.* INTO a FROM (
    SELECT 1 priority,'administration'::text app,'administrative_adjustment'::text category,
      CASE WHEN NEW.amount>0 THEN 'money_creation' ELSE 'money_removal' END effect,
      oba.id::text ref,oba.target_citizen_id related,oba.id admin_ref,
      jsonb_build_object('reason',oba.reason,'amount',oba.amount,'balance_before',oba.balance_before,'balance_after',oba.balance_after) detail
      FROM public.owner_balance_adjustments oba WHERE oba.target_citizen_id=NEW.citizen_id AND oba.amount=NEW.amount
        -- owner_adjust_citizen_balance writes its row inside an exception block (a subtransaction with its own xid),
        -- so also accept the row written in this same transaction with the exact before/after balances.
        AND (oba.xmin=NEW.source_xid OR (oba.created_at=now() AND oba.balance_before=NEW.previous_balance
          AND oba.balance_after=NEW.resulting_balance))
    UNION ALL
    SELECT 2,'imap','citizen_transfer','citizen_transfer',g.id::text,
      CASE WHEN g.giver_citizen_id=NEW.citizen_id THEN g.recipient_citizen_id ELSE g.giver_citizen_id END,
      NULL::uuid,jsonb_build_object('direction',CASE WHEN g.giver_citizen_id=NEW.citizen_id THEN 'sent' ELSE 'received' END,'amount',g.amount)
      FROM public.imap_social_gifts g WHERE g.xmin=NEW.source_xid
        AND ((g.giver_citizen_id=NEW.citizen_id AND NEW.amount=-g.amount) OR (g.recipient_citizen_id=NEW.citizen_id AND NEW.amount=g.amount))
    UNION ALL
    SELECT 3,'casino','gambling_net','gambling_net',l.id::text,NULL::uuid,NULL::uuid,
      jsonb_build_object('game_type',l.game_type,'wager',l.wager,'payout',l.payout,'net_change',l.net_change,'status',l.status,'idempotency_key',l.idempotency_key)
      FROM public.lucky7_transaction_history l WHERE l.citizen_id=NEW.citizen_id AND l.xmin=NEW.source_xid AND l.net_change=NEW.amount
    UNION ALL
    SELECT 4,'stock_exchange',CASE WHEN s.side='buy' THEN 'stock_purchase' ELSE 'stock_sale_proceeds' END,
      CASE WHEN s.side='buy' THEN 'asset_purchase' ELSE 'asset_sale_proceeds' END,
      s.id::text,NULL::uuid,NULL::uuid,
      jsonb_build_object('symbol',s.symbol,'side',s.side,'shares',s.shares,'unit_price',s.unit_price,'gross_amount',s.gross_amount,'fee',s.fee,'net_amount',s.net_amount,'profit_not_recorded',s.side='sell')
      FROM public.stock_market_trades s WHERE s.citizen_id=NEW.citizen_id AND s.xmin=NEW.source_xid
        AND (CASE WHEN s.side='buy' THEN -s.net_amount ELSE s.net_amount END)=NEW.amount
    UNION ALL
    SELECT 5,'store','store_purchase','money_removal',p.id::text,NULL::uuid,NULL::uuid,
      jsonb_build_object('item_name',p.item_name,'quantity',p.quantity,'subtotal',p.original_total,'tax',p.tax_amount,'total',p.final_amount,'status',p.status)
      FROM public.store_purchases p WHERE p.citizen_id=NEW.citizen_id AND p.xmin=NEW.source_xid AND -p.final_amount=NEW.amount
    UNION ALL
    SELECT 6,'imap',CASE WHEN r.category='financial' AND r.status='settled' THEN
        CASE WHEN NEW.amount>0 THEN 'imap_investment_payout' ELSE 'imap_investment_stake' END
      WHEN NEW.amount>0 THEN 'walking_or_encounter_reward' ELSE 'walking_or_encounter_loss' END,
      CASE WHEN r.category='financial' AND r.status='settled' THEN 'gambling_net'
        WHEN NEW.amount>0 THEN 'money_creation' ELSE 'money_removal' END,r.id::text,NULL::uuid,NULL::uuid,
      jsonb_build_object('kind',r.kind,'encounter_id',r.encounter_id,'category',r.category,'status',r.status,'cash_credit',r.cash,'cash_debit',r.debit,'xp',r.xp)
      FROM public.imap_reward_ledger r WHERE r.citizen_id=NEW.citizen_id AND r.xmin=NEW.source_xid
        AND ((NEW.amount>0 AND r.cash=NEW.amount) OR (NEW.amount<0 AND -r.debit=NEW.amount))
    UNION ALL
    SELECT 7,'moneytree','moneytree_reward','money_creation',m.id::text,NULL::uuid,NULL::uuid,
      jsonb_build_object('contribution_key',m.contribution_key,'reward_category',m.reward_category,'amount',m.amount)
      FROM public.moneytree_reward_ledger m WHERE m.citizen_id=NEW.citizen_id AND m.xmin=NEW.source_xid AND m.amount=NEW.amount
    UNION ALL
    SELECT 8,'moneytree','daily_clock_in_reward','money_creation',c.id::text,NULL::uuid,NULL::uuid,
      jsonb_build_object('window_start',c.window_start,'reward_amount',c.reward_amount)
      FROM public.moneytree_clock_in_claims c WHERE c.citizen_id=NEW.citizen_id AND c.xmin=NEW.source_xid AND c.reward_amount=NEW.amount
    UNION ALL
    SELECT 9,'leveling','level_reward','money_creation',r.xp_event_id::text,NULL::uuid,NULL::uuid,
      jsonb_build_object('level_count',count(*),'levels',jsonb_agg(r.level ORDER BY r.level),'amount',sum(r.amount))
      FROM public.citizen_level_rewards r WHERE r.citizen_id=NEW.citizen_id AND r.xmin=NEW.source_xid
      GROUP BY r.xp_event_id HAVING sum(r.amount)=NEW.amount
  ) x ORDER BY x.priority LIMIT 1;
  IF FOUND THEN
    UPDATE public.tec_financial_balance_events SET source_application=a.app,transaction_category=a.category,monetary_effect=a.effect,
      settlement_reference=a.ref,related_citizen_id=a.related,administrative_adjustment_reference=a.admin_ref,
      detail=detail||a.detail,attribution='source_ledger' WHERE id=NEW.id;
  END IF;
  RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION public.tec_attribute_financial_event() FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.tec_capture_balance_insert() OWNER TO postgres;
ALTER FUNCTION public.tec_capture_balance_update() OWNER TO postgres;
ALTER FUNCTION public.tec_attribute_financial_event() OWNER TO postgres;
CREATE CONSTRAINT TRIGGER tec_attribute_financial_event_after_insert
  AFTER INSERT ON public.tec_financial_balance_events DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.tec_attribute_financial_event();

CREATE FUNCTION public.tec_authorized_owner() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE='28000'; END IF;
  SELECT c.id INTO actor FROM public.citizens c JOIN public.moneytree_owners o ON o.citizen_id=c.id WHERE c.auth_user_id=auth.uid();
  IF actor IS NULL THEN RAISE EXCEPTION 'Owner access required.' USING ERRCODE='42501'; END IF;
  RETURN actor;
END; $$;
REVOKE ALL ON FUNCTION public.tec_authorized_owner() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.tec_audit_access(p_actor uuid,p_operation text,p_target uuid,p_filter jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  INSERT INTO public.tec_investigation_access_audit(requester_citizen_id,requester_auth_user_id,operation,target_citizen_id,filter_summary)
  VALUES(p_actor,auth.uid(),p_operation,p_target,coalesce(p_filter,'{}'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.tec_audit_access(uuid,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.tec_reconcile_balance(p_citizen uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; current_value numeric(12,2); opening public.tec_financial_opening_balances%ROWTYPE;
  ledger_total numeric(20,2); reconstructed numeric(20,2); latest_event bigint;
BEGIN
  actor:=public.tec_authorized_owner();
  SELECT balance INTO current_value FROM public.citizen_private WHERE citizen_id=p_citizen;
  IF NOT FOUND THEN RAISE EXCEPTION 'Citizen account not found.' USING ERRCODE='P0002'; END IF;
  SELECT * INTO opening FROM public.tec_financial_opening_balances WHERE citizen_id=p_citizen;
  IF FOUND THEN
    SELECT coalesce(sum(amount),0),coalesce(max(id),opening.through_event_id) INTO ledger_total,latest_event
      FROM public.tec_financial_balance_events WHERE citizen_id=p_citizen AND id>opening.through_event_id;
    reconstructed:=opening.balance+ledger_total;
  ELSE
    SELECT coalesce(sum(amount),0),coalesce(max(id),0) INTO reconstructed,latest_event
      FROM public.tec_financial_balance_events WHERE citizen_id=p_citizen;
    ledger_total:=reconstructed;
    opening.verified_at:=NULL;
  END IF;
  PERFORM public.tec_audit_access(actor,'reconcile_balance',p_citizen,jsonb_build_object('latest_event_id',latest_event));
  RETURN jsonb_build_object('citizen_id',p_citizen,'authoritative_balance',current_value,'reconstructed_balance',reconstructed,
    'discrepancy',round(current_value-reconstructed,2),'reconciled',current_value=reconstructed,
    'coverage_start',opening.verified_at,'coverage_kind',coalesce(opening.coverage_kind,'wallet_created_after_cutover'),
    'events_since_opening',ledger_total,'latest_event_id',latest_event,'historical_completeness','not_claimed_before_coverage_start');
END; $$;

CREATE FUNCTION public.tec_search_citizens(p_query text,p_limit integer DEFAULT 25,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; term text:=btrim(coalesce(p_query,'')); result jsonb;
BEGIN
  actor:=public.tec_authorized_owner();
  IF char_length(term)<2 OR char_length(term)>80 OR p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Use a 2–80 character search, limit 1–100, and offset 0–10,000.' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.public_name,x.citizen_id),'[]'::jsonb) INTO result FROM (
    SELECT c.id citizen_id,c.public_name,c.registration_date FROM public.citizens c
     WHERE c.id::text=term OR lower(c.public_name) LIKE lower(term)||'%'
     ORDER BY lower(c.public_name),c.id LIMIT p_limit OFFSET p_offset
  ) x;
  PERFORM public.tec_audit_access(actor,'search_citizens',NULL,jsonb_build_object('query_length',char_length(term),'limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',result,'limit',p_limit,'offset',p_offset);
END; $$;

CREATE FUNCTION public.tec_citizen_summary(p_citizen uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; result jsonb;
BEGIN
  actor:=public.tec_authorized_owner();
  SELECT jsonb_build_object('citizen_id',c.id,'public_name',c.public_name,'registered_at',c.registration_date,
    'profession',cp.profession,'social_class',cp.social_class,'education',cp.education,'account_status',cp.account_status,
    'balance',cp.balance,'reconciliation',public.tec_reconcile_balance(c.id),
    'total_xp',x.total_xp,'reputation',r.score)
  INTO result FROM public.citizens c JOIN public.citizen_private cp ON cp.citizen_id=c.id
  LEFT JOIN public.citizen_xp x ON x.citizen_id=c.id
  LEFT JOIN citizen_reputation.accounts r ON r.citizen_id=c.id WHERE c.id=p_citizen;
  IF result IS NULL THEN RAISE EXCEPTION 'Citizen not found.' USING ERRCODE='P0002'; END IF;
  PERFORM public.tec_audit_access(actor,'citizen_summary',p_citizen);
  RETURN result;
END; $$;

CREATE FUNCTION public.tec_financial_transactions(p_citizen uuid,p_from timestamptz DEFAULT NULL,p_to timestamptz DEFAULT NULL,
  p_before_id bigint DEFAULT NULL,p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; result jsonb; upper_bound timestamptz:=coalesce(p_to,clock_timestamp()); lower_bound timestamptz:=coalesce(p_from,upper_bound-interval '90 days');
BEGIN
  actor:=public.tec_authorized_owner();
  IF lower_bound>upper_bound OR upper_bound-lower_bound>interval '90 days' OR p_limit NOT BETWEEN 1 AND 100 OR p_before_id<1 THEN
    RAISE EXCEPTION 'Financial history requires an ordered range of at most 90 days and a limit of 1–100.' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id DESC),'[]'::jsonb) INTO result FROM (
    SELECT id,citizen_id,occurred_at,event_kind,source_application,transaction_category,amount,monetary_effect,related_citizen_id,
      settlement_reference,previous_balance,resulting_balance,administrative_adjustment_reference,detail,attribution
    FROM public.tec_financial_balance_events WHERE citizen_id=p_citizen AND occurred_at>=lower_bound AND occurred_at<=upper_bound
      AND (p_before_id IS NULL OR id<p_before_id) ORDER BY id DESC LIMIT p_limit
  ) x;
  PERFORM public.tec_audit_access(actor,'financial_transactions',p_citizen,jsonb_build_object('from',lower_bound,'to',upper_bound,'before_id',p_before_id,'limit',p_limit));
  RETURN jsonb_build_object('items',result,'from',lower_bound,'to',upper_bound,'limit',p_limit);
END; $$;

CREATE FUNCTION public.tec_financial_breakdown(p_citizen uuid,p_from timestamptz DEFAULT NULL,p_to timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; upper_bound timestamptz:=coalesce(p_to,clock_timestamp()); lower_bound timestamptz:=coalesce(p_from,upper_bound-interval '90 days'); result jsonb;
BEGIN
  actor:=public.tec_authorized_owner();
  IF lower_bound>upper_bound OR upper_bound-lower_bound>interval '90 days' THEN RAISE EXCEPTION 'Date range may not exceed 90 days.' USING ERRCODE='22023'; END IF;
  WITH events AS (SELECT amount,transaction_category FROM public.tec_financial_balance_events
    WHERE citizen_id=p_citizen AND event_kind='balance_change' AND occurred_at>=lower_bound AND occurred_at<=upper_bound),
  totals AS (SELECT coalesce(sum(amount) FILTER(WHERE amount>0),0) credits,
      coalesce(-sum(amount) FILTER(WHERE amount<0),0) deductions,coalesce(sum(amount),0) net FROM events),
  grouped AS (SELECT coalesce(jsonb_object_agg(transaction_category,category_net),'{}'::jsonb) categories
      FROM (SELECT transaction_category,sum(amount) category_net FROM events GROUP BY transaction_category) x)
  SELECT jsonb_build_object('credits',totals.credits,'deductions',totals.deductions,'net',totals.net,
    'categories',grouped.categories,'from',lower_bound,'to',upper_bound) INTO result FROM totals CROSS JOIN grouped;
  PERFORM public.tec_audit_access(actor,'financial_breakdown',p_citizen,jsonb_build_object('from',lower_bound,'to',upper_bound));
  RETURN result;
END; $$;

CREATE FUNCTION public.tec_inspect_financial_transaction(p_event_id bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; result jsonb; target uuid;
BEGIN
  actor:=public.tec_authorized_owner();
  SELECT to_jsonb(e),e.citizen_id INTO result,target FROM public.tec_financial_balance_events e WHERE e.id=p_event_id;
  IF result IS NULL THEN RAISE EXCEPTION 'Financial transaction not found.' USING ERRCODE='P0002'; END IF;
  PERFORM public.tec_audit_access(actor,'inspect_financial_transaction',target,jsonb_build_object('event_id',p_event_id));
  RETURN result;
END; $$;

CREATE FUNCTION public.tec_related_transfers(p_citizen uuid,p_limit integer DEFAULT 50,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; result jsonb;
BEGIN
  actor:=public.tec_authorized_owner();
  IF p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid transfer page.' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC),'[]'::jsonb) INTO result FROM (
    SELECT g.id,g.created_at,g.giver_citizen_id,g.recipient_citizen_id,g.amount,g.request_id,g.giver_balance_after,g.recipient_balance_after
    FROM public.imap_social_gifts g WHERE g.giver_citizen_id=p_citizen OR g.recipient_citizen_id=p_citizen
    ORDER BY g.created_at DESC,g.id DESC LIMIT p_limit OFFSET p_offset
  ) x;
  PERFORM public.tec_audit_access(actor,'related_transfers',p_citizen,jsonb_build_object('limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',result,'limit',p_limit,'offset',p_offset);
END; $$;

CREATE FUNCTION public.tec_activity_timeline(p_citizen uuid,p_from timestamptz DEFAULT NULL,p_to timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 50,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; upper_bound timestamptz:=coalesce(p_to,clock_timestamp()); lower_bound timestamptz:=coalesce(p_from,upper_bound-interval '90 days'); result jsonb;
BEGIN
  actor:=public.tec_authorized_owner();
  IF lower_bound>upper_bound OR upper_bound-lower_bound>interval '90 days' OR p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Activity history requires an ordered range of at most 90 days and a limit of 1–100.' USING ERRCODE='22023'; END IF;
  WITH events AS (
    SELECT w.id::text event_id,w.occurred_at,w.category,w.action,w.actor_id,w.actor_name,w.subject_id,w.subject_name,
      w.entity_type,w.entity_id,w.summary,w.details
    FROM public.world_activity w WHERE (w.actor_id=p_citizen OR w.subject_id=p_citizen)
      AND w.occurred_at>=lower_bound AND w.occurred_at<=upper_bound
      AND w.entity_type NOT IN ('messages','message_threads','social_chat_messages','citizen_private','web_push_subscriptions')
    UNION ALL
    SELECT 'encounter:'||e.id::text,coalesce(e.resolved_at,e.assigned_at),'imap',e.status,NULL::uuid,'System / server',
      e.citizen_id,c.public_name,'imap_encounter',e.id::text,'iMap encounter '||e.status,
      jsonb_build_object('category',e.category,'choice_key',e.choice_key,'settlement',e.settlement,'assigned_at',e.assigned_at,'resolved_at',e.resolved_at)
    FROM public.imap_encounters e JOIN public.citizens c ON c.id=e.citizen_id
    WHERE e.citizen_id=p_citizen AND coalesce(e.resolved_at,e.assigned_at)>=lower_bound AND coalesce(e.resolved_at,e.assigned_at)<=upper_bound
    UNION ALL
    SELECT 'reputation:'||r.id::text,r.applied_at,'reputation','score_changed',NULL::uuid,'System / server',r.citizen_id,c.public_name,
      'reputation_event',r.id::text,'Reputation changed: '||r.event_type,
      jsonb_build_object('points',r.rule_points,'score_before',r.score_before,'score_after',r.score_after,'source_id',r.source_id::text)
    FROM citizen_reputation.events r JOIN public.citizens c ON c.id=r.citizen_id
    WHERE r.citizen_id=p_citizen AND r.applied_at>=lower_bound AND r.applied_at<=upper_bound
    UNION ALL
    SELECT 'financial:'||f.id::text,f.occurred_at,'economy',f.transaction_category,NULL::uuid,'System / server',f.citizen_id,c.public_name,
      'financial_transaction',f.id::text,CASE WHEN f.event_kind='opening_balance'
        THEN 'Verified opening balance snapshot ($'||f.resulting_balance::text||')'
        ELSE 'Cash '||CASE WHEN f.amount>=0 THEN 'credited' ELSE 'deducted' END||' ($'||abs(f.amount)::text||')' END,
      jsonb_build_object('amount',f.amount,'source_application',f.source_application,'settlement_reference',f.settlement_reference,'attribution',f.attribution)
    FROM public.tec_financial_balance_events f JOIN public.citizens c ON c.id=f.citizen_id
    WHERE f.citizen_id=p_citizen AND f.occurred_at>=lower_bound AND f.occurred_at<=upper_bound
  )
  SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.occurred_at DESC,page.event_id DESC),'[]'::jsonb) INTO result
  FROM (SELECT * FROM events ORDER BY occurred_at DESC,event_id DESC LIMIT p_limit OFFSET p_offset) page;
  PERFORM public.tec_audit_access(actor,'activity_timeline',p_citizen,jsonb_build_object('from',lower_bound,'to',upper_bound,'limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',result,'from',lower_bound,'to',upper_bound,'limit',p_limit,'offset',p_offset,
    'historical_coverage','world_activity and source ledgers available from their own recording dates; authentication events are not exposed by this interface');
END; $$;

ALTER FUNCTION public.tec_authorized_owner() OWNER TO postgres;
ALTER FUNCTION public.tec_audit_access(uuid,text,uuid,jsonb) OWNER TO postgres;
ALTER FUNCTION public.tec_reconcile_balance(uuid) OWNER TO postgres;
ALTER FUNCTION public.tec_search_citizens(text,integer,integer) OWNER TO postgres;
ALTER FUNCTION public.tec_citizen_summary(uuid) OWNER TO postgres;
ALTER FUNCTION public.tec_financial_transactions(uuid,timestamptz,timestamptz,bigint,integer) OWNER TO postgres;
ALTER FUNCTION public.tec_financial_breakdown(uuid,timestamptz,timestamptz) OWNER TO postgres;
ALTER FUNCTION public.tec_inspect_financial_transaction(bigint) OWNER TO postgres;
ALTER FUNCTION public.tec_related_transfers(uuid,integer,integer) OWNER TO postgres;
ALTER FUNCTION public.tec_activity_timeline(uuid,timestamptz,timestamptz,integer,integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tec_reconcile_balance(uuid),public.tec_search_citizens(text,integer,integer),
  public.tec_citizen_summary(uuid),public.tec_financial_transactions(uuid,timestamptz,timestamptz,bigint,integer),
  public.tec_financial_breakdown(uuid,timestamptz,timestamptz),public.tec_inspect_financial_transaction(bigint),
  public.tec_related_transfers(uuid,integer,integer),public.tec_activity_timeline(uuid,timestamptz,timestamptz,integer,integer)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.tec_reconcile_balance(uuid),public.tec_search_citizens(text,integer,integer),
  public.tec_citizen_summary(uuid),public.tec_financial_transactions(uuid,timestamptz,timestamptz,bigint,integer),
  public.tec_financial_breakdown(uuid,timestamptz,timestamptz),public.tec_inspect_financial_transaction(bigint),
  public.tec_related_transfers(uuid,integer,integer),public.tec_activity_timeline(uuid,timestamptz,timestamptz,integer,integer)
  TO authenticated;
COMMIT;
