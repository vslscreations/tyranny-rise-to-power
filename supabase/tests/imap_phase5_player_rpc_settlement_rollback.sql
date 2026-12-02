-- Rollback-only verification of natural gameplay through authenticated public RPCs.
-- Run only against project lbudrtbplhztjsazbito with Phase 5 activation enabled.
BEGIN;

DO $phase5_rpc_test_setup$
DECLARE
  v_bundle jsonb;
BEGIN
  IF (SELECT payouts_enabled FROM public.imap_reward_settings WHERE singleton) IS DISTINCT FROM true
     OR (SELECT count(*) FROM public.imap_encounter_categories
          WHERE key IN ('financial','crime') AND enabled)<>2
     OR EXISTS (SELECT 1 FROM public.imap_encounter_categories WHERE key='social' AND enabled)
     OR (SELECT allow_fixture_content FROM public.imap_encounter_settings WHERE singleton) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'TEST must have payouts, Financial and Crime enabled; Social and fixture selection must remain disabled.';
  END IF;

  SELECT jsonb_build_object(
    'players', (
      SELECT jsonb_agg(jsonb_build_object(
        'citizen_id', c.id,
        'auth_user_id', c.auth_user_id,
        'balance_before', cp.balance,
        'xp_before', coalesce(x.total_xp,0),
        'level_rewards_before', (SELECT count(*) FROM public.citizen_level_rewards lr WHERE lr.citizen_id=c.id),
        'ledger_net_before', (SELECT coalesce(sum(l.cash-l.debit),0) FROM public.imap_reward_ledger l WHERE l.citizen_id=c.id),
        'ledger_xp_before', (SELECT coalesce(sum(l.xp),0) FROM public.imap_reward_ledger l WHERE l.citizen_id=c.id),
        'moneytree_amount_before', (SELECT coalesce(sum(rl.amount),0) FROM public.moneytree_reward_ledger rl WHERE rl.citizen_id=c.id),
        'moneytree_eligible', c.moneytree_eligible
      ) ORDER BY c.moneytree_priority,c.id)
      FROM (
        SELECT c.id,c.auth_user_id,
          EXISTS (
            SELECT 1 FROM public.moneytree_discussions d
            WHERE d.discussion_type='question' AND d.is_active
              AND public.imap_moneytree_question_eligible_for_citizen(c.id,d.id)
          ) AS moneytree_eligible,
          CASE WHEN EXISTS (
            SELECT 1 FROM public.moneytree_discussions d
            WHERE d.discussion_type='question' AND d.is_active
              AND public.imap_moneytree_question_eligible_for_citizen(c.id,d.id)
          ) THEN 0 ELSE 1 END AS moneytree_priority
        FROM public.citizens c
        JOIN public.citizen_private p ON p.citizen_id=c.id
        WHERE c.auth_user_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.imap_encounters e WHERE e.citizen_id=c.id AND e.status='open')
          AND NOT EXISTS (SELECT 1 FROM public.imap_walk_blocks b WHERE b.citizen_id=c.id AND b.resolved_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM public.imap_walk_state s WHERE s.citizen_id=c.id
            AND s.walk_day=public.imap_walk_today() AND s.steps_today>=80)
        ORDER BY moneytree_priority,c.id LIMIT 6
      ) c
      JOIN public.citizen_private cp ON cp.citizen_id=c.id
      LEFT JOIN public.citizen_xp x ON x.citizen_id=c.id
    ),
    'moderator_auth_user_id', (
      SELECT c.auth_user_id::text FROM public.moneytree_moderators m
      JOIN public.citizens c ON c.id=m.citizen_id
      ORDER BY c.id LIMIT 1
    ),
    'historical_simulated', (
      SELECT jsonb_build_object('encounter_id',e.id,'status',e.status,'settlement',e.settlement,
        'outcome',e.outcome,'resolve_request_id',e.resolve_request_id,'resolved_at',e.resolved_at,
        'ledger_count',(SELECT count(*) FROM public.imap_reward_ledger l WHERE l.encounter_id=e.id))
      FROM public.imap_encounters e JOIN public.citizens c ON c.id=e.citizen_id
      WHERE e.settlement='simulated_never_payable' AND e.status='resolved'
      ORDER BY e.id LIMIT 1
    )
  ) INTO v_bundle;

  IF jsonb_typeof(v_bundle->'players') IS DISTINCT FROM 'array'
     OR v_bundle->>'moderator_auth_user_id' IS NULL
      OR jsonb_typeof(v_bundle->'historical_simulated') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Idle authenticated TEST citizens, a MoneyTree moderator, and a historical simulated encounter are required.';
  END IF;
  IF jsonb_array_length(v_bundle->'players')<2 THEN
    RAISE EXCEPTION 'At least two idle authenticated TEST citizens are required.';
  END IF;
  IF (v_bundle->'players'->0->>'moneytree_eligible')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'No idle authenticated TEST citizen is currently eligible for the naturally assigned MoneyTree question.';
  END IF;
  PERFORM set_config('phase5.rpc_test_bundle',v_bundle::text,true);
