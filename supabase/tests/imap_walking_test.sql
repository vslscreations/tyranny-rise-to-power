-- iMap walking engine checks for the TEST Supabase project (lbudrtbplhztjsazbito) after migration 20261130000047.
-- Does not need the activity journal or migration 0048.
-- Run in the TEST project's SQL editor. Uses the first existing citizen; all changes ROLL BACK.
-- NEVER run against production.
BEGIN;
DO $$
DECLARE
  person record; other record; s jsonb; r jsonb; seen jsonb; req uuid; i integer; n integer;
  today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  -- Security: browser roles cannot touch tables or helpers; only the two RPCs are callable.
  IF has_table_privilege('authenticated', 'public.imap_walk_state', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('anon', 'public.imap_walk_steps', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated', 'public.imap_lap_completions', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated', 'public.imap_walk_blocks', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated', 'public.imap_walk_settings', 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Browser roles must not access walking tables';
  END IF;
  IF has_function_privilege('anon', 'public.imap_take_step(uuid,bigint,date)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.imap_walk_state_json(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.imap_after_step(bigint)', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'public.imap_take_step(uuid,bigint,date)', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'public.imap_get_walk_state()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected walking function grants';
  END IF;

  SELECT id, auth_user_id INTO person FROM public.citizens WHERE auth_user_id IS NOT NULL ORDER BY created_at LIMIT 1;
  SELECT id, auth_user_id INTO other FROM public.citizens WHERE auth_user_id IS NOT NULL AND id <> person.id ORDER BY created_at LIMIT 1;
  IF person.id IS NULL THEN RAISE EXCEPTION 'The TEST project needs at least one citizen'; END IF;
  DELETE FROM public.imap_walk_state WHERE citizen_id = person.id;      -- start clean (rolled back)
  DELETE FROM public.imap_walk_steps WHERE citizen_id = person.id AND walk_day = today;
  DELETE FROM public.imap_lap_completions WHERE citizen_id = person.id AND walk_day = today;
  DELETE FROM public.imap_walk_blocks WHERE citizen_id = person.id;

  PERFORM set_config('request.jwt.claim.sub', person.auth_user_id::text, true);
  SET LOCAL ROLE authenticated;

  s := public.imap_get_walk_state();
  IF (s->>'current_square')::int <> 1 OR (s->>'steps_remaining')::int <> 80 THEN RAISE EXCEPTION 'Initial state wrong: %', s; END IF;

  -- 80 sequential steps, laps at 40 and 80.
  FOR i IN 1..80 LOOP
    s := public.imap_get_walk_state();
    r := public.imap_take_step(gen_random_uuid(), (s->>'version')::bigint, (s->>'walk_day')::date);
    IF r->>'result' <> 'moved' OR (r->'step'->>'step_number')::int <> i THEN RAISE EXCEPTION 'Step % failed: %', i, r; END IF;
    IF (r->'step'->>'to_square')::int <> (i % 40) + 1 THEN RAISE EXCEPTION 'Step % went to the wrong square: %', i, r; END IF;
    IF i IN (40, 80) AND (r->'step'->>'lap_completed')::int <> i / 40 THEN RAISE EXCEPTION 'Lap not recorded at step %', i; END IF;
  END LOOP;
  s := public.imap_get_walk_state();
  r := public.imap_take_step(gen_random_uuid(), (s->>'version')::bigint, (s->>'walk_day')::date);
  IF r->>'result' <> 'daily_limit' THEN RAISE EXCEPTION 'Step 81 was not refused: %', r; END IF;

  RESET ROLE;
  SELECT count(*) INTO n FROM public.imap_lap_completions WHERE citizen_id = person.id AND walk_day = today;
  IF n <> 2 THEN RAISE EXCEPTION 'Expected 2 lap records, found %', n; END IF;
  -- (The lap activity feed is migration 0048 and is checked separately once the journal exists.)

  -- Midnight UTC reset with an unresolved block: block survives, square resets.
  UPDATE public.imap_walk_state SET walk_day = walk_day - 100 WHERE citizen_id = person.id;
  UPDATE public.imap_walk_steps SET walk_day = walk_day - 100 WHERE citizen_id = person.id AND walk_day = today;
  UPDATE public.imap_lap_completions SET walk_day = walk_day - 100 WHERE citizen_id = person.id AND walk_day = today;
  INSERT INTO public.imap_walk_blocks(citizen_id, kind) VALUES (person.id, 'encounter');
  SET LOCAL ROLE authenticated;
  s := public.imap_get_walk_state();
  IF (s->>'current_square')::int <> 1 OR s->>'reason' <> 'blocked' THEN RAISE EXCEPTION 'Reset/block state wrong: %', s; END IF;
  r := public.imap_take_step(gen_random_uuid(), (s->>'version')::bigint, (s->>'walk_day')::date);
  IF r->>'result' <> 'blocked' THEN RAISE EXCEPTION 'Block did not stop movement: %', r; END IF;
  RESET ROLE;
  UPDATE public.imap_walk_blocks SET resolved_at = now() WHERE citizen_id = person.id;
  SET LOCAL ROLE authenticated;

  -- Retry, stale and delayed requests.
  seen := public.imap_get_walk_state();
  req := gen_random_uuid();
  r := public.imap_take_step(req, (seen->>'version')::bigint, (seen->>'walk_day')::date);
  IF r->>'result' <> 'moved' THEN RAISE EXCEPTION 'First step after reset failed: %', r; END IF;
  r := public.imap_take_step(req, (seen->>'version')::bigint, (seen->>'walk_day')::date);
  IF r->>'result' <> 'replayed' THEN RAISE EXCEPTION 'Retry was not replayed: %', r; END IF;
  r := public.imap_take_step(gen_random_uuid(), (seen->>'version')::bigint, (seen->>'walk_day')::date);
  IF r->>'result' <> 'stale' THEN RAISE EXCEPTION 'Stale request was not refused: %', r; END IF;
  s := public.imap_get_walk_state();
  r := public.imap_take_step(gen_random_uuid(), (s->>'version')::bigint, today - 1);
  IF r->>'result' <> 'stale' OR r->>'stale_reason' <> 'day_changed' THEN RAISE EXCEPTION 'Delayed request was not refused: %', r; END IF;
  IF (public.imap_get_walk_state()->>'steps_today')::int <> 1 THEN RAISE EXCEPTION 'Steps changed by refused requests'; END IF;

  -- Cross-citizen: a second citizen sees only their own state.
  IF other.id IS NOT NULL THEN
    PERFORM set_config('request.jwt.claim.sub', other.auth_user_id::text, true);
    s := public.imap_get_walk_state();
    IF (s->>'steps_today')::int = 1 AND (s->>'version')::bigint = (seen->>'version')::bigint + 1 THEN
      RAISE EXCEPTION 'Second citizen appears to see the first citizen''s state';
    END IF;
  END IF;

  -- Pause.
  RESET ROLE;
  UPDATE public.imap_walk_settings SET walking_enabled = false;
  PERFORM set_config('request.jwt.claim.sub', person.auth_user_id::text, true);
  SET LOCAL ROLE authenticated;
  s := public.imap_get_walk_state();
  r := public.imap_take_step(gen_random_uuid(), (s->>'version')::bigint, (s->>'walk_day')::date);
  IF r->>'result' <> 'disabled' THEN RAISE EXCEPTION 'Pause did not stop walking: %', r; END IF;

  -- Unauthenticated calls are refused.
  PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN
    PERFORM public.imap_get_walk_state();
    RAISE EXCEPTION 'Unauthenticated read was allowed';
  EXCEPTION WHEN invalid_authorization_specification THEN NULL;
  END;
  RESET ROLE;
END;
$$;
SELECT 'imap walking checks passed (all changes rolled back)' AS result;
ROLLBACK;
