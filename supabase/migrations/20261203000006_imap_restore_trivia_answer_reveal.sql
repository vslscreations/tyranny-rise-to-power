-- OPTIONAL — apply only with explicit owner approval (decisions #100 and #102).
-- Restore the approved trivia answer reveal from 20261130000052, which later function rebuilds
-- (20261130000053, 20261202000051) dropped. After a trivia encounter is permanently resolved, its frozen
-- outcome includes correct_choice_key, so the existing interface shows the correct answer after a wrong one.
-- Nothing is revealed before resolution. No other behaviour changes. Requires 20261203000005.
BEGIN;

DO $pre$
DECLARE src text;
BEGIN
  SELECT prosrc INTO src FROM pg_proc WHERE oid = 'public.imap_resolve_encounter(uuid,uuid,text)'::regprocedure;
  IF position('imap_moneytree_valid_for_citizen' in src) = 0 THEN
    RAISE EXCEPTION 'Apply 20261203000005_imap_restore_moneytree_encounters first.';
  END IF;
  IF position('correct_choice_key' in src) > 0 THEN
    RAISE EXCEPTION 'The trivia answer reveal is already present.';
  END IF;
END $pre$;

CREATE OR REPLACE FUNCTION public.imap_resolve_encounter(p_encounter_id uuid, p_request_id uuid, p_choice_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid(); citizen uuid;
  s public.imap_walk_state; e public.imap_encounters;
  ch public.imap_encounter_choices; v public.imap_encounter_versions;
  result_outcome jsonb; correct boolean; actor_name text;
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
  SELECT * INTO e FROM public.imap_encounters WHERE citizen_id = citizen AND resolve_request_id = p_request_id;
  IF e.id IS NOT NULL THEN
    IF e.id <> p_encounter_id THEN RAISE EXCEPTION 'This request id was already used for a different encounter.' USING ERRCODE = '22023'; END IF;
    RETURN jsonb_build_object('result', 'replayed', 'encounter', public.imap_encounter_public(e),
      'state', public.imap_walk_state_json(citizen));
  END IF;
  SELECT * INTO e FROM public.imap_encounters WHERE id = p_encounter_id AND citizen_id = citizen FOR UPDATE;
  IF e.id IS NULL THEN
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
  IF e.category = 'moneytree' THEN
    IF NOT public.imap_moneytree_valid_for_citizen(citizen, (e.presentation ->> 'discussion_id')::uuid) THEN
      RETURN jsonb_build_object('result', 'invalid_choice', 'encounter', public.imap_encounter_public(e),
        'state', public.imap_walk_state_json(citizen));
    END IF;
  END IF;
  SELECT * INTO v FROM public.imap_encounter_versions WHERE definition_id = e.definition_id AND version = e.version;
  correct := CASE WHEN v.kind = 'trivia' THEN ch.is_correct END;
  result_outcome := jsonb_build_object('result_text', ch.result_text, 'correct', correct,
    'correct_choice_key', CASE WHEN v.kind = 'trivia' THEN
      (SELECT c.choice_key FROM public.imap_encounter_choices c
        WHERE c.definition_id = e.definition_id AND c.version = e.version AND c.is_correct) END,
    'simulated', true, 'payable', false,
    'simulated_money', CASE WHEN v.kind = 'trivia' AND NOT correct THEN 0 ELSE coalesce((ch.outcome ->> 'simulated_money')::bigint, 0) END,
    'simulated_xp', CASE WHEN v.kind = 'trivia' AND NOT correct THEN 0 ELSE coalesce((ch.outcome ->> 'simulated_xp')::bigint, 0) END,
    'discussion_id', CASE WHEN e.category = 'moneytree' THEN e.presentation ->> 'discussion_id' END);

  UPDATE public.imap_encounters SET status = 'resolved', resolve_request_id = p_request_id,
    choice_key = ch.choice_key, outcome = result_outcome, resolved_at = now()
   WHERE id = e.id RETURNING * INTO e;
  IF e.category = 'social' AND e.target_citizen_id IS NOT NULL AND ch.choice_key = 'greet' THEN
    SELECT c.public_name INTO actor_name FROM public.citizens c WHERE c.id = citizen;
    PERFORM public.emit_game_notification(e.target_citizen_id, 'social', 'A citizen greeted you',
      coalesce(actor_name, 'A citizen') || ' greeted you on iMap.', 'profile', citizen,
      'imap-social-greet:' || e.id::text, citizen, jsonb_build_object('source', 'imap_social_encounter'));
  END IF;
  UPDATE public.imap_walk_blocks SET resolved_at = now()
   WHERE citizen_id = citizen AND reference_id = e.id AND resolved_at IS NULL;
  UPDATE public.imap_walk_state SET version = version + 1, updated_at = now() WHERE citizen_id = citizen;
  RETURN jsonb_build_object('result', 'resolved', 'encounter', public.imap_encounter_public(e),
    'state', public.imap_walk_state_json(citizen));
END;
$$;
ALTER FUNCTION public.imap_resolve_encounter(uuid,uuid,text) OWNER TO postgres;

COMMIT;
