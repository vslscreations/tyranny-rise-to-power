-- =====================================================================
-- iMap Phase 3C — reveal the correct trivia answer after permanent resolution.
-- Approved by the owner for TEST (2026-11-25). Requires 20261130000051_imap_encounter_engine.sql.
-- Forward-only. Replaces one function, public.imap_resolve_encounter, with a body identical to 0051
-- except one added outcome field:
--   * `correct_choice_key` (trivia only) is added to the outcome frozen at resolution.
--   * Before resolution the key is never sent: presentations, get_encounter for open encounters,
--     invalid_choice, not_found and errors are unchanged.
--   * Same signature, grants (CREATE OR REPLACE keeps them), locks, results and idempotency.
--   * Replays and later reads return the same frozen outcome.
-- Encounters resolved before this migration keep their original outcome (no key); the interface
-- then shows "Not quite" without the answer.
-- =====================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.imap_resolve_encounter(p_encounter_id uuid, p_request_id uuid, p_choice_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  citizen uuid;
  s public.imap_walk_state;
  e public.imap_encounters;
  ch public.imap_encounter_choices;
  v public.imap_encounter_versions;
  result_outcome jsonb;
  correct boolean;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  IF p_encounter_id IS NULL OR p_request_id IS NULL OR p_choice_key IS NULL THEN
    RAISE EXCEPTION 'Encounter id, request id and choice are required.' USING ERRCODE = '22023';
  END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = v_user;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;

  SELECT * INTO s FROM public.imap_walk_state WHERE citizen_id = citizen FOR UPDATE;
  IF s.citizen_id IS NULL THEN
    RETURN jsonb_build_object('result', 'not_found', 'encounter', NULL, 'state', public.imap_walk_state_json(citizen));
  END IF;

  -- A retry of a submission that already committed returns the original result.
  SELECT * INTO e FROM public.imap_encounters WHERE citizen_id = citizen AND resolve_request_id = p_request_id;
  IF e.id IS NOT NULL THEN
    IF e.id <> p_encounter_id THEN
      RAISE EXCEPTION 'This request id was already used for a different encounter.' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('result', 'replayed', 'encounter', public.imap_encounter_public(e),
                              'state', public.imap_walk_state_json(citizen));
  END IF;

  SELECT * INTO e FROM public.imap_encounters WHERE id = p_encounter_id AND citizen_id = citizen FOR UPDATE;
  IF e.id IS NULL THEN
    -- Never reveals whether the id belongs to someone else.
    RETURN jsonb_build_object('result', 'not_found', 'encounter', NULL, 'state', public.imap_walk_state_json(citizen));
  END IF;
  IF e.status <> 'open' THEN
    RETURN jsonb_build_object('result', 'already_resolved', 'encounter', public.imap_encounter_public(e),
                              'state', public.imap_walk_state_json(citizen));
  END IF;

  SELECT * INTO ch FROM public.imap_encounter_choices
   WHERE definition_id = e.definition_id AND version = e.version AND choice_key = p_choice_key;
  IF ch.choice_key IS NULL THEN
    RETURN jsonb_build_object('result', 'invalid_choice', 'encounter', public.imap_encounter_public(e),
                              'state', public.imap_walk_state_json(citizen));
  END IF;
  SELECT * INTO v FROM public.imap_encounter_versions WHERE definition_id = e.definition_id AND version = e.version;

  -- Outcome from the assigned (pinned) version only. Simulated, never payable (D3).
  correct := CASE WHEN v.kind = 'trivia' THEN ch.is_correct END;
  result_outcome := jsonb_build_object(
    'result_text', ch.result_text,
    'correct', correct,
    -- 0052: the answer key is revealed only here, in the outcome frozen at permanent resolution.
    'correct_choice_key', CASE WHEN v.kind = 'trivia' THEN
      (SELECT c.choice_key FROM public.imap_encounter_choices c
        WHERE c.definition_id = e.definition_id AND c.version = e.version AND c.is_correct) END,
    'simulated', true,
    'payable', false,
    'simulated_money', CASE WHEN v.kind = 'trivia' AND NOT correct THEN 0 ELSE coalesce((ch.outcome ->> 'simulated_money')::bigint, 0) END,
    'simulated_xp', CASE WHEN v.kind = 'trivia' AND NOT correct THEN 0 ELSE coalesce((ch.outcome ->> 'simulated_xp')::bigint, 0) END);

  UPDATE public.imap_encounters
     SET status = 'resolved', resolve_request_id = p_request_id, choice_key = ch.choice_key,
         outcome = result_outcome, resolved_at = now()
   WHERE id = e.id RETURNING * INTO e;
  UPDATE public.imap_walk_blocks SET resolved_at = now()
   WHERE citizen_id = citizen AND reference_id = e.id AND resolved_at IS NULL;
  -- Bumping the version tells other tabs/devices (0049 trigger) and makes older step requests stale.
  UPDATE public.imap_walk_state SET version = version + 1, updated_at = now() WHERE citizen_id = citizen;

  RETURN jsonb_build_object('result', 'resolved', 'encounter', public.imap_encounter_public(e),
                            'state', public.imap_walk_state_json(citizen));
END;
$$;

COMMIT;
