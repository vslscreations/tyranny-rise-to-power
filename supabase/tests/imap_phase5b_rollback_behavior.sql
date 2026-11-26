-- =====================================================================
-- iMap Phase 5B — TEST-project behavioral check that can never commit.
--
-- Run as ONE statement batch on the TEST project only (lbudrtbplhztjsazbito), appended to:
--   1. 20261201000000_imap_phase5b_xp_compatibility.sql   (BEGIN/COMMIT removed)
--   2. 20261201000001_imap_phase5b_reward_settlement.sql  (BEGIN/COMMIT removed)
--   3. the private reward-tier map (private repo: generated/sql/test/rewards/reward_tiers.sql,
--      BEGIN/COMMIT removed)
-- The final statement always raises an exception carrying the JSON results, so the whole batch
-- (migrations, tier map, test steps, balances, XP) is rolled back. Nothing is ever committed.
-- Output contains only counts, categories, tiers and amounts: no encounter text or answers.
-- =====================================================================
DO $phase5b$
DECLARE
  res jsonb := '{}'::jsonb;
  cit uuid; usr uuid;
  s jsonb; r jsonb; enc jsonb; e public.imap_encounters;
  w0 numeric; w1 numeric; x0 bigint; x1 bigint; lvl0 bigint; lvl1 bigint;
  paid_checks jsonb := '[]'::jsonb; tries integer := 0; payable_seen integer := 0; sim_before integer;
  others_before numeric; laps_before jsonb; l public.imap_reward_ledger; req uuid; choice text; steps_in_day integer := 0; resets integer := 0;
