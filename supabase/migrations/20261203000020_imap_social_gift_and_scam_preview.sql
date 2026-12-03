-- Social encounter choices (Final Beta Gameplay Refinements).
--  * GIVE A GIFT — $50: atomic giver→recipient transfer inside imap_resolve_encounter (no money created),
--    one per encounter (unique encounter_id + the encounter row lock + request-id replay), self-gift refused,
--    insufficient funds refused without resolving, both balances synced over realtime, recorded below.
--  * SCAM A CITIZEN — $100: locked preview (Criminal Handbook). The server refuses it; nothing is settled.
-- imap_resolve_encounter is Production's live definition plus the two branches above.
-- Category activation is NOT changed here (imap_encounter_categories untouched).
CREATE TABLE IF NOT EXISTS public.imap_social_gifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  encounter_id uuid NOT NULL UNIQUE REFERENCES public.imap_encounters(id) ON DELETE RESTRICT,
  giver_citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  recipient_citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  amount numeric(12,2) NOT NULL CHECK (amount = 50),
  request_id uuid NOT NULL,
  giver_balance_after numeric(12,2),
  recipient_balance_after numeric(12,2),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (giver_citizen_id <> recipient_citizen_id)
);
ALTER TABLE public.imap_social_gifts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.imap_social_gifts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.imap_social_gifts TO service_role;

CREATE OR REPLACE FUNCTION public.imap_resolve_encounter(p_encounter_id uuid, p_request_id uuid, p_choice_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid(); citizen uuid;
  s public.imap_walk_state; e public.imap_encounters;
  ch public.imap_encounter_choices; v public.imap_encounter_versions;
  result_outcome jsonb; correct boolean; actor_name text;
  giver_balance numeric(12,2); recipient_balance numeric(12,2); gift_id uuid; uid uuid;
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
  -- Social: Scam a Citizen is a locked preview (Criminal Handbook). Nothing is settled.
  IF e.category = 'social' AND ch.choice_key = 'scam' THEN
    RETURN jsonb_build_object('result', 'choice_locked', 'encounter', public.imap_encounter_public(e),
      'state', public.imap_walk_state_json(citizen));
  END IF;
  -- Social: Give a Gift moves exactly $50 from the giver to the encountered citizen. No money is created.
  IF e.category = 'social' AND ch.choice_key = 'gift' THEN
    IF e.target_citizen_id IS NULL OR e.target_citizen_id = citizen
       OR NOT EXISTS (SELECT 1 FROM public.citizen_private WHERE citizen_id = e.target_citizen_id) THEN
      RETURN jsonb_build_object('result', 'no_recipient', 'encounter', public.imap_encounter_public(e),
        'state', public.imap_walk_state_json(citizen));
    END IF;
    -- Lock both wallets in a fixed order (no deadlock between two citizens gifting each other).
    PERFORM 1 FROM public.citizen_private WHERE citizen_id IN (citizen, e.target_citizen_id)
      ORDER BY citizen_id FOR UPDATE;
    SELECT balance INTO giver_balance FROM public.citizen_private WHERE citizen_id = citizen;
    IF giver_balance IS NULL OR giver_balance < 50 THEN
      RETURN jsonb_build_object('result', 'insufficient_funds', 'encounter', public.imap_encounter_public(e),
        'state', public.imap_walk_state_json(citizen));
    END IF;
    INSERT INTO public.imap_social_gifts (encounter_id, giver_citizen_id, recipient_citizen_id, amount, request_id)
    VALUES (e.id, citizen, e.target_citizen_id, 50, p_request_id)
    ON CONFLICT (encounter_id) DO NOTHING RETURNING id INTO gift_id;
    IF gift_id IS NULL THEN
      RAISE EXCEPTION 'This gift was already given.' USING ERRCODE = 'PT409';
    END IF;
    PERFORM set_config('app.imap_reward_credit', 'on', true);
    UPDATE public.citizen_private SET balance = balance - 50 WHERE citizen_id = citizen RETURNING balance INTO giver_balance;
    UPDATE public.citizen_private SET balance = balance + 50 WHERE citizen_id = e.target_citizen_id RETURNING balance INTO recipient_balance;
    PERFORM set_config('app.imap_reward_credit', 'off', true);
    UPDATE public.imap_social_gifts SET giver_balance_after = giver_balance, recipient_balance_after = recipient_balance WHERE id = gift_id;
    FOR uid IN SELECT c.auth_user_id FROM public.citizens c WHERE c.id IN (citizen, e.target_citizen_id) AND c.auth_user_id IS NOT NULL LOOP
      PERFORM realtime.send(jsonb_build_object('source', 'imap_gift'), 'balance_changed', 'citizen-balance:' || uid::text, true);
    END LOOP;
    SELECT c.public_name INTO actor_name FROM public.citizens c WHERE c.id = citizen;
    PERFORM public.emit_game_notification(e.target_citizen_id, 'social', 'You received a gift',
      coalesce(actor_name, 'A citizen') || ' gave you $50 on iMap.', 'profile', citizen,
      'imap-social-gift:' || e.id::text, citizen, jsonb_build_object('source', 'imap_social_encounter', 'amount', 50));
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
    'discussion_id', CASE WHEN e.category = 'moneytree' THEN e.presentation ->> 'discussion_id' END)
    || CASE WHEN gift_id IS NOT NULL THEN jsonb_build_object('gift', jsonb_build_object('id', gift_id, 'amount', 50,
         'balance_after', giver_balance)) ELSE '{}'::jsonb END;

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
$function$
;

-- Social encounter content (one approved definition). Served only when the social category is enabled
-- and a real, active, non-self citizen is nearby (existing selector).
DO $$
DECLARE d uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.imap_encounter_definitions WHERE key = 'social.street.crossing-paths') THEN
    INSERT INTO public.imap_encounter_definitions (key, category, content_status, enabled, selection_weight, published_version, eligibility)
    VALUES ('social.street.crossing-paths', 'social', 'approved', true, 1, NULL, '{}'::jsonb) RETURNING id INTO d;
    INSERT INTO public.imap_encounter_versions (definition_id, version, kind, title, body)
    VALUES (d, 1, 'choice', 'Crossing Paths', 'Another citizen is walking the same street as you.');
    INSERT INTO public.imap_encounter_choices (definition_id, version, choice_key, sort_order, label, is_correct, result_text, outcome) VALUES
      (d, 1, 'greet', 1, 'Say hello', NULL, 'You exchange a friendly greeting.', '{}'::jsonb),
      (d, 1, 'gift', 2, 'GIVE A GIFT — $50', NULL, 'You showed another citizen an act of generosity. $50 was sent to them.', '{}'::jsonb),
      (d, 1, 'scam', 3, '🔒 SCAM A CITIZEN — $100', NULL, 'Locked. Requires the Criminal Handbook.', '{}'::jsonb);
    UPDATE public.imap_encounter_definitions SET published_version = 1 WHERE id = d;
  END IF;
END $$;
NOTIFY pgrst, 'reload schema';
