BEGIN;

-- Phase 5B fixes an encounter's payable status at creation. MoneyTree remains
-- outside the iMap reward ledger and uses only its existing moderated $10 + 5 XP
-- path. This migration bridges that immutable status to the canonical path.

-- Preserve the XP pause flag, but make the approved canonical amount explicit
-- where Phase 5B supplied an otherwise-empty compatibility table.
INSERT INTO public.xp_activity_rules(activity_key, xp_amount, enabled)
VALUES ('moneytree_approved', 5, true)
ON CONFLICT (activity_key) DO UPDATE SET xp_amount = EXCLUDED.xp_amount;

CREATE FUNCTION public.imap_withhold_pending_moneytree_on_stop() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.payouts_enabled AND NOT NEW.payouts_enabled THEN
    -- The setting row is locked by the caller. Moderation takes the same lock
    -- before a contribution lock, so the stop and approval have a clear order.
    UPDATE public.moneytree_contributions mc
       SET imap_simulated = true
     WHERE mc.imap_encounter_id IS NOT NULL
       AND mc.moderation_state = 'pending'
       AND NOT mc.imap_simulated;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.imap_withhold_pending_moneytree_on_stop() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER imap_withhold_pending_moneytree_on_stop
  AFTER UPDATE OF payouts_enabled ON public.imap_reward_settings
  FOR EACH ROW EXECUTE FUNCTION public.imap_withhold_pending_moneytree_on_stop();

