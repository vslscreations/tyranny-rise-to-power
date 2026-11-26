BEGIN;

-- TEST/Phase 4 dependency: distinguish iMap-only questions while retaining the
-- canonical MoneyTree discussion and contribution validation path.
ALTER TABLE public.moneytree_discussions
  ADD COLUMN IF NOT EXISTS imap_exclusive boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS imap_exclusive_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS moneytree_discussions_imap_exclusive_request_unique
  ON public.moneytree_discussions (imap_exclusive_request_id)
  WHERE imap_exclusive_request_id IS NOT NULL;

-- A transaction-scoped, table-backed authorization lets the atomic encounter RPC
-- call the canonical validator. Unlike a custom GUC, authenticated callers cannot
-- forge this token with set_config(). The trigger consumes it on the contribution insert.
CREATE TABLE IF NOT EXISTS public.imap_moneytree_submission_authorizations (
  transaction_id bigint NOT NULL,
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  discussion_id uuid NOT NULL REFERENCES public.moneytree_discussions(id) ON DELETE CASCADE,
  PRIMARY KEY (transaction_id, citizen_id, discussion_id)
);
ALTER TABLE public.imap_moneytree_submission_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_moneytree_submission_authorizations FROM PUBLIC, anon, authenticated, service_role;

-- Exclusive prompts may be submitted only through the encounter-bound atomic RPC.
CREATE OR REPLACE FUNCTION public.imap_guard_exclusive_moneytree_submission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_rows integer;
BEGIN
  IF EXISTS (SELECT 1 FROM public.moneytree_discussions d
              WHERE d.id = NEW.discussion_id AND d.imap_exclusive) THEN
    DELETE FROM public.imap_moneytree_submission_authorizations a
     WHERE a.transaction_id = txid_current()
       AND a.citizen_id = NEW.citizen_id
       AND a.discussion_id = NEW.discussion_id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RAISE EXCEPTION 'This question is available only through its assigned iMap encounter.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER imap_guard_exclusive_moneytree_submission
BEFORE INSERT ON public.moneytree_contributions
FOR EACH ROW EXECUTE FUNCTION public.imap_guard_exclusive_moneytree_submission();
REVOKE ALL ON FUNCTION public.imap_guard_exclusive_moneytree_submission() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.imap_mark_exclusive_moneytree_presentation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_exclusive boolean;
BEGIN
  IF NEW.category = 'moneytree' THEN
    SELECT d.imap_exclusive INTO v_exclusive
      FROM public.moneytree_discussions d
     WHERE d.id = NULLIF(NEW.presentation ->> 'discussion_id', '')::uuid;
    NEW.presentation := NEW.presentation || jsonb_build_object('imap_exclusive', coalesce(v_exclusive, false));
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER imap_mark_exclusive_moneytree_presentation
BEFORE INSERT ON public.imap_encounters
FOR EACH ROW EXECUTE FUNCTION public.imap_mark_exclusive_moneytree_presentation();
REVOKE ALL ON FUNCTION public.imap_mark_exclusive_moneytree_presentation() FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.imap_moneytree_question_replacements (
  request_id uuid PRIMARY KEY,
  encounter_id uuid NOT NULL REFERENCES public.imap_encounters(id) ON DELETE RESTRICT,
  prior_discussion_id uuid,
  replacement_discussion_id uuid REFERENCES public.moneytree_discussions(id) ON DELETE RESTRICT,
  actor text NOT NULL CHECK (length(btrim(actor)) BETWEEN 3 AND 120),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 1000),
  result text NOT NULL CHECK (result IN ('replaced', 'cancelled_no_replacement')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.imap_moneytree_question_replacements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_moneytree_question_replacements FROM PUBLIC, anon, authenticated, service_role;

-- Public encounter state contains the idempotency key so the UI can distinguish a
-- committed request whose HTTP response was lost from a different-device resolution.
CREATE OR REPLACE FUNCTION public.imap_encounter_public(e public.imap_encounters) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN e.id IS NULL THEN NULL ELSE
    e.presentation || jsonb_build_object(
      'id', e.id, 'status', e.status, 'assigned_at', e.assigned_at,
      'walk_day', e.walk_day, 'step_number', e.step_number,
      'resolved_at', e.resolved_at, 'resolve_request_id', e.resolve_request_id,
      'choice_key', e.choice_key, 'outcome', e.outcome,
      'cancelled', e.status = 'cancelled')
  END;
$$;

CREATE OR REPLACE FUNCTION public.create_imap_moneytree_exclusive_question(
  p_created_by_citizen_id uuid,
  p_title text,
  p_prompt text,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_question public.moneytree_discussions;
BEGIN
  IF p_created_by_citizen_id IS NULL OR p_request_id IS NULL
     OR length(btrim(coalesce(p_title, ''))) NOT BETWEEN 1 AND 160
     OR length(btrim(coalesce(p_prompt, ''))) NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'Creator, request id, title, and prompt are required.' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.citizens c WHERE c.id = p_created_by_citizen_id) THEN
    RAISE EXCEPTION 'Creator citizen not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_question FROM public.moneytree_discussions d
   WHERE d.imap_exclusive_request_id = p_request_id FOR UPDATE;
  IF v_question.id IS NOT NULL THEN
    IF v_question.title IS DISTINCT FROM p_title OR v_question.prompt IS DISTINCT FROM p_prompt
       OR v_question.created_by_citizen_id IS DISTINCT FROM p_created_by_citizen_id THEN
      RAISE EXCEPTION 'Question request id already used with a different payload.' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('result', 'replayed', 'discussion_id', v_question.id);
  END IF;

  INSERT INTO public.moneytree_discussions (
    discussion_type, title, prompt, created_by_citizen_id, is_active,
    question_category, question_category_priority, sort_order,
    imap_exclusive, imap_exclusive_request_id
  ) VALUES (
    'question', btrim(p_title), btrim(p_prompt), p_created_by_citizen_id, true,
    'misc', 2, 9999, true, p_request_id
  ) RETURNING * INTO v_question;
  RETURN jsonb_build_object('result', 'created', 'discussion_id', v_question.id);
END;
$$;
ALTER FUNCTION public.create_imap_moneytree_exclusive_question(uuid, text, text, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_imap_moneytree_exclusive_question(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_imap_moneytree_exclusive_question(uuid, text, text, uuid) TO service_role;

-- Replace only after a trusted backend has verified the assigned discussion is inactive
-- or missing. The encounter and walking block remain the same; no player reroll exists.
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
   WHERE d.discussion_type = 'question' AND d.is_active
     AND d.id IS DISTINCT FROM v_prior_id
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