END;
$phase5_rpc_test_setup$;

SET LOCAL ROLE authenticated;
DO $phase5_authenticated_rpc_test$
DECLARE
  v_bundle jsonb := current_setting('phase5.rpc_test_bundle')::jsonb;
  v_player jsonb;
  v_user_id uuid;
  v_moderator_id uuid := (v_bundle->>'moderator_auth_user_id')::uuid;
  v_state jsonb;
  v_step_result jsonb;
  v_encounter jsonb;
  v_resolution jsonb;
  v_replay jsonb;
  v_latest jsonb;
  v_quote jsonb;
  v_submission jsonb;
  v_moderation jsonb;
  v_events jsonb := '[]'::jsonb;
  v_test_result jsonb;
  v_category text;
  v_choice_key text;
  v_encounter_id uuid;
  v_request_id uuid;
  v_contribution_id uuid;
  v_content text;
  v_choice_count integer;
  v_choice_index integer;
  v_steps integer;
  v_trivia_correct integer := 0;
  v_moral integer := 0;
  v_rare integer := 0;
  v_financial_settled integer := 0;
  v_financial_declined integer := 0;
  v_crime integer := 0;
  v_moneytree integer := 0;
  v_historical jsonb;
  v_history_result jsonb;
BEGIN
  FOR v_player IN SELECT value FROM jsonb_array_elements(v_bundle->'players') LOOP
    v_user_id := (v_player->>'auth_user_id')::uuid;
    PERFORM set_config('request.jwt.claim.sub',v_user_id::text,true);
    v_state := public.imap_get_walk_state();
    IF coalesce((v_state->>'can_step')::boolean,false) THEN
      FOR v_steps IN 1..80 LOOP
        IF NOT coalesce((v_state->>'can_step')::boolean,false) THEN EXIT; END IF;
        v_step_result := public.imap_take_step(gen_random_uuid(),(v_state->>'version')::bigint,(v_state->>'walk_day')::date);
        IF v_step_result->>'result'='daily_limit' THEN EXIT; END IF;
        IF v_step_result->>'result'<>'moved' THEN
          RAISE EXCEPTION 'Authenticated walk step failed with result %.',v_step_result->>'result';
        END IF;
        v_state := v_step_result->'state';
        IF jsonb_typeof(v_step_result->'encounter') IS DISTINCT FROM 'object' THEN CONTINUE; END IF;

        v_encounter := v_step_result->'encounter';
        v_encounter_id := (v_encounter->>'id')::uuid;
        v_category := v_encounter->>'category';
        v_choice_key := NULL;
        IF v_category NOT IN ('trivia','moral','rare','financial','crime','moneytree') THEN
          RAISE EXCEPTION 'Natural gameplay returned unexpected enabled category %.',v_category;
        END IF;
        IF jsonb_typeof(v_encounter->'outcome') IS DISTINCT FROM 'null'
           OR v_encounter ? 'correct_choice_key'
           OR v_encounter ? 'settlement_terms' THEN
          RAISE EXCEPTION 'Open player-facing encounter exposed hidden outcome data.';
        END IF;
        IF jsonb_typeof(v_encounter->'choices')='array' THEN
          IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_encounter->'choices') choice
                      WHERE choice ? 'is_correct' OR choice ? 'result_text' OR choice ? 'outcome') THEN
            RAISE EXCEPTION 'Open player-facing choice exposed hidden outcome data.';
          END IF;
        END IF;
        v_latest := public.imap_get_encounter();
        IF v_latest->'open'->>'id' IS DISTINCT FROM v_encounter->>'id' THEN
          RAISE EXCEPTION 'get_encounter did not return the natural open encounter.';
        END IF;

        IF v_category='moneytree' THEN
          IF v_moneytree>0 THEN EXIT; END IF;
          v_content := 'People in this neighborhood can evaluate a proposal by comparing local needs, expected costs, practical alternatives, and likely effects. Publish the evidence, invite diverse feedback, and review measurable results after a clear trial period. Test reference ' || v_encounter_id::text || '.';
          v_request_id := gen_random_uuid();
          v_submission := public.submit_imap_moneytree_encounter_contribution(v_encounter_id,v_content,v_request_id);
          IF v_submission->>'result'<>'resolved'
             OR v_submission->'contribution'->>'moderation_state'<>'pending'
             OR (v_submission->'encounter'->'outcome'->>'payable')::boolean IS DISTINCT FROM true
             OR (v_submission->'encounter'->'outcome'->>'simulated')::boolean IS DISTINCT FROM false THEN
            RAISE EXCEPTION 'Authenticated MoneyTree contribution did not resolve as payable and pending moderation.';
          END IF;
          v_contribution_id := (v_submission->'contribution'->>'id')::uuid;
          PERFORM set_config('request.jwt.claim.sub',v_moderator_id::text,true);
          SELECT to_jsonb(m) INTO v_moderation
            FROM public.moderate_moneytree_contribution(v_contribution_id,'approved','Rollback-only authenticated player RPC settlement verification') m;
          IF v_moderation->>'moderation_state'<>'approved' OR v_moderation->>'result'<>'moderated' THEN
            RAISE EXCEPTION 'Authenticated moderator RPC did not approve the TEST contribution.';
          END IF;
          PERFORM set_config('request.jwt.claim.sub',v_user_id::text,true);
          v_latest := public.imap_get_encounter();
          IF jsonb_typeof(v_latest->'open') IS DISTINCT FROM 'null' THEN
            RAISE EXCEPTION 'MoneyTree refresh still reports an open encounter after the contribution RPC committed.';
          END IF;
          v_events := v_events || jsonb_build_array(jsonb_build_object(
            'citizen_id',v_player->>'citizen_id','category','moneytree','encounter_id',v_encounter_id,
            'contribution_id',v_contribution_id,'moderated',true));
          v_moneytree := v_moneytree+1;
          v_state := v_submission->'state';
          CONTINUE;
        END IF;

        IF v_category='financial' THEN
          v_quote := public.imap_get_investment_quote(v_encounter_id);
          IF v_quote->>'result'<>'ok' OR (v_quote->>'payable')::boolean IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'Financial quote RPC did not recognize the newly assigned payable encounter.';
          END IF;
        END IF;
        IF v_choice_key IS NULL THEN
          v_choice_count := jsonb_array_length(v_encounter->'choices');
          IF v_choice_count<1 THEN RAISE EXCEPTION 'No visible public choice exists for the natural encounter.'; END IF;
          v_choice_index := floor(random()*v_choice_count)::integer;
          v_choice_key := v_encounter->'choices'->v_choice_index->>'key';
        END IF;
        IF v_choice_key IS NULL THEN
          RAISE EXCEPTION 'No valid public resolver choice exists for the natural encounter.';
        END IF;
        v_request_id := gen_random_uuid();
        v_resolution := public.imap_resolve_encounter(v_encounter_id,v_request_id,v_choice_key);
        IF v_resolution->>'result'<>'resolved'
           OR (v_resolution->'encounter'->'outcome'->>'payable')::boolean IS DISTINCT FROM true
           OR (v_resolution->'encounter'->'outcome'->>'simulated')::boolean IS DISTINCT FROM false
           OR jsonb_typeof(v_resolution->'encounter'->'outcome'->'reward') IS DISTINCT FROM 'object' THEN
          RAISE EXCEPTION 'Authenticated resolution did not return the atomic payable settlement for category %.',v_category;
        END IF;
        v_replay := public.imap_resolve_encounter(v_encounter_id,v_request_id,v_choice_key);
        IF v_replay->>'result'<>'replayed'
           OR v_replay->'encounter'->'outcome' IS DISTINCT FROM v_resolution->'encounter'->'outcome' THEN
          RAISE EXCEPTION 'Authenticated resolution retry did not replay the committed outcome.';
        END IF;
        v_latest := public.imap_get_encounter();
        IF jsonb_typeof(v_latest->'open') IS DISTINCT FROM 'null' THEN
          RAISE EXCEPTION 'Encounter refresh still reports an open encounter after resolution committed.';
        END IF;

        v_events := v_events || jsonb_build_array(jsonb_build_object(
          'citizen_id',v_player->>'citizen_id','category',v_category,'encounter_id',v_encounter_id,
          'correct',v_resolution->'encounter'->'outcome'->>'correct',
          'reward',v_resolution->'encounter'->'outcome'->'reward'));
        CASE v_category
          WHEN 'trivia' THEN
            IF (v_resolution->'encounter'->'outcome'->>'correct')::boolean
               AND v_resolution->'encounter'->'outcome'->'reward'->>'status'='paid' THEN v_trivia_correct:=v_trivia_correct+1; END IF;
          WHEN 'moral' THEN v_moral:=v_moral+1;
          WHEN 'rare' THEN v_rare:=v_rare+1;
          WHEN 'financial' THEN
            IF v_resolution->'encounter'->'outcome'->'reward'->>'effect'='investment'
               AND v_resolution->'encounter'->'outcome'->'reward'->>'status'='settled' THEN
              v_financial_settled:=v_financial_settled+1;
            ELSIF v_resolution->'encounter'->'outcome'->'reward'->>'status'='declined' THEN
              v_financial_declined:=v_financial_declined+1;
            END IF;
          WHEN 'crime' THEN v_crime:=v_crime+1;
        END CASE;
        v_state := v_resolution->'state';
      END LOOP;
    END IF;

    EXIT WHEN v_trivia_correct>0 AND v_moral>0 AND v_rare>0
      AND v_financial_settled>0 AND v_financial_declined>0 AND v_crime>0 AND v_moneytree>0;
  END LOOP;

  v_test_result := jsonb_build_object(
    'coverage_complete',v_trivia_correct>0 AND v_moral>0 AND v_rare>0 AND v_financial_settled>0
      AND v_financial_declined>0 AND v_crime>0 AND v_moneytree>0,
    'trivia_correct_paid',v_trivia_correct,'moral_settlements',v_moral,'rare_settlements',v_rare,
    'financial_investments',v_financial_settled,'financial_declines',v_financial_declined,
    'crime_settlements',v_crime,'moneytree_moderated',v_moneytree,
    'historical_simulated','already_resolved_nonpayable','events',v_events);
  PERFORM set_config('phase5.rpc_test_result',v_test_result::text,true);
