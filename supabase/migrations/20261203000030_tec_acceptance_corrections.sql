BEGIN;

-- Corrections found during Citizen Management Final TEST Acceptance (2026-12-04).
-- Forward-only: 00022-00027 are already applied on TEST and must not change.
-- CREATE OR REPLACE keeps each function's existing owner and grants.

-- tec_attribute_financial_event: Owner adjustments are written inside an exception block (a subtransaction with its own xid); match them by exact before/after balances in the same transaction as well.
CREATE OR REPLACE FUNCTION public.tec_attribute_financial_event() RETURNS trigger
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

-- tec_security_scan_subject: Recognize MoneyTree clock-in rewards as verified settlements (previously every clock-in reward was a false positive).
CREATE OR REPLACE FUNCTION public.tec_security_scan_subject(p_scan uuid,p_citizen uuid,p_kind text,p_metrics jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_scan timestamptz; from_at timestamptz; current_balance numeric; opening public.tec_financial_opening_balances%ROWTYPE;
  expected_balance numeric; delta numeric; event_row record; source_ok boolean; expected numeric; reward record; config jsonb;
  pair record; sender_ids uuid[]; repeated record; restriction_count integer; threshold integer; recent_count integer; financial_cursor bigint;
BEGIN
  SELECT last_scanned_at,last_financial_event_id INTO old_scan,financial_cursor FROM public.tec_security_subject_scan_state WHERE citizen_id=p_citizen FOR UPDATE;
  from_at:=greatest(coalesce(old_scan,clock_timestamp()-interval '90 days')-interval '2 minutes',clock_timestamp()-interval '90 days');
  IF financial_cursor IS NULL THEN
    SELECT coalesce(max(id) FILTER(WHERE event_kind='opening_balance'),0) INTO financial_cursor FROM public.tec_financial_balance_events WHERE citizen_id=p_citizen;
  END IF;
  SELECT cp.balance INTO current_balance FROM public.citizen_private cp WHERE cp.citizen_id=p_citizen;
  SELECT * INTO opening FROM public.tec_financial_opening_balances WHERE citizen_id=p_citizen;
  IF opening.citizen_id IS NOT NULL THEN
    SELECT opening.balance+coalesce(sum(fbx.amount),0) INTO expected_balance FROM public.tec_financial_balance_events fbx
      WHERE fbx.citizen_id=p_citizen AND fbx.event_kind='balance_change' AND fbx.id>opening.through_event_id;
  ELSE
    SELECT sum(fbx.amount) INTO expected_balance FROM public.tec_financial_balance_events fbx WHERE fbx.citizen_id=p_citizen;
  END IF;
  IF current_balance IS NOT NULL AND expected_balance IS NOT NULL AND current_balance<>expected_balance THEN
    delta:=round(current_balance-expected_balance,2);
    PERFORM public.tec_security_add_flag(p_scan,p_citizen,'financial_balance_discrepancy','high',
      CASE WHEN opening.citizen_id IS NULL THEN 'incomplete_historical_evidence' ELSE 'statistical_anomaly' END,
      'Current wallet differs from the reconstructed balance. This is an investigation signal; historical coverage is incomplete before the recorded opening snapshot.',
      jsonb_build_object('authoritative_balance',current_balance,'expected_balance',expected_balance,'difference',delta,'opening_balance',opening.balance,'coverage_start',opening.verified_at),ARRAY[]::uuid[],
      'balance:'||current_balance::text||':expected:'||expected_balance::text);
  END IF;
  FOR event_row IN SELECT * FROM public.tec_financial_balance_events x WHERE x.citizen_id=p_citizen AND x.event_kind='balance_change'
      AND x.id>financial_cursor ORDER BY x.id ASC LIMIT 500 LOOP
    financial_cursor:=event_row.id;
    source_ok:=CASE event_row.source_application
      WHEN 'administration' THEN EXISTS(SELECT 1 FROM public.owner_balance_adjustments x WHERE x.id::text=event_row.settlement_reference AND x.target_citizen_id=p_citizen AND x.amount=event_row.amount)
      WHEN 'casino' THEN EXISTS(SELECT 1 FROM public.lucky7_transaction_history x WHERE x.id::text=event_row.settlement_reference AND x.citizen_id=p_citizen AND x.net_change=event_row.amount AND x.status='posted')
      WHEN 'stock_exchange' THEN EXISTS(SELECT 1 FROM public.stock_market_trades x WHERE x.id::text=event_row.settlement_reference AND x.citizen_id=p_citizen AND (CASE WHEN x.side='buy' THEN -x.net_amount ELSE x.net_amount END)=event_row.amount)
      WHEN 'store' THEN EXISTS(SELECT 1 FROM public.store_purchases x WHERE x.id::text=event_row.settlement_reference AND x.citizen_id=p_citizen AND -x.final_amount=event_row.amount)
      WHEN 'moneytree' THEN EXISTS(SELECT 1 FROM public.moneytree_reward_ledger x WHERE x.id::text=event_row.settlement_reference AND x.citizen_id=p_citizen AND x.amount=event_row.amount)
        OR EXISTS(SELECT 1 FROM public.moneytree_clock_in_claims x WHERE x.id::text=event_row.settlement_reference AND x.citizen_id=p_citizen AND x.reward_amount=event_row.amount)
      WHEN 'imap' THEN EXISTS(SELECT 1 FROM public.imap_reward_ledger x WHERE x.id::text=event_row.settlement_reference AND x.citizen_id=p_citizen AND (x.cash=event_row.amount OR -x.debit=event_row.amount))
        OR EXISTS(SELECT 1 FROM public.imap_social_gifts x WHERE x.id::text=event_row.settlement_reference AND ((x.giver_citizen_id=p_citizen AND -x.amount=event_row.amount) OR (x.recipient_citizen_id=p_citizen AND x.amount=event_row.amount)))
      WHEN 'leveling' THEN EXISTS(SELECT 1 FROM public.citizen_level_rewards x WHERE x.citizen_id=p_citizen AND x.xp_event_id::text=event_row.settlement_reference AND x.amount=event_row.amount)
      ELSE false END;
    IF event_row.attribution<>'source_ledger' OR NOT source_ok THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'financial_unverified_wallet_change','medium',
        CASE WHEN opening.citizen_id IS NULL THEN 'incomplete_historical_evidence' ELSE 'statistical_anomaly' END,
        'Wallet change has no matching independently verifiable settlement record in the available source tables.',
        jsonb_build_object('transaction_id',event_row.id,'amount',event_row.amount,'application',event_row.source_application,'category',event_row.transaction_category,'settlement_reference',event_row.settlement_reference,'attribution',event_row.attribution,'previous_balance',event_row.previous_balance,'resulting_balance',event_row.resulting_balance),ARRAY[]::uuid[],'financial-event:'||event_row.id::text);
    END IF;
    IF event_row.attribution='source_ledger' AND event_row.settlement_reference IS NULL THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'financial_missing_settlement_reference','medium','statistical_anomaly',
        'A wallet change is marked as source-attributed but has no settlement reference.',jsonb_build_object('transaction_id',event_row.id,'application',event_row.source_application,'amount',event_row.amount),ARRAY[]::uuid[],'financial-reference:'||event_row.id::text);
    END IF;
    IF event_row.settlement_reference IS NOT NULL AND EXISTS(SELECT 1 FROM public.tec_financial_balance_events x WHERE x.citizen_id=p_citizen AND x.id<>event_row.id AND x.source_application=event_row.source_application AND x.settlement_reference=event_row.settlement_reference) THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'financial_duplicate_settlement_reference','high','verified_rule_violation',
        'More than one wallet change uses the same source application and settlement reference.',jsonb_build_object('transaction_id',event_row.id,'reference',event_row.settlement_reference,'application',event_row.source_application),ARRAY[]::uuid[],'duplicate-ref:'||event_row.source_application||':'||event_row.settlement_reference);
    END IF;
    IF event_row.source_application='casino' AND event_row.settlement_reference IS NOT NULL THEN
      SELECT l.* INTO reward FROM public.lucky7_transaction_history l WHERE l.id::text=event_row.settlement_reference AND l.citizen_id=p_citizen;
      IF FOUND AND (reward.payout-reward.wager<>reward.net_change OR reward.net_change<>event_row.amount) THEN
        PERFORM public.tec_security_add_flag(p_scan,p_citizen,'casino_settlement_mismatch','high','verified_rule_violation',
          'Casino source receipt and the resulting wallet change disagree.',jsonb_build_object('transaction_id',event_row.id,'casino_id',reward.id,'wager',reward.wager,'payout',reward.payout,'expected_net',reward.payout-reward.wager,'recorded_net',reward.net_change,'wallet_change',event_row.amount),ARRAY[]::uuid[],'casino-mismatch:'||reward.id::text);
      END IF;
    ELSIF event_row.source_application='stock_exchange' AND event_row.settlement_reference IS NOT NULL THEN
      SELECT s.* INTO reward FROM public.stock_market_trades s WHERE s.id::text=event_row.settlement_reference AND s.citizen_id=p_citizen;
      IF FOUND AND (reward.gross_amount<>reward.shares*reward.unit_price OR reward.net_amount<>reward.gross_amount+CASE WHEN reward.side='buy' THEN reward.fee ELSE -reward.fee END
          OR (CASE WHEN reward.side='buy' THEN -reward.net_amount ELSE reward.net_amount END)<>event_row.amount OR reward.balance_after<>event_row.resulting_balance) THEN
        PERFORM public.tec_security_add_flag(p_scan,p_citizen,'stock_settlement_mismatch','high','verified_rule_violation',
          'Stock trade amounts, fees, recorded wallet delta, or resulting balance are inconsistent.',jsonb_build_object('transaction_id',event_row.id,'trade_id',reward.id,'side',reward.side,'shares',reward.shares,'unit_price',reward.unit_price,'gross_amount',reward.gross_amount,'fee',reward.fee,'net_amount',reward.net_amount,'wallet_change',event_row.amount,'resulting_balance',event_row.resulting_balance,'trade_balance_after',reward.balance_after),ARRAY[]::uuid[],'stock-mismatch:'||reward.id::text);
      END IF;
    END IF;
  END LOOP;
  FOR reward IN SELECT r.* FROM public.imap_reward_ledger r WHERE r.citizen_id=p_citizen AND r.created_at>=from_at ORDER BY r.id DESC LIMIT 500 LOOP
    expected:=NULL;
    IF reward.kind='encounter' THEN SELECT cash INTO expected FROM public.imap_reward_tiers WHERE tier=reward.tier;
    ELSE SELECT lap_cash INTO expected FROM public.imap_reward_settings WHERE singleton; END IF;
    IF reward.status='paid' AND expected IS NOT NULL AND reward.cash<>expected THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'gameplay_reward_configuration_mismatch','high','verified_rule_violation',
        'Paid iMap reward does not match the authoritative reward configuration active in the ledger.',jsonb_build_object('reward_id',reward.id,'kind',reward.kind,'tier',reward.tier,'actual_cash',reward.cash,'configured_cash',expected,'config_version',reward.config_version,'encounter_id',reward.encounter_id),ARRAY[]::uuid[],'imap-reward:'||reward.id::text);
    END IF;
    IF reward.kind='encounter' AND reward.created_at>=clock_timestamp()-interval '400 days' AND NOT EXISTS(SELECT 1 FROM public.imap_encounters x WHERE x.id=reward.encounter_id AND x.citizen_id=p_citizen AND x.status='resolved') THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'gameplay_encounter_payment_without_activity','high','verified_rule_violation',
        'Encounter payment has no corresponding retained resolved encounter record.',jsonb_build_object('reward_id',reward.id,'encounter_id',reward.encounter_id,'cash',reward.cash,'created_at',reward.created_at),ARRAY[]::uuid[],'encounter-payment:'||reward.id::text);
    ELSIF reward.kind='lap' AND NOT EXISTS(SELECT 1 FROM public.imap_lap_completions x WHERE x.citizen_id=p_citizen AND x.walk_day=reward.walk_day AND x.lap_number=reward.lap_number) THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'gameplay_lap_payment_without_activity','high','verified_rule_violation',
        'Lap payment has no permanent matching lap completion record.',jsonb_build_object('reward_id',reward.id,'walk_day',reward.walk_day,'lap_number',reward.lap_number,'cash',reward.cash),ARRAY[]::uuid[],'lap-payment:'||reward.id::text);
    END IF;
    IF reward.kind='encounter' AND (SELECT count(*) FROM public.imap_reward_ledger x WHERE x.kind='encounter' AND x.encounter_id=reward.encounter_id)>1 THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'gameplay_duplicate_encounter_payment','high','verified_rule_violation',
        'More than one reward-ledger row references the same encounter.',jsonb_build_object('encounter_id',reward.encounter_id,'reward_id',reward.id),ARRAY[]::uuid[],'duplicate-encounter:'||reward.encounter_id::text);
    END IF;
  END LOOP;
  FOR reward IN SELECT m.* FROM public.moneytree_reward_ledger m WHERE m.citizen_id=p_citizen AND m.created_at>=from_at ORDER BY m.created_at DESC LIMIT 500 LOOP
    IF NOT EXISTS(SELECT 1 FROM public.moneytree_contributions c WHERE c.id::text=reward.contribution_key AND c.citizen_id=p_citizen AND c.moderation_state='approved') THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'moneytree_reward_without_approved_submission','high','verified_rule_violation',
        'MoneyTree reward does not match an approved contribution for this citizen.',jsonb_build_object('reward_id',reward.id,'contribution_key',reward.contribution_key,'amount',reward.amount,'reward_category',reward.reward_category),ARRAY[]::uuid[],'moneytree-reward:'||reward.id::text);
    END IF;
  END LOOP;
  SELECT r.thresholds INTO config FROM public.tec_security_rule_configs r WHERE r.rule_key='moneytree_recycled_content' AND r.enabled;
  IF config IS NOT NULL THEN
    FOR repeated IN SELECT md5(lower(regexp_replace(btrim(c.content),'[[:space:]]+',' ','g'))) content_hash,
        array_agg(c.id ORDER BY c.created_at) ids,count(*) n,min(c.created_at) first_at,max(c.created_at) last_at
      FROM public.moneytree_contributions c WHERE c.citizen_id=p_citizen AND c.created_at>=from_at
        AND c.created_at>=clock_timestamp()-make_interval(days=>(config->>'window_days')::integer)
        AND c.word_count >=(config->>'minimum_words')::integer GROUP BY md5(lower(regexp_replace(btrim(c.content),'[[:space:]]+',' ','g'))) HAVING count(*)>1
      ORDER BY count(*) DESC LIMIT 20 LOOP
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'moneytree_recycled_content','medium','statistical_anomaly',
        'Long MoneyTree submissions contain repeated normalized text. Reuse is a review signal and does not establish misconduct.',jsonb_build_object('content_hash',repeated.content_hash,'submission_ids',to_jsonb(repeated.ids),'count',repeated.n,'first_at',repeated.first_at,'last_at',repeated.last_at),ARRAY[]::uuid[],'recycled-content:'||repeated.content_hash);
    END LOOP;
  END IF;
  SELECT r.thresholds INTO config FROM public.tec_security_rule_configs r WHERE r.rule_key='transfers_frequency' AND r.enabled;
  IF config IS NOT NULL THEN
    FOR pair IN SELECT g.giver_citizen_id,g.recipient_citizen_id,count(*) n,sum(g.amount) amount,
        array_agg(g.id ORDER BY g.created_at DESC) gift_ids,max(g.created_at) last_at
      FROM public.imap_social_gifts g WHERE (g.giver_citizen_id=p_citizen OR g.recipient_citizen_id=p_citizen)
        AND g.created_at>=clock_timestamp()-interval '24 hours' GROUP BY g.giver_citizen_id,g.recipient_citizen_id
      HAVING count(*) >=(config->>'gifts_per_pair_24h')::integer ORDER BY count(*) DESC LIMIT 50 LOOP
      PERFORM public.tec_security_add_flag(p_scan,pair.recipient_citizen_id,'transfers_repeated_pair','medium','statistical_anomaly',
        'Repeated gifts between the same two citizens exceed the configured review threshold.',jsonb_build_object('gift_count',pair.n,'amount',pair.amount,'gift_ids',to_jsonb(pair.gift_ids),'last_at',pair.last_at),ARRAY[pair.giver_citizen_id],'repeated-gifts:'||pair.giver_citizen_id::text||':'||pair.recipient_citizen_id::text||':'||(clock_timestamp()::date)::text);
    END LOOP;
    SELECT count(*)::integer INTO recent_count FROM public.imap_social_gifts g WHERE (g.giver_citizen_id=p_citizen OR g.recipient_citizen_id=p_citizen)
      AND g.created_at>=clock_timestamp()-interval '24 hours';
    IF recent_count >=(config->>'gifts_per_citizen_24h')::integer THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'transfers_unusual_frequency','medium','statistical_anomaly',
        'Citizen was involved in an unusually high number of gifts during the configured rolling period.',jsonb_build_object('gift_count',recent_count,'window_hours',24),ARRAY[]::uuid[],'gift-frequency:'||p_citizen::text||':'||(clock_timestamp()::date)::text);
    END IF;
  END IF;
  SELECT r.thresholds INTO config FROM public.tec_security_rule_configs r WHERE r.rule_key='transfers_funnel' AND r.enabled;
  IF config IS NOT NULL THEN
    FOR pair IN SELECT g.recipient_citizen_id,count(DISTINCT g.giver_citizen_id) sender_count,sum(g.amount) amount,
        array_agg(DISTINCT g.giver_citizen_id) senders
      FROM public.imap_social_gifts g JOIN public.citizens c ON c.id=g.giver_citizen_id
      WHERE g.recipient_citizen_id=p_citizen AND g.created_at>=clock_timestamp()-interval '30 days'
        AND c.registration_date>=clock_timestamp()-make_interval(days=>(config->>'recent_account_days')::integer)
      GROUP BY g.recipient_citizen_id HAVING count(DISTINCT g.giver_citizen_id)>=(config->>'minimum_new_senders')::integer
        AND sum(g.amount)>=(config->>'minimum_received_amount')::numeric
      ORDER BY sum(g.amount) DESC LIMIT 10 LOOP
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'transfers_recent_account_funnel','medium','statistical_anomaly',
        'Several recently created accounts sent gifts to this citizen. Transfers alone are not evidence of cheating.',jsonb_build_object('new_sender_count',pair.sender_count,'received_amount',pair.amount,'window_days',30),pair.senders,'new-account-funnel:'||pair.recipient_citizen_id::text||':'||(clock_timestamp()::date)::text);
    END LOOP;
    FOR pair IN SELECT recipient_citizen_id,max(sender_amount) top_amount,sum(sender_amount) total_amount,
        (array_agg(giver_citizen_id ORDER BY sender_amount DESC))[1] top_sender
      FROM (SELECT g.recipient_citizen_id,g.giver_citizen_id,sum(g.amount) sender_amount
        FROM public.imap_social_gifts g WHERE g.recipient_citizen_id=p_citizen
          AND g.created_at>=clock_timestamp()-interval '30 days'
        GROUP BY g.recipient_citizen_id,g.giver_citizen_id) by_sender
      GROUP BY recipient_citizen_id
      HAVING sum(sender_amount)>=(config->>'minimum_received_amount')::numeric
        AND max(sender_amount)/greatest(sum(sender_amount),0.01)>=(config->>'concentration_ratio')::numeric
      LIMIT 10 LOOP
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'transfers_gift_concentration','medium','statistical_anomaly',
        'A large share of recent gift receipts came from one citizen. Concentration is a review signal, not evidence of misconduct.',
        jsonb_build_object('top_sender_amount',pair.top_amount,'total_received',pair.total_amount,'concentration_ratio',round(pair.top_amount/greatest(pair.total_amount,0.01),4),'window_days',30),
        ARRAY[pair.top_sender],'gift-concentration:'||pair.recipient_citizen_id::text||':'||(clock_timestamp()::date)::text);
    END LOOP;
  END IF;
  SELECT r.thresholds INTO config FROM public.tec_security_rule_configs r WHERE r.rule_key='casino_unusual_payout' AND r.enabled;
  IF config IS NOT NULL THEN
    FOR reward IN SELECT l.* FROM public.lucky7_transaction_history l WHERE l.citizen_id=p_citizen AND l.created_at>=from_at
      AND l.payout>=(config->>'minimum_payout')::numeric AND l.payout/greatest(l.wager,0.01)>=(config->>'payout_to_wager_ratio')::numeric
      ORDER BY l.created_at DESC LIMIT 100 LOOP
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'casino_unusual_payout','informational','statistical_anomaly',
        'Large payout relative to its recorded wager merits review against the game outcome record.',jsonb_build_object('settlement_id',reward.id,'game_type',reward.game_type,'wager',reward.wager,'payout',reward.payout,'net_change',reward.net_change,'status',reward.status,'result',reward.result),ARRAY[]::uuid[],'casino-payout:'||reward.id::text);
    END LOOP;
  END IF;
  SELECT r.thresholds INTO config FROM public.tec_security_rule_configs r WHERE r.rule_key='account_restriction_churn' AND r.enabled;
  IF config IS NOT NULL THEN
    SELECT count(*)::integer INTO restriction_count FROM public.world_activity a WHERE a.subject_id=p_citizen AND a.entity_type='citizen_private'
      AND a.details->'changed_fields' ? 'account_status' AND a.occurred_at>=clock_timestamp()-interval '7 days';
    IF restriction_count >=(config->>'minimum_changes_7d')::integer THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'account_restriction_churn','informational','statistical_anomaly',
        'Several recorded account-status changes occurred within seven days. Review the existing administrative history; no authentication or device history is inferred.',jsonb_build_object('status_change_count',restriction_count,'window_days',7),ARRAY[]::uuid[],'status-churn:'||p_citizen::text||':'||(clock_timestamp()::date)::text);
    END IF;
  END IF;
  UPDATE public.tec_security_subject_scan_state SET last_scanned_at=clock_timestamp(),last_scan_id=p_scan,last_financial_event_id=financial_cursor WHERE citizen_id=p_citizen;
  IF NOT FOUND THEN INSERT INTO public.tec_security_subject_scan_state(citizen_id,last_scanned_at,last_scan_id,last_financial_event_id) VALUES(p_citizen,clock_timestamp(),p_scan,financial_cursor); END IF;
  RETURN coalesce(p_metrics,'{}'::jsonb);
