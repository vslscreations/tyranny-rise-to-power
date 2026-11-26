BEGIN;

-- Link each iMap MoneyTree submission to exactly one encounter. Ordinary MoneyTree
-- contributions remain unlinked and cannot satisfy an encounter obligation.
ALTER TABLE public.moneytree_contributions
  ADD COLUMN IF NOT EXISTS imap_encounter_id uuid
    REFERENCES public.imap_encounters(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS imap_simulated boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS moneytree_contributions_one_per_imap_encounter
  ON public.moneytree_contributions (imap_encounter_id)
  WHERE imap_encounter_id IS NOT NULL;

-- The old generic encounter resolver accepted any pending contribution by the same
-- citizen on the same discussion. MoneyTree is now completed only by the atomic
-- submission RPC below, which binds the contribution to the exact encounter.
CREATE OR REPLACE FUNCTION public.imap_moneytree_valid_for_citizen(p_citizen uuid, p_discussion_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT false;
$$;

CREATE OR REPLACE FUNCTION public.submit_imap_moneytree_encounter_contribution(
  p_encounter_id uuid,
  p_content text,
  p_submission_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_citizen uuid;
  v_state public.imap_walk_state;
  v_encounter public.imap_encounters;
  v_existing public.moneytree_contributions;
  v_discussion public.moneytree_discussions;
  v_submission record;
  v_result jsonb;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;
  IF p_encounter_id IS NULL OR p_submission_request_id IS NULL THEN
    RAISE EXCEPTION 'Encounter id and submission request id are required.' USING ERRCODE = '22023';
  END IF;

  SELECT c.id INTO v_citizen
    FROM public.citizens c
   WHERE c.auth_user_id = v_user;
  IF v_citizen IS NULL THEN
    RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Match iMap's global lock order: walk state, then encounter, then contribution.
  SELECT * INTO v_state
    FROM public.imap_walk_state
   WHERE citizen_id = v_citizen
   FOR UPDATE;
  IF v_state.citizen_id IS NULL THEN
    RETURN jsonb_build_object('result', 'not_found', 'encounter', NULL,
                              'state', public.imap_walk_state_json(v_citizen));
  END IF;

  SELECT * INTO v_existing
    FROM public.moneytree_contributions mc
   WHERE mc.citizen_id = v_citizen
     AND mc.submission_request_id = p_submission_request_id
   FOR UPDATE;
  IF v_existing.id IS NOT NULL THEN
    IF v_existing.imap_encounter_id IS DISTINCT FROM p_encounter_id
       OR v_existing.content IS DISTINCT FROM p_content THEN
      RAISE EXCEPTION 'submission_request_id already used with different encounter or content.' USING ERRCODE = '23505';
    END IF;
    SELECT * INTO v_encounter
      FROM public.imap_encounters e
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

  SELECT * INTO v_encounter
    FROM public.imap_encounters e
   WHERE e.id = p_encounter_id AND e.citizen_id = v_citizen
   FOR UPDATE;
  IF v_encounter.id IS NULL THEN
    RETURN jsonb_build_object('result', 'not_found', 'encounter', NULL,
                              'state', public.imap_walk_state_json(v_citizen));
  END IF;
  IF v_encounter.category <> 'moneytree' OR v_encounter.status <> 'open' THEN
    RETURN jsonb_build_object('result', 'already_resolved',
                              'encounter', public.imap_encounter_public(v_encounter),
                              'state', public.imap_walk_state_json(v_citizen));
  END IF;

  SELECT * INTO v_discussion
    FROM public.moneytree_discussions d
   WHERE d.id = NULLIF(v_encounter.presentation ->> 'discussion_id', '')::uuid
   FOR UPDATE;
  IF v_discussion.id IS NULL OR NOT v_discussion.is_active OR v_discussion.discussion_type <> 'question' THEN
    RETURN jsonb_build_object('result', 'question_unavailable',
                              'encounter', public.imap_encounter_public(v_encounter),
                              'state', public.imap_walk_state_json(v_citizen));
  END IF;

  -- The existing MoneyTree RPC remains the sole automatic validator. Its exceptions
  -- abort this whole transaction, leaving both encounter and walk block unchanged.
  INSERT INTO public.imap_moneytree_submission_authorizations (transaction_id, citizen_id, discussion_id)
  VALUES (txid_current(), v_citizen, v_discussion.id);
  SELECT * INTO v_submission
    FROM public.submit_moneytree_contribution(
      v_discussion.id,
      'question_answer',
      NULL,
      p_content,
      p_submission_request_id);
  DELETE FROM public.imap_moneytree_submission_authorizations
   WHERE transaction_id = txid_current()
     AND citizen_id = v_citizen
     AND discussion_id = v_discussion.id;

  UPDATE public.moneytree_contributions mc
     SET imap_encounter_id = p_encounter_id,
         imap_simulated = true
   WHERE mc.id = v_submission.id;

  UPDATE public.imap_encounters e
     SET status = 'resolved',
         resolve_request_id = p_submission_request_id,
         choice_key = 'challenge',
         outcome = jsonb_build_object(
           'result_text', 'Your response passed automatic validation. Walking is unlocked; moderation still controls payment.',
           'correct', NULL,
           'simulated', true,
           'payable', false,
           'simulated_money', 0,
           'simulated_xp', 0,
           'discussion_id', v_discussion.id),
         resolved_at = now()
   WHERE e.id = p_encounter_id
   RETURNING * INTO v_encounter;

  UPDATE public.imap_walk_blocks b
     SET resolved_at = now()
   WHERE b.citizen_id = v_citizen
     AND b.reference_id = p_encounter_id
     AND b.resolved_at IS NULL;

  UPDATE public.imap_walk_state s
     SET version = s.version + 1,
         updated_at = now()
   WHERE s.citizen_id = v_citizen;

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

-- Encounter-linked submissions use the normal moderation endpoint, but their
-- simulated outcome cannot create a payable ledger row or a balance credit.
CREATE OR REPLACE FUNCTION public.moderate_moneytree_contribution(
    p_contribution_id uuid,
    p_decision text,
    p_reason text DEFAULT NULL
)
RETURNS TABLE (contribution_id uuid, moderation_state text, result text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid := auth.uid();
    v_caller_citizen_id uuid;
    v_contribution public.moneytree_contributions%ROWTYPE;
    v_clean_reason text;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
    END IF;
    IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected') THEN
        RAISE EXCEPTION 'Decision must be approved or rejected.' USING ERRCODE = '23514';
    END IF;
    SELECT c.id INTO v_caller_citizen_id
      FROM public.citizens c WHERE c.auth_user_id = v_user;
    IF v_caller_citizen_id IS NULL THEN
        RAISE EXCEPTION 'Authenticated citizen record not found.' USING ERRCODE = '23503';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.moneytree_moderators mm WHERE mm.citizen_id = v_caller_citizen_id) THEN
        RAISE EXCEPTION 'Moderator access required.' USING ERRCODE = '42501';
    END IF;

    SELECT mc.* INTO v_contribution
      FROM public.moneytree_contributions mc
     WHERE mc.id = p_contribution_id
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Contribution not found.' USING ERRCODE = '23503';
    END IF;
    IF v_contribution.moderation_state <> 'pending' THEN
        RAISE EXCEPTION 'Only pending contributions can be moderated.' USING ERRCODE = '23514';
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
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Citizen balance record not found.' USING ERRCODE = '23503';
        END IF;
        PERFORM set_config('app.moneytree_reward_credit', 'off', true);
    END IF;

    UPDATE public.moneytree_contributions mc
       SET moderation_state = p_decision,
           moderated_by_citizen_id = v_caller_citizen_id,
           moderated_at = now(),
           moderation_reason = v_clean_reason
     WHERE mc.id = p_contribution_id;
    RETURN QUERY SELECT p_contribution_id, p_decision, 'moderated'::text;
END;
$$;

ALTER FUNCTION public.moderate_moneytree_contribution(uuid, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.moderate_moneytree_contribution(uuid, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.moderate_moneytree_contribution(uuid, text, text) TO authenticated;

-- If the activity-XP system is installed, approved iMap-simulated contributions
-- must not award its normal MoneyTree approval XP. Keep ordinary MoneyTree XP
-- behavior unchanged. Older TEST baselines without this function need no stub.
DO $$
BEGIN
  IF to_regprocedure('public.capture_activity_xp()') IS NOT NULL THEN
    EXECUTE $replace$
      CREATE OR REPLACE FUNCTION public.capture_activity_xp() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
      DECLARE
        citizen uuid;
        activity text := TG_ARGV[0];
        event_key text;
        row_data jsonb := to_jsonb(NEW);
      BEGIN
        citizen := (row_data ->> TG_ARGV[1])::uuid;
        event_key := row_data ->> 'id';
        IF TG_TABLE_NAME = 'moneytree_contributions' THEN
          IF coalesce((row_data ->> 'imap_simulated')::boolean, false) THEN RETURN NEW; END IF;
          IF NEW.moderation_state <> 'approved' THEN RETURN NEW; END IF;
          IF TG_OP = 'UPDATE' AND OLD.moderation_state = 'approved' THEN RETURN NEW; END IF;
        ELSIF TG_TABLE_NAME IN ('social_posts', 'social_comments', 'social_chat_messages') THEN
          IF row_data ->> 'deleted_at' IS NOT NULL THEN RETURN NEW; END IF;
        ELSIF TG_TABLE_NAME = 'social_post_reactions' THEN
          event_key := (row_data ->> 'post_id') || ':' || (row_data ->> 'reaction_type');
        ELSIF TG_TABLE_NAME = 'social_follows' THEN
          event_key := row_data ->> 'following_citizen_id';
        ELSIF TG_TABLE_NAME = 'citizen_relationships' THEN
          event_key := row_data ->> 'target_citizen_id';
        ELSIF TG_TABLE_NAME = 'poll_votes' THEN
          event_key := row_data ->> 'poll_id';
        ELSIF TG_TABLE_NAME = 'store_purchases' THEN
          IF NEW.status <> 'completed' THEN RETURN NEW; END IF;
          event_key := NEW.idempotency_key;
        ELSIF TG_TABLE_NAME = 'lucky7_transaction_history' THEN
          IF NEW.status <> 'posted' THEN RETURN NEW; END IF;
          event_key := NEW.idempotency_key;
        ELSIF TG_TABLE_NAME = 'moneytree_clock_in_claims' THEN
          event_key := extract(epoch FROM NEW.window_start)::bigint::text;
        END IF;
        PERFORM 1 FROM public.xp_activity_rules WHERE activity_key = activity AND enabled FOR SHARE;
        IF FOUND THEN PERFORM public.award_citizen_xp(citizen, activity, event_key); END IF;
        RETURN NEW;
      END;
      $body$;
    $replace$;
  END IF;
END;
$$;

COMMIT;