END;
$phase5_authenticated_rpc_test$;
RESET ROLE;

DO $phase5_moneytree_eligibility_setup$
DECLARE
  v_bundle jsonb := current_setting('phase5.rpc_test_bundle')::jsonb;
  v_citizen_id uuid := (v_bundle->'players'->0->>'citizen_id')::uuid;
  v_question_last uuid := gen_random_uuid();
  v_question_alternative uuid := gen_random_uuid();
  v_open_chat uuid := gen_random_uuid();
BEGIN
  UPDATE public.moneytree_contributions
     SET created_at=clock_timestamp()-interval '3 minutes'
   WHERE citizen_id=v_citizen_id;
  UPDATE public.moneytree_discussions SET is_active=false WHERE discussion_type='question' AND is_active;
  INSERT INTO public.moneytree_discussions(id,discussion_type,title,prompt,created_by_citizen_id,is_active)
  VALUES
    (v_question_alternative,'question','Rollback eligibility alternative '||v_question_alternative,
      'Temporary question used to verify citizen-specific question eligibility.',v_citizen_id,true),
    (v_question_last,'question','Rollback last-contributor question '||v_question_last,
      'Temporary question used to verify the last-contributor restriction.',v_citizen_id,true),
    (v_open_chat,'open_chat','Rollback eligibility chat '||v_open_chat,
      'Temporary open chat used to verify the shared contribution cooldown.',v_citizen_id,true);
  UPDATE public.moneytree_discussions
      SET created_at=transaction_timestamp()-interval '1 second'
   WHERE id=v_question_alternative;
  PERFORM set_config('phase5.moneytree_eligibility_ids',jsonb_build_object(
    'citizen_id',v_citizen_id,'auth_user_id',(v_bundle->'players'->0->>'auth_user_id')::uuid,
    'question_last',v_question_last,'question_alternative',v_question_alternative,
    'open_chat',v_open_chat)::text,true);