END; $$;

-- tec_enforcement_assert_active: Pre-request hook: never lock or write inside READ ONLY PostgREST requests (GET / STABLE RPC returned 405/25006 for any citizen with an enforcement row).
CREATE OR REPLACE FUNCTION public.tec_enforcement_assert_active() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid(); citizen uuid; state_row public.tec_enforcement_state; cp public.citizen_private;
BEGIN
  IF uid IS NULL THEN RETURN; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id=uid;
  IF citizen IS NULL THEN RETURN; END IF;
  -- Read without locking: PostgREST runs GET and read-only RPC requests in READ ONLY transactions,
  -- where FOR UPDATE (and any write) fails with 25006 and would lock the citizen out of every read.
  SELECT * INTO state_row FROM public.tec_enforcement_state WHERE citizen_id=citizen;
  IF NOT FOUND OR state_row.suspended_since IS NULL THEN RETURN; END IF;
  IF NOT state_row.suspended_indefinitely AND state_row.suspended_until<=clock_timestamp() THEN
    -- Expired temporary suspension: access is allowed. Restoring the saved status is a write, so it is
    -- done only in a writable transaction (the next write request completes it).
    IF current_setting('transaction_read_only')='on' THEN RETURN; END IF;
    SELECT * INTO state_row FROM public.tec_enforcement_state WHERE citizen_id=citizen FOR UPDATE;
    IF state_row.suspended_since IS NULL OR state_row.suspended_indefinitely OR state_row.suspended_until>clock_timestamp() THEN
      IF state_row.suspended_since IS NOT NULL AND (state_row.suspended_indefinitely OR state_row.suspended_until>clock_timestamp()) THEN
        RAISE EXCEPTION 'Account access is suspended. Contact support after the restriction period.' USING ERRCODE='42501';
      END IF;
      RETURN;
    END IF;
    SELECT * INTO cp FROM public.citizen_private WHERE citizen_id=citizen FOR UPDATE;
    PERFORM set_config('app.tec_enforcement_authorized','on',true);
    UPDATE public.citizen_private SET account_status=coalesce(state_row.account_status_before,'active') WHERE citizen_id=citizen AND account_status='suspended';
    PERFORM set_config('app.tec_enforcement_authorized','off',true);
    UPDATE public.tec_enforcement_state SET suspended_since=NULL,suspended_until=NULL,suspended_indefinitely=false,
      account_status_before=NULL,updated_at=clock_timestamp() WHERE citizen_id=citizen;
    INSERT INTO public.tec_enforcement_audit(actor_auth_user_id,actor_kind,operation,subject_citizen_id,reason,previous_state,resulting_state)
      VALUES(NULL,'system','suspension_expired',citizen,'Temporary suspension expired automatically.',
        jsonb_build_object('account_status',cp.account_status,'suspended_until',state_row.suspended_until),
        jsonb_build_object('account_status',coalesce(state_row.account_status_before,'active'),'suspended',false));
    RETURN;
  END IF;
  RAISE EXCEPTION 'Account access is suspended. Contact support after the restriction period.' USING ERRCODE='42501';
