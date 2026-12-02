-- Corrective: Supabase loads pg-safeupdate for API (PostgREST) requests, which rejects UPDATE without a
-- WHERE clause ("UPDATE requires a WHERE clause"). imap_admin_rules_apply (20261202000056) updates four
-- whole-table settings with no WHERE, so an owner could never apply a Game rules change from the Control
-- Center. This adds an explicit WHERE true to exactly those four statements; behaviour is otherwise identical.
BEGIN;

DO $pre$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.imap_admin_rules_apply(bigint,text,uuid)'::regprocedure)
       IS DISTINCT FROM 'f7b4a69626497d552b35b75c7abaeea6' THEN
    RAISE EXCEPTION 'imap_admin_rules_apply differs from 20261202000056; refusing to overwrite.';
  END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.imap_admin_rules_apply(p_proposal_id bigint, p_reason text, p_request_id uuid) RETURNS jsonb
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
    disabled_reason = CASE WHEN (proposal.payload->'category_enabled'->>c.key)::boolean THEN NULL ELSE 'Disabled by owner configuration.' END
    WHERE true;
  UPDATE public.imap_reward_settings SET lap_cash = (proposal.payload->'reward_cash'->>'lap')::numeric,
    config_version = config_version + 1 WHERE singleton;
  UPDATE public.imap_reward_tiers SET cash = (proposal.payload->'reward_cash'->>tier)::numeric WHERE true;
  UPDATE public.imap_moral_loss_tiers SET loss = (proposal.payload->'moral_losses'->>tier)::numeric WHERE true;
  UPDATE public.imap_financial_settings SET investment_min_balance = (proposal.payload->'investment'->>'min_balance')::numeric,
    investment_stake_pct = (proposal.payload->'investment'->>'stake_pct')::numeric,
    investment_stake_min = (proposal.payload->'investment'->>'stake_min')::numeric,
    investment_stake_cap = (proposal.payload->'investment'->>'stake_cap')::numeric, config_version = config_version + 1 WHERE singleton;
  UPDATE public.imap_investment_outcomes o SET probability_bp = (proposal.payload->'investment'->'outcomes'->o.outcome_key->>'probability_bp')::integer,
    gross_multiplier = (proposal.payload->'investment'->'outcomes'->o.outcome_key->>'gross_multiplier')::numeric WHERE true;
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

ALTER FUNCTION public.imap_admin_rules_apply(bigint, text, uuid) OWNER TO postgres;

COMMIT;