END;
$phase5_moneytree_eligibility_setup$;

SET LOCAL ROLE authenticated;
DO $phase5_moneytree_eligibility_cooldown$
DECLARE
  v_ids jsonb := current_setting('phase5.moneytree_eligibility_ids')::jsonb;
  v_contribution_id uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.sub',v_ids->>'auth_user_id',true);
  SELECT id INTO v_contribution_id
    FROM public.submit_moneytree_contribution(
      (v_ids->>'open_chat')::uuid,'open_discussion',NULL,
      'This rollback-only open chat contribution discusses shared needs, clear responsibilities, transparent evidence, fair participation, practical alternatives, public feedback, measurable outcomes, and regular review.',
      gen_random_uuid());
  IF v_contribution_id IS NULL THEN RAISE EXCEPTION 'Authenticated open-chat contribution was not accepted.'; END IF;
  PERFORM set_config('phase5.moneytree_eligibility_ids',(v_ids||jsonb_build_object('chat_contribution',v_contribution_id))::text,true);
END;
$phase5_moneytree_eligibility_cooldown$;
RESET ROLE;

DO $phase5_moneytree_cooldown_assertion$
DECLARE
  v_ids jsonb := current_setting('phase5.moneytree_eligibility_ids')::jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM public.imap_moneytree_pending_question_for_citizen((v_ids->>'citizen_id')::uuid)) THEN
    RAISE EXCEPTION 'A recent open-chat contribution did not suppress MoneyTree question assignment.';
  END IF;
  RAISE NOTICE 'PASS: a recent authenticated open-chat contribution makes the MoneyTree assignment selector return no question.';
  UPDATE public.moneytree_contributions
     SET created_at=clock_timestamp()-interval '3 minutes'
   WHERE id=(v_ids->>'chat_contribution')::uuid;
