-- Restore iMap MoneyTree encounter assignment and resolution guard.
--
-- 20261202000051_imap_social_encounters rebuilt imap_after_step and imap_resolve_encounter from
-- versions older than the Phase 4 MoneyTree integration (20261130000053 / 20261201000015). That dropped:
--   * the MoneyTree branch of imap_after_step (assign an eligible MoneyTree question, or a quiet step);
--   * the MoneyTree validity guard and discussion_id in imap_resolve_encounter.
-- This migration restores both exactly as approved in 0053, keeping every social change from 0051.
-- No settings, weights, cooldowns, rewards, grants or data change. Same signatures, so grants are kept.
-- It aborts if either live function differs from the 0051 definition (no silent overwrite of drift).
BEGIN;

DO $pre$
DECLARE src text;
BEGIN
  SELECT md5(prosrc) INTO src FROM pg_proc WHERE oid = 'public.imap_after_step(bigint)'::regprocedure;
  IF src IS DISTINCT FROM '72b1f744513fb2334e88c421cfb4c948' THEN
    RAISE EXCEPTION 'imap_after_step differs from 20261202000051 (md5 %); review before restoring MoneyTree.', src;
  END IF;
  SELECT md5(prosrc) INTO src FROM pg_proc WHERE oid = 'public.imap_resolve_encounter(uuid,uuid,text)'::regprocedure;
  IF src IS DISTINCT FROM 'c59beb5851f208422298dda6d9c5b9f3' THEN
    RAISE EXCEPTION 'imap_resolve_encounter differs from 20261202000051 (md5 %); review before restoring MoneyTree.', src;
  END IF;
  IF to_regprocedure('public.imap_moneytree_pending_question_for_citizen(uuid)') IS NULL
     OR to_regprocedure('public.imap_moneytree_valid_for_citizen(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'MoneyTree eligibility helpers (0053/0015) are required.';
  END IF;
END $pre$;

CREATE OR REPLACE FUNCTION public.imap_after_step(p_step_id bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  st public.imap_walk_steps;
  cfg public.imap_encounter_settings;
  cat public.imap_encounter_categories;
  r_trigger integer; r_category integer; r_item integer;
  total integer; pool_size integer;
  chosen uuid; chosen_version integer; chosen_status text;
  social_target uuid; pair_key text;
  mt_question record;
  mt_def public.imap_encounter_definitions;
  enc public.imap_encounters;
  v public.imap_encounter_versions;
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
  SELECT * INTO cat FROM public.imap_encounter_categories
   WHERE key = public.imap_encounter_category_for_roll(r_category);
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

  IF cat.key = 'social' THEN
    SELECT p.citizen_id INTO social_target
      FROM public.imap_presence p
     WHERE p.citizen_id <> st.citizen_id
       AND p.last_seen_at > now() - interval '135 seconds'
       AND EXISTS (SELECT 1 FROM public.imap_presence_sessions s
         WHERE s.citizen_id = p.citizen_id AND s.ended_at IS NULL
           AND s.last_seen_at > now() - interval '135 seconds')
       AND NOT EXISTS (SELECT 1 FROM public.imap_encounters prior
         WHERE prior.category = 'social' AND prior.target_citizen_id IS NOT NULL
           AND prior.assigned_at > now() - interval '24 hours'
           AND ((prior.citizen_id = st.citizen_id AND prior.target_citizen_id = p.citizen_id)
             OR (prior.citizen_id = p.citizen_id AND prior.target_citizen_id = st.citizen_id)))
     ORDER BY p.last_seen_at DESC, p.presence_id
     LIMIT 1 FOR UPDATE OF p SKIP LOCKED;

    IF social_target IS NOT NULL THEN
      pair_key := least(st.citizen_id::text, social_target::text) || ':' ||
        greatest(st.citizen_id::text, social_target::text);
      IF NOT pg_try_advisory_xact_lock(hashtextextended(pair_key, 27051)) THEN
        social_target := NULL;
      ELSIF EXISTS (SELECT 1 FROM public.imap_encounters prior
          WHERE prior.category = 'social' AND prior.target_citizen_id IS NOT NULL
            AND prior.assigned_at > now() - interval '24 hours'
            AND ((prior.citizen_id = st.citizen_id AND prior.target_citizen_id = social_target)
              OR (prior.citizen_id = social_target AND prior.target_citizen_id = st.citizen_id))) THEN
        social_target := NULL;
      END IF;
    END IF;

    IF social_target IS NULL THEN
      INSERT INTO public.imap_encounter_quiet_steps (citizen_id, step_id, walk_day, step_number, category, reason, rolls)
      VALUES (st.citizen_id, st.id, st.walk_day, st.step_number, cat.key, 'no_active_target', rolls);
      RETURN NULL;
    END IF;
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
      walk_day, step_number, presentation, rolls, target_citizen_id)
  VALUES (enc.id, st.citizen_id, chosen, chosen_version, cat.key, chosen_status, st.id, st.walk_day, st.step_number,
    jsonb_build_object('category', cat.key, 'kind', v.kind, 'title', v.title, 'body', v.body,
      'simulated', true, 'fixture', chosen_status = 'fixture',
      'choices', (SELECT jsonb_agg(jsonb_build_object('key', c.choice_key, 'label', c.label)
        ORDER BY md5(enc.id::text || c.choice_key))
        FROM public.imap_encounter_choices c WHERE c.definition_id = chosen AND c.version = chosen_version)),
    rolls, social_target)
  RETURNING * INTO enc;

  INSERT INTO public.imap_walk_blocks (citizen_id, kind, reference_id, step_id)
  VALUES (st.citizen_id, 'encounter', enc.id, st.id);
  RETURN public.imap_encounter_public(enc);
END;
$$;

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

ALTER FUNCTION public.imap_after_step(bigint) OWNER TO postgres;
ALTER FUNCTION public.imap_resolve_encounter(uuid,uuid,text) OWNER TO postgres;

COMMIT;
