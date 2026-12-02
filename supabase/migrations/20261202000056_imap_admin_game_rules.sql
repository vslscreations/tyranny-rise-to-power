-- D19 Option D: owner-managed, audited rules with immutable encounter settlement snapshots.
BEGIN;

DO $$ BEGIN
  IF to_regclass('public.imap_encounter_settings') IS NULL OR to_regclass('public.imap_reward_tiers') IS NULL
     OR to_regclass('public.imap_financial_settings') IS NULL OR to_regclass('public.imap_walk_settings') IS NULL
     OR to_regprocedure('public.imap_reward_snapshot_terms()') IS NULL THEN
    RAISE EXCEPTION 'Game rules require the encounter, reward, walking, and immutable settlement migrations.';
  END IF;
END $$;

ALTER TABLE public.imap_config_versions DROP CONSTRAINT imap_config_versions_domain_check;
ALTER TABLE public.imap_config_versions ADD CONSTRAINT imap_config_versions_domain_check
  CHECK (domain IN ('billboards', 'buildings', 'rules'));
ALTER TABLE public.imap_config_active DROP CONSTRAINT imap_config_active_domain_check;
ALTER TABLE public.imap_config_active ADD CONSTRAINT imap_config_active_domain_check
  CHECK (domain IN ('billboards', 'buildings', 'rules'));

ALTER TABLE public.imap_encounter_settings DROP CONSTRAINT IF EXISTS imap_encounter_settings_trigger_rate_bp_check;
ALTER TABLE public.imap_encounter_settings ADD CONSTRAINT imap_encounter_settings_trigger_rate_bp_check
  CHECK (trigger_rate_bp BETWEEN 0 AND 10000);
ALTER TABLE public.imap_encounter_settings ADD COLUMN night_crime_weight_bp integer NOT NULL DEFAULT 1000
  CHECK (night_crime_weight_bp BETWEEN 0 AND 10000);
ALTER TABLE public.imap_encounter_categories DROP CONSTRAINT IF EXISTS imap_encounter_categories_approved;
ALTER TABLE public.imap_encounter_categories DROP CONSTRAINT IF EXISTS imap_encounter_categories_phase3;
ALTER TABLE public.imap_encounter_categories ADD CONSTRAINT imap_encounter_categories_weight_range CHECK (weight_bp BETWEEN 0 AND 10000);
ALTER TABLE public.imap_encounter_categories ADD CONSTRAINT imap_encounter_categories_cooldown_range CHECK (cooldown_days IS NULL OR cooldown_days BETWEEN 0 AND 365);

ALTER TABLE public.imap_reward_settings DROP CONSTRAINT IF EXISTS imap_reward_settings_config_version_check;
ALTER TABLE public.imap_reward_settings DROP CONSTRAINT IF EXISTS imap_reward_settings_lap_cash_check;
ALTER TABLE public.imap_reward_settings ADD CONSTRAINT imap_reward_settings_config_version_check CHECK (config_version >= 1);
ALTER TABLE public.imap_reward_settings ADD CONSTRAINT imap_reward_settings_lap_cash_range CHECK (lap_cash BETWEEN 0 AND 50);
ALTER TABLE public.imap_reward_tiers DROP CONSTRAINT IF EXISTS imap_reward_tiers_approved;
ALTER TABLE public.imap_reward_tiers ADD CONSTRAINT imap_reward_tiers_cash_range CHECK (cash BETWEEN 0 AND 50);