END;
$phase5_moneytree_cooldown_assertion$;

SET LOCAL ROLE authenticated;
DO $phase5_moneytree_last_contributor$
DECLARE
  v_ids jsonb := current_setting('phase5.moneytree_eligibility_ids')::jsonb;
  v_contribution_id uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.sub',v_ids->>'auth_user_id',true);
  SELECT id INTO v_contribution_id
    FROM public.submit_moneytree_contribution(
      (v_ids->>'question_last')::uuid,'question_answer',NULL,
      'This rollback-only answer compares public needs, transparent evidence, shared responsibility, equal participation, practical alternatives, community feedback, measurable outcomes, and clear review procedures for every resident across future planning cycles.',
      gen_random_uuid());
  IF v_contribution_id IS NULL THEN RAISE EXCEPTION 'Authenticated question contribution was not accepted after cooldown expired.'; END IF;
  PERFORM set_config('phase5.moneytree_eligibility_ids',(v_ids||jsonb_build_object('question_contribution',v_contribution_id))::text,true);
END;
$phase5_moneytree_last_contributor$;
RESET ROLE;

DO $phase5_moneytree_alternative_assertion$
DECLARE
  v_ids jsonb := current_setting('phase5.moneytree_eligibility_ids')::jsonb;
  v_selected uuid;
