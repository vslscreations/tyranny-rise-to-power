-- Corrective: the owner Game rules validator (20261202000056) required the Petty Crime outcome key
-- 'no_loss', but 20261201000011 renamed that outcome to 'avoided' in imap_crime_outcomes, the settlement
-- and the stored rules payload. Every owner rules proposal was therefore rejected ("Crime settings exceed
-- the approved loss limits."). This accepts exactly the live keys; no limit, odds or value changes.
BEGIN;

DO $pre$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.imap_admin_rules_validate(jsonb)'::regprocedure)
       IS DISTINCT FROM 'fe1808ae9f41d1230592aa19d410860f' THEN
    RAISE EXCEPTION 'imap_admin_rules_validate differs from 20261202000056; refusing to overwrite.';
  END IF;
  IF (SELECT array_agg(outcome_key ORDER BY outcome_key) FROM public.imap_crime_outcomes WHERE crime_class = 'petty')
       IS DISTINCT FROM ARRAY['avoided','minor','moderate','severe'] THEN
    RAISE EXCEPTION 'Petty Crime outcome keys are not the expected live set; refusing to change the validator.';
  END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.imap_admin_rules_validate(p jsonb) RETURNS jsonb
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
        <> ARRAY['avoided','minor','moderate','severe'] THEN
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

ALTER FUNCTION public.imap_admin_rules_validate(jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_admin_rules_validate(jsonb) FROM PUBLIC, anon, authenticated;

COMMIT;
