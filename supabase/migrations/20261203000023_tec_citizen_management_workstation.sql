-- TEC Citizen Management Phase 2: bounded read-only workstation contracts.
BEGIN;

CREATE INDEX IF NOT EXISTS tec_owner_adjustments_target_history
  ON public.owner_balance_adjustments(target_citizen_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS tec_inventory_citizen_page
  ON public.citizen_inventory(citizen_id,is_active,granted_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS tec_stock_positions_citizen
  ON public.stock_market_positions(citizen_id,symbol);
CREATE INDEX IF NOT EXISTS tec_citizen_handle_prefix
  ON public.citizen_social_handles(lower(handle) text_pattern_ops);
CREATE INDEX IF NOT EXISTS tec_moneytree_moderation_history
  ON public.moneytree_contributions(citizen_id,moderated_at DESC,id DESC)
  WHERE moderation_state IN ('approved','rejected');

CREATE OR REPLACE FUNCTION public.tec_financial_breakdown(p_citizen uuid,p_from timestamptz DEFAULT NULL,p_to timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; upper_bound timestamptz:=coalesce(p_to,clock_timestamp()); lower_bound timestamptz:=coalesce(p_from,upper_bound-interval '90 days'); result jsonb;
BEGIN
  actor:=public.tec_authorized_owner();
  IF lower_bound>upper_bound OR upper_bound-lower_bound>interval '90 days' THEN RAISE EXCEPTION 'Date range may not exceed 90 days.' USING ERRCODE='22023'; END IF;
  WITH events AS MATERIALIZED (SELECT amount,transaction_category,source_application,detail FROM public.tec_financial_balance_events
    WHERE citizen_id=p_citizen AND event_kind='balance_change' AND occurred_at>=lower_bound AND occurred_at<=upper_bound),
  totals AS (SELECT coalesce(sum(amount) FILTER(WHERE amount>0),0) credits,
      coalesce(-sum(amount) FILTER(WHERE amount<0),0) deductions,coalesce(sum(amount),0) net FROM events),
  category_totals AS (SELECT coalesce(jsonb_object_agg(transaction_category,category_net),'{}'::jsonb) categories
      FROM (SELECT transaction_category,sum(amount) category_net FROM events GROUP BY transaction_category) x),
  applications AS (SELECT coalesce(jsonb_agg(jsonb_build_object('application',source_application,'credits',credits,
      'deductions',deductions,'net',net) ORDER BY source_application),'[]'::jsonb) rows
    FROM (SELECT source_application,coalesce(sum(amount) FILTER(WHERE amount>0),0) credits,
      coalesce(-sum(amount) FILTER(WHERE amount<0),0) deductions,coalesce(sum(amount),0) net
      FROM events GROUP BY source_application) x)
  SELECT jsonb_build_object('credits',totals.credits,'deductions',totals.deductions,'net',totals.net,
    'categories',category_totals.categories,'applications',applications.rows,
    'gross_gambling_wagers',coalesce((SELECT sum(nullif(detail->>'wager','')::numeric) FROM events WHERE source_application='casino'),0),
    'gross_gambling_payouts',coalesce((SELECT sum(nullif(detail->>'payout','')::numeric) FROM events WHERE source_application='casino'),0),
    'net_gambling_result',coalesce((SELECT sum(amount) FROM events WHERE source_application='casino'),0),
    'stock_sale_proceeds',coalesce((SELECT sum(amount) FROM events WHERE transaction_category='stock_sale_proceeds'),0),
    'realized_stock_profit_available',false,'from',lower_bound,'to',upper_bound) INTO result
  FROM totals CROSS JOIN category_totals CROSS JOIN applications;
  PERFORM public.tec_audit_access(actor,'financial_breakdown',p_citizen,jsonb_build_object('from',lower_bound,'to',upper_bound));
  RETURN result;
END; $$;

-- Expose the cutover snapshot to the reusable workstation without changing the
-- meaning of the Phase 1 reconciliation fields.
CREATE OR REPLACE FUNCTION public.tec_reconcile_balance(p_citizen uuid) RETURNS jsonb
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
    ledger_total:=reconstructed; opening.verified_at:=NULL;
  END IF;
  PERFORM public.tec_audit_access(actor,'reconcile_balance',p_citizen,jsonb_build_object('latest_event_id',latest_event));
  RETURN jsonb_build_object('citizen_id',p_citizen,'authoritative_balance',current_value,
    'opening_balance',CASE WHEN opening.verified_at IS NOT NULL THEN opening.balance ELSE NULL END,
    'reconstructed_balance',reconstructed,'discrepancy',round(current_value-reconstructed,2),
    'reconciled',current_value=reconstructed,'coverage_start',opening.verified_at,
    'coverage_kind',coalesce(opening.coverage_kind,'wallet_created_after_cutover'),'events_since_opening',ledger_total,
    'latest_event_id',latest_event,'historical_completeness','not_claimed_before_coverage_start');
END; $$;

CREATE FUNCTION public.tec_directory_list(p_query text DEFAULT '',p_sort text DEFAULT 'name',p_direction text DEFAULT 'asc',
  p_status text DEFAULT NULL,p_reconciliation text DEFAULT 'all',p_limit integer DEFAULT 50,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; term text:=btrim(coalesce(p_query,'')); result jsonb; total integer;
BEGIN
  actor:=public.tec_authorized_owner();
  IF char_length(term)>80 OR p_sort NOT IN ('name','balance','created_at','last_activity','level')
     OR p_direction NOT IN ('asc','desc') OR p_reconciliation NOT IN ('all','reconciled','discrepancy','unavailable')
     OR p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Invalid directory filters.' USING ERRCODE='22023'; END IF;
  IF p_status IS NOT NULL AND char_length(p_status)>40 THEN RAISE EXCEPTION 'Invalid account status filter.' USING ERRCODE='22023'; END IF;
  WITH base AS MATERIALIZED (
    SELECT c.id citizen_id,c.public_name,h.handle,c.registration_date,cp.balance,cp.account_status::text account_status,
      cp.profession,cp.social_class,cp.education,coalesce(x.total_xp,0) total_xp,
      CASE WHEN x.citizen_id IS NULL THEN NULL ELSE (public.citizen_level_state(c.id)->>'level')::integer END level,
      o.balance opening_balance,o.verified_at coverage_start,
      CASE WHEN o.citizen_id IS NOT NULL THEN o.balance+coalesce(ch.after_opening,0)
        WHEN ch.all_events IS NOT NULL THEN ch.all_events ELSE NULL END expected_balance,
      CASE WHEN o.citizen_id IS NOT NULL THEN 'verified_cutover_snapshot'
        WHEN ch.all_events IS NOT NULL THEN 'wallet_created_after_cutover' ELSE NULL END coverage_kind,
      la.last_activity
    FROM public.citizens c JOIN public.citizen_private cp ON cp.citizen_id=c.id
    LEFT JOIN public.citizen_social_handles h ON h.citizen_id=c.id
    LEFT JOIN public.citizen_xp x ON x.citizen_id=c.id
    LEFT JOIN public.tec_financial_opening_balances o ON o.citizen_id=c.id
    LEFT JOIN LATERAL (SELECT sum(e.amount) FILTER(WHERE o.citizen_id IS NOT NULL AND e.id>o.through_event_id) after_opening,
        sum(e.amount) all_events FROM public.tec_financial_balance_events e WHERE e.citizen_id=c.id) ch ON true
    LEFT JOIN LATERAL (SELECT max(a.occurred_at) last_activity FROM (
        SELECT w.occurred_at FROM public.world_activity w WHERE w.actor_id=c.id OR w.subject_id=c.id
        UNION ALL SELECT f.occurred_at FROM public.tec_financial_balance_events f WHERE f.citizen_id=c.id
        UNION ALL SELECT coalesce(e.resolved_at,e.assigned_at) FROM public.imap_encounters e WHERE e.citizen_id=c.id
        UNION ALL SELECT r.applied_at FROM citizen_reputation.events r WHERE r.citizen_id=c.id
      ) a) la ON true
  ), filtered AS MATERIALIZED (
    SELECT b.*,CASE WHEN expected_balance IS NULL THEN 'unavailable'
      WHEN balance=expected_balance THEN 'reconciled' ELSE 'discrepancy' END reconciliation_status
    FROM base b WHERE (term='' OR lower(b.public_name) LIKE lower(term)||'%'
      OR (length(ltrim(term,'@'))>=2 AND lower(coalesce(b.handle,'')) LIKE lower(ltrim(term,'@'))||'%')
      OR b.citizen_id::text=lower(term))
      AND (p_status IS NULL OR b.account_status=p_status)
      AND (p_reconciliation='all' OR (p_reconciliation='reconciled' AND b.balance=b.expected_balance)
        OR (p_reconciliation='discrepancy' AND b.expected_balance IS NOT NULL AND b.balance<>b.expected_balance)
        OR (p_reconciliation='unavailable' AND b.expected_balance IS NULL))
  ), ranked AS (
    SELECT filtered.*,row_number() OVER (ORDER BY
      CASE WHEN p_sort='name' AND p_direction='asc' THEN lower(public_name) END ASC NULLS LAST,
      CASE WHEN p_sort='name' AND p_direction='desc' THEN lower(public_name) END DESC NULLS LAST,
      CASE WHEN p_sort='balance' AND p_direction='asc' THEN balance END ASC NULLS LAST,
      CASE WHEN p_sort='balance' AND p_direction='desc' THEN balance END DESC NULLS LAST,
      CASE WHEN p_sort='created_at' AND p_direction='asc' THEN registration_date END ASC NULLS LAST,
      CASE WHEN p_sort='created_at' AND p_direction='desc' THEN registration_date END DESC NULLS LAST,
      CASE WHEN p_sort='last_activity' AND p_direction='asc' THEN last_activity END ASC NULLS LAST,
      CASE WHEN p_sort='last_activity' AND p_direction='desc' THEN last_activity END DESC NULLS LAST,
      CASE WHEN p_sort='level' AND p_direction='asc' THEN level END ASC NULLS LAST,
      CASE WHEN p_sort='level' AND p_direction='desc' THEN level END DESC NULLS LAST,
      lower(public_name),citizen_id) page_rank FROM filtered
  ), page AS (SELECT * FROM ranked WHERE page_rank>p_offset AND page_rank<=p_offset+p_limit)
  SELECT (SELECT count(*)::integer FROM filtered),coalesce(jsonb_agg(to_jsonb(page)-'page_rank' ORDER BY page.page_rank),'[]'::jsonb)
    INTO total,result FROM page;
  total:=coalesce(total,0);
  PERFORM public.tec_audit_access(actor,'citizen_directory',NULL,jsonb_build_object('query_length',char_length(term),'sort',p_sort,
    'direction',p_direction,'status',p_status,'reconciliation',p_reconciliation,'limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',coalesce(result,'[]'::jsonb),'total',total,'limit',p_limit,'offset',p_offset,
    'has_more',p_offset+p_limit<total);
END; $$;

CREATE FUNCTION public.tec_profile_overview(p_citizen uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; result jsonb;
BEGIN
  actor:=public.tec_authorized_owner();
  IF NOT EXISTS(SELECT 1 FROM public.citizens WHERE id=p_citizen) THEN RAISE EXCEPTION 'Citizen not found.' USING ERRCODE='P0002'; END IF;
  SELECT public.tec_citizen_summary(p_citizen)||jsonb_build_object('handle',h.handle,
    'progression',CASE WHEN EXISTS(SELECT 1 FROM public.citizen_xp WHERE citizen_id=p_citizen)
      THEN public.citizen_level_state(p_citizen) ELSE '{}'::jsonb END,
    'assets',jsonb_build_object('store_inventory',coalesce((SELECT jsonb_agg(jsonb_build_object('item_name',i.item_name,'quantity',i.quantity,
      'granted_at',i.granted_at,'purchase_id',i.purchase_id) ORDER BY i.granted_at DESC)
      FROM public.citizen_inventory i WHERE i.citizen_id=p_citizen AND i.is_active),'[]'::jsonb),
      'stock_positions',coalesce((SELECT jsonb_agg(jsonb_build_object('symbol',p.symbol,'shares',p.shares,'average_cost',p.average_cost,'updated_at',p.updated_at) ORDER BY p.symbol)
      FROM public.stock_market_positions p WHERE p.citizen_id=p_citizen),'[]'::jsonb)),
    'activity_recording_started_at',(SELECT recording_started_at FROM public.world_activity_settings WHERE singleton))
    INTO result FROM public.citizen_social_handles h WHERE h.citizen_id=p_citizen;
  IF result IS NULL THEN
    SELECT public.tec_citizen_summary(p_citizen)||jsonb_build_object('handle',NULL,'progression',
      CASE WHEN EXISTS(SELECT 1 FROM public.citizen_xp WHERE citizen_id=p_citizen) THEN public.citizen_level_state(p_citizen) ELSE '{}'::jsonb END,
      'assets',jsonb_build_object('store_inventory',coalesce((SELECT jsonb_agg(jsonb_build_object('item_name',i.item_name,'quantity',i.quantity,'granted_at',i.granted_at,'purchase_id',i.purchase_id)
        ORDER BY i.granted_at DESC) FROM public.citizen_inventory i WHERE i.citizen_id=p_citizen AND i.is_active),'[]'::jsonb),
        'stock_positions',coalesce((SELECT jsonb_agg(jsonb_build_object('symbol',p.symbol,'shares',p.shares,'average_cost',p.average_cost,'updated_at',p.updated_at) ORDER BY p.symbol)
        FROM public.stock_market_positions p WHERE p.citizen_id=p_citizen),'[]'::jsonb)),
      'activity_recording_started_at',(SELECT recording_started_at FROM public.world_activity_settings WHERE singleton)) INTO result
      FROM public.citizen_private cp WHERE cp.citizen_id=p_citizen;
  END IF;
  IF result IS NULL THEN RAISE EXCEPTION 'Citizen not found.' USING ERRCODE='P0002'; END IF;
  PERFORM public.tec_audit_access(actor,'citizen_profile',p_citizen);
  RETURN result;
END; $$;

CREATE OR REPLACE FUNCTION public.tec_related_transfers(p_citizen uuid,p_limit integer DEFAULT 50,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; result jsonb; total integer;
BEGIN
  actor:=public.tec_authorized_owner();
  IF p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid transfer page.' USING ERRCODE='22023'; END IF;
  SELECT count(*)::integer INTO total FROM public.imap_social_gifts g
    WHERE g.giver_citizen_id=p_citizen OR g.recipient_citizen_id=p_citizen;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id DESC),'[]'::jsonb) INTO result FROM (
    SELECT g.id,g.created_at,g.giver_citizen_id,g.recipient_citizen_id,g.amount,g.request_id,g.giver_balance_after,g.recipient_balance_after
    FROM public.imap_social_gifts g WHERE g.giver_citizen_id=p_citizen OR g.recipient_citizen_id=p_citizen
    ORDER BY g.created_at DESC,g.id DESC LIMIT p_limit OFFSET p_offset
  ) x;
  PERFORM public.tec_audit_access(actor,'related_transfers',p_citizen,jsonb_build_object('limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',coalesce(result,'[]'::jsonb),'total',total,'limit',p_limit,'offset',p_offset);
END; $$;

CREATE FUNCTION public.tec_financial_transaction_search(p_citizen uuid,p_query text DEFAULT '',p_application text DEFAULT 'all',
  p_from timestamptz DEFAULT NULL,p_to timestamptz DEFAULT NULL,p_limit integer DEFAULT 50,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; term text:=btrim(coalesce(p_query,'')); upper_bound timestamptz:=coalesce(p_to,clock_timestamp());
  lower_bound timestamptz:=coalesce(p_from,upper_bound-interval '90 days'); result jsonb; total integer;
BEGIN
  actor:=public.tec_authorized_owner();
  IF char_length(term)>80 OR p_application NOT IN ('all','account','administration','authorized_economy','casino','imap','leveling','moneytree','server','stock_exchange','store')
     OR lower_bound>upper_bound OR upper_bound-lower_bound>interval '90 days' OR p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Invalid transaction search.' USING ERRCODE='22023'; END IF;
  WITH filtered AS MATERIALIZED (SELECT e.* FROM public.tec_financial_balance_events e
    WHERE e.citizen_id=p_citizen AND e.occurred_at>=lower_bound AND e.occurred_at<=upper_bound
      AND (p_application='all' OR e.source_application=p_application)
      AND (term='' OR e.transaction_category ILIKE '%'||term||'%' OR coalesce(e.settlement_reference,'') ILIKE '%'||term||'%'
        OR e.detail::text ILIKE '%'||term||'%')
  ), page AS (SELECT * FROM filtered ORDER BY id DESC LIMIT p_limit OFFSET p_offset)
  SELECT (SELECT count(*)::integer FROM filtered),coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.id DESC),'[]'::jsonb) INTO total,result FROM page;
  PERFORM public.tec_audit_access(actor,'financial_transaction_search',p_citizen,jsonb_build_object('query_length',char_length(term),
    'application',p_application,'from',lower_bound,'to',upper_bound,'limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',coalesce(result,'[]'::jsonb),'total',coalesce(total,0),'from',lower_bound,'to',upper_bound,'limit',p_limit,'offset',p_offset);
END; $$;

CREATE FUNCTION public.tec_activity_search(p_citizen uuid,p_from timestamptz DEFAULT NULL,p_to timestamptz DEFAULT NULL,
  p_application text DEFAULT 'all',p_type text DEFAULT 'all',p_limit integer DEFAULT 50,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; upper_bound timestamptz:=coalesce(p_to,clock_timestamp()); lower_bound timestamptz:=coalesce(p_from,upper_bound-interval '90 days'); result jsonb; total integer;
BEGIN
  actor:=public.tec_authorized_owner();
  IF lower_bound>upper_bound OR upper_bound-lower_bound>interval '90 days' OR p_application NOT IN ('all','administration','casino','economy','imap','moneytree','news','politics','reputation','social','stock_exchange','store')
     OR char_length(coalesce(p_type,''))>80 OR p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Invalid activity filters.' USING ERRCODE='22023'; END IF;
  WITH events AS (
    SELECT w.id::text event_id,w.occurred_at,w.category application,w.action activity_type,w.actor_id,w.actor_name,w.subject_id,w.subject_name,
      w.entity_type,w.entity_id,w.summary,w.details
    FROM public.world_activity w WHERE (w.actor_id=p_citizen OR w.subject_id=p_citizen)
      AND w.occurred_at BETWEEN lower_bound AND upper_bound
      AND w.entity_type NOT IN ('messages','message_threads','social_chat_messages','citizen_private','web_push_subscriptions',
        'moneytree_reward_ledger','moneytree_clock_in_claims','stock_market_trades','store_purchases','lucky7_transaction_history','owner_balance_adjustments')
    UNION ALL
    SELECT 'encounter:'||e.id::text,coalesce(e.resolved_at,e.assigned_at),'imap',e.status,NULL::uuid,'System / server',e.citizen_id,c.public_name,
      'imap_encounter',e.id::text,'iMap encounter '||e.status,jsonb_build_object('category',e.category,'choice_key',e.choice_key,'settlement',e.settlement,'assigned_at',e.assigned_at,'resolved_at',e.resolved_at)
    FROM public.imap_encounters e JOIN public.citizens c ON c.id=e.citizen_id
    WHERE e.citizen_id=p_citizen AND coalesce(e.resolved_at,e.assigned_at) BETWEEN lower_bound AND upper_bound
    UNION ALL
    SELECT 'reputation:'||r.id::text,r.applied_at,'reputation','score_changed',NULL::uuid,'System / server',r.citizen_id,c.public_name,
      'reputation_event',r.id::text,'Reputation changed: '||r.event_type,jsonb_build_object('points',r.rule_points,'score_before',r.score_before,'score_after',r.score_after,'source_id',r.source_id::text)
    FROM citizen_reputation.events r JOIN public.citizens c ON c.id=r.citizen_id
    WHERE r.citizen_id=p_citizen AND r.applied_at BETWEEN lower_bound AND upper_bound
    UNION ALL
    SELECT 'financial:'||f.id::text,f.occurred_at,CASE WHEN f.source_application='authorized_economy' THEN 'economy' ELSE f.source_application END,
      f.transaction_category,NULL::uuid,'System / server',f.citizen_id,c.public_name,'financial_transaction',f.id::text,
      CASE WHEN f.event_kind='opening_balance' THEN 'Verified opening balance snapshot ($'||f.resulting_balance::text||')'
        ELSE 'Cash '||CASE WHEN f.amount>=0 THEN 'credited' ELSE 'deducted' END||' ($'||abs(f.amount)::text||')' END,
      jsonb_build_object('amount',f.amount,'monetary_effect',f.monetary_effect,'settlement_reference',f.settlement_reference,'attribution',f.attribution,'detail',f.detail)
    FROM public.tec_financial_balance_events f JOIN public.citizens c ON c.id=f.citizen_id
    WHERE f.citizen_id=p_citizen AND f.occurred_at BETWEEN lower_bound AND upper_bound
  ), filtered AS MATERIALIZED (SELECT * FROM events WHERE (p_application='all' OR application=p_application)
      AND (p_type='all' OR p_type='' OR activity_type=p_type OR entity_type=p_type)),
    page AS (SELECT * FROM filtered ORDER BY occurred_at DESC,event_id DESC LIMIT p_limit OFFSET p_offset)
  SELECT (SELECT count(*)::integer FROM filtered),coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.occurred_at DESC,page.event_id DESC),'[]'::jsonb) INTO total,result FROM page;
  PERFORM public.tec_audit_access(actor,'activity_search',p_citizen,jsonb_build_object('from',lower_bound,'to',upper_bound,
    'application',p_application,'type',p_type,'limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',coalesce(result,'[]'::jsonb),'total',coalesce(total,0),'from',lower_bound,'to',upper_bound,'limit',p_limit,'offset',p_offset,
    'recording_started_at',(SELECT recording_started_at FROM public.world_activity_settings WHERE singleton));
END; $$;

CREATE FUNCTION public.tec_related_transfer_summary(p_citizen uuid,p_limit integer DEFAULT 50,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; result jsonb; total integer;
BEGIN
  actor:=public.tec_authorized_owner();
  IF p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid transfer page.' USING ERRCODE='22023'; END IF;
  WITH grouped AS MATERIALIZED (SELECT CASE WHEN g.giver_citizen_id=p_citizen THEN g.recipient_citizen_id ELSE g.giver_citizen_id END related_id,
      sum(g.amount) FILTER(WHERE g.giver_citizen_id=p_citizen) sent,
      sum(g.amount) FILTER(WHERE g.recipient_citizen_id=p_citizen) received,count(*)::integer gift_count,max(g.created_at) last_gift_at
    FROM public.imap_social_gifts g WHERE g.giver_citizen_id=p_citizen OR g.recipient_citizen_id=p_citizen
    GROUP BY 1),
  enriched AS (SELECT g.related_id,c.public_name,h.handle,coalesce(g.sent,0) sent,coalesce(g.received,0) received,
      coalesce(g.sent,0)+coalesce(g.received,0) total_exchanged,g.gift_count,g.last_gift_at
    FROM grouped g JOIN public.citizens c ON c.id=g.related_id LEFT JOIN public.citizen_social_handles h ON h.citizen_id=c.id),
  page AS (SELECT * FROM enriched ORDER BY total_exchanged DESC,last_gift_at DESC,related_id LIMIT p_limit OFFSET p_offset)
  SELECT (SELECT count(*)::integer FROM enriched),coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.total_exchanged DESC,page.last_gift_at DESC,page.related_id),'[]'::jsonb) INTO total,result FROM page;
  PERFORM public.tec_audit_access(actor,'related_transfer_summary',p_citizen,jsonb_build_object('limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',coalesce(result,'[]'::jsonb),'total',coalesce(total,0),'limit',p_limit,'offset',p_offset);
END; $$;

CREATE FUNCTION public.tec_administrative_history(p_citizen uuid,p_limit integer DEFAULT 50,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; result jsonb; total integer;
BEGIN
  actor:=public.tec_authorized_owner();
  IF p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid administrative history page.' USING ERRCODE='22023'; END IF;
  WITH records AS (
    SELECT o.created_at occurred_at,'owner_adjustment' type,o.owner_citizen_id actor_id,c.public_name actor_name,
      'Owner balance adjustment' summary,jsonb_build_object('amount',o.amount,'reason',o.reason,'balance_before',o.balance_before,'balance_after',o.balance_after,
        'adjustment_id',o.id,'bulk_reference',bi.reference) details
    FROM public.owner_balance_adjustments o LEFT JOIN public.citizens c ON c.id=o.owner_citizen_id
      LEFT JOIN public.owner_bulk_balance_adjustment_items bi ON bi.adjustment_id=o.id WHERE o.target_citizen_id=p_citizen
    UNION ALL
    SELECT w.occurred_at,'activity:'||w.entity_type,w.actor_id,w.actor_name,w.summary,w.details
    FROM public.world_activity w WHERE (w.subject_id=p_citizen OR w.entity_id=p_citizen::text)
      AND (w.category='administration' OR (w.entity_type='moneytree_contributions' AND w.action IN ('approved','rejected'))
        OR (w.entity_type='citizen_private' AND w.details->'changed_fields' ? 'account_status'))
      AND w.entity_type<>'owner_balance_adjustments'
    UNION ALL
    SELECT a.recorded_at,'reputation_access',NULL::uuid,'Owner',CASE WHEN a.operation='inspect' THEN 'Reputation history inspected' ELSE 'Reputation rules changed' END,
      jsonb_build_object('operation',a.operation,'reason',a.reason,'subject',a.subject,'previous_points',a.previous_points,'new_points',a.new_points)
    FROM citizen_reputation.admin_audit a WHERE a.subject=p_citizen::text
    UNION ALL
    SELECT a.occurred_at,'investigation_access',a.requester_citizen_id,c.public_name,'Sensitive investigation data accessed',
      jsonb_build_object('operation',a.operation,'filters',a.filter_summary,'db_role',a.db_role)
    FROM public.tec_investigation_access_audit a LEFT JOIN public.citizens c ON c.id=a.requester_citizen_id WHERE a.target_citizen_id=p_citizen
  ), page AS (SELECT * FROM records ORDER BY occurred_at DESC,type LIMIT p_limit OFFSET p_offset)
  SELECT (SELECT count(*)::integer FROM records),coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.occurred_at DESC,page.type),'[]'::jsonb) INTO total,result FROM page;
  PERFORM public.tec_audit_access(actor,'administrative_history',p_citizen,jsonb_build_object('limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',coalesce(result,'[]'::jsonb),'total',coalesce(total,0),'limit',p_limit,'offset',p_offset);
END; $$;

ALTER FUNCTION public.tec_financial_breakdown(uuid,timestamptz,timestamptz) OWNER TO postgres;
ALTER FUNCTION public.tec_directory_list(text,text,text,text,text,integer,integer) OWNER TO postgres;
ALTER FUNCTION public.tec_profile_overview(uuid) OWNER TO postgres;
ALTER FUNCTION public.tec_related_transfers(uuid,integer,integer) OWNER TO postgres;
ALTER FUNCTION public.tec_financial_transaction_search(uuid,text,text,timestamptz,timestamptz,integer,integer) OWNER TO postgres;
ALTER FUNCTION public.tec_activity_search(uuid,timestamptz,timestamptz,text,text,integer,integer) OWNER TO postgres;
ALTER FUNCTION public.tec_related_transfer_summary(uuid,integer,integer) OWNER TO postgres;
ALTER FUNCTION public.tec_administrative_history(uuid,integer,integer) OWNER TO postgres;
ALTER FUNCTION public.tec_reconcile_balance(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tec_directory_list(text,text,text,text,text,integer,integer),public.tec_profile_overview(uuid),
  public.tec_financial_transaction_search(uuid,text,text,timestamptz,timestamptz,integer,integer),
  public.tec_activity_search(uuid,timestamptz,timestamptz,text,text,integer,integer),
  public.tec_related_transfer_summary(uuid,integer,integer),public.tec_related_transfers(uuid,integer,integer),public.tec_administrative_history(uuid,integer,integer)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.tec_directory_list(text,text,text,text,text,integer,integer),public.tec_profile_overview(uuid),
  public.tec_financial_transaction_search(uuid,text,text,timestamptz,timestamptz,integer,integer),
  public.tec_activity_search(uuid,timestamptz,timestamptz,text,text,integer,integer),
  public.tec_related_transfer_summary(uuid,integer,integer),public.tec_related_transfers(uuid,integer,integer),public.tec_administrative_history(uuid,integer,integer)
  TO authenticated;
COMMIT;