BEGIN
  UPDATE public.moneytree_contributions
     SET created_at=clock_timestamp()-interval '3 minutes'
   WHERE id=(v_ids->>'question_contribution')::uuid;
  IF public.imap_moneytree_question_eligible_for_citizen(
       (v_ids->>'citizen_id')::uuid,(v_ids->>'question_last')::uuid) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Last-contributor eligibility did not reject the previously answered question.';
  END IF;
  IF public.imap_moneytree_question_eligible_for_citizen(
       (v_ids->>'citizen_id')::uuid,(v_ids->>'question_alternative')::uuid) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Eligible alternative question was not recognized.';
  END IF;
  SELECT id INTO v_selected
    FROM public.imap_moneytree_pending_question_for_citizen((v_ids->>'citizen_id')::uuid);
  IF v_selected IS DISTINCT FROM (v_ids->>'question_alternative')::uuid THEN
    RAISE EXCEPTION 'Selector did not skip the last-contributed question for its eligible alternative.';
  END IF;
  RAISE NOTICE 'PASS: last contributor is skipped and an eligible alternative is selected.';
END;
$phase5_moneytree_alternative_assertion$;

DO $phase5_economic_assertions$
DECLARE
  v_bundle jsonb := current_setting('phase5.rpc_test_bundle')::jsonb;
  v_events jsonb := current_setting('phase5.rpc_test_result')::jsonb->'events';
  v_historical jsonb := v_bundle->'historical_simulated';
  v_player jsonb;
  v_event jsonb;
  v_balance numeric;
  v_xp bigint;
  v_levels bigint;
  v_expected_net numeric;
  v_expected_xp bigint;
  v_current_ledger_net numeric;
  v_current_ledger_xp bigint;
  v_moneytree_amount numeric;
  v_moneytree_count integer;
  v_level_delta bigint;