END; $$;

-- auth.admin.signOut() needs the subject's own access token, which the server never holds.
-- Revoke by deleting the subject's Auth sessions (refresh tokens cascade), but only for a
-- started attempt of an owner-approved revoke_sessions proposal.
CREATE OR REPLACE FUNCTION public.tec_action_session_revoke_sessions_server(
  p_proposal uuid,p_version integer,p_attempt uuid,p_actor_auth_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target_user uuid; removed integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_actor_auth_user_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.citizens c JOIN public.moneytree_owners o ON o.citizen_id=c.id
    WHERE c.auth_user_id=p_actor_auth_user_id
  ) THEN RAISE EXCEPTION 'Trusted TEST Auth Admin service and owner identity required.' USING ERRCODE='42501'; END IF;
  SELECT c.auth_user_id INTO target_user FROM public.tec_action_execution_attempts a
    JOIN public.tec_action_proposals p ON p.proposal_id=a.proposal_id
    JOIN public.citizens c ON c.id=p.subject_citizen_id
   WHERE a.attempt_id=p_attempt AND a.proposal_id=p_proposal AND a.proposal_version=p_version AND a.status='started'
     AND p.action_type='revoke_sessions' AND p.version=p_version;
  IF target_user IS NULL THEN RAISE EXCEPTION 'No started session revocation attempt matches.' USING ERRCODE='PT409'; END IF;
  DELETE FROM auth.sessions WHERE user_id=target_user;
  GET DIAGNOSTICS removed=ROW_COUNT;
  RETURN jsonb_build_object('sessions_revoked',removed);
END; $$;
ALTER FUNCTION public.tec_action_session_revoke_sessions_server(uuid,integer,uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tec_action_session_revoke_sessions_server(uuid,integer,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tec_action_session_revoke_sessions_server(uuid,integer,uuid,uuid) TO service_role;

COMMIT;