ALTER TABLE public.imap_financial_settings DROP CONSTRAINT IF EXISTS imap_financial_settings_config_version_check;
ALTER TABLE public.imap_financial_settings DROP CONSTRAINT IF EXISTS imap_financial_settings_investment_stake_pct_check;
ALTER TABLE public.imap_financial_settings DROP CONSTRAINT IF EXISTS imap_financial_settings_investment_stake_min_check;
ALTER TABLE public.imap_financial_settings DROP CONSTRAINT IF EXISTS imap_financial_settings_investment_stake_cap_check;
ALTER TABLE public.imap_financial_settings DROP CONSTRAINT IF EXISTS imap_financial_settings_investment_min_balance_check;
ALTER TABLE public.imap_financial_settings ADD CONSTRAINT imap_financial_settings_config_version_check CHECK (config_version >= 1);
ALTER TABLE public.imap_financial_settings ADD CONSTRAINT imap_financial_settings_stake_pct_range CHECK (investment_stake_pct BETWEEN 0.0001 AND 0.10);
ALTER TABLE public.imap_financial_settings ADD CONSTRAINT imap_financial_settings_stake_min_range CHECK (investment_stake_min BETWEEN 1 AND 100);
ALTER TABLE public.imap_financial_settings ADD CONSTRAINT imap_financial_settings_stake_cap_range CHECK (investment_stake_cap BETWEEN investment_stake_min AND 100);
ALTER TABLE public.imap_financial_settings ADD CONSTRAINT imap_financial_settings_min_balance_range CHECK (investment_min_balance BETWEEN 1 AND 100);
ALTER TABLE public.imap_moral_loss_tiers DROP CONSTRAINT IF EXISTS imap_moral_loss_tiers_approved;
ALTER TABLE public.imap_moral_loss_tiers ADD CONSTRAINT imap_moral_loss_tiers_loss_range CHECK (loss BETWEEN 0 AND 50);
ALTER TABLE public.imap_investment_outcomes DROP CONSTRAINT IF EXISTS imap_investment_outcomes_approved;
ALTER TABLE public.imap_investment_outcomes ADD CONSTRAINT imap_investment_outcomes_probability_range CHECK (probability_bp BETWEEN 0 AND 10000);
ALTER TABLE public.imap_investment_outcomes ADD CONSTRAINT imap_investment_outcomes_multiplier_range CHECK (gross_multiplier BETWEEN 0 AND 2);
ALTER TABLE public.imap_crime_classes DROP CONSTRAINT IF EXISTS imap_crime_classes_approved;
ALTER TABLE public.imap_crime_classes ADD CONSTRAINT imap_crime_classes_cap CHECK (max_loss <= 100 AND max_loss_pct <= 0.10);
ALTER TABLE public.imap_crime_outcomes DROP CONSTRAINT IF EXISTS imap_crime_outcomes_approved;
ALTER TABLE public.imap_crime_outcomes ADD CONSTRAINT imap_crime_outcomes_range CHECK (probability_bp BETWEEN 0 AND 10000 AND loss_pct BETWEEN 0 AND 0.10);
ALTER TABLE public.xp_activity_rules DROP CONSTRAINT IF EXISTS xp_activity_rules_xp_amount_check;
ALTER TABLE public.xp_activity_rules ADD CONSTRAINT xp_activity_rules_xp_amount_check CHECK (xp_amount >= 0);
ALTER TABLE public.xp_activity_rules ADD CONSTRAINT xp_activity_rules_imap_limit CHECK (
  activity_key NOT LIKE 'imap_%' OR xp_amount BETWEEN 0 AND 5 OR NOT enabled);

ALTER TABLE public.imap_walk_settings ADD COLUMN pending_max_laps_per_day smallint;
ALTER TABLE public.imap_walk_settings ADD COLUMN pending_effective_on date;
ALTER TABLE public.imap_walk_settings DROP CONSTRAINT IF EXISTS imap_walk_settings_max_laps_per_day_check;
ALTER TABLE public.imap_walk_settings ADD CONSTRAINT imap_walk_settings_max_laps_range CHECK (max_laps_per_day BETWEEN 1 AND 4);
ALTER TABLE public.imap_walk_state DROP CONSTRAINT IF EXISTS imap_walk_state_steps_today_check;
ALTER TABLE public.imap_walk_state DROP CONSTRAINT IF EXISTS imap_walk_state_laps_today_check;
ALTER TABLE public.imap_walk_state ADD CONSTRAINT imap_walk_state_steps_today_check CHECK (steps_today BETWEEN 0 AND 160);
ALTER TABLE public.imap_walk_state ADD CONSTRAINT imap_walk_state_laps_today_check CHECK (laps_today BETWEEN 0 AND 4);
ALTER TABLE public.imap_walk_steps DROP CONSTRAINT IF EXISTS imap_walk_steps_step_number_check;
ALTER TABLE public.imap_walk_steps ADD CONSTRAINT imap_walk_steps_step_number_check CHECK (step_number BETWEEN 1 AND 160);
ALTER TABLE public.imap_lap_completions DROP CONSTRAINT IF EXISTS imap_lap_completions_lap_number_check;
ALTER TABLE public.imap_lap_completions ADD CONSTRAINT imap_lap_completions_lap_number_check CHECK (lap_number BETWEEN 1 AND 4);
ALTER TABLE public.imap_reward_ledger DROP CONSTRAINT IF EXISTS imap_reward_ledger_lap_number_check;
ALTER TABLE public.imap_reward_ledger ADD CONSTRAINT imap_reward_ledger_lap_number_check CHECK (lap_number BETWEEN 1 AND 4);

CREATE FUNCTION public.imap_walk_effective_laps() RETURNS integer
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN pending_effective_on <= (now() AT TIME ZONE 'UTC')::date
    THEN coalesce(pending_max_laps_per_day, max_laps_per_day)::integer ELSE max_laps_per_day::integer END
    FROM public.imap_walk_settings WHERE singleton
$$;