BEGIN
  FOR v_player IN SELECT value FROM jsonb_array_elements(v_bundle->'players') LOOP
    SELECT balance INTO v_balance FROM public.citizen_private WHERE citizen_id=(v_player->>'citizen_id')::uuid;
    SELECT coalesce((SELECT total_xp FROM public.citizen_xp WHERE citizen_id=(v_player->>'citizen_id')::uuid),0) INTO v_xp;
    SELECT count(*) INTO v_levels FROM public.citizen_level_rewards WHERE citizen_id=(v_player->>'citizen_id')::uuid;
    SELECT count(*) FILTER (WHERE event->>'category'='moneytree')
      INTO v_moneytree_count
      FROM jsonb_array_elements(v_events) AS x(event)
     WHERE event->>'citizen_id'=v_player->>'citizen_id';
    SELECT coalesce(sum(l.cash-l.debit),0),coalesce(sum(l.xp),0)
      INTO v_current_ledger_net,v_current_ledger_xp
      FROM public.imap_reward_ledger l WHERE l.citizen_id=(v_player->>'citizen_id')::uuid;
    SELECT coalesce(sum(rl.amount),0) INTO v_moneytree_amount
      FROM public.moneytree_reward_ledger rl WHERE rl.citizen_id=(v_player->>'citizen_id')::uuid;
    v_expected_net:=v_current_ledger_net-(v_player->>'ledger_net_before')::numeric
      +v_moneytree_amount-(v_player->>'moneytree_amount_before')::numeric;
    v_expected_xp:=v_current_ledger_xp-(v_player->>'ledger_xp_before')::bigint+5*v_moneytree_count;
    v_level_delta:=v_levels-(v_player->>'level_rewards_before')::bigint;
    IF v_moneytree_amount-(v_player->>'moneytree_amount_before')::numeric<>10*v_moneytree_count THEN
      RAISE EXCEPTION 'MoneyTree canonical reward-ledger delta disagrees with approved public contributions.';
    END IF;
    IF v_balance-(v_player->>'balance_before')::numeric<>v_expected_net+(100*v_level_delta)
       OR v_xp-(v_player->>'xp_before')::bigint<>v_expected_xp THEN
      RAISE EXCEPTION 'Wallet/XP reconciliation mismatch: balance delta %, expected %, XP delta %, expected %, level delta %.',
        v_balance-(v_player->>'balance_before')::numeric,v_expected_net+(100*v_level_delta),
        v_xp-(v_player->>'xp_before')::bigint,v_expected_xp,v_level_delta;
    END IF;
  END LOOP;

  FOR v_event IN SELECT value FROM jsonb_array_elements(v_events) WHERE value->>'category'='moneytree' LOOP
    IF (SELECT count(*) FROM public.moneytree_reward_ledger WHERE contribution_key=v_event->>'contribution_id')<>1
       OR (SELECT amount FROM public.moneytree_reward_ledger WHERE contribution_key=v_event->>'contribution_id')<>10
       OR EXISTS (SELECT 1 FROM public.imap_reward_ledger WHERE encounter_id=(v_event->>'encounter_id')::uuid) THEN
      RAISE EXCEPTION 'MoneyTree moderation did not produce exactly one canonical $10 reward without an iMap reward-ledger entry.';
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_events) AS x(event)
    LEFT JOIN public.imap_reward_ledger l ON l.encounter_id=(event->>'encounter_id')::uuid
    WHERE event->>'category'<>'moneytree'
      AND (l.id IS NULL
        OR l.status IS DISTINCT FROM event->'reward'->>'status'
        OR l.cash-l.debit IS DISTINCT FROM (event->'reward'->>'net')::numeric
        OR l.xp IS DISTINCT FROM (event->'reward'->>'xp')::bigint)
  ) THEN
    RAISE EXCEPTION 'A public encounter outcome disagrees with its reward-ledger settlement.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.imap_encounters e
    WHERE e.id=(v_historical->>'encounter_id')::uuid
      AND e.status=v_historical->>'status'
      AND e.settlement=v_historical->>'settlement'
      AND e.outcome IS NOT DISTINCT FROM v_historical->'outcome'
      AND e.resolve_request_id IS NOT DISTINCT FROM nullif(v_historical->>'resolve_request_id','')::uuid
      AND e.resolved_at IS NOT DISTINCT FROM nullif(v_historical->>'resolved_at','')::timestamptz
      AND e.settlement='simulated_never_payable'
      AND e.outcome->>'simulated'='true'
      AND e.outcome->>'payable'='false'
      AND (SELECT count(*) FROM public.imap_reward_ledger l WHERE l.encounter_id=e.id)=
          (v_historical->>'ledger_count')::bigint
      AND (v_historical->>'ledger_count')::bigint=0
  ) THEN
    RAISE EXCEPTION 'Historical simulated encounter changed or became payable during the RPC test.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.imap_reward_ledger l
              WHERE l.encounter_id IN (SELECT (value->>'encounter_id')::uuid FROM jsonb_array_elements(v_events)
                                       WHERE value->>'category'<>'moneytree')
              GROUP BY l.encounter_id HAVING count(*)<>1) THEN
    RAISE EXCEPTION 'An encounter RPC produced a duplicate or missing settlement-ledger record.';
  END IF;
END;
$phase5_economic_assertions$;

SELECT CASE WHEN (current_setting('phase5.rpc_test_result')::jsonb->>'coverage_complete')::boolean
            THEN 'PASS' ELSE 'PARTIAL_PATHS_ACCOUNTED' END AS outcome,
       current_setting('phase5.rpc_test_result')::jsonb-'events' AS authenticated_rpc_coverage,
       jsonb_build_object('recent_open_chat_no_assignment',true,
         'last_contributor_question_skipped',true,'eligible_alternative_selected',true) AS moneytree_eligibility_checks,
       'All natural gameplay, ledger, wallet, XP, and audit effects are rolled back below.' AS rollback_note;
ROLLBACK;