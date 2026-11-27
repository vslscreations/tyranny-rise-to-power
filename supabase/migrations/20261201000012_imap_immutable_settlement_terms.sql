BEGIN;

DO $$
DECLARE open_payable bigint; pending_payable_moneytree bigint;
BEGIN
  SELECT count(*) INTO open_payable
    FROM public.imap_encounters
   WHERE settlement = 'payable_v1' AND status = 'open';
  SELECT count(*) INTO pending_payable_moneytree
    FROM public.moneytree_contributions mc
    JOIN public.imap_encounters e ON e.id = mc.imap_encounter_id
   WHERE mc.moderation_state = 'pending' AND NOT mc.imap_simulated
     AND e.settlement = 'payable_v1';
  IF open_payable > 0 OR pending_payable_moneytree > 0 THEN
    RAISE EXCEPTION 'Cannot add immutable terms: % open payable encounters and % pending payable MoneyTree contributions have no creation-time snapshot; resolve by explicit owner review, do not infer historical terms.',
      open_payable, pending_payable_moneytree;
  END IF;
END;
$$;

ALTER TABLE public.imap_encounters ADD COLUMN settlement_terms jsonb;
ALTER TABLE public.imap_encounters ADD CONSTRAINT imap_encounters_settlement_terms_object
  CHECK (settlement_terms IS NULL OR jsonb_typeof(settlement_terms) = 'object');