CREATE OR REPLACE FUNCTION public.imap_walk_state_json(p_citizen_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE cfg public.imap_walk_settings; s public.imap_walk_state; blk public.imap_walk_blocks;
  today date := public.imap_walk_today(); max_laps integer; max_steps integer;
  steps integer := 0; square integer := 1; laps integer := 0; ver bigint := 0; reason text;
BEGIN
  SELECT * INTO cfg FROM public.imap_walk_settings WHERE singleton;
  max_laps := public.imap_walk_effective_laps(); max_steps := cfg.square_count * max_laps;
  SELECT * INTO s FROM public.imap_walk_state WHERE citizen_id = p_citizen_id;
  IF FOUND THEN ver := s.version; IF s.walk_day >= today THEN steps := s.steps_today; square := s.current_square; laps := s.laps_today; END IF; END IF;
  SELECT * INTO blk FROM public.imap_walk_blocks WHERE citizen_id = p_citizen_id AND resolved_at IS NULL;
  reason := CASE WHEN NOT cfg.walking_enabled THEN 'disabled' WHEN blk.id IS NOT NULL THEN 'blocked' WHEN steps >= max_steps THEN 'daily_limit' END;
  RETURN jsonb_build_object('walk_day', today, 'current_square', square, 'steps_today', steps,
    'steps_remaining', max_steps - steps, 'laps_today', laps, 'max_steps', max_steps, 'max_laps', max_laps,
    'square_count', cfg.square_count, 'version', ver, 'can_step', reason IS NULL, 'reason', reason,
    'block', CASE WHEN blk.id IS NULL THEN NULL ELSE jsonb_build_object('id', blk.id, 'kind', blk.kind,
      'reference_id', blk.reference_id, 'created_at', blk.created_at) END,
    'next_reset_at', ((today + 1)::timestamp AT TIME ZONE 'UTC'), 'server_now', now());
END;
$$;

CREATE OR REPLACE FUNCTION public.imap_take_step(p_request_id uuid, p_expected_version bigint, p_expected_walk_day date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_user uuid := auth.uid(); citizen uuid; cfg public.imap_walk_settings; s public.imap_walk_state;
  prior public.imap_walk_steps; st public.imap_walk_steps; today date := public.imap_walk_today();
  max_laps integer; max_steps integer; new_steps integer; new_square integer; lap integer;
  encounter jsonb; outcome text; stale_reason text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_walk_day IS NULL THEN
    RAISE EXCEPTION 'Request id, expected version and expected walk day are required.' USING ERRCODE = '22023'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = v_user;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.imap_walk_state (citizen_id, walk_day) VALUES (citizen, today) ON CONFLICT (citizen_id) DO NOTHING;
  SELECT * INTO s FROM public.imap_walk_state WHERE citizen_id = citizen FOR UPDATE;
  SELECT * INTO prior FROM public.imap_walk_steps WHERE citizen_id = citizen AND request_id = p_request_id;
  IF FOUND THEN RETURN jsonb_build_object('result', 'replayed', 'step', public.imap_walk_step_json(prior),
    'state', public.imap_walk_state_json(citizen), 'encounter', (SELECT public.imap_encounter_public(e) FROM public.imap_encounters e WHERE e.step_id = prior.id)); END IF;
  SELECT * INTO cfg FROM public.imap_walk_settings WHERE singleton FOR SHARE;
  max_laps := public.imap_walk_effective_laps(); max_steps := cfg.square_count * max_laps;
  stale_reason := CASE WHEN p_expected_walk_day <> today OR s.walk_day > today THEN 'day_changed'
    WHEN p_expected_version <> s.version THEN 'version_changed' END;
  outcome := CASE WHEN NOT cfg.walking_enabled THEN 'disabled' WHEN stale_reason IS NOT NULL THEN 'stale'
    WHEN EXISTS (SELECT 1 FROM public.imap_walk_blocks b WHERE b.citizen_id = citizen AND b.resolved_at IS NULL) THEN 'blocked' END;
  IF outcome IS NOT NULL THEN RETURN jsonb_build_object('result', outcome,
    'stale_reason', CASE WHEN outcome = 'stale' THEN stale_reason END, 'step', NULL,
    'state', public.imap_walk_state_json(citizen), 'encounter', NULL); END IF;
  IF s.walk_day < today THEN
    UPDATE public.imap_walk_state SET walk_day = today, steps_today = 0, current_square = 1, laps_today = 0,
      version = version + 1, updated_at = now() WHERE citizen_id = citizen RETURNING * INTO s;
  END IF;
  IF s.steps_today >= max_steps THEN RETURN jsonb_build_object('result', 'daily_limit', 'step', NULL,
    'state', public.imap_walk_state_json(citizen), 'encounter', NULL); END IF;
  new_steps := s.steps_today + 1; new_square := (s.current_square % cfg.square_count) + 1;
  lap := CASE WHEN new_square = 1 THEN new_steps / cfg.square_count END;
  UPDATE public.imap_walk_state SET steps_today = new_steps, current_square = new_square, laps_today = new_steps / cfg.square_count,
    version = version + 1, last_step_at = now(), updated_at = now() WHERE citizen_id = citizen RETURNING * INTO s;
  INSERT INTO public.imap_walk_steps (citizen_id, request_id, walk_day, step_number, from_square, to_square, lap_completed, state_version)
  VALUES (citizen, p_request_id, today, new_steps, CASE WHEN new_square = 1 THEN cfg.square_count ELSE new_square - 1 END,
    new_square, lap, s.version) RETURNING * INTO st;
  IF lap IS NOT NULL THEN INSERT INTO public.imap_lap_completions (citizen_id, walk_day, lap_number, step_id, request_id)
    VALUES (citizen, today, lap, st.id, p_request_id); END IF;
  encounter := public.imap_after_step(st.id);
  PERFORM realtime.send(jsonb_build_object('version', s.version), 'walk_changed', 'citizen-balance:' || v_user::text, true);
  RETURN jsonb_build_object('result', 'moved', 'step', public.imap_walk_step_json(st),
    'state', public.imap_walk_state_json(citizen), 'encounter', encounter);
END;
$$;

CREATE OR REPLACE FUNCTION public.imap_encounter_category_for_roll(p_roll integer) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE cfg public.imap_encounter_settings; gt record; other_total integer; target_weight integer;
  allocated integer := 0; cumulative integer := 0; last_other smallint; c record;
BEGIN
  SELECT * INTO cfg FROM public.imap_encounter_settings WHERE singleton;
  SELECT * INTO gt FROM public.imap_game_time(now());
  IF gt.is_daylight THEN
    SELECT key INTO c FROM (SELECT key, sum(weight_bp) OVER (ORDER BY sort_order) AS upper_bound
      FROM public.imap_encounter_categories) x WHERE p_roll < x.upper_bound ORDER BY x.upper_bound LIMIT 1;
    RETURN c.key;
  END IF;
  SELECT coalesce(sum(weight_bp) FILTER (WHERE key <> 'crime'), 0)::integer,
    max(sort_order) FILTER (WHERE key <> 'crime' AND weight_bp > 0)
    INTO other_total, last_other FROM public.imap_encounter_categories;
  IF other_total = 0 THEN RETURN 'crime'; END IF;
  FOR c IN SELECT key, sort_order, weight_bp FROM public.imap_encounter_categories ORDER BY sort_order LOOP
    IF c.key = 'crime' THEN target_weight := cfg.night_crime_weight_bp;
    ELSIF c.weight_bp = 0 THEN target_weight := 0;
    ELSIF c.sort_order = last_other THEN target_weight := 10000 - cfg.night_crime_weight_bp - allocated;
    ELSE target_weight := floor(c.weight_bp::numeric * (10000 - cfg.night_crime_weight_bp) / other_total)::integer;
      allocated := allocated + target_weight;
    END IF;
    cumulative := cumulative + target_weight;
    IF p_roll < cumulative THEN RETURN c.key; END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.imap_admin_rules_current() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'encounter_frequency_bp', es.trigger_rate_bp, 'night_crime_weight_bp', es.night_crime_weight_bp,
    'category_weights', (SELECT jsonb_object_agg(key, weight_bp) FROM public.imap_encounter_categories),
    'category_enabled', (SELECT jsonb_object_agg(key, enabled) FROM public.imap_encounter_categories),
    'cooldowns', (SELECT jsonb_object_agg(key, cooldown_days) FROM public.imap_encounter_categories),
    'reward_cash', jsonb_build_object('lap', (SELECT lap_cash FROM public.imap_reward_settings WHERE singleton))
      || (SELECT jsonb_object_agg(tier, cash) FROM public.imap_reward_tiers),
    'reward_xp', (SELECT jsonb_object_agg(activity_key, xp_amount) FROM public.xp_activity_rules
      WHERE activity_key IN ('imap_encounter_common','imap_encounter_moderate','imap_encounter_high','imap_encounter_exceptional',
        'imap_lap','imap_investment_profit_small','imap_investment_profit_medium','imap_investment_profit_large',
        'imap_investment_profit_major','imap_crime_avoided')),
    'moral_losses', (SELECT jsonb_object_agg(tier, loss) FROM public.imap_moral_loss_tiers),
    'investment', jsonb_build_object('min_balance', f.investment_min_balance, 'stake_pct', f.investment_stake_pct, 'stake_min', f.investment_stake_min,
      'stake_cap', f.investment_stake_cap, 'outcomes', (SELECT jsonb_object_agg(outcome_key,
        jsonb_build_object('probability_bp', probability_bp, 'gross_multiplier', gross_multiplier)) FROM public.imap_investment_outcomes)),
    'crime', jsonb_build_object('max_loss', cc.max_loss, 'max_loss_pct', cc.max_loss_pct,
      'outcomes', (SELECT jsonb_object_agg(outcome_key, jsonb_build_object('probability_bp', probability_bp, 'loss_pct', loss_pct))
        FROM public.imap_crime_outcomes WHERE crime_class = 'petty')),
    'daily_lap_limit', coalesce(w.pending_max_laps_per_day, w.max_laps_per_day),
    'daily_step_limit', w.square_count * coalesce(w.pending_max_laps_per_day, w.max_laps_per_day))
    FROM public.imap_encounter_settings es CROSS JOIN public.imap_financial_settings f
    CROSS JOIN public.imap_crime_classes cc CROSS JOIN public.imap_walk_settings w
   WHERE es.singleton AND f.singleton AND cc.crime_class = 'petty' AND w.singleton
$$;

CREATE FUNCTION public.imap_admin_rules_validate(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE k text; setting_group text; field_name text; n numeric; total numeric; expected_keys text[];
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(p)) <> 12 THEN
    RAISE EXCEPTION 'Rules configuration is incomplete.' USING ERRCODE = '22023'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('encounter_frequency_bp','night_crime_weight_bp','category_weights','category_enabled','cooldowns',
      'reward_cash','reward_xp','moral_losses','investment','crime','daily_lap_limit','daily_step_limit') THEN
      RAISE EXCEPTION 'Unknown rules setting "%".', k USING ERRCODE = '22023'; END IF;
  END LOOP;
    IF jsonb_typeof(p->'encounter_frequency_bp') IS DISTINCT FROM 'number' OR (p->>'encounter_frequency_bp') !~ '^[0-9]+$'
      OR (p->>'encounter_frequency_bp')::integer NOT BETWEEN 0 AND 10000
      OR jsonb_typeof(p->'night_crime_weight_bp') IS DISTINCT FROM 'number' OR (p->>'night_crime_weight_bp') !~ '^[0-9]+$'
      OR (p->>'night_crime_weight_bp')::integer NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Encounter frequency and night crime weight must be 0–10000 basis points.' USING ERRCODE = '22023'; END IF;
  expected_keys := ARRAY['crime','financial','moneytree','moral','rare','social','trivia'];
  FOREACH k IN ARRAY ARRAY['category_weights','category_enabled','cooldowns'] LOOP
    IF jsonb_typeof(p->k) <> 'object' OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p->k) key) <> expected_keys THEN
      RAISE EXCEPTION 'All seven category settings are required.' USING ERRCODE = '22023'; END IF;
  END LOOP;
  SELECT sum(value::integer) INTO total FROM jsonb_each_text(p->'category_weights');
  IF total <> 10000 THEN RAISE EXCEPTION 'Category weights must total 10000 basis points.' USING ERRCODE = '22023'; END IF;
  FOR k IN SELECT jsonb_object_keys(p->'category_enabled') LOOP
    IF jsonb_typeof(p->'category_enabled'->k) <> 'boolean' THEN RAISE EXCEPTION 'Category switches must be boolean.' USING ERRCODE = '22023'; END IF;
     IF jsonb_typeof(p->'category_weights'->k) IS DISTINCT FROM 'number'
       OR (p->'category_weights'->>k) !~ '^[0-9]+$'
       OR (p->'category_weights'->>k)::integer NOT BETWEEN 0 AND 10000 THEN
      RAISE EXCEPTION 'Category weights must be 0–10000.' USING ERRCODE = '22023'; END IF;
    IF k IN ('moneytree','social') THEN
      IF jsonb_typeof(p->'cooldowns'->k) <> 'null' THEN RAISE EXCEPTION 'MoneyTree and social cooldowns are managed by their own eligibility rules.' USING ERRCODE = '22023'; END IF;
     ELSIF jsonb_typeof(p->'cooldowns'->k) IS DISTINCT FROM 'number'
       OR (p->'cooldowns'->>k) !~ '^[0-9]+$'
       OR (p->'cooldowns'->>k)::integer NOT BETWEEN 0 AND 365 THEN
      RAISE EXCEPTION 'Category cooldowns must be 0–365 days.' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  expected_keys := ARRAY['common','exceptional','high','lap','moderate'];
  IF jsonb_typeof(p->'reward_cash') <> 'object'
     OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p->'reward_cash') key) <> expected_keys THEN
    RAISE EXCEPTION 'All four reward tiers and lap cash are required.' USING ERRCODE = '22023'; END IF;
  expected_keys := ARRAY['common','exceptional','high','moderate'];
  IF jsonb_typeof(p->'moral_losses') <> 'object'
     OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p->'moral_losses') key) <> expected_keys THEN
    RAISE EXCEPTION 'All four moral loss tiers are required.' USING ERRCODE = '22023'; END IF;
  FOREACH setting_group IN ARRAY ARRAY['reward_cash','moral_losses'] LOOP
    FOR field_name IN SELECT jsonb_object_keys(p->setting_group) LOOP
      IF jsonb_typeof(p->setting_group->field_name) <> 'number' OR (p->setting_group->>field_name)::numeric NOT BETWEEN 0 AND 50 THEN
        RAISE EXCEPTION 'Tier values must be between 0 and 50.' USING ERRCODE = '22023'; END IF;
    END LOOP;
  END LOOP;
  expected_keys := ARRAY['imap_crime_avoided','imap_encounter_common','imap_encounter_exceptional','imap_encounter_high',
    'imap_encounter_moderate','imap_investment_profit_large','imap_investment_profit_major','imap_investment_profit_medium',
    'imap_investment_profit_small','imap_lap'];
  IF jsonb_typeof(p->'reward_xp') <> 'object' OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p->'reward_xp') key) <> expected_keys THEN
    RAISE EXCEPTION 'All approved iMap XP rules are required.' USING ERRCODE = '22023'; END IF;
  FOR k IN SELECT jsonb_object_keys(p->'reward_xp') LOOP
    IF jsonb_typeof(p->'reward_xp'->k) <> 'number' OR (p->'reward_xp'->>k) !~ '^[0-5]$' THEN
      RAISE EXCEPTION 'iMap XP values must be whole numbers from 0 to 5.' USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF jsonb_typeof(p->'investment') <> 'object' OR jsonb_typeof(p->'investment'->'outcomes') <> 'object' THEN
    RAISE EXCEPTION 'Investment settings are incomplete.' USING ERRCODE = '22023'; END IF;
  IF (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p->'investment') key)
       <> ARRAY['min_balance','outcomes','stake_cap','stake_min','stake_pct'] THEN
    RAISE EXCEPTION 'Investment settings are incomplete or contain unknown fields.' USING ERRCODE = '22023'; END IF;
    IF jsonb_typeof(p->'investment'->'min_balance') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p->'investment'->'stake_pct') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p->'investment'->'stake_min') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p->'investment'->'stake_cap') IS DISTINCT FROM 'number'
      OR (p->'investment'->>'min_balance')::numeric NOT BETWEEN 1 AND 100
      OR (p->'investment'->>'stake_pct')::numeric NOT BETWEEN 0.0001 AND 0.10
     OR (p->'investment'->>'stake_min')::numeric NOT BETWEEN 1 AND 100
     OR (p->'investment'->>'stake_cap')::numeric NOT BETWEEN (p->'investment'->>'stake_min')::numeric AND 100 THEN
    RAISE EXCEPTION 'Investment stake settings exceed the approved limits.' USING ERRCODE = '22023'; END IF;
  expected_keys := ARRAY['double','even','half','strong','total_loss'];
  IF (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p->'investment'->'outcomes') key) <> expected_keys THEN
    RAISE EXCEPTION 'All five investment outcomes are required.' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(p->'investment'->'outcomes') o WHERE
    CASE WHEN jsonb_typeof(o.value) = 'object' THEN
      (SELECT count(*) FROM jsonb_object_keys(o.value)) <> 2 OR jsonb_typeof(o.value->'probability_bp') IS DISTINCT FROM 'number'
        OR (o.value->>'probability_bp') !~ '^[0-9]+$'
        OR jsonb_typeof(o.value->'gross_multiplier') IS DISTINCT FROM 'number'
    ELSE true END) THEN
    RAISE EXCEPTION 'Each investment outcome requires numeric odds and return fields.' USING ERRCODE = '22023'; END IF;
  SELECT sum((value->>'probability_bp')::numeric), sum((value->>'probability_bp')::numeric * (value->>'gross_multiplier')::numeric)
    INTO total, n FROM jsonb_each(p->'investment'->'outcomes');
  IF total <> 10000 OR n > 10000 OR EXISTS (SELECT 1 FROM jsonb_each(p->'investment'->'outcomes') o
      WHERE (o.value->>'probability_bp')::integer NOT BETWEEN 0 AND 10000 OR (o.value->>'gross_multiplier')::numeric NOT BETWEEN 0 AND 2) THEN
    RAISE EXCEPTION 'Investment odds must total 10000 and expected payout cannot exceed stake.' USING ERRCODE = '22023'; END IF;
    IF jsonb_typeof(p->'crime') <> 'object' OR jsonb_typeof(p->'crime'->'outcomes') <> 'object'
      OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p->'crime') key)
        <> ARRAY['max_loss','max_loss_pct','outcomes']
      OR jsonb_typeof(p->'crime'->'max_loss') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p->'crime'->'max_loss_pct') IS DISTINCT FROM 'number'
      OR (p->'crime'->>'max_loss')::numeric NOT BETWEEN 1 AND 100
     OR (p->'crime'->>'max_loss_pct')::numeric NOT BETWEEN 0.0001 AND 0.10
     OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p->'crime'->'outcomes') key)
        <> ARRAY['minor','moderate','no_loss','severe'] THEN
    RAISE EXCEPTION 'Crime settings exceed the approved loss limits.' USING ERRCODE = '22023'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(p->'crime'->'outcomes') o WHERE
     CASE WHEN jsonb_typeof(o.value) = 'object' THEN
      (SELECT count(*) FROM jsonb_object_keys(o.value)) <> 2 OR jsonb_typeof(o.value->'probability_bp') IS DISTINCT FROM 'number'
        OR (o.value->>'probability_bp') !~ '^[0-9]+$'
        OR jsonb_typeof(o.value->'loss_pct') IS DISTINCT FROM 'number'
     ELSE true END) THEN
     RAISE EXCEPTION 'Each crime outcome requires numeric odds and loss fields.' USING ERRCODE = '22023'; END IF;
  SELECT sum((value->>'probability_bp')::numeric) INTO total FROM jsonb_each(p->'crime'->'outcomes');
  IF total <> 10000 OR EXISTS (SELECT 1 FROM jsonb_each(p->'crime'->'outcomes') o
      WHERE (o.value->>'probability_bp')::integer NOT BETWEEN 0 AND 10000 OR (o.value->>'loss_pct')::numeric NOT BETWEEN 0 AND 0.10) THEN
    RAISE EXCEPTION 'Crime odds must total 10000 and no outcome may exceed a 10 percent loss.' USING ERRCODE = '22023'; END IF;
    IF jsonb_typeof(p->'daily_lap_limit') IS DISTINCT FROM 'number' OR (p->>'daily_lap_limit') !~ '^[0-9]+$'
      OR jsonb_typeof(p->'daily_step_limit') IS DISTINCT FROM 'number' OR (p->>'daily_step_limit') !~ '^[0-9]+$'
      OR (p->>'daily_lap_limit')::integer NOT BETWEEN 1 AND 4
      OR (p->>'daily_step_limit')::integer <> 40 * (p->>'daily_lap_limit')::integer THEN
    RAISE EXCEPTION 'Daily steps must equal 40 squares per lap, with 1–4 laps.' USING ERRCODE = '22023'; END IF;
  RETURN p;