CREATE OR REPLACE FUNCTION public.submit_imap_moneytree_encounter_contribution(
  p_encounter_id uuid,
  p_content text,
  p_submission_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_citizen uuid;
  v_state public.imap_walk_state;
  v_encounter public.imap_encounters;
  v_existing public.moneytree_contributions;
  v_discussion public.moneytree_discussions;
  v_submission record;
  v_result jsonb;
  v_payouts_enabled boolean;
  v_payable boolean;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  IF p_encounter_id IS NULL OR p_submission_request_id IS NULL THEN
    RAISE EXCEPTION 'Encounter id and submission request id are required.' USING ERRCODE = '22023';
  END IF;
  SELECT c.id INTO v_citizen FROM public.citizens c WHERE c.auth_user_id = v_user;
  IF v_citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;

  -- Preserve the Phase 4 walking lock order, then serialize eligibility against
  -- the audited payout switch before creating the contribution.
  SELECT * INTO v_state FROM public.imap_walk_state WHERE citizen_id = v_citizen FOR UPDATE;
  IF v_state.citizen_id IS NULL THEN
    RETURN jsonb_build_object('result', 'not_found', 'encounter', NULL,
                              'state', public.imap_walk_state_json(v_citizen));
  END IF;
  SELECT * INTO v_existing FROM public.moneytree_contributions mc
   WHERE mc.citizen_id = v_citizen AND mc.submission_request_id = p_submission_request_id FOR UPDATE;
  IF v_existing.id IS NOT NULL THEN
    IF v_existing.imap_encounter_id IS DISTINCT FROM p_encounter_id
       OR v_existing.content IS DISTINCT FROM p_content THEN
      RAISE EXCEPTION 'submission_request_id already used with different encounter or content.' USING ERRCODE = '23505';
    END IF;
    SELECT * INTO v_encounter FROM public.imap_encounters e
     WHERE e.id = p_encounter_id AND e.citizen_id = v_citizen;
    IF v_encounter.id IS NOT NULL AND v_encounter.status = 'resolved'
       AND v_encounter.resolve_request_id = p_submission_request_id THEN
      RETURN jsonb_build_object(
        'result', 'replayed',
        'contribution', jsonb_build_object('id', v_existing.id, 'moderation_state', v_existing.moderation_state),
        'encounter', public.imap_encounter_public(v_encounter),
        'state', public.imap_walk_state_json(v_citizen));
    END IF;
    RAISE EXCEPTION 'Submission request exists without its committed encounter resolution.' USING ERRCODE = '23505';
  END IF;

  SELECT * INTO v_encounter FROM public.imap_encounters e
   WHERE e.id = p_encounter_id AND e.citizen_id = v_citizen FOR UPDATE;
  IF v_encounter.id IS NULL THEN
    RETURN jsonb_build_object('result', 'not_found', 'encounter', NULL,
                              'state', public.imap_walk_state_json(v_citizen));
  END IF;
  IF v_encounter.category <> 'moneytree' OR v_encounter.status <> 'open' THEN
    RETURN jsonb_build_object('result', 'already_resolved', 'encounter', public.imap_encounter_public(v_encounter),
                              'state', public.imap_walk_state_json(v_citizen));
  END IF;
  SELECT s.payouts_enabled INTO v_payouts_enabled
    FROM public.imap_reward_settings s WHERE s.singleton FOR SHARE;
  v_payable := v_encounter.settlement = 'payable_v1' AND coalesce(v_payouts_enabled, false);

  SELECT * INTO v_discussion FROM public.moneytree_discussions d
   WHERE d.id = NULLIF(v_encounter.presentation ->> 'discussion_id', '')::uuid FOR UPDATE;
  IF v_discussion.id IS NULL OR NOT v_discussion.is_active OR v_discussion.discussion_type <> 'question' THEN
    RETURN jsonb_build_object('result', 'question_unavailable', 'encounter', public.imap_encounter_public(v_encounter),
                              'state', public.imap_walk_state_json(v_citizen));
  END IF;

  INSERT INTO public.imap_moneytree_submission_authorizations (transaction_id, citizen_id, discussion_id)
  VALUES (txid_current(), v_citizen, v_discussion.id);
  SELECT * INTO v_submission FROM public.submit_moneytree_contribution(
    v_discussion.id, 'question_answer', NULL, p_content, p_submission_request_id);
  DELETE FROM public.imap_moneytree_submission_authorizations
   WHERE transaction_id = txid_current() AND citizen_id = v_citizen AND discussion_id = v_discussion.id;

  UPDATE public.moneytree_contributions mc
     SET imap_encounter_id = p_encounter_id,
         imap_simulated = NOT v_payable
   WHERE mc.id = v_submission.id;

  UPDATE public.imap_encounters e
     SET status = 'resolved', resolve_request_id = p_submission_request_id, choice_key = 'challenge',
         outcome = jsonb_build_object(
           'result_text', 'Your response passed automatic validation. Walking is unlocked; moderator approval controls the canonical MoneyTree reward.',
           'correct', NULL, 'simulated', NOT v_payable, 'payable', v_payable,
           'simulated_money', 0, 'simulated_xp', 0, 'discussion_id', v_discussion.id),
         resolved_at = now()
   WHERE e.id = p_encounter_id RETURNING * INTO v_encounter;
  UPDATE public.imap_walk_blocks b SET resolved_at = now()
   WHERE b.citizen_id = v_citizen AND b.reference_id = p_encounter_id AND b.resolved_at IS NULL;
  UPDATE public.imap_walk_state s SET version = version + 1, updated_at = now() WHERE s.citizen_id = v_citizen;

  v_result := jsonb_build_object(
    'result', 'resolved',
    'contribution', jsonb_build_object('id', v_submission.id, 'moderation_state', v_submission.moderation_state),
    'encounter', public.imap_encounter_public(v_encounter),
    'state', public.imap_walk_state_json(v_citizen));
  RETURN v_result;
END;
$$;
ALTER FUNCTION public.submit_imap_moneytree_encounter_contribution(uuid, text, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.submit_imap_moneytree_encounter_contribution(uuid, text, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.submit_imap_moneytree_encounter_contribution(uuid, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.moderate_moneytree_contribution(
  p_contribution_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
)
RETURNS TABLE (contribution_id uuid, moderation_state text, result text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_caller_citizen_id uuid;
  v_contribution public.moneytree_contributions%ROWTYPE;
  v_payouts_enabled boolean;
  v_encounter public.imap_encounters%ROWTYPE;
  v_clean_reason text;
  v_recipient uuid;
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

  -- Match the emergency-stop trigger's lock order (settings, then contribution).
  SELECT s.payouts_enabled INTO v_payouts_enabled
    FROM public.imap_reward_settings s WHERE s.singleton FOR SHARE;
  SELECT mc.* INTO v_contribution FROM public.moneytree_contributions mc
   WHERE mc.id = p_contribution_id FOR UPDATE;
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
    END IF;
  END IF;

  v_clean_reason := NULLIF(trim(p_reason), '');
  IF p_decision = 'approved' AND NOT v_contribution.imap_simulated THEN
    IF EXISTS (SELECT 1 FROM public.moneytree_reward_ledger rl WHERE rl.contribution_key = v_contribution.id::text) THEN
      RAISE EXCEPTION 'Reward already recorded for this contribution.' USING ERRCODE = '23505';
    END IF;
    INSERT INTO public.moneytree_reward_ledger (citizen_id, contribution_key, reward_category, amount, created_at)
    VALUES (v_contribution.citizen_id, v_contribution.id::text, v_contribution.contribution_type, 10.00, now());
    PERFORM set_config('app.moneytree_reward_credit', 'on', true);
    UPDATE public.citizen_private cp SET balance = cp.balance + 10.00 WHERE cp.citizen_id = v_contribution.citizen_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Citizen balance record not found.' USING ERRCODE = '23503'; END IF;
    PERFORM set_config('app.moneytree_reward_credit', 'off', true);

    -- Canonical MoneyTree credits need the same private invalidation signal used
    -- by iMap; XP is broadcast by the existing deferred XP-ledger trigger.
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

-- Production already has the general activity trigger from the leveling system.
-- The Phase 5B TEST compatibility migration intentionally does not install
-- unrelated activity triggers, so provide this narrowly-scoped fallback there.
CREATE FUNCTION public.imap_award_moneytree_approval_xp() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.moderation_state <> 'approved' OR coalesce(NEW.imap_simulated, false) THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.moderation_state = 'approved' THEN RETURN NEW; END IF;
  PERFORM 1 FROM public.xp_activity_rules WHERE activity_key = 'moneytree_approved' AND enabled FOR SHARE;
  IF FOUND THEN
    PERFORM public.award_citizen_xp(NEW.citizen_id, 'moneytree_approved', NEW.id::text);
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.imap_award_moneytree_approval_xp() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_award_moneytree_approval_xp() FROM PUBLIC, anon, authenticated, service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE t.tgrelid = 'public.moneytree_contributions'::regclass
       AND NOT t.tgisinternal AND p.proname = 'capture_activity_xp'
       AND pg_get_triggerdef(t.oid) ILIKE '%moderation_state%'
  ) THEN
    IF to_regprocedure('public.capture_activity_xp()') IS NOT NULL THEN
      EXECUTE 'CREATE TRIGGER imap_moneytree_approval_xp AFTER INSERT OR UPDATE OF moderation_state
        ON public.moneytree_contributions FOR EACH ROW
        EXECUTE FUNCTION public.capture_activity_xp(''moneytree_approved'', ''citizen_id'')';
    ELSE
      EXECUTE 'CREATE TRIGGER imap_moneytree_approval_xp AFTER INSERT OR UPDATE OF moderation_state
        ON public.moneytree_contributions FOR EACH ROW
        EXECUTE FUNCTION public.imap_award_moneytree_approval_xp()';
    END IF;
  END IF;
END;
$$;

COMMIT;