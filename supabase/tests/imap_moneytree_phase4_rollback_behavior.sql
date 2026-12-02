-- Rollback-only Phase 4 TEST database behavior check.
-- Run only against project lbudrtbplhztjsazbito after confirming the dashboard/ref.
-- Uses the two existing imap-walk-test-* citizens; does not create accounts or persist rows.
-- Avoids imap_take_step() success paths so PostgreSQL identity sequences are not advanced.
-- Every row/config change is inside the transaction rolled back at the end.
BEGIN;
DO $phase4_test$
DECLARE
  v_auth_a uuid;
  v_auth_b uuid;
  v_citizen_a uuid;
  v_citizen_b uuid;
  v_walk_a public.imap_walk_state;
  v_walk_b public.imap_walk_state;
  v_walk_json jsonb;
  v_initial_balance_a numeric;
  v_initial_balance_b numeric;
  v_initial_xp_a bigint;
  v_initial_xp_b bigint;
  v_primary jsonb;
  v_replacement jsonb;
  v_ordinary_id uuid := gen_random_uuid();
  v_encounter_a uuid := gen_random_uuid();
  v_encounter_b uuid := gen_random_uuid();
  v_primary_id uuid;
  v_replacement_id uuid;
  v_contribution_a uuid;
  v_contribution_b uuid;
  v_normal_contribution uuid;
  v_bad_request uuid := gen_random_uuid();
  v_request_a uuid := gen_random_uuid();
  v_request_b uuid := gen_random_uuid();
  v_normal_request uuid := gen_random_uuid();
  v_step_result jsonb;
  v_result jsonb;
  v_moderation record;
  v_question_id uuid;
  v_step_a smallint;
  v_step_b smallint;
  v_before_count integer;
  v_sqlstate text;
  v_content_a text := 'Phase4 alpha response supports accountable public institutions through transparent decisions, equal rights, responsible participation, thoughtful review, fair access, community trust, consistent standards, and open communication. Citizens need meaningful opportunities to contribute, raise concerns, understand outcomes, and improve shared services over time.';
  v_content_b text := 'Phase4 beta response supports accountable public institutions through transparent decisions, equal rights, responsible participation, thoughtful review, fair access, community trust, consistent standards, and open communication. Citizens need meaningful opportunities to contribute, raise concerns, understand outcomes, and improve shared services over time.';
  v_normal_content text := 'Phase4 ordinary response supports accountable public institutions through transparent decisions, equal rights, responsible participation, thoughtful review, fair access, community trust, consistent standards, and open communication. Citizens need meaningful opportunities to contribute, raise concerns, understand outcomes, and improve shared services over time.';
