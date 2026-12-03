-- Social-only notifications (Final Beta Gameplay Refinements).
-- Source-level removal of non-social notifications. Keeps social, messages, follows, mentions,
-- moderation, administrative (balance adjustment, purchase reversal, account status) and world notices.
-- Balance/XP realtime sync, receipts, ledgers and capture_world_activity are untouched.
CREATE OR REPLACE FUNCTION public.capture_game_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_recipient uuid; v_actor uuid; v_name text; v_post uuid; v_person record; v_text text;
BEGIN
  -- Social, moderation, administrative and world notices only. Routine financial and individual
  -- actions (Lucky 7, store purchases, stock trades, rewards, clock-in, settings) are not notified;
  -- their receipts, balances and audit rows are unchanged.
  IF TG_TABLE_NAME = 'moneytree_contributions' THEN
    IF TG_OP='INSERT' AND NEW.parent_contribution_id IS NOT NULL THEN
      SELECT c.citizen_id INTO v_recipient FROM public.moneytree_contributions c WHERE c.id=NEW.parent_contribution_id;
      SELECT c.public_name INTO v_name FROM public.citizens c WHERE c.id=NEW.citizen_id;
      PERFORM public.emit_game_notification(v_recipient,'moneytree',
        CASE WHEN NEW.contribution_type='challenge' THEN 'Your contribution was challenged' ELSE 'New MoneyTree reply' END,
        coalesce(v_name,'A citizen') || ' responded to your contribution.','moneytree',NEW.discussion_id,
        'moneytree-response:'||NEW.id,NEW.citizen_id,jsonb_build_object('contribution_id',NEW.id));
    ELSIF TG_OP='UPDATE' AND NEW.moderation_state IS DISTINCT FROM OLD.moderation_state AND NEW.moderation_state IN ('approved','rejected') THEN
      PERFORM public.emit_game_notification(NEW.citizen_id,'moneytree','Contribution '||NEW.moderation_state,
        CASE WHEN NEW.moderation_state='rejected' THEN coalesce(NEW.moderation_reason,'Your contribution was rejected.')
             ELSE 'Your MoneyTree contribution was approved.' END,
        'moneytree',NEW.discussion_id,'moneytree-review:'||NEW.id||':'||NEW.moderation_state,NULL,
        jsonb_build_object('contribution_id',NEW.id));
    END IF;
  ELSIF TG_TABLE_NAME='social_comments' THEN
    IF TG_OP='INSERT' THEN
      SELECT p.citizen_id INTO v_recipient FROM public.social_posts p WHERE p.id=NEW.post_id AND p.deleted_at IS NULL;
      SELECT c.public_name INTO v_name FROM public.citizens c WHERE c.id=NEW.citizen_id;
      IF v_recipient IS NOT NULL THEN
        PERFORM public.emit_game_notification(v_recipient,'social','New comment',coalesce(v_name,'A citizen')||' commented on your post.',
          'social',NEW.post_id,'social_comments:'||NEW.id,NEW.citizen_id);
      END IF;
      SELECT c.citizen_id INTO v_recipient FROM public.social_comments c WHERE c.id=NEW.parent_comment_id AND c.deleted_at IS NULL;
      IF v_recipient IS NOT NULL THEN
        PERFORM public.emit_game_notification(v_recipient,'social','New reply',coalesce(v_name,'A citizen')||' replied to your comment.',
          'social',NEW.post_id,'social_comments:'||NEW.id,NEW.citizen_id);
      END IF;
    ELSIF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
      SELECT c.id INTO v_actor FROM public.citizens c WHERE c.auth_user_id=auth.uid();
      PERFORM public.emit_game_notification(NEW.citizen_id,'social','Comment removed','Your comment was removed.',
        'social',NEW.post_id,'comment-removed:'||NEW.id,v_actor);
    END IF;
  ELSIF TG_TABLE_NAME='social_post_reactions' THEN
    SELECT p.citizen_id INTO v_recipient FROM public.social_posts p WHERE p.id=NEW.post_id AND p.deleted_at IS NULL;
    SELECT c.public_name INTO v_name FROM public.citizens c WHERE c.id=NEW.citizen_id;
    IF v_recipient IS NOT NULL THEN
      PERFORM public.emit_game_notification(v_recipient,'social',
        CASE WHEN NEW.reaction_type='like' THEN 'New like' ELSE 'Your post was reposted' END,
        coalesce(v_name,'A citizen')||CASE WHEN NEW.reaction_type='like' THEN ' liked your post.' ELSE ' reposted your post.' END,
        'social',NEW.post_id,'reaction:'||NEW.id,NEW.citizen_id);
    END IF;
  ELSIF TG_TABLE_NAME='social_follows' THEN
    SELECT c.public_name INTO v_name FROM public.citizens c WHERE c.id=NEW.follower_citizen_id;
    PERFORM public.emit_game_notification(NEW.following_citizen_id,'social','New follower',coalesce(v_name,'A citizen')||' followed you.',
      'profile',NEW.follower_citizen_id,'follow:'||NEW.id,NEW.follower_citizen_id);
  ELSIF TG_TABLE_NAME='social_posts' THEN
    IF TG_OP='INSERT' THEN
      SELECT c.public_name INTO v_name FROM public.citizens c WHERE c.id=NEW.citizen_id;
      FOR v_person IN SELECT f.follower_citizen_id AS id FROM public.social_follows f WHERE f.following_citizen_id=NEW.citizen_id LOOP
        PERFORM public.emit_game_notification(v_person.id,'social','New post',coalesce(v_name,'A citizen')||' posted on FakeBook.',
          'social',NEW.id,'social_posts:'||NEW.id,NEW.citizen_id);
      END LOOP;
    ELSIF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
      SELECT c.id INTO v_actor FROM public.citizens c WHERE c.auth_user_id=auth.uid();
      PERFORM public.emit_game_notification(NEW.citizen_id,'social','Post removed','Your post was removed.',
        'social',NEW.id,'post-removed:'||NEW.id,v_actor);
    END IF;
  ELSIF TG_TABLE_NAME='social_reports' THEN
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status<>'pending' THEN
      PERFORM public.emit_game_notification(NEW.reporter_citizen_id,'social','Report updated',
        'Your report has been '||NEW.status||'.','social',NULL,'report:'||NEW.id||':'||NEW.status);
    END IF;
  ELSIF TG_TABLE_NAME='social_chat_messages' THEN
    IF TG_OP='UPDATE' AND NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
      PERFORM public.emit_game_notification(NEW.citizen_id,'social','Chat message removed',
        coalesce(NEW.moderation_note,'Your chat message was removed.'),'chat',NULL,'chat-removed:'||NEW.id,NEW.deleted_by_citizen_id);
    END IF;
  ELSIF TG_TABLE_NAME='messages' THEN
    SELECT CASE WHEN t.participant_a_citizen_id=NEW.sender_citizen_id THEN t.participant_b_citizen_id ELSE t.participant_a_citizen_id END
      INTO v_recipient FROM public.message_threads t WHERE t.id=NEW.thread_id;
    SELECT c.public_name INTO v_name FROM public.citizens c WHERE c.id=NEW.sender_citizen_id;
    PERFORM public.emit_game_notification(v_recipient,'messages','New message',coalesce(v_name,'A citizen')||' sent you a private message.',
      'messages',NEW.thread_id,'message:'||NEW.id,NEW.sender_citizen_id,jsonb_build_object('partner_id',NEW.sender_citizen_id));
  ELSIF TG_TABLE_NAME='polls' THEN
    IF NEW.status='open' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
      PERFORM public.emit_game_notification(NULL,'world','New poll',NEW.question,'voting',NEW.id,'poll-open:'||NEW.id);
    ELSIF TG_OP='UPDATE' AND NEW.status='closed' AND OLD.status='open' THEN
      PERFORM public.emit_game_notification(NULL,'world','Poll closed',NEW.question,'voting',NEW.id,'poll-closed:'||NEW.id);
    END IF;
  ELSIF TG_TABLE_NAME='news_articles' THEN
    IF NEW.status='published' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
      PERFORM public.emit_game_notification(NULL,'world','New story',NEW.headline,'localnews',NEW.id,'news:'||NEW.id);
    END IF;
  ELSIF TG_TABLE_NAME='owner_balance_adjustments' THEN
    PERFORM public.emit_game_notification(NEW.target_citizen_id,'account','Balance adjusted',
      'An administrator adjusted your balance by $'||NEW.amount||'. Reason: '||NEW.reason,
      'mylife',NULL,'adjustment:'||NEW.id);
  ELSIF TG_TABLE_NAME='store_purchases' THEN
    IF TG_OP='UPDATE' AND NEW.status='reversed' AND OLD.status IS DISTINCT FROM NEW.status THEN
      PERFORM public.emit_game_notification(NEW.citizen_id,'account','Purchase reversed',NEW.item_name||' was reversed.',
        'store',NEW.item_id,'purchase-reversed:'||NEW.id);
    END IF;
  ELSIF TG_TABLE_NAME='citizen_private' THEN
    IF NEW.account_status IS DISTINCT FROM OLD.account_status OR NEW.privileges IS DISTINCT FROM OLD.privileges THEN
      PERFORM public.emit_game_notification(NEW.citizen_id,'account','Account status updated',
        'An administrator changed your account status or privileges. View MyLife for the current details.',
        'mylife',NULL,'profile:'||NEW.citizen_id||':'||gen_random_uuid());
    END IF;
  ELSIF TG_TABLE_NAME='citizens' THEN
    IF TG_OP='INSERT' THEN
      PERFORM public.emit_game_notification(NEW.id,'account','Welcome to Tyranny',
        'Your citizen account is ready. Open MyLife to view your profile.','mylife',NULL,'welcome:'||NEW.id);
    END IF;
  END IF;

  -- Mentions in posts, comments, and public chat. Handle names are public.
  IF TG_OP='INSERT' AND TG_TABLE_NAME IN ('social_posts','social_comments','social_chat_messages') THEN
    IF TG_TABLE_NAME='social_chat_messages' THEN v_text:=NEW.message; v_post:=NULL;
    ELSE v_text:=NEW.content;
      IF TG_TABLE_NAME='social_posts' THEN v_post:=NEW.id; ELSE v_post:=NEW.post_id; END IF;
    END IF;
    SELECT c.public_name INTO v_name FROM public.citizens c WHERE c.id=NEW.citizen_id;
    FOR v_person IN
      SELECT DISTINCT h.citizen_id AS id FROM regexp_matches(v_text,'@([A-Za-z0-9_]{3,20})','g') m
      JOIN public.citizen_social_handles h ON h.normalized_handle=lower(m[1])
    LOOP
      PERFORM public.emit_game_notification(v_person.id,'social','You were mentioned',
        coalesce(v_name,'A citizen')||' mentioned you.',
        CASE WHEN TG_TABLE_NAME='social_chat_messages' THEN 'chat' ELSE 'social' END,v_post,
        TG_TABLE_NAME||':'||NEW.id,NEW.citizen_id);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.trade_stock(p_symbol text, p_side text, p_shares integer, p_expected_price numeric, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  IF company.price<>p_expected_price THEN RAISE EXCEPTION 'The market price changed. Review the new quote before trading.' USING ERRCODE='PT409'; END IF;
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
  IF to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN
    PERFORM realtime.send(jsonb_build_object('trade',true),'balance_changed','citizen-balance:'||(SELECT auth_user_id FROM public.citizens WHERE id=citizen)::text,true);
  END IF;
  RETURN result;
END; $function$
;

CREATE OR REPLACE FUNCTION public.finish_citizen_xp_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE reward numeric(12,2); first_level integer; paid numeric; paid_levels integer;
  user_id uuid; previous_flag text;
BEGIN
  -- Account deletion in this transaction must not recreate rewards or signals.
  IF NOT EXISTS(SELECT 1 FROM public.citizen_xp_ledger WHERE id=NEW.id) THEN RETURN NEW; END IF;
  paid:=0;paid_levels:=0;
  IF NEW.level_after>NEW.level_before THEN
    SELECT (definition->>'amount')::numeric,required_level INTO reward,first_level
      FROM public.xp_level_milestones WHERE milestone_key='level_up_cash' AND enabled AND kind='reward' FOR SHARE;
    IF FOUND THEN
      IF reward IS NULL OR reward<=0 THEN RAISE EXCEPTION 'Invalid level reward configuration.'; END IF;
      WITH granted AS (
        INSERT INTO public.citizen_level_rewards(citizen_id,level,amount,xp_event_id)
        SELECT NEW.citizen_id,n,reward,NEW.id FROM generate_series(greatest(2,first_level,NEW.level_before+1),NEW.level_after) n
        ON CONFLICT(citizen_id,level) DO NOTHING RETURNING amount
      ) SELECT coalesce(sum(amount),0),count(*) INTO paid,paid_levels FROM granted;
      IF paid>0 THEN
        previous_flag:=current_setting('app.level_reward_credit',true);
        PERFORM set_config('app.level_reward_credit','on',true);
        UPDATE public.citizen_private SET balance=balance+paid WHERE citizen_id=NEW.citizen_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Citizen account not found.'; END IF;
        PERFORM set_config('app.level_reward_credit',coalesce(previous_flag,'off'),true);
      END IF;
    END IF;
  END IF;
  SELECT auth_user_id INTO user_id FROM public.citizens WHERE id=NEW.citizen_id;
  IF user_id IS NOT NULL THEN
    PERFORM realtime.send(jsonb_build_object('balance_changed',paid>0),'xp_changed','citizen-balance:'||user_id::text,true);
  END IF;
  RETURN NEW;
END; $function$
;

-- These triggers only produced removed notifications.
DROP TRIGGER IF EXISTS notify_casino ON public.lucky7_transaction_history;
DROP TRIGGER IF EXISTS notify_clock_in ON public.moneytree_clock_in_claims;
DROP TRIGGER IF EXISTS notify_rewards ON public.moneytree_reward_ledger;
NOTIFY pgrst, 'reload schema';