-- Uses the snapshotted amount but the existing XP ledger and deferred level-up trigger.
CREATE FUNCTION public.imap_award_citizen_xp_snapshot(
  p_citizen uuid, p_activity_key text, p_event_key text, p_amount bigint
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE total bigint; before_level integer; after_level integer; entry public.citizen_xp_ledger;
BEGIN
  IF p_activity_key NOT IN ('imap_encounter_common', 'imap_encounter_moderate', 'imap_encounter_high',
      'imap_encounter_exceptional', 'imap_investment_profit_small', 'imap_investment_profit_medium',
      'imap_investment_profit_large', 'imap_investment_profit_major', 'imap_crime_avoided', 'moneytree_approved')
     OR p_event_key IS NULL OR length(btrim(p_event_key)) NOT BETWEEN 1 AND 255
     OR p_event_key <> btrim(p_event_key) OR p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Invalid snapshotted XP award.' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.citizen_private WHERE citizen_id = p_citizen FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Citizen account not found.' USING ERRCODE = 'P0002'; END IF;
  SELECT total_xp INTO total FROM public.citizen_xp WHERE citizen_id = p_citizen FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Citizen XP record not found.' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO entry FROM public.citizen_xp_ledger
   WHERE citizen_id = p_citizen AND activity_key = p_activity_key AND event_key = p_event_key;
  IF FOUND THEN
    RETURN jsonb_build_object('duplicate', true, 'event_id', entry.id::text,
      'awarded_xp', entry.amount::text, 'progress', public.citizen_level_state(p_citizen));
  END IF;
  PERFORM 1 FROM public.xp_level_config WHERE singleton FOR SHARE;
  before_level := (public.citizen_level_state(p_citizen) ->> 'level')::integer;
  UPDATE public.citizen_xp SET total_xp = total + p_amount, updated_at = now() WHERE citizen_id = p_citizen;
  after_level := (public.citizen_level_state(p_citizen) ->> 'level')::integer;
  INSERT INTO public.citizen_xp_ledger(citizen_id, activity_key, event_key, amount, total_xp_after, level_before, level_after)
  VALUES (p_citizen, p_activity_key, p_event_key, p_amount, total + p_amount, before_level, after_level)
  RETURNING * INTO entry;
  RETURN jsonb_build_object('duplicate', false, 'event_id', entry.id::text,
    'awarded_xp', p_amount::text, 'progress', public.citizen_level_state(p_citizen));
END;
$$;
ALTER FUNCTION public.imap_award_citizen_xp_snapshot(uuid, text, text, bigint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_award_citizen_xp_snapshot(uuid, text, text, bigint) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.imap_reward_credit_snapshot(
  p_citizen uuid, p_cash numeric, p_xp_activity text, p_xp_amount bigint, p_event_key text,
  OUT awarded_xp bigint, OUT xp_event_id bigint
) RETURNS record
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous_flag text; xp_enabled boolean; xp_result jsonb; recipient uuid;
BEGIN
  awarded_xp := 0; xp_event_id := NULL;
  PERFORM 1 FROM public.citizen_private WHERE citizen_id = p_citizen FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Citizen account not found.' USING ERRCODE = 'P0002'; END IF;
  IF p_cash > 0 THEN
    previous_flag := current_setting('app.imap_reward_credit', true);
    PERFORM set_config('app.imap_reward_credit', 'on', true);
    UPDATE public.citizen_private SET balance = balance + p_cash WHERE citizen_id = p_citizen;
    PERFORM set_config('app.imap_reward_credit', coalesce(previous_flag, 'off'), true);
  END IF;
  IF p_xp_activity IS NOT NULL AND p_xp_amount > 0 THEN
    SELECT enabled INTO xp_enabled FROM public.xp_activity_rules
     WHERE activity_key = p_xp_activity FOR SHARE;
    IF coalesce(xp_enabled, false) THEN
      xp_result := public.imap_award_citizen_xp_snapshot(p_citizen, p_xp_activity, p_event_key, p_xp_amount);
      IF coalesce((xp_result ->> 'duplicate')::boolean, false) THEN
        RAISE EXCEPTION 'XP for % was already awarded.', p_event_key USING ERRCODE = '23505';
      END IF;
      awarded_xp := (xp_result ->> 'awarded_xp')::bigint;
      xp_event_id := (xp_result ->> 'event_id')::bigint;
    END IF;
  END IF;
  IF p_cash > 0 THEN
    SELECT auth_user_id INTO recipient FROM public.citizens WHERE id = p_citizen;
    IF recipient IS NOT NULL THEN
      PERFORM realtime.send(jsonb_build_object('source', 'imap'), 'balance_changed', 'citizen-balance:' || recipient::text, true);
    END IF;
  END IF;
  RETURN;
END;
$$;
ALTER FUNCTION public.imap_reward_credit_snapshot(uuid, numeric, text, bigint, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_reward_credit_snapshot(uuid, numeric, text, bigint, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.imap_investment_stake(p_balance numeric, p_terms jsonb) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_balance IS NULL OR p_balance < (p_terms ->> 'minimum_balance')::numeric THEN NULL
    ELSE least((p_terms ->> 'stake_cap')::numeric,
      greatest((p_terms ->> 'stake_min')::numeric, floor(p_balance * (p_terms ->> 'stake_pct')::numeric)))::numeric(12,2)
  END
$$;

CREATE FUNCTION public.imap_pick_investment_snapshot(p_terms jsonb, p_roll integer) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  WITH outcomes AS (
    SELECT x, sum((x ->> 'probability_bp')::integer) OVER (ORDER BY (x ->> 'sort_order')::integer) AS upper_bound
      FROM jsonb_array_elements(coalesce(p_terms -> 'outcomes', '[]'::jsonb)) x
  )
  SELECT x FROM outcomes
   WHERE p_roll >= 0 AND p_roll < upper_bound
   ORDER BY upper_bound LIMIT 1
$$;

CREATE FUNCTION public.imap_pick_crime_snapshot(p_terms jsonb, p_class text, p_roll integer) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  WITH outcomes AS (
    SELECT x, sum((x ->> 'probability_bp')::integer) OVER (ORDER BY (x ->> 'sort_order')::integer) AS upper_bound
      FROM jsonb_array_elements(coalesce(p_terms -> 'outcomes', '[]'::jsonb)) x
     WHERE x ->> 'crime_class' = p_class
  )
  SELECT x FROM outcomes
   WHERE p_roll >= 0 AND p_roll < upper_bound
   ORDER BY upper_bound LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.imap_investment_stake(numeric, jsonb),
  public.imap_pick_investment_snapshot(jsonb, integer), public.imap_pick_crime_snapshot(jsonb, text, integer)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.imap_reward_snapshot_terms() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  reward_version integer; financial public.imap_financial_settings;
  reward_tiers jsonb; moral_losses jsonb; investment jsonb; crime jsonb; moneytree jsonb;
  balance_at_quote numeric; quoted_stake numeric;
BEGIN
  IF coalesce(NEW.settlement, 'simulated_never_payable') <> 'payable_v1' THEN
    NEW.settlement_terms := NULL;
    RETURN NEW;
  END IF;
  IF NEW.content_status <> 'approved' OR NEW.status <> 'open' THEN
    RAISE EXCEPTION 'Only new approved open payable encounters can receive settlement terms.' USING ERRCODE = '23514';
  END IF;

  SELECT config_version INTO reward_version FROM public.imap_reward_settings WHERE singleton FOR SHARE;
  SELECT * INTO financial FROM public.imap_financial_settings WHERE singleton FOR SHARE;
  IF reward_version IS NULL OR financial.singleton IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Settlement configuration is unavailable.' USING ERRCODE = '23514';
  END IF;
  PERFORM 1 FROM public.imap_reward_tiers ORDER BY tier FOR SHARE;
  PERFORM 1 FROM public.imap_moral_loss_tiers ORDER BY tier FOR SHARE;
  PERFORM 1 FROM public.imap_investment_outcomes ORDER BY sort_order FOR SHARE;
  PERFORM 1 FROM public.imap_crime_classes ORDER BY crime_class FOR SHARE;
  PERFORM 1 FROM public.imap_crime_outcomes ORDER BY crime_class, sort_order FOR SHARE;
  PERFORM 1 FROM public.xp_activity_rules
   WHERE activity_key IN ('imap_encounter_common', 'imap_encounter_moderate', 'imap_encounter_high',
     'imap_encounter_exceptional', 'imap_investment_profit_small', 'imap_investment_profit_medium',
     'imap_investment_profit_large', 'imap_investment_profit_major', 'imap_crime_avoided', 'moneytree_approved')
   ORDER BY activity_key FOR SHARE;

  SELECT jsonb_object_agg(t.tier, jsonb_build_object('cash', t.cash,
      'xp_activity_key', t.xp_activity_key, 'xp_amount', coalesce(x.xp_amount, 0)))
    INTO reward_tiers
    FROM public.imap_reward_tiers t
    LEFT JOIN public.xp_activity_rules x ON x.activity_key = t.xp_activity_key;
  SELECT jsonb_object_agg(tier, loss) INTO moral_losses FROM public.imap_moral_loss_tiers;

  SELECT jsonb_agg(jsonb_build_object('outcome_key', outcome_key, 'sort_order', sort_order,
      'probability_bp', probability_bp, 'gross_multiplier', gross_multiplier) ORDER BY sort_order)
    INTO investment FROM public.imap_investment_outcomes;
  investment := jsonb_build_object(
    'minimum_balance', financial.investment_min_balance,
    'stake_pct', financial.investment_stake_pct,
    'stake_min', financial.investment_stake_min,
    'stake_cap', financial.investment_stake_cap,
    'rounding', financial.investment_return_rounding,
    'outcomes', coalesce(investment, '[]'::jsonb),
    'profit_xp', (
      SELECT jsonb_agg(jsonb_build_object('min_profit', r.min_profit, 'max_profit', r.max_profit,
          'activity_key', r.activity_key, 'xp_amount', coalesce(x.xp_amount, 0)) ORDER BY r.min_profit)
        FROM (VALUES (1, 5, 'imap_investment_profit_small'), (6, 15, 'imap_investment_profit_medium'),
                     (16, 49, 'imap_investment_profit_large'), (50, NULL, 'imap_investment_profit_major'))
             AS r(min_profit, max_profit, activity_key)
        LEFT JOIN public.xp_activity_rules x ON x.activity_key = r.activity_key));
  SELECT jsonb_object_agg(c.crime_class, jsonb_build_object('max_loss', c.max_loss, 'max_loss_pct', c.max_loss_pct))
    INTO crime FROM public.imap_crime_classes c;
  crime := jsonb_build_object('classes', coalesce(crime, '{}'::jsonb),
    'outcomes', coalesce((SELECT jsonb_agg(jsonb_build_object('crime_class', crime_class,
        'outcome_key', outcome_key, 'sort_order', sort_order, 'probability_bp', probability_bp,
        'loss_pct', loss_pct) ORDER BY crime_class, sort_order) FROM public.imap_crime_outcomes), '[]'::jsonb),
    'balance_loss_pct_cap', financial.balance_loss_pct_cap,
    'avoidance_xp', (SELECT jsonb_build_object('activity_key', activity_key, 'xp_amount', coalesce(xp_amount, 0))
       FROM public.xp_activity_rules WHERE activity_key = 'imap_crime_avoided'));
  moneytree := jsonb_build_object('cash', 10.00, 'xp_activity_key', 'moneytree_approved',
    'xp_amount', coalesce((SELECT xp_amount FROM public.xp_activity_rules WHERE activity_key = 'moneytree_approved'), 0));

  IF NEW.category = 'financial' THEN
    SELECT balance INTO balance_at_quote FROM public.citizen_private WHERE citizen_id = NEW.citizen_id;
    quoted_stake := public.imap_investment_stake(coalesce(balance_at_quote, 0), investment);
    investment := investment || jsonb_build_object('quote', jsonb_build_object(
      'balance_at_quote', coalesce(balance_at_quote, 0), 'quoted_stake', quoted_stake));
  END IF;

  NEW.settlement_terms := jsonb_build_object('version', 1, 'category', NEW.category,
    'reward_config_version', reward_version, 'financial_config_version', financial.config_version,
    'reward_tiers', coalesce(reward_tiers, '{}'::jsonb),
    'moral_loss_tiers', coalesce(moral_losses, '{}'::jsonb),
    'moral_balance_loss_pct_cap', financial.balance_loss_pct_cap,
    'investment', investment, 'crime', crime, 'moneytree', moneytree);
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.imap_reward_snapshot_terms() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_reward_snapshot_terms() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER imap_reward_settlement_snapshot BEFORE INSERT ON public.imap_encounters
  FOR EACH ROW EXECUTE FUNCTION public.imap_reward_snapshot_terms();

-- The snapshot trigger sorts before this presentation trigger, so quotes use the saved terms.
DROP TRIGGER IF EXISTS imap_reward_settlement_quote ON public.imap_encounters;
CREATE TRIGGER imap_reward_settlement_terms_quote BEFORE INSERT ON public.imap_encounters
  FOR EACH ROW EXECUTE FUNCTION public.imap_investment_quote_on_insert();

CREATE OR REPLACE FUNCTION public.imap_investment_stake(p_balance numeric) RETURNS numeric
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT public.imap_investment_stake(p_balance, jsonb_build_object(
    'minimum_balance', s.investment_min_balance, 'stake_pct', s.investment_stake_pct,
    'stake_min', s.investment_stake_min, 'stake_cap', s.investment_stake_cap))
    FROM public.imap_financial_settings s WHERE s.singleton
$$;

CREATE OR REPLACE FUNCTION public.imap_investment_quote_on_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE bal numeric; stake numeric; inv jsonb;
BEGIN
  IF NEW.category <> 'financial' OR NEW.settlement <> 'payable_v1' THEN RETURN NEW; END IF;
  inv := NEW.settlement_terms -> 'investment';
  IF inv IS NULL THEN RAISE EXCEPTION 'Payable financial encounter has no investment terms.' USING ERRCODE = '23514'; END IF;
  SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = NEW.citizen_id;
  stake := public.imap_investment_stake(coalesce(bal, 0), inv);
  NEW.presentation := NEW.presentation || jsonb_build_object('investment', jsonb_build_object(
    'eligible', stake IS NOT NULL,
    'stake', CASE WHEN stake IS NULL THEN NULL ELSE to_char(stake, 'FM999999990') END,
    'minimum_balance', to_char((inv ->> 'minimum_balance')::numeric, 'FM999999990')));
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.imap_investment_quote_on_insert() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_investment_quote_on_insert() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.imap_get_investment_quote(p_encounter_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE citizen uuid; e public.imap_encounters; bal numeric; q public.imap_investment_quotes; cur numeric; inv jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = auth.uid();
  SELECT * INTO e FROM public.imap_encounters x WHERE x.id = p_encounter_id AND x.citizen_id = citizen;
  IF e.id IS NULL OR e.status <> 'open' OR e.category <> 'financial' THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = citizen;
  SELECT * INTO q FROM public.imap_investment_quotes WHERE encounter_id = e.id;
  inv := e.settlement_terms -> 'investment';
  cur := CASE WHEN inv IS NULL THEN NULL ELSE public.imap_investment_stake(bal, inv) END;
  RETURN jsonb_build_object('result', 'ok', 'payable', e.settlement = 'payable_v1',
    'eligible', e.settlement = 'payable_v1' AND q.quoted_stake IS NOT NULL AND cur IS NOT NULL,
    'quoted_stake', CASE WHEN q.quoted_stake IS NULL THEN NULL ELSE to_char(q.quoted_stake, 'FM999999990') END,
    'stake', CASE WHEN cur IS NULL OR q.quoted_stake IS NULL THEN NULL ELSE to_char(least(q.quoted_stake, cur), 'FM999999990') END,
    'minimum_balance', coalesce(inv ->> 'minimum_balance', '10'),
    'outcomes', coalesce(inv -> 'outcomes', '[]'::jsonb),
    'note', 'You are never charged more than the quoted stake. Half-dollar returns round up or down with equal chance.');
END;
$$;

CREATE OR REPLACE FUNCTION public.imap_reward_settle_encounter(e public.imap_encounters) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  payouts boolean; k text; correct boolean; t text; tier_terms jsonb; eff public.imap_encounter_choice_effects;
  st text := 'paid'; rsn text; cash numeric(12,2) := 0; debit numeric(12,2) := 0;
  awarded bigint := 0; xp_eid bigint; bal numeric(12,2); det jsonb := '{}'::jsonb;
  r integer; coin integer; io jsonb; co jsonb; cc jsonb; inv jsonb; q public.imap_investment_quotes;
  cur numeric(12,2); stake numeric(12,2); exact numeric(12,2); xp_key text; xp_amount bigint; inv_id bigint;
  entry public.imap_reward_ledger; v_rounding text;
BEGIN
  IF e.settlement <> 'payable_v1' OR e.content_status <> 'approved' THEN
    RAISE EXCEPTION 'Simulated encounters can never be paid.' USING ERRCODE = '42501';
  END IF;
  IF e.category NOT IN ('trivia', 'moral', 'rare', 'financial', 'crime') THEN
    RAISE EXCEPTION 'iMap does not settle % encounters.', e.category USING ERRCODE = '22023';
  END IF;
  IF e.settlement_terms IS NULL OR e.settlement_terms ->> 'category' <> e.category
     OR e.settlement_terms ->> 'version' <> '1' THEN
    RAISE EXCEPTION 'Payable encounter has no valid immutable settlement terms.' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.imap_reward_ledger l WHERE l.kind = 'encounter' AND l.encounter_id = e.id) THEN
    RAISE EXCEPTION 'Encounter % is already settled.', e.id USING ERRCODE = '23505';
  END IF;
  SELECT payouts_enabled INTO payouts FROM public.imap_reward_settings WHERE singleton FOR SHARE;
  SELECT v.kind INTO k FROM public.imap_encounter_versions v
   WHERE v.definition_id = e.definition_id AND v.version = e.version;
  SELECT * INTO eff FROM public.imap_encounter_choice_effects x
   WHERE x.definition_id = e.definition_id AND x.version = e.version AND x.choice_key = e.choice_key;

  IF k = 'trivia' THEN
    SELECT c.is_correct INTO correct FROM public.imap_encounter_choices c
     WHERE c.definition_id = e.definition_id AND c.version = e.version AND c.choice_key = e.choice_key;
    IF correct THEN
      SELECT x.tier INTO t FROM public.imap_encounter_reward_tiers x
       WHERE x.definition_id = e.definition_id AND x.version = e.version AND x.choice_key = '*';
    ELSE t := 'none'; st := 'no_reward'; rsn := 'incorrect'; END IF;
  ELSE
    SELECT x.tier INTO t FROM public.imap_encounter_reward_tiers x
     WHERE x.definition_id = e.definition_id AND x.version = e.version AND x.choice_key = e.choice_key;
  END IF;

  IF rsn IS NOT NULL THEN
    NULL;
  ELSIF e.category IN ('financial', 'crime') AND eff.effect IS NULL THEN
    st := 'withheld'; rsn := 'effect_unmapped';
  ELSIF e.category NOT IN ('financial', 'crime') AND t IS NULL THEN
    st := 'withheld'; rsn := 'tier_unmapped';
  ELSIF NOT coalesce(payouts, false) THEN
    st := 'withheld'; rsn := 'payouts_disabled';
  ELSIF eff.effect = 'decline' THEN
    st := 'declined'; rsn := 'declined';
  ELSIF eff.effect IS NULL AND t = 'none' THEN
    st := 'no_reward'; rsn := 'no_reward_tier';
  END IF;

  IF st = 'paid' AND eff.effect IS NULL THEN
    tier_terms := e.settlement_terms -> 'reward_tiers' -> t;
    IF tier_terms IS NULL THEN RAISE EXCEPTION 'Settlement tier is missing from the encounter snapshot.' USING ERRCODE = '23514'; END IF;
    cash := (tier_terms ->> 'cash')::numeric;
    PERFORM 1 FROM public.citizen_private WHERE citizen_id = e.citizen_id FOR UPDATE;
    SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = e.citizen_id;
    SELECT c.awarded_xp, c.xp_event_id INTO awarded, xp_eid
      FROM public.imap_reward_credit_snapshot(e.citizen_id, cash, tier_terms ->> 'xp_activity_key',
        (tier_terms ->> 'xp_amount')::bigint, 'imap-encounter:' || e.id::text) c;

  ELSIF st = 'paid' AND eff.effect = 'moral_loss' THEN
    SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = e.citizen_id FOR UPDATE;
    debit := least((e.settlement_terms -> 'moral_loss_tiers' ->> t)::numeric,
      public.imap_floor_dollars(bal * (e.settlement_terms ->> 'moral_balance_loss_pct_cap')::numeric),
      public.imap_floor_dollars(bal));
    det := jsonb_build_object('effect', 'moral_loss',
      'tier_loss', (e.settlement_terms -> 'moral_loss_tiers' ->> t)::numeric);
    IF debit > 0 THEN st := 'charged'; PERFORM public.imap_settlement_debit(e.citizen_id, debit);
    ELSE st := 'no_reward'; rsn := 'no_loss'; debit := 0; END IF;

  ELSIF st = 'paid' AND eff.effect = 'crime' THEN
    cc := e.settlement_terms -> 'crime' -> 'classes' -> eff.crime_class;
    IF cc IS NULL THEN RAISE EXCEPTION 'Crime class is missing from the encounter snapshot.' USING ERRCODE = '23514'; END IF;
    SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = e.citizen_id FOR UPDATE;
    r := public.imap_encounter_roll(10000);
    co := public.imap_pick_crime_snapshot(e.settlement_terms -> 'crime', eff.crime_class, r);
    IF co IS NULL THEN RAISE EXCEPTION 'Crime outcome is missing from the encounter snapshot.' USING ERRCODE = '23514'; END IF;
    det := jsonb_build_object('effect', 'crime', 'crime_class', eff.crime_class,
      'outcome', co ->> 'outcome_key', 'roll', r, 'loss_pct', (co ->> 'loss_pct')::numeric,
      'max_loss', (cc ->> 'max_loss')::numeric);
    IF co ->> 'outcome_key' = 'avoided' THEN
      st := 'avoided';
      SELECT c.awarded_xp, c.xp_event_id INTO awarded, xp_eid
        FROM public.imap_reward_credit_snapshot(e.citizen_id, 0,
          e.settlement_terms -> 'crime' -> 'avoidance_xp' ->> 'activity_key',
          (e.settlement_terms -> 'crime' -> 'avoidance_xp' ->> 'xp_amount')::bigint,
          'imap-encounter:' || e.id::text) c;
    ELSE
      debit := least(public.imap_floor_dollars(bal * (co ->> 'loss_pct')::numeric),
        (cc ->> 'max_loss')::numeric,
        public.imap_floor_dollars(bal * least((cc ->> 'max_loss_pct')::numeric,
          (e.settlement_terms -> 'crime' ->> 'balance_loss_pct_cap')::numeric)),
        public.imap_floor_dollars(bal));
      IF debit > 0 THEN st := 'charged'; PERFORM public.imap_settlement_debit(e.citizen_id, debit);
      ELSE st := 'no_reward'; rsn := 'no_loss'; debit := 0; END IF;
    END IF;

  ELSIF st = 'paid' AND eff.effect = 'investment' THEN
    SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = e.citizen_id FOR UPDATE;
    SELECT * INTO q FROM public.imap_investment_quotes WHERE encounter_id = e.id;
    inv := e.settlement_terms -> 'investment';
    cur := public.imap_investment_stake(bal, inv);
    IF q.encounter_id IS NULL OR q.quoted_stake IS NULL OR cur IS NULL THEN
      st := 'no_reward'; rsn := 'below_minimum';
      det := jsonb_build_object('effect', 'investment', 'quoted_stake', q.quoted_stake, 'stake_now', cur);
    ELSE
      stake := least(q.quoted_stake, cur);
      INSERT INTO public.imap_investments (citizen_id, encounter_id, balance_before, stake, quoted_stake)
      VALUES (e.citizen_id, e.id, bal, stake, q.quoted_stake) RETURNING id INTO inv_id;
      r := public.imap_encounter_roll(10000);
      io := public.imap_pick_investment_snapshot(inv, r);
      IF io IS NULL THEN RAISE EXCEPTION 'Investment outcome is missing from the encounter snapshot.' USING ERRCODE = '23514'; END IF;
      exact := round(stake * (io ->> 'gross_multiplier')::numeric, 2);
      IF exact <> floor(exact) THEN coin := public.imap_encounter_roll(2); END IF;
      v_rounding := inv ->> 'rounding';
      IF v_rounding <> 'randomized_dollar' THEN RAISE EXCEPTION 'Unsupported snapshotted investment rounding mode.' USING ERRCODE = '23514'; END IF;
      cash := public.imap_round_randomized(exact, coalesce(coin, 0));
      debit := stake; st := 'settled';
      SELECT x ->> 'activity_key', (x ->> 'xp_amount')::bigint INTO xp_key, xp_amount
        FROM jsonb_array_elements(coalesce(inv -> 'profit_xp', '[]'::jsonb)) x
       WHERE cash - stake >= (x ->> 'min_profit')::numeric
         AND ((x ->> 'max_profit') IS NULL OR cash - stake <= (x ->> 'max_profit')::numeric)
       LIMIT 1;
      PERFORM public.imap_settlement_debit(e.citizen_id, stake);
      SELECT c.awarded_xp, c.xp_event_id INTO awarded, xp_eid
        FROM public.imap_reward_credit_snapshot(e.citizen_id, cash, xp_key, xp_amount,
          'imap-encounter:' || e.id::text) c;
      UPDATE public.imap_investments SET status = 'settled', roll = r, outcome_key = io ->> 'outcome_key',
        gross_exact = exact, rounding_coin = coin, gross_return = cash, rounding = v_rounding, settled_at = now()
       WHERE id = inv_id;
      det := jsonb_build_object('effect', 'investment', 'investment_id', inv_id, 'stake', stake,
        'quoted_stake', q.quoted_stake, 'outcome', io ->> 'outcome_key',
        'multiplier', (io ->> 'gross_multiplier')::numeric, 'roll', r, 'gross_exact', exact,
        'rounding_coin', coin, 'rounding', v_rounding);
    END IF;
  END IF;

  INSERT INTO public.imap_reward_ledger (kind, citizen_id, encounter_id, category, walk_day, tier, status, reason,
      cash, debit, xp, xp_event_id, balance_before, detail, config_version)
  VALUES ('encounter', e.citizen_id, e.id, e.category, e.walk_day, t, st, rsn,
      cash, debit, coalesce(awarded, 0), xp_eid, bal, det,
      (e.settlement_terms ->> 'financial_config_version')::integer)
  RETURNING * INTO entry;
  RETURN (coalesce(e.outcome, '{}'::jsonb) - 'simulated_money' - 'simulated_xp')
    || jsonb_build_object('simulated', false, 'payable', true,
      'reward', jsonb_build_object('status', entry.status, 'reason', entry.reason, 'tier', entry.tier,
        'money', to_char(entry.cash, 'FM999999990.00'), 'loss', to_char(entry.debit, 'FM999999990.00'),
        'net', to_char(entry.cash - entry.debit, 'FM999999990.00'), 'xp', entry.xp,
        'effect', entry.detail ->> 'effect', 'outcome', entry.detail ->> 'outcome',
        'stake', CASE WHEN entry.detail ? 'stake' THEN to_char((entry.detail ->> 'stake')::numeric, 'FM999999990.00') END));
END;
$$;

CREATE OR REPLACE FUNCTION public.imap_reward_on_encounter_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.settlement IS DISTINCT FROM OLD.settlement THEN
    RAISE EXCEPTION 'An encounter''s settlement is permanent.' USING ERRCODE = '42501';
  END IF;
  IF NEW.settlement_terms IS DISTINCT FROM OLD.settlement_terms THEN
    RAISE EXCEPTION 'An encounter''s settlement terms are permanent.' USING ERRCODE = '42501';
  END IF;
  IF OLD.status = 'open' AND NEW.status = 'resolved' AND NEW.settlement = 'payable_v1'
     AND NEW.category IN ('trivia', 'moral', 'rare', 'financial', 'crime') THEN
    NEW.outcome := public.imap_reward_settle_encounter(NEW);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.moderate_moneytree_contribution(
  p_contribution_id uuid, p_decision text, p_reason text DEFAULT NULL
) RETURNS TABLE (contribution_id uuid, moderation_state text, result text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid(); v_caller_citizen_id uuid;
  v_contribution public.moneytree_contributions%ROWTYPE; v_payouts_enabled boolean;
  v_encounter public.imap_encounters%ROWTYPE; v_clean_reason text; v_recipient uuid;
  v_reward_cash numeric(12,2) := 10.00;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be approved or rejected.' USING ERRCODE = '23514';
  END IF;
  SELECT c.id INTO v_caller_citizen_id FROM public.citizens c WHERE c.auth_user_id = v_user;
  IF v_caller_citizen_id IS NULL THEN RAISE EXCEPTION 'Authenticated citizen record not found.' USING ERRCODE = '23503'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.moneytree_moderators mm WHERE mm.citizen_id = v_caller_citizen_id) THEN
    RAISE EXCEPTION 'Moderator access required.' USING ERRCODE = '42501';
  END IF;
  SELECT s.payouts_enabled INTO v_payouts_enabled FROM public.imap_reward_settings s WHERE s.singleton FOR SHARE;
  SELECT mc.* INTO v_contribution FROM public.moneytree_contributions mc WHERE mc.id = p_contribution_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Contribution not found.' USING ERRCODE = '23503'; END IF;
  IF v_contribution.moderation_state <> 'pending' THEN
    RAISE EXCEPTION 'Only pending contributions can be moderated.' USING ERRCODE = '23514';
  END IF;
  IF v_contribution.imap_encounter_id IS NOT NULL THEN
    SELECT e.* INTO v_encounter FROM public.imap_encounters e WHERE e.id = v_contribution.imap_encounter_id;
    IF v_encounter.id IS NULL OR v_encounter.category <> 'moneytree'
       OR v_encounter.settlement <> 'payable_v1' OR NOT coalesce(v_payouts_enabled, false) THEN
      v_contribution.imap_simulated := true;
      UPDATE public.moneytree_contributions SET imap_simulated = true WHERE id = p_contribution_id;
    ELSIF v_encounter.settlement_terms IS NULL OR v_encounter.settlement_terms ->> 'category' <> 'moneytree'
       OR (v_encounter.settlement_terms -> 'moneytree' ->> 'cash')::numeric <= 0 THEN
      RAISE EXCEPTION 'Payable MoneyTree encounter has no valid creation-time terms.' USING ERRCODE = '23514';
    ELSE
      v_reward_cash := (v_encounter.settlement_terms -> 'moneytree' ->> 'cash')::numeric;
    END IF;
  END IF;
  v_clean_reason := NULLIF(trim(p_reason), '');
  IF p_decision = 'approved' AND NOT v_contribution.imap_simulated THEN
    IF EXISTS (SELECT 1 FROM public.moneytree_reward_ledger rl WHERE rl.contribution_key = v_contribution.id::text) THEN
      RAISE EXCEPTION 'Reward already recorded for this contribution.' USING ERRCODE = '23505';
    END IF;
    INSERT INTO public.moneytree_reward_ledger (citizen_id, contribution_key, reward_category, amount, created_at)
    VALUES (v_contribution.citizen_id, v_contribution.id::text, v_contribution.contribution_type, v_reward_cash, now());
    PERFORM set_config('app.moneytree_reward_credit', 'on', true);
    UPDATE public.citizen_private SET balance = balance + v_reward_cash WHERE citizen_id = v_contribution.citizen_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Citizen balance record not found.' USING ERRCODE = '23503'; END IF;
    PERFORM set_config('app.moneytree_reward_credit', 'off', true);
    SELECT c.auth_user_id INTO v_recipient FROM public.citizens c WHERE c.id = v_contribution.citizen_id;
    IF v_recipient IS NOT NULL THEN
      PERFORM realtime.send(jsonb_build_object('source', 'moneytree'), 'balance_changed',
        'citizen-balance:' || v_recipient::text, true);
    END IF;
  END IF;
  UPDATE public.moneytree_contributions mc
     SET moderation_state = p_decision, moderated_by_citizen_id = v_caller_citizen_id,
         moderated_at = now(), moderation_reason = v_clean_reason
   WHERE mc.id = p_contribution_id;
  RETURN QUERY SELECT p_contribution_id, p_decision, 'moderated'::text;
END;
$$;
ALTER FUNCTION public.moderate_moneytree_contribution(uuid, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.moderate_moneytree_contribution(uuid, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.moderate_moneytree_contribution(uuid, text, text) TO authenticated;

CREATE FUNCTION public.imap_award_moneytree_snapshot_xp() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE e public.imap_encounters; xp_key text; xp_amount bigint; xp_enabled boolean; result jsonb;
BEGIN
  IF NEW.moderation_state <> 'approved' OR coalesce(NEW.imap_simulated, false) THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.moderation_state = 'approved' THEN RETURN NEW; END IF;
  IF NEW.imap_encounter_id IS NULL THEN
    PERFORM 1 FROM public.xp_activity_rules WHERE activity_key = 'moneytree_approved' AND enabled FOR SHARE;
    IF FOUND THEN PERFORM public.award_citizen_xp(NEW.citizen_id, 'moneytree_approved', NEW.id::text); END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO e FROM public.imap_encounters WHERE id = NEW.imap_encounter_id;
  IF e.id IS NULL OR e.settlement <> 'payable_v1' OR e.settlement_terms IS NULL
     OR e.settlement_terms ->> 'category' <> 'moneytree' THEN
    RAISE EXCEPTION 'Payable MoneyTree approval has no valid creation-time terms.' USING ERRCODE = '23514';
  END IF;
  xp_key := e.settlement_terms -> 'moneytree' ->> 'xp_activity_key';
  xp_amount := (e.settlement_terms -> 'moneytree' ->> 'xp_amount')::bigint;
  SELECT enabled INTO xp_enabled FROM public.xp_activity_rules WHERE activity_key = xp_key FOR SHARE;
  IF coalesce(xp_enabled, false) AND xp_amount > 0 THEN
    result := public.imap_award_citizen_xp_snapshot(NEW.citizen_id, xp_key, NEW.id::text, xp_amount);
    IF coalesce((result ->> 'duplicate')::boolean, false) THEN
      RAISE EXCEPTION 'MoneyTree XP for % was already awarded.', NEW.id USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.imap_award_moneytree_snapshot_xp() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_award_moneytree_snapshot_xp() FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT tr.tgname FROM pg_trigger tr JOIN pg_proc p ON p.oid = tr.tgfoid
     WHERE tr.tgrelid = 'public.moneytree_contributions'::regclass AND NOT tr.tgisinternal
       AND p.proname IN ('capture_activity_xp', 'imap_award_moneytree_approval_xp')
  LOOP
    EXECUTE format('DROP TRIGGER %I ON public.moneytree_contributions', t.tgname);
  END LOOP;
END;
$$;
CREATE TRIGGER imap_moneytree_approval_snapshot_xp AFTER INSERT OR UPDATE OF moderation_state
  ON public.moneytree_contributions FOR EACH ROW EXECUTE FUNCTION public.imap_award_moneytree_snapshot_xp();

COMMIT;