END;
$$;

CREATE FUNCTION public.imap_admin_rules_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.imap_config_versions;
BEGIN
  PERFORM public.imap_admin_require('config.rules');
  SELECT cv.* INTO v FROM public.imap_config_active ca JOIN public.imap_config_versions cv ON cv.id = ca.version_id WHERE ca.domain = 'rules';
  RETURN jsonb_build_object('version_id', v.id, 'payload', v.payload, 'activated_at', v.activated_at,
    'walking_effective_on', (SELECT pending_effective_on FROM public.imap_walk_settings WHERE singleton));
END;
$$;

CREATE FUNCTION public.imap_admin_rules_propose(p_payload jsonb, p_base_version_id bigint, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; active_id bigint; cur jsonb; clean jsonb; proposal_id bigint;
BEGIN
  actor := public.imap_admin_require('config.rules');
  prior := public.imap_admin_replay(p_request_id, p_reason, 'rules.propose', actor); IF prior IS NOT NULL THEN RETURN prior; END IF;
  clean := public.imap_admin_rules_validate(p_payload);
  SELECT ca.version_id, cv.payload INTO active_id, cur FROM public.imap_config_active ca
    JOIN public.imap_config_versions cv ON cv.id = ca.version_id WHERE ca.domain = 'rules';
  IF p_base_version_id IS DISTINCT FROM active_id THEN RAISE EXCEPTION 'Rules changed. Reload and try again.' USING ERRCODE = '40001'; END IF;
  INSERT INTO public.imap_config_versions (domain, payload, base_version_id, status, created_by, expires_at, reason)
    VALUES ('rules', clean, active_id, 'proposed', actor, now() + interval '10 minutes', btrim(p_reason)) RETURNING id INTO proposal_id;
  RETURN public.imap_admin_record(p_request_id, actor, 'config.rules', 'rules.propose', 'rules', proposal_id::text,
    p_reason, cur, clean, jsonb_build_object('proposal_id', proposal_id, 'base_version_id', active_id, 'current', cur, 'proposed', clean));
END;
$$;

CREATE FUNCTION public.imap_admin_rules_apply(p_proposal_id bigint, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; proposal public.imap_config_versions; active_id bigint; old_payload jsonb; x record;
BEGIN
  actor := public.imap_admin_require('config.rules');
  prior := public.imap_admin_replay(p_request_id, p_reason, 'rules.apply', actor); IF prior IS NOT NULL THEN RETURN prior; END IF;
  SELECT * INTO proposal FROM public.imap_config_versions WHERE id = p_proposal_id FOR UPDATE;
  IF proposal.id IS NULL OR proposal.domain <> 'rules' OR proposal.status <> 'proposed' OR proposal.created_by <> actor
     OR proposal.expires_at <= now() THEN RAISE EXCEPTION 'Rules proposal is invalid, expired, or already used.' USING ERRCODE = '22023'; END IF;
  SELECT ca.version_id, cv.payload INTO active_id, old_payload FROM public.imap_config_active ca
    JOIN public.imap_config_versions cv ON cv.id = ca.version_id WHERE ca.domain = 'rules' FOR UPDATE;
  IF active_id IS DISTINCT FROM proposal.base_version_id THEN RAISE EXCEPTION 'Rules changed since this proposal.' USING ERRCODE = '40001'; END IF;

  UPDATE public.imap_encounter_settings SET trigger_rate_bp = (proposal.payload->>'encounter_frequency_bp')::integer,
    night_crime_weight_bp = (proposal.payload->>'night_crime_weight_bp')::integer WHERE singleton;
  UPDATE public.imap_encounter_categories c SET weight_bp = (proposal.payload->'category_weights'->>c.key)::integer,
    enabled = (proposal.payload->'category_enabled'->>c.key)::boolean,
    cooldown_days = CASE WHEN jsonb_typeof(proposal.payload->'cooldowns'->c.key) = 'null' THEN NULL
      ELSE (proposal.payload->'cooldowns'->>c.key)::smallint END,
    disabled_reason = CASE WHEN (proposal.payload->'category_enabled'->>c.key)::boolean THEN NULL ELSE 'Disabled by owner configuration.' END;
  UPDATE public.imap_reward_settings SET lap_cash = (proposal.payload->'reward_cash'->>'lap')::numeric,
    config_version = config_version + 1 WHERE singleton;
  UPDATE public.imap_reward_tiers SET cash = (proposal.payload->'reward_cash'->>tier)::numeric;
  UPDATE public.imap_moral_loss_tiers SET loss = (proposal.payload->'moral_losses'->>tier)::numeric;
  UPDATE public.imap_financial_settings SET investment_min_balance = (proposal.payload->'investment'->>'min_balance')::numeric,
    investment_stake_pct = (proposal.payload->'investment'->>'stake_pct')::numeric,
    investment_stake_min = (proposal.payload->'investment'->>'stake_min')::numeric,
    investment_stake_cap = (proposal.payload->'investment'->>'stake_cap')::numeric, config_version = config_version + 1 WHERE singleton;
  UPDATE public.imap_investment_outcomes o SET probability_bp = (proposal.payload->'investment'->'outcomes'->o.outcome_key->>'probability_bp')::integer,
    gross_multiplier = (proposal.payload->'investment'->'outcomes'->o.outcome_key->>'gross_multiplier')::numeric;
  UPDATE public.imap_crime_classes SET max_loss = (proposal.payload->'crime'->>'max_loss')::numeric,
    max_loss_pct = (proposal.payload->'crime'->>'max_loss_pct')::numeric WHERE crime_class = 'petty';
  UPDATE public.imap_crime_outcomes o SET probability_bp = (proposal.payload->'crime'->'outcomes'->o.outcome_key->>'probability_bp')::integer,
    loss_pct = (proposal.payload->'crime'->'outcomes'->o.outcome_key->>'loss_pct')::numeric WHERE crime_class = 'petty';
  FOR x IN SELECT key, value FROM jsonb_each_text(proposal.payload->'reward_xp') LOOP
    UPDATE public.xp_activity_rules SET xp_amount = x.value::bigint, enabled = x.value::bigint > 0 WHERE activity_key = x.key;
  END LOOP;
  UPDATE public.imap_walk_settings SET max_laps_per_day = CASE WHEN pending_effective_on <= (now() AT TIME ZONE 'UTC')::date
      THEN coalesce(pending_max_laps_per_day, max_laps_per_day) ELSE max_laps_per_day END,
    pending_max_laps_per_day = (proposal.payload->>'daily_lap_limit')::smallint,
    pending_effective_on = (now() AT TIME ZONE 'UTC')::date + 1 WHERE singleton;
  UPDATE public.imap_config_versions SET status = 'superseded' WHERE id = active_id;
  UPDATE public.imap_config_versions SET status = 'active', activated_at = now() WHERE id = proposal.id;
  UPDATE public.imap_config_active SET version_id = proposal.id WHERE domain = 'rules';
  RETURN public.imap_admin_record(p_request_id, actor, 'config.rules', 'rules.apply', 'rules', proposal.id::text,
    p_reason, old_payload, proposal.payload, jsonb_build_object('version_id', proposal.id, 'payload', proposal.payload,
      'walking_effective_on', (now() AT TIME ZONE 'UTC')::date + 1));
END;
$$;

-- Seed a versioned snapshot of the exact live defaults; no gameplay setting changes at migration time.
WITH v AS (INSERT INTO public.imap_config_versions (domain, payload, status, activated_at, reason)
  VALUES ('rules', public.imap_admin_rules_current(), 'active', now(), 'Initial approved game rules at Phase 10 deployment') RETURNING id)
INSERT INTO public.imap_config_active (domain, version_id) SELECT 'rules', id FROM v;

CREATE OR REPLACE FUNCTION public.imap_admin_require(p_capability text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); cid uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required.' USING ERRCODE = '28000'; END IF;
  IF p_capability IS NULL OR p_capability NOT IN ('admin.read','billboards.manage','config.billboards','config.buildings',
    'config.rules','citizens.inspect','audit.read') THEN RAISE EXCEPTION 'Unknown capability.' USING ERRCODE = '22023'; END IF;
  IF NOT coalesce(public.is_owner_for_authenticated_user(NULL), false) THEN RAISE EXCEPTION 'Owner access required.' USING ERRCODE = '42501'; END IF;
  SELECT c.id INTO cid FROM public.citizens c WHERE c.auth_user_id = uid;
  IF cid IS NULL THEN RAISE EXCEPTION 'Owner citizen record not found.' USING ERRCODE = '42501'; END IF;
  RETURN cid;
END;
$$;

CREATE OR REPLACE FUNCTION public.imap_admin_whoami() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('is_owner', false); END IF;
  RETURN jsonb_build_object('is_owner', coalesce(public.is_owner_for_authenticated_user(NULL), false),
    'sections', CASE WHEN coalesce(public.is_owner_for_authenticated_user(NULL), false)
      THEN jsonb_build_array('overview','encounters','economy','walking','citizens','buildings','billboards','analytics','audit') ELSE '[]'::jsonb END);
END;
$$;

ALTER FUNCTION public.imap_walk_effective_laps() OWNER TO postgres;
ALTER FUNCTION public.imap_admin_rules_current() OWNER TO postgres;
ALTER FUNCTION public.imap_admin_rules_validate(jsonb) OWNER TO postgres;
ALTER FUNCTION public.imap_admin_rules_get() OWNER TO postgres;
ALTER FUNCTION public.imap_admin_rules_propose(jsonb,bigint,text,uuid) OWNER TO postgres;
ALTER FUNCTION public.imap_admin_rules_apply(bigint,text,uuid) OWNER TO postgres;
ALTER FUNCTION public.imap_encounter_category_for_roll(integer) OWNER TO postgres;
ALTER FUNCTION public.imap_walk_state_json(uuid) OWNER TO postgres;
ALTER FUNCTION public.imap_take_step(uuid,bigint,date) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_walk_effective_laps(), public.imap_admin_rules_current(), public.imap_admin_rules_validate(jsonb),
  public.imap_encounter_category_for_roll(integer), public.imap_walk_state_json(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.imap_admin_rules_get(), public.imap_admin_rules_propose(jsonb,bigint,text,uuid),
  public.imap_admin_rules_apply(bigint,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.imap_admin_rules_get(), public.imap_admin_rules_propose(jsonb,bigint,text,uuid),
  public.imap_admin_rules_apply(bigint,text,uuid) TO authenticated;

COMMIT;