BEGIN
  IF current_database() IS NULL THEN RAISE EXCEPTION 'No database connection'; END IF;
  IF EXISTS (SELECT 1 FROM public.imap_encounters WHERE status='open' AND category='moneytree'
              AND citizen_id IN (SELECT id FROM public.citizens WHERE auth_user_id IN
                (SELECT id FROM auth.users WHERE email IN ('imap-walk-test-a@example.test','imap-walk-test-b@example.test')))) THEN
    RAISE EXCEPTION 'A designated test citizen already has an open MoneyTree encounter; stop and inspect before running.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.moneytree_moderators m JOIN public.citizens c ON c.id=m.citizen_id
              WHERE c.auth_user_id IN (SELECT id FROM auth.users WHERE email IN ('imap-walk-test-a@example.test','imap-walk-test-b@example.test'))) THEN
    RAISE EXCEPTION 'A designated walk test citizen is already a moderator; stop and inspect.';
  END IF;

  SELECT u.id,c.id INTO v_auth_a,v_citizen_a
    FROM auth.users u JOIN public.citizens c ON c.auth_user_id=u.id
   WHERE u.email='imap-walk-test-a@example.test';
  SELECT u.id,c.id INTO v_auth_b,v_citizen_b
    FROM auth.users u JOIN public.citizens c ON c.auth_user_id=u.id
   WHERE u.email='imap-walk-test-b@example.test';
  IF v_auth_a IS NULL OR v_auth_b IS NULL THEN RAISE EXCEPTION 'Required designated TEST walking accounts are missing.'; END IF;

  SELECT * INTO v_walk_a FROM public.imap_walk_state WHERE citizen_id=v_citizen_a FOR UPDATE;
  SELECT * INTO v_walk_b FROM public.imap_walk_state WHERE citizen_id=v_citizen_b FOR UPDATE;
  IF v_walk_a.citizen_id IS NULL OR v_walk_b.citizen_id IS NULL THEN RAISE EXCEPTION 'Both designated TEST accounts need existing walk state.'; END IF;
  IF EXISTS (SELECT 1 FROM public.imap_walk_blocks WHERE citizen_id IN(v_citizen_a,v_citizen_b) AND resolved_at IS NULL) THEN
    RAISE EXCEPTION 'A designated TEST account already has an open walk block; stop and inspect.';
  END IF;
  SELECT balance INTO v_initial_balance_a FROM public.citizen_private WHERE citizen_id=v_citizen_a;
  SELECT balance INTO v_initial_balance_b FROM public.citizen_private WHERE citizen_id=v_citizen_b;
  SELECT total_xp INTO v_initial_xp_a FROM public.citizen_xp WHERE citizen_id=v_citizen_a;
  SELECT total_xp INTO v_initial_xp_b FROM public.citizen_xp WHERE citizen_id=v_citizen_b;
  IF (SELECT xp_amount FROM public.xp_activity_rules WHERE activity_key='moneytree_approved') <> 5 THEN
    RAISE EXCEPTION 'MoneyTree XP baseline differs from the approved 5 XP behavior.';
  END IF;

  -- Preserve the existing category weights and all published content; enable only in this rolled-back transaction.
  UPDATE public.imap_encounter_categories SET enabled=true,disabled_reason=NULL,updated_at=now() WHERE key='moneytree';
  -- TEST has no active MoneyTree questions, so seed two transaction-only iMap-exclusive
  -- questions through the trusted RPC and one ordinary question for payment regression.
  v_primary := public.create_imap_moneytree_exclusive_question(
    v_citizen_a,'Phase 4 rollback primary '||gen_random_uuid(),
    'Temporary transaction-only primary prompt for access-isolation verification.',gen_random_uuid());
  v_primary_id := (v_primary->>'discussion_id')::uuid;
  v_replacement := public.create_imap_moneytree_exclusive_question(
    v_citizen_a,'Phase 4 rollback replacement '||gen_random_uuid(),
    'Temporary transaction-only replacement prompt for access-isolation verification.',gen_random_uuid());
  v_replacement_id := (v_replacement->>'discussion_id')::uuid;
  INSERT INTO public.moneytree_discussions(id,discussion_type,title,prompt,created_by_citizen_id,is_active,
      question_category,question_category_priority,sort_order,imap_exclusive)
  VALUES(v_ordinary_id,'question','Phase 4 rollback ordinary question',
      'Temporary transaction-only ordinary question for the existing payment regression.',v_citizen_a,true,'misc',2,9998,false);

  SELECT min(n)::smallint INTO v_step_a FROM generate_series(1,80) n
   WHERE NOT EXISTS (SELECT 1 FROM public.imap_encounters e WHERE e.citizen_id=v_citizen_a AND e.walk_day=public.imap_walk_today() AND e.step_number=n);
  SELECT min(n)::smallint INTO v_step_b FROM generate_series(1,80) n
   WHERE NOT EXISTS (SELECT 1 FROM public.imap_encounters e WHERE e.citizen_id=v_citizen_b AND e.walk_day=public.imap_walk_today() AND e.step_number=n);
  IF v_step_a IS NULL OR v_step_b IS NULL THEN RAISE EXCEPTION 'No free test encounter slot for a designated account.'; END IF;

  INSERT INTO public.imap_encounters(id,citizen_id,definition_id,version,category,content_status,walk_day,step_number,presentation,rolls)
  VALUES(v_encounter_a,v_citizen_a,'6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4',1,'moneytree','approved',public.imap_walk_today(),v_step_a,
    jsonb_build_object('category','moneytree','kind','moneytree','title','MoneyTree question','body',(SELECT prompt FROM public.moneytree_discussions WHERE id=v_primary_id),
      'discussion_id',v_primary_id,'discussion_title',(SELECT title FROM public.moneytree_discussions WHERE id=v_primary_id),
      'choices',jsonb_build_array(jsonb_build_object('key','challenge','label','Submit a response'))), '{}'::jsonb);
  INSERT INTO public.imap_walk_blocks(citizen_id,kind,reference_id) VALUES(v_citizen_a,'encounter',v_encounter_a);

  PERFORM set_config('request.jwt.claim.sub',v_auth_a::text,true);
  v_walk_json := public.imap_walk_state_json(v_citizen_a);
  v_step_result := public.imap_take_step(gen_random_uuid(),(v_walk_json->>'version')::bigint,(v_walk_json->>'walk_day')::date);
  IF v_step_result->>'result' <> 'blocked' THEN RAISE EXCEPTION 'Open MoneyTree encounter did not block walking: %',v_step_result->>'result'; END IF;
  RAISE NOTICE 'PASS: walking remains blocked while the encounter is open.';

  v_result := public.imap_resolve_encounter(v_encounter_a,gen_random_uuid(),'challenge');
  IF v_result->>'result' <> 'invalid_choice' THEN RAISE EXCEPTION 'Generic resolver bypass was not rejected: %',v_result->>'result'; END IF;
  RAISE NOTICE 'PASS: generic resolver cannot complete a MoneyTree encounter.';

  SELECT count(*) INTO v_before_count FROM public.moneytree_contributions WHERE citizen_id=v_citizen_a AND imap_encounter_id=v_encounter_a;
  BEGIN
    PERFORM public.submit_moneytree_contribution(v_primary_id,'question_answer',NULL,v_content_a,gen_random_uuid());
    RAISE EXCEPTION 'Direct canonical submission unexpectedly accepted an exclusive question.' USING ERRCODE='P0001';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_sqlstate=RETURNED_SQLSTATE;
    IF v_sqlstate <> '42501' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.moneytree_contributions WHERE citizen_id=v_citizen_a AND imap_encounter_id=v_encounter_a) <> v_before_count THEN
    RAISE EXCEPTION 'Direct exclusive submission inserted a contribution.';
  END IF;
  RAISE NOTICE 'PASS: direct canonical submission to an exclusive question is denied.';

  PERFORM set_config('request.jwt.claim.sub',v_auth_b::text,true);
  v_result := public.submit_imap_moneytree_encounter_contribution(v_encounter_a,v_content_b,gen_random_uuid());
  IF v_result->>'result' <> 'not_found' THEN RAISE EXCEPTION 'Cross-citizen encounter access was not isolated: %',v_result->>'result'; END IF;
  RAISE NOTICE 'PASS: another citizen cannot submit to or observe the assigned encounter.';

  PERFORM set_config('request.jwt.claim.sub',v_auth_a::text,true);
  UPDATE public.moneytree_discussions SET is_active=false WHERE id=v_primary_id;
  v_result := public.imap_replace_unavailable_moneytree_question(v_encounter_a,gen_random_uuid(),'Phase 4 TEST SQL check','Rollback-only unavailable question replacement test.');
  IF v_result->>'result' <> 'replaced' OR (v_result#>>'{encounter,discussion_id}')::uuid <> v_replacement_id
     OR coalesce((v_result#>>'{encounter,imap_exclusive}')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Unavailable question was not replaced by the exclusive test question: %',v_result->>'result';
  END IF;
  RAISE NOTICE 'PASS: unavailable question replacement preserves the encounter and marks the replacement exclusive.';

  BEGIN
    PERFORM public.submit_imap_moneytree_encounter_contribution(v_encounter_a,'too short',v_bad_request);
    RAISE EXCEPTION 'Short response unexpectedly passed canonical validation.' USING ERRCODE='P0001';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_sqlstate=RETURNED_SQLSTATE;
    IF v_sqlstate <> '23514' THEN RAISE; END IF;
  END;
  IF (SELECT status FROM public.imap_encounters WHERE id=v_encounter_a) <> 'open'
     OR (SELECT resolved_at FROM public.imap_walk_blocks WHERE reference_id=v_encounter_a) IS NOT NULL
     OR coalesce((public.imap_walk_state_json(v_citizen_a)->>'can_step')::boolean,true) IS NOT FALSE
     OR EXISTS (SELECT 1 FROM public.moneytree_contributions WHERE citizen_id=v_citizen_a AND submission_request_id=v_bad_request) THEN
    RAISE EXCEPTION 'Invalid submission changed the encounter, walk block, or contribution state.';
  END IF;
  RAISE NOTICE 'PASS: canonical validation rejection leaves the encounter open and walking blocked.';

  SELECT count(*) INTO v_before_count FROM public.moneytree_contributions WHERE imap_encounter_id=v_encounter_a;
  v_result := public.submit_imap_moneytree_encounter_contribution(v_encounter_a,v_content_a,v_request_a);
  IF v_result->>'result' <> 'resolved' THEN RAISE EXCEPTION 'Valid submission failed: %',v_result->>'result'; END IF;
  v_contribution_a := (v_result#>>'{contribution,id}')::uuid;
  IF (SELECT imap_encounter_id FROM public.moneytree_contributions WHERE id=v_contribution_a) <> v_encounter_a
     OR (SELECT count(*) FROM public.moneytree_contributions WHERE imap_encounter_id=v_encounter_a) <> v_before_count+1
     OR (SELECT status FROM public.imap_encounters WHERE id=v_encounter_a) <> 'resolved'
     OR (SELECT resolved_at FROM public.imap_walk_blocks WHERE reference_id=v_encounter_a) IS NULL
     OR (public.imap_walk_state_json(v_citizen_a)->>'can_step')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Successful submission did not bind, resolve and unlock atomically.';
  END IF;
  IF v_result#>>'{encounter,outcome,simulated_money}' <> '0' OR v_result#>>'{encounter,outcome,simulated_xp}' <> '0'
     OR v_result#>>'{encounter,outcome,payable}' <> 'false' THEN RAISE EXCEPTION 'Unexpected payable encounter outcome.'; END IF;
  RAISE NOTICE 'PASS: canonical validation, exact encounter binding, resolution and immediate unlock commit atomically with zero simulated rewards.';

  v_result := public.submit_imap_moneytree_encounter_contribution(v_encounter_a,v_content_a,v_request_a);
  IF v_result->>'result' <> 'replayed' OR (v_result#>>'{contribution,id}')::uuid <> v_contribution_a THEN RAISE EXCEPTION 'Idempotent replay failed.'; END IF;
  IF (SELECT count(*) FROM public.moneytree_contributions WHERE imap_encounter_id=v_encounter_a) <> v_before_count+1 THEN RAISE EXCEPTION 'Retry created a duplicate contribution.'; END IF;
  RAISE NOTICE 'PASS: retry replays the same contribution and resolution.';

  -- Test simulation approval using citizen B and the same temporary exclusive discussion.
  INSERT INTO public.imap_encounters(id,citizen_id,definition_id,version,category,content_status,walk_day,step_number,presentation,rolls)
  VALUES(v_encounter_b,v_citizen_b,'6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4',1,'moneytree','approved',public.imap_walk_today(),v_step_b,
    jsonb_build_object('category','moneytree','kind','moneytree','title','MoneyTree question','body',(SELECT prompt FROM public.moneytree_discussions WHERE id=v_replacement_id),
      'discussion_id',v_replacement_id,'discussion_title',(SELECT title FROM public.moneytree_discussions WHERE id=v_replacement_id),
      'choices',jsonb_build_array(jsonb_build_object('key','challenge','label','Submit a response'))), '{}'::jsonb);
  INSERT INTO public.imap_walk_blocks(citizen_id,kind,reference_id) VALUES(v_citizen_b,'encounter',v_encounter_b);
  PERFORM set_config('request.jwt.claim.sub',v_auth_b::text,true);
  v_result := public.submit_imap_moneytree_encounter_contribution(v_encounter_b,v_content_b,v_request_b);
  IF v_result->>'result' <> 'resolved' THEN RAISE EXCEPTION 'Second citizen valid submission failed: %',v_result->>'result'; END IF;
  v_contribution_b := (v_result#>>'{contribution,id}')::uuid;
  INSERT INTO public.moneytree_moderators(citizen_id) VALUES(v_citizen_a);
  PERFORM set_config('request.jwt.claim.sub',v_auth_a::text,true);
  SELECT * INTO v_moderation FROM public.moderate_moneytree_contribution(v_contribution_b,'approved','Rollback-only simulated approval check.');
  IF v_moderation.moderation_state <> 'approved' THEN RAISE EXCEPTION 'Simulated moderation approval failed.'; END IF;
  IF (SELECT balance FROM public.citizen_private WHERE citizen_id=v_citizen_b) <> v_initial_balance_b
     OR (SELECT total_xp FROM public.citizen_xp WHERE citizen_id=v_citizen_b) <> v_initial_xp_b
     OR EXISTS (SELECT 1 FROM public.moneytree_reward_ledger WHERE contribution_key=v_contribution_b::text) THEN
    RAISE EXCEPTION 'Simulated iMap approval changed balance/XP or created a payable reward ledger entry.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.citizen_xp_ledger WHERE citizen_id=v_citizen_b
              AND activity_key='moneytree_approved' AND event_key=v_contribution_b::text) THEN
    RAISE EXCEPTION 'Simulated iMap approval created a MoneyTree XP event.';
  END IF;
  RAISE NOTICE 'PASS: simulated moderator approval creates no balance, MoneyTree ledger or XP payment.';

  -- Normal MoneyTree payment regression with a non-exclusive question and the real moderator RPC.
  UPDATE public.moneytree_contributions SET created_at=now()-interval '3 minutes' WHERE id=v_contribution_b;
  v_question_id := v_ordinary_id;
  PERFORM set_config('request.jwt.claim.sub',v_auth_b::text,true);
  SELECT id INTO v_normal_contribution FROM public.submit_moneytree_contribution(v_question_id,'question_answer',NULL,v_normal_content,v_normal_request);
  IF v_normal_contribution IS NULL THEN RAISE EXCEPTION 'Ordinary MoneyTree canonical submission failed.'; END IF;
  PERFORM set_config('request.jwt.claim.sub',v_auth_a::text,true);
  SELECT * INTO v_moderation FROM public.moderate_moneytree_contribution(v_normal_contribution,'approved','Rollback-only ordinary payment regression.');
  IF v_moderation.moderation_state <> 'approved'
     OR (SELECT balance FROM public.citizen_private WHERE citizen_id=v_citizen_b) <> v_initial_balance_b+10.00
     OR (SELECT total_xp FROM public.citizen_xp WHERE citizen_id=v_citizen_b) <> v_initial_xp_b+5
     OR (SELECT count(*) FROM public.moneytree_reward_ledger WHERE contribution_key=v_normal_contribution::text AND amount=10.00) <> 1 THEN
    RAISE EXCEPTION 'Ordinary MoneyTree $10 + 5 XP payment behavior regressed.';
  END IF;
  IF (SELECT count(*) FROM public.citizen_xp_ledger WHERE citizen_id=v_citizen_b
       AND activity_key='moneytree_approved' AND event_key=v_normal_contribution::text AND amount=5) <> 1 THEN
    RAISE EXCEPTION 'Ordinary MoneyTree approval did not create exactly one 5 XP event.';
  END IF;
  RAISE NOTICE 'PASS: ordinary MoneyTree approval retains the canonical $10 + 5 XP reward.';

  -- Reject the first simulated contribution and verify its immediate unlock remains.
  SELECT * INTO v_moderation FROM public.moderate_moneytree_contribution(v_contribution_a,'rejected','Rollback-only rejection regression.');
  IF v_moderation.moderation_state <> 'rejected'
     OR EXISTS (SELECT 1 FROM public.moneytree_reward_ledger WHERE contribution_key=v_contribution_a::text)
     OR (public.imap_walk_state_json(v_citizen_a)->>'can_step')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Moderation rejection changed the unlocked state or created payment.';
  END IF;
  RAISE NOTICE 'PASS: manual moderation rejection does not re-lock walking or pay.';

  IF (SELECT balance FROM public.citizen_private WHERE citizen_id=v_citizen_a) <> v_initial_balance_a THEN
    RAISE EXCEPTION 'Citizen A balance changed during simulated paths.';
  END IF;
  RAISE NOTICE 'ALL ROLLBACK-ONLY PHASE 4 TEST CHECKS PASSED; outer transaction will now roll back.';
END;
$phase4_test$;
SELECT 'PASS' AS outcome,
       '11 rollback-only scenario groups completed; all temporary data is discarded next.' AS detail;
ROLLBACK;