BEGIN
  -- 0. Baseline: nothing existing becomes payable.
  SELECT c.id, c.auth_user_id INTO cit, usr FROM public.citizens c WHERE c.auth_user_id IS NOT NULL ORDER BY c.id LIMIT 1;
  SELECT count(*) INTO sim_before FROM public.imap_encounters WHERE settlement = 'simulated_never_payable';
  SELECT coalesce(sum(balance), 0) INTO others_before FROM public.citizen_private WHERE citizen_id <> cit;
  SELECT coalesce(jsonb_agg(reward_status ORDER BY citizen_id, walk_day, lap_number), '[]') INTO laps_before FROM public.imap_lap_completions
   WHERE citizen_id <> cit;
  res := res || jsonb_build_object(
    'payouts_enabled_default', (SELECT payouts_enabled FROM public.imap_reward_settings),
    'existing_encounters_all_simulated', sim_before = (SELECT count(*) FROM public.imap_encounters),
    'tier_rows', (SELECT count(*) FROM public.imap_encounter_reward_tiers),
    'trivia_tiers', (SELECT jsonb_object_agg(tier, n) FROM (SELECT tier, count(*) n FROM public.imap_encounter_reward_tiers WHERE choice_key = '*' GROUP BY tier) x),
    'approved_without_tiers', (SELECT count(*) FROM public.imap_encounter_definitions d
        WHERE d.content_status = 'approved' AND d.category IN ('trivia', 'moral', 'rare')
          AND NOT EXISTS (SELECT 1 FROM public.imap_encounter_reward_tiers t WHERE t.definition_id = d.id AND t.version = d.published_version)),
    'choices_without_tiers', (SELECT count(*) FROM public.imap_encounter_definitions d
        JOIN public.imap_encounter_versions v ON v.definition_id = d.id AND v.version = d.published_version AND v.kind = 'choice'
        JOIN public.imap_encounter_choices c ON c.definition_id = d.id AND c.version = d.published_version
        WHERE d.content_status = 'approved' AND d.category IN ('moral', 'rare') AND NOT EXISTS (SELECT 1 FROM public.imap_encounter_reward_tiers t
          WHERE t.definition_id = d.id AND t.version = d.published_version AND t.choice_key = c.choice_key)));

  -- A real TEST citizen, with a fresh walking day inside this transaction.
  UPDATE public.imap_encounters SET status = 'cancelled', cancel_reason = 'phase5b rollback test', resolved_at = now()
   WHERE citizen_id = cit AND status = 'open';
  UPDATE public.imap_walk_blocks SET resolved_at = now() WHERE citizen_id = cit AND resolved_at IS NULL;
  resets := resets + 1;   -- a fresh walking day for the test citizen (history moved to unique past days)
  DELETE FROM public.imap_walk_state WHERE citizen_id = cit;
  DELETE FROM public.imap_walk_steps WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
  UPDATE public.imap_encounters SET walk_day = public.imap_walk_today() - (2000 + resets) WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
  UPDATE public.imap_encounter_quiet_steps SET walk_day = public.imap_walk_today() - (2000 + resets) WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
  UPDATE public.imap_lap_completions SET walk_day = public.imap_walk_today() - (2000 + resets) WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
  PERFORM set_config('request.jwt.claim.sub', usr::text, true);

  -- 1. Payouts OFF: walk until an encounter appears; it must be simulated and pay nothing.
  SELECT balance INTO w0 FROM public.citizen_private WHERE citizen_id = cit;
  LOOP
    tries := tries + 1;
    s := public.imap_get_walk_state();
    r := public.imap_take_step(gen_random_uuid(), (s->>'version')::bigint, (s->>'walk_day')::date);
    steps_in_day := steps_in_day + 1;
    enc := CASE WHEN jsonb_typeof(r->'encounter') = 'object' THEN r->'encounter' END;
    EXIT WHEN enc IS NOT NULL AND enc->>'category' IN ('trivia', 'moral', 'rare');
    IF enc IS NOT NULL THEN
      PERFORM public.imap_admin_cancel_encounter((enc->>'id')::uuid, 'phase5b-test', 'not a paid category', gen_random_uuid());
    END IF;
    IF tries > 60 THEN RAISE EXCEPTION 'no encounter in 60 steps'; END IF;
  END LOOP;
  SELECT (c.choice_key) INTO choice FROM public.imap_encounter_choices c
    JOIN public.imap_encounters x ON x.definition_id = c.definition_id AND x.version = c.version
   WHERE x.id = (enc->>'id')::uuid ORDER BY c.sort_order LIMIT 1;
  r := public.imap_resolve_encounter((enc->>'id')::uuid, gen_random_uuid(), choice);
  SELECT balance INTO w1 FROM public.citizen_private WHERE citizen_id = cit;
  res := res || jsonb_build_object('disabled_check', jsonb_build_object(
    'category', enc->>'category', 'presentation_simulated', (enc->>'simulated')::boolean,
    'outcome_payable', (r->'encounter'->'outcome'->>'payable')::boolean,
    'has_reward_block', (r->'encounter'->'outcome') ? 'reward',
    'balance_unchanged', w0 = w1,
    'ledger_rows', (SELECT count(*) FROM public.imap_reward_ledger)));

  -- 2. Payouts ON (inside this transaction only): settle six real encounters from the approved library.
  PERFORM public.imap_admin_set_payouts(true, 'phase5b-test', 'rollback-only TEST verification', gen_random_uuid());
  tries := 0;
  WHILE payable_seen < 6 LOOP
    tries := tries + 1;
    IF tries > 400 THEN RAISE EXCEPTION 'not enough encounters in 400 steps'; END IF;
    IF steps_in_day >= 39 THEN   -- stay below a lap here; laps are tested separately
      resets := resets + 1;   -- a fresh walking day for the test citizen (history moved to unique past days)
      DELETE FROM public.imap_walk_state WHERE citizen_id = cit;
      DELETE FROM public.imap_walk_steps WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
      UPDATE public.imap_encounters SET walk_day = public.imap_walk_today() - (2000 + resets) WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
      UPDATE public.imap_encounter_quiet_steps SET walk_day = public.imap_walk_today() - (2000 + resets) WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
      UPDATE public.imap_lap_completions SET walk_day = public.imap_walk_today() - (2000 + resets) WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
      steps_in_day := 0;
    END IF;
    s := public.imap_get_walk_state();
    r := public.imap_take_step(gen_random_uuid(), (s->>'version')::bigint, (s->>'walk_day')::date);
    steps_in_day := steps_in_day + 1;
    enc := CASE WHEN jsonb_typeof(r->'encounter') = 'object' THEN r->'encounter' END;
    CONTINUE WHEN enc IS NULL;
    IF enc->>'category' NOT IN ('trivia', 'moral', 'rare') THEN
      PERFORM public.imap_admin_cancel_encounter((enc->>'id')::uuid, 'phase5b-test', 'not a paid category', gen_random_uuid());
      CONTINUE;
    END IF;
    payable_seen := payable_seen + 1;
    SELECT balance INTO w0 FROM public.citizen_private WHERE citizen_id = cit;
    SELECT total_xp INTO x0 FROM public.citizen_xp WHERE citizen_id = cit;
    SELECT count(*) INTO lvl0 FROM public.citizen_level_rewards WHERE citizen_id = cit;
    SELECT c.choice_key INTO choice FROM public.imap_encounter_choices c
      JOIN public.imap_encounters x ON x.definition_id = c.definition_id AND x.version = c.version
     WHERE x.id = (enc->>'id')::uuid ORDER BY md5(c.choice_key || payable_seen) LIMIT 1;
    req := gen_random_uuid();
    r := public.imap_resolve_encounter((enc->>'id')::uuid, req, choice);
    SELECT * INTO l FROM public.imap_reward_ledger WHERE encounter_id = (enc->>'id')::uuid;
    -- Replay and a second submission must not pay again.
    PERFORM public.imap_resolve_encounter((enc->>'id')::uuid, req, choice);
    PERFORM public.imap_resolve_encounter((enc->>'id')::uuid, gen_random_uuid(), choice);
    SET CONSTRAINTS ALL IMMEDIATE;   -- run the deferred level-up payment now
    SELECT balance INTO w1 FROM public.citizen_private WHERE citizen_id = cit;
    SELECT total_xp INTO x1 FROM public.citizen_xp WHERE citizen_id = cit;
    SELECT count(*) INTO lvl1 FROM public.citizen_level_rewards WHERE citizen_id = cit;
    paid_checks := paid_checks || jsonb_build_object(
      'category', enc->>'category', 'payable', (enc->>'payable')::boolean,
      'status', l.status, 'reason', l.reason, 'tier', l.tier, 'cash', l.cash, 'xp', l.xp,
      'outcome_matches_ledger', (r->'encounter'->'outcome'->'reward'->>'status') = l.status
                                AND (r->'encounter'->'outcome'->'reward'->>'money')::numeric = l.cash,
      'balance_delta_ok', w1 - w0 = l.cash + 100 * (lvl1 - lvl0),
      'xp_delta_ok', x1 - x0 = l.xp,
      'ledger_rows_for_encounter', (SELECT count(*) FROM public.imap_reward_ledger WHERE encounter_id = (enc->>'id')::uuid));
  END LOOP;
  res := res || jsonb_build_object('enabled_checks', paid_checks, 'steps_used', tries);

  -- 3. Lap completion pays $20 + 5 XP once.
  UPDATE public.imap_walk_blocks SET resolved_at = now() WHERE citizen_id = cit AND resolved_at IS NULL;
  UPDATE public.imap_encounters SET status = 'cancelled', cancel_reason = 'phase5b rollback test', resolved_at = now()
   WHERE citizen_id = cit AND status = 'open';
  resets := resets + 1;   -- a fresh walking day for the test citizen (history moved to unique past days)
  DELETE FROM public.imap_walk_state WHERE citizen_id = cit;
  DELETE FROM public.imap_walk_steps WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
  UPDATE public.imap_encounters SET walk_day = public.imap_walk_today() - (2000 + resets) WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
  UPDATE public.imap_encounter_quiet_steps SET walk_day = public.imap_walk_today() - (2000 + resets) WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
  UPDATE public.imap_lap_completions SET walk_day = public.imap_walk_today() - (2000 + resets) WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
  INSERT INTO public.imap_walk_state (citizen_id, walk_day, current_square, steps_today, laps_today, version)
    VALUES (cit, public.imap_walk_today(), 40, 39, 0, 1);
  SELECT balance INTO w0 FROM public.citizen_private WHERE citizen_id = cit;
  SELECT total_xp INTO x0 FROM public.citizen_xp WHERE citizen_id = cit;
  SELECT count(*) INTO lvl0 FROM public.citizen_level_rewards WHERE citizen_id = cit;
  s := public.imap_get_walk_state();
  r := public.imap_take_step(gen_random_uuid(), (s->>'version')::bigint, (s->>'walk_day')::date);
  SET CONSTRAINTS ALL IMMEDIATE;
  SELECT balance INTO w1 FROM public.citizen_private WHERE citizen_id = cit;
  SELECT total_xp INTO x1 FROM public.citizen_xp WHERE citizen_id = cit;
  SELECT count(*) INTO lvl1 FROM public.citizen_level_rewards WHERE citizen_id = cit;
  res := res || jsonb_build_object('lap_check', jsonb_build_object(
    'lap_completed', r->'step'->>'lap_completed',
    'reward_status', (SELECT reward_status FROM public.imap_lap_completions WHERE citizen_id = cit AND walk_day = public.imap_walk_today() AND lap_number = 1),
    'ledger', (SELECT jsonb_build_object('cash', cash, 'xp', xp) FROM public.imap_reward_ledger WHERE kind = 'lap' AND citizen_id = cit),
    'balance_delta_ok', w1 - w0 - 100 * (lvl1 - lvl0) >= 20,
    'xp_delta', x1 - x0));

  -- 4. Emergency stop: the next encounter is simulated.
  PERFORM public.imap_admin_set_payouts(false, 'phase5b-test', 'rollback-only emergency stop check', gen_random_uuid());
  UPDATE public.imap_walk_blocks SET resolved_at = now() WHERE citizen_id = cit AND resolved_at IS NULL;
  UPDATE public.imap_encounters SET status = 'cancelled', cancel_reason = 'phase5b rollback test', resolved_at = now()
   WHERE citizen_id = cit AND status = 'open';
  resets := resets + 1;   -- a fresh walking day for the test citizen (history moved to unique past days)
  DELETE FROM public.imap_walk_state WHERE citizen_id = cit;
  DELETE FROM public.imap_walk_steps WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
  UPDATE public.imap_encounters SET walk_day = public.imap_walk_today() - (2000 + resets) WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
  UPDATE public.imap_encounter_quiet_steps SET walk_day = public.imap_walk_today() - (2000 + resets) WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
  UPDATE public.imap_lap_completions SET walk_day = public.imap_walk_today() - (2000 + resets) WHERE citizen_id = cit AND walk_day = public.imap_walk_today();
  tries := 0;
  LOOP
    tries := tries + 1;
    s := public.imap_get_walk_state();
    r := public.imap_take_step(gen_random_uuid(), (s->>'version')::bigint, (s->>'walk_day')::date);
    EXIT WHEN jsonb_typeof(r->'encounter') = 'object' OR tries > 39;
  END LOOP;
  res := res || jsonb_build_object('emergency_stop_new_encounter_settlement',
    (SELECT settlement FROM public.imap_encounters WHERE id = (r->'encounter'->>'id')::uuid));

  -- 5. Nothing outside the test citizen moved; earlier laps unchanged; earlier encounters still simulated.
  res := res || jsonb_build_object(
    'other_citizens_balance_delta', (SELECT coalesce(sum(balance), 0) FROM public.citizen_private WHERE citizen_id <> cit) - others_before,
    'other_citizens_laps_unchanged', (SELECT coalesce(jsonb_agg(reward_status ORDER BY citizen_id, walk_day, lap_number), '[]')
                                 FROM public.imap_lap_completions WHERE citizen_id <> cit) =
                              (SELECT laps_before),
    'pre_existing_simulated_count_kept', (SELECT count(*) FROM public.imap_encounters WHERE settlement = 'simulated_never_payable') >= sim_before);

  -- 6. Fidelity: fingerprints of the installed function bodies and the tier map (compare with a local run).
  res := res || jsonb_build_object(
    'functions_md5', (SELECT md5(string_agg(p.proname || ':' || p.prosrc, '|' ORDER BY p.proname COLLATE "C"))
        FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (
          'imap_reward_credit', 'imap_reward_assign_settlement', 'imap_reward_settle_encounter', 'imap_reward_on_encounter_update',
          'imap_reward_on_lap_completed', 'imap_get_reward_summary', 'imap_admin_set_payouts', 'imap_encounter_reward_tiers_guard',
          'imap_reward_ledger_guard', 'award_citizen_xp', 'finish_citizen_xp_event', 'citizen_level_state', 'prevent_protected_citizen_changes')),
    'tier_map_md5', (SELECT md5(string_agg(d.key || ':' || t.choice_key || ':' || t.tier, ',' ORDER BY d.key COLLATE "C", t.choice_key COLLATE "C"))
        FROM public.imap_encounter_reward_tiers t JOIN public.imap_encounter_definitions d ON d.id = t.definition_id));

  RAISE EXCEPTION 'PHASE5B_ROLLBACK_RESULT %', res::text;
END
$phase5b$;
