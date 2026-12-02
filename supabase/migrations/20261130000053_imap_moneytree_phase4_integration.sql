BEGIN;

-- Some TEST baselines predate production's question-ordering migration. These
-- nullable compatibility columns are additive and let Phase 4 reuse the existing
-- MoneyTree schema without importing unrelated production history.
ALTER TABLE public.moneytree_discussions
  ADD COLUMN IF NOT EXISTS question_category text,
  ADD COLUMN IF NOT EXISTS question_category_priority integer,
  ADD COLUMN IF NOT EXISTS sort_order integer;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.moneytree_discussions'::regclass
                 AND conname = 'moneytree_discussions_question_category_check') THEN
    ALTER TABLE public.moneytree_discussions
      ADD CONSTRAINT moneytree_discussions_question_category_check
      CHECK (question_category IS NULL OR question_category IN ('main', 'misc'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.moneytree_discussions'::regclass
                 AND conname = 'moneytree_discussions_question_category_priority_check') THEN
    ALTER TABLE public.moneytree_discussions
      ADD CONSTRAINT moneytree_discussions_question_category_priority_check
      CHECK (question_category_priority IS NULL OR question_category_priority IN (1, 2));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.moneytree_discussions'::regclass
                 AND conname = 'moneytree_discussions_question_sort_order_check') THEN
    ALTER TABLE public.moneytree_discussions
      ADD CONSTRAINT moneytree_discussions_question_sort_order_check
      CHECK (question_category IS NULL OR sort_order IS NOT NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_moneytree_discussions_question_order
  ON public.moneytree_discussions (question_category_priority, sort_order)
  WHERE discussion_type = 'question' AND question_category_priority IS NOT NULL;

-- Phase 4: add the MoneyTree category behind a disabled-by-default gate and attach
-- it to the existing iMap encounter pipeline.
-- The category stays server-authoritative; it reuses the MoneyTree discussion pool and does not
-- create a parallel reward system.

ALTER TABLE public.imap_encounter_categories DROP CONSTRAINT IF EXISTS imap_encounter_categories_phase3;
ALTER TABLE public.imap_encounter_categories
  ADD CONSTRAINT imap_encounter_categories_phase3
  CHECK (NOT enabled OR key IN ('trivia', 'moral', 'rare', 'moneytree'));

UPDATE public.imap_encounter_categories
   SET enabled = false,
       disabled_reason = 'MoneyTree integration is Phase 4.',
       updated_at = now()
 WHERE key = 'moneytree';

-- Use a single sealed MoneyTree encounter definition so the generic encounter flow can assign,
-- block walking, and resolve the encounter without inventing a separate economy or content table.
INSERT INTO public.imap_encounter_definitions (
    id,
    key,
    category,
    content_status,
    enabled,
    selection_weight,
    published_version,
    eligibility,
    created_at,
    updated_at
)
VALUES (
    '6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4'::uuid,
    'moneytree.default',
    'moneytree',
    'approved',
    false,
    100,
    NULL,
    '{}'::jsonb,
    now(),
    now()
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.imap_encounter_versions (
    definition_id,
    version,
    kind,
    title,
    body,
    created_at,
    published_at
)
VALUES (
    '6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4'::uuid,
    1,
    'choice',
    'MoneyTree question',
    'A new MoneyTree question is ready for review.',
    now(),
    NULL
)
ON CONFLICT (definition_id, version) DO NOTHING;

INSERT INTO public.imap_encounter_choices (
    definition_id,
    version,
    choice_key,
    sort_order,
    label,
    is_correct,
    result_text,
    outcome
)
VALUES
    ('6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4'::uuid, 1, 'review', 1, 'Review the question', NULL,
     'You reviewed the current MoneyTree question.', jsonb_build_object('simulated_money', 0, 'simulated_xp', 0)),
    ('6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4'::uuid, 1, 'challenge', 2, 'Submit a response', NULL,
     'You opened the MoneyTree response flow.', jsonb_build_object('simulated_money', 0, 'simulated_xp', 0)),
    ('6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4'::uuid, 1, 'dismiss', 3, 'Keep walking', NULL,
     'You moved past the MoneyTree prompt for now.', jsonb_build_object('simulated_money', 0, 'simulated_xp', 0))
ON CONFLICT (definition_id, version, choice_key) DO NOTHING;

UPDATE public.imap_encounter_definitions
   SET published_version = 1,
       enabled = false,
       updated_at = now()
 WHERE id = '6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4'::uuid;

CREATE OR REPLACE FUNCTION public.imap_moneytree_valid_for_citizen(p_citizen uuid, p_discussion_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.moneytree_contributions mc
     WHERE mc.citizen_id = p_citizen
       AND mc.discussion_id = p_discussion_id
       AND mc.moderation_state IN ('pending', 'approved')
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
STABLE
SET search_path = ''
AS $$
  SELECT d.id,
         d.title,
         d.prompt,
         COALESCE(d.question_category, 'main') AS question_category,
         d.discussion_type
    FROM public.moneytree_discussions d
   WHERE d.discussion_type = 'question'
     AND d.is_active = true
   ORDER BY d.created_at DESC
   LIMIT 1;
$$;

-- Internal helpers are callable only from the SECURITY DEFINER encounter path;
-- they must not be exposed as direct PostgREST RPCs.
REVOKE ALL ON FUNCTION public.imap_moneytree_valid_for_citizen(uuid, uuid),
  public.imap_moneytree_pending_question_for_citizen(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.imap_after_step(p_step_id bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  st public.imap_walk_steps;
  cfg public.imap_encounter_settings;
  cat public.imap_encounter_categories;
  r_trigger integer; r_category integer; r_item integer;
  total integer;
  pool_size integer;
  chosen uuid;
  chosen_version integer;
  chosen_status text;
  enc public.imap_encounters;
  v public.imap_encounter_versions;
  mt_question record;
  mt_def public.imap_encounter_definitions;
  rolls jsonb;
BEGIN
  SELECT * INTO st FROM public.imap_walk_steps WHERE id = p_step_id;
  IF st.id IS NULL THEN RAISE EXCEPTION 'Step % not found.', p_step_id; END IF;
  SELECT * INTO cfg FROM public.imap_encounter_settings WHERE singleton;
  IF cfg.singleton IS NULL THEN RAISE EXCEPTION 'Encounter settings are missing.'; END IF;
  IF NOT cfg.encounters_enabled THEN RETURN NULL; END IF;

  r_trigger := public.imap_encounter_roll(10000);
  IF r_trigger >= cfg.trigger_rate_bp THEN RETURN NULL; END IF;

  r_category := public.imap_encounter_roll(10000);
  SELECT * INTO cat FROM public.imap_encounter_categories WHERE key = public.imap_encounter_category_for_roll(r_category);
  IF cat.key IS NULL THEN RAISE EXCEPTION 'Encounter categories are misconfigured.'; END IF;
  rolls := jsonb_build_object('trigger', r_trigger, 'category', r_category);

  IF NOT cat.enabled THEN
    INSERT INTO public.imap_encounter_quiet_steps (citizen_id, step_id, walk_day, step_number, category, reason, rolls)
    VALUES (st.citizen_id, st.id, st.walk_day, st.step_number, cat.key, 'category_disabled', rolls);
    RETURN NULL;
  END IF;

  IF cat.key = 'moneytree' THEN
    SELECT * INTO mt_question
      FROM public.imap_moneytree_pending_question_for_citizen(st.citizen_id) AS q;
    IF mt_question.id IS NULL THEN
      INSERT INTO public.imap_encounter_quiet_steps (citizen_id, step_id, walk_day, step_number, category, reason, rolls)
      VALUES (st.citizen_id, st.id, st.walk_day, st.step_number, cat.key, 'pool_exhausted', rolls);
      RETURN NULL;
    END IF;

    SELECT * INTO mt_def FROM public.imap_encounter_definitions WHERE id = '6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4'::uuid FOR UPDATE;
    IF mt_def.id IS NULL THEN
      INSERT INTO public.imap_encounter_definitions (
        id, key, category, content_status, enabled, selection_weight, published_version, eligibility, created_at, updated_at
      )
      VALUES (
        '6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4'::uuid,
        'moneytree.default',
        'moneytree',
        'approved',
        false,
        100,
        NULL,
        '{}'::jsonb,
        now(),
        now()
      )
      RETURNING * INTO mt_def;
    END IF;

    INSERT INTO public.imap_encounter_versions (definition_id, version, kind, title, body, created_at, published_at)
    VALUES (mt_def.id, 1, 'choice', 'MoneyTree question', mt_question.prompt, now(), NULL)
    ON CONFLICT (definition_id, version) DO NOTHING;

    UPDATE public.imap_encounter_definitions
       SET published_version = 1,
           updated_at = now()
     WHERE id = mt_def.id;

    SELECT * INTO v FROM public.imap_encounter_versions WHERE definition_id = mt_def.id AND version = 1;
    enc.id := gen_random_uuid();
    INSERT INTO public.imap_encounters (
      id, citizen_id, definition_id, version, category, content_status, step_id,
      walk_day, step_number, presentation, rolls
    )
    VALUES (
      enc.id,
      st.citizen_id,
      mt_def.id,
      v.version,
      cat.key,
      'approved',
      st.id,
      st.walk_day,
      st.step_number,
      jsonb_build_object(
        'category', cat.key,
        'kind', 'moneytree',
        'title', 'MoneyTree question',
        'body', mt_question.prompt,
        'discussion_id', mt_question.id,
        'discussion_title', mt_question.title,
        'question_category', mt_question.question_category,
        'choices', (SELECT jsonb_agg(jsonb_build_object('key', c.choice_key, 'label', c.label) ORDER BY c.sort_order)
                    FROM public.imap_encounter_choices c
                   WHERE c.definition_id = mt_def.id AND c.version = v.version)
      ),
      rolls || jsonb_build_object('discussion_id', mt_question.id, 'discussion_title', mt_question.title)
    )
    RETURNING * INTO enc;

    INSERT INTO public.imap_walk_blocks (citizen_id, kind, reference_id, step_id)
    VALUES (st.citizen_id, 'encounter', enc.id, st.id);
    RETURN public.imap_encounter_public(enc);
  END IF;

  SELECT max(c.upper_bound)::integer, count(*) INTO total, pool_size
    FROM public.imap_encounter_candidates(st.citizen_id, cat.key, cfg.allow_fixture_content, cat.cooldown_days) c;

  IF total IS NULL THEN
    INSERT INTO public.imap_encounter_quiet_steps (citizen_id, step_id, walk_day, step_number, category, reason, rolls)
    VALUES (st.citizen_id, st.id, st.walk_day, st.step_number, cat.key, 'pool_exhausted', rolls);
    RETURN NULL;
  END IF;

  r_item := public.imap_encounter_roll(total);
  SELECT c.definition_id, c.published_version, c.content_status INTO chosen, chosen_version, chosen_status
    FROM public.imap_encounter_candidates(st.citizen_id, cat.key, cfg.allow_fixture_content, cat.cooldown_days) c
   WHERE r_item < c.upper_bound ORDER BY c.upper_bound LIMIT 1;
  rolls := rolls || jsonb_build_object('item', r_item, 'pool_weight', total, 'pool_size', pool_size);

  SELECT * INTO v FROM public.imap_encounter_versions WHERE definition_id = chosen AND version = chosen_version;
  enc.id := gen_random_uuid();
  INSERT INTO public.imap_encounters (id, citizen_id, definition_id, version, category, content_status, step_id,
                                      walk_day, step_number, presentation, rolls)
  VALUES (enc.id, st.citizen_id, chosen, chosen_version, cat.key, chosen_status, st.id, st.walk_day, st.step_number,
    jsonb_build_object(
      'category', cat.key, 'kind', v.kind, 'title', v.title, 'body', v.body,
      'simulated', true, 'fixture', chosen_status = 'fixture',
      'choices', (SELECT jsonb_agg(jsonb_build_object('key', c.choice_key, 'label', c.label)
                                   ORDER BY md5(enc.id::text || c.choice_key))
                    FROM public.imap_encounter_choices c
                   WHERE c.definition_id = chosen AND c.version = chosen_version)),
    rolls)
  RETURNING * INTO enc;

  INSERT INTO public.imap_walk_blocks (citizen_id, kind, reference_id, step_id)
  VALUES (st.citizen_id, 'encounter', enc.id, st.id);

  RETURN public.imap_encounter_public(enc);
END;
$$;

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
    IF NOT public.imap_moneytree_valid_for_citizen(
      citizen,
      COALESCE((e.presentation ->> 'discussion_id')::uuid, NULL)
    ) THEN
      RETURN jsonb_build_object('result', 'invalid_choice', 'encounter', public.imap_encounter_public(e),
                                'state', public.imap_walk_state_json(citizen));
    END IF;
  END IF;
  SELECT * INTO v FROM public.imap_encounter_versions WHERE definition_id = e.definition_id AND version = e.version;

  correct := CASE WHEN v.kind = 'trivia' THEN ch.is_correct END;
  result_outcome := jsonb_build_object(
    'result_text', ch.result_text,
    'correct', correct,
    'simulated', true,
    'payable', false,
    'simulated_money', CASE WHEN v.kind = 'trivia' AND NOT correct THEN 0 ELSE coalesce((ch.outcome ->> 'simulated_money')::bigint, 0) END,
    'simulated_xp', CASE WHEN v.kind = 'trivia' AND NOT correct THEN 0 ELSE coalesce((ch.outcome ->> 'simulated_xp')::bigint, 0) END,
    'discussion_id', CASE WHEN e.category = 'moneytree' THEN e.presentation ->> 'discussion_id' END);

  UPDATE public.imap_encounters
     SET status = 'resolved', resolve_request_id = p_request_id, choice_key = ch.choice_key,
         outcome = result_outcome, resolved_at = now()
   WHERE id = e.id RETURNING * INTO e;
  UPDATE public.imap_walk_blocks SET resolved_at = now()
   WHERE citizen_id = citizen AND reference_id = e.id AND resolved_at IS NULL;
  UPDATE public.imap_walk_state SET version = version + 1, updated_at = now() WHERE citizen_id = citizen;

  RETURN jsonb_build_object('result', 'resolved', 'encounter', public.imap_encounter_public(e),
                            'state', public.imap_walk_state_json(citizen));
END;
$$;

COMMIT;
