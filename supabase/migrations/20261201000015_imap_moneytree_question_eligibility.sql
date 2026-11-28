BEGIN;

CREATE FUNCTION public.imap_moneytree_question_eligible_for_citizen(
  p_citizen uuid,
  p_discussion_id uuid
)
RETURNS boolean
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT p_citizen IS NOT NULL
     AND p_discussion_id IS NOT NULL
     AND EXISTS (
       SELECT 1
         FROM public.moneytree_discussions d
        WHERE d.id = p_discussion_id
          AND d.discussion_type = 'question'
          AND d.is_active
          AND NOT EXISTS (
            SELECT 1
              FROM public.moneytree_contributions mc
              JOIN public.moneytree_discussions md ON md.id = mc.discussion_id
             WHERE mc.citizen_id = p_citizen
               AND mc.moderation_state <> 'rejected'
               AND mc.created_at >= clock_timestamp() - interval '2 minutes'
               AND md.discussion_type IN ('question', 'open_chat')
          )
          AND (
            SELECT mc.citizen_id
              FROM public.moneytree_contributions mc
             WHERE mc.discussion_id = d.id
               AND mc.moderation_state <> 'rejected'
             ORDER BY mc.created_at DESC
             LIMIT 1
          ) IS DISTINCT FROM p_citizen
     );
$$;

CREATE OR REPLACE FUNCTION public.imap_moneytree_pending_question_for_citizen(p_citizen uuid)
RETURNS TABLE (
  id uuid,
  title text,
  prompt text,
  question_category text,
  discussion_type text
)
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT d.id,
         d.title,
         d.prompt,
         coalesce(d.question_category, 'main') AS question_category,
         d.discussion_type
    FROM public.moneytree_discussions d
   WHERE d.discussion_type = 'question'
     AND d.is_active
     AND public.imap_moneytree_question_eligible_for_citizen(p_citizen, d.id)
   ORDER BY d.created_at DESC
   LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.imap_moneytree_question_eligible_for_citizen(uuid, uuid),
  public.imap_moneytree_pending_question_for_citizen(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.imap_replace_unavailable_moneytree_question(
  p_encounter_id uuid,
  p_request_id uuid,
  p_actor text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_encounter public.imap_encounters;
  v_state public.imap_walk_state;
  v_prior_id uuid;
  v_prior public.moneytree_discussions;
  v_replacement public.moneytree_discussions;
  v_audit public.imap_moneytree_question_replacements;
  v_cancel jsonb;
BEGIN
  IF p_encounter_id IS NULL OR p_request_id IS NULL
     OR length(btrim(coalesce(p_actor, ''))) NOT BETWEEN 3 AND 120
     OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 5 AND 1000 THEN
    RAISE EXCEPTION 'Encounter, request id, actor, and a reason are required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_audit FROM public.imap_moneytree_question_replacements r
   WHERE r.request_id = p_request_id;
  IF v_audit.request_id IS NOT NULL THEN
    IF v_audit.encounter_id <> p_encounter_id OR v_audit.actor <> btrim(p_actor) OR v_audit.reason <> btrim(p_reason) THEN
      RAISE EXCEPTION 'Replacement request id already used with a different payload.' USING ERRCODE = '23505';
    END IF;
    SELECT * INTO v_encounter FROM public.imap_encounters e WHERE e.id = p_encounter_id;
    RETURN jsonb_build_object('result', 'replayed', 'replacement_result', v_audit.result,
      'encounter', public.imap_encounter_public(v_encounter),
      'state', public.imap_walk_state_json(v_encounter.citizen_id));
  END IF;

  SELECT * INTO v_encounter FROM public.imap_encounters e WHERE e.id = p_encounter_id;
  IF v_encounter.id IS NULL OR v_encounter.category <> 'moneytree' THEN
    RAISE EXCEPTION 'MoneyTree encounter not found.' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_state FROM public.imap_walk_state s
   WHERE s.citizen_id = v_encounter.citizen_id FOR UPDATE;
  SELECT * INTO v_encounter FROM public.imap_encounters e
   WHERE e.id = p_encounter_id FOR UPDATE;
  IF v_encounter.status <> 'open' THEN
    RETURN jsonb_build_object('result', 'already_resolved', 'encounter', public.imap_encounter_public(v_encounter),
      'state', public.imap_walk_state_json(v_encounter.citizen_id));
  END IF;

  v_prior_id := NULLIF(v_encounter.presentation ->> 'discussion_id', '')::uuid;
  SELECT * INTO v_prior FROM public.moneytree_discussions d WHERE d.id = v_prior_id;
  IF v_prior.id IS NOT NULL AND v_prior.is_active THEN
    RAISE EXCEPTION 'The assigned MoneyTree question is still available.' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_replacement FROM public.moneytree_discussions d
   WHERE d.discussion_type = 'question'
     AND d.is_active
     AND d.id IS DISTINCT FROM v_prior_id
     AND public.imap_moneytree_question_eligible_for_citizen(v_encounter.citizen_id, d.id)
   ORDER BY d.imap_exclusive DESC, d.created_at, d.id
   LIMIT 1 FOR UPDATE;

  IF v_replacement.id IS NULL THEN
    v_cancel := public.imap_admin_cancel_encounter(p_encounter_id, btrim(p_actor), btrim(p_reason), p_request_id);
    SELECT * INTO v_encounter FROM public.imap_encounters e WHERE e.id = p_encounter_id;
    INSERT INTO public.imap_moneytree_question_replacements
      (request_id, encounter_id, prior_discussion_id, replacement_discussion_id, actor, reason, result)
    VALUES (p_request_id, p_encounter_id, v_prior_id, NULL, btrim(p_actor), btrim(p_reason), 'cancelled_no_replacement');
    RETURN jsonb_build_object('result', 'cancelled_no_replacement', 'cancellation', v_cancel,
      'encounter', public.imap_encounter_public(v_encounter),
      'state', public.imap_walk_state_json(v_encounter.citizen_id));
  END IF;

  UPDATE public.imap_encounters e
     SET presentation = e.presentation || jsonb_build_object(
       'body', v_replacement.prompt,
       'discussion_id', v_replacement.id,
       'discussion_title', v_replacement.title,
       'question_category', coalesce(v_replacement.question_category, 'main'),
       'imap_exclusive', v_replacement.imap_exclusive),
         rolls = e.rolls || jsonb_build_object(
       'question_replaced', true,
       'replaced_discussion_id', v_prior_id,
       'replacement_discussion_id', v_replacement.id)
   WHERE e.id = p_encounter_id
   RETURNING * INTO v_encounter;

  INSERT INTO public.imap_moneytree_question_replacements
    (request_id, encounter_id, prior_discussion_id, replacement_discussion_id, actor, reason, result)
  VALUES (p_request_id, p_encounter_id, v_prior_id, v_replacement.id, btrim(p_actor), btrim(p_reason), 'replaced');
  RETURN jsonb_build_object('result', 'replaced', 'encounter', public.imap_encounter_public(v_encounter),
    'state', public.imap_walk_state_json(v_encounter.citizen_id));
END;
$$;

ALTER FUNCTION public.imap_replace_unavailable_moneytree_question(uuid, uuid, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_replace_unavailable_moneytree_question(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.imap_replace_unavailable_moneytree_question(uuid, uuid, text, text) TO service_role;

COMMIT;
