-- iMap Phase 2B — walking engine (forward-only; changes no earlier migration).
--
-- Persistent, server-authoritative walking:
--   * 40 squares, one square per step, sequential closed loop.
--   * 2 laps / 80 steps per real-world day; resets at midnight UTC to square 1.
--   * Protection against duplicate, retried, concurrent, stale and delayed requests.
--   * Hooks for later phases: walk blocks (mandatory encounters, kept across resets)
--     and permanent lap-completion records (future reward validation).
--   * No dependency on the activity journal: the lap activity-feed trigger lives in
--     20261130000048_imap_lap_activity.sql (applied only where migration 43 exists).
-- Not included: money or XP rewards, random encounters.
--
-- Prerequisites: public.citizens, auth.uid(), realtime.send(), pg_cron.
-- Designed and tested: docs/imap/IMAP_PHASE2A_WALKING_ARCHITECTURE.md,
-- tests/imap-walking-database.test.cjs, tests/manual/imap-walking-concurrency.cjs,
-- supabase/tests/imap_walking_test.sql.
BEGIN;

-- ---------------------------------------------------------------------
-- Settings (one row). Approved values are fixed by CHECKs.
-- walking_enabled lets the owner pause walking (SQL editor / service role).
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_walk_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  walking_enabled boolean NOT NULL DEFAULT true,
  square_count smallint NOT NULL DEFAULT 40 CHECK (square_count = 40),
  max_laps_per_day smallint NOT NULL DEFAULT 2 CHECK (max_laps_per_day = 2),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.imap_walk_settings DEFAULT VALUES;

-- ---------------------------------------------------------------------
-- One row per citizen (created on first step). The consistency CHECK makes
-- it impossible to store a square that does not match today's step count.
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_walk_state (
  citizen_id uuid PRIMARY KEY REFERENCES public.citizens(id) ON DELETE CASCADE,
  walk_day date NOT NULL,
  current_square smallint NOT NULL DEFAULT 1 CHECK (current_square BETWEEN 1 AND 40),
  steps_today smallint NOT NULL DEFAULT 0 CHECK (steps_today BETWEEN 0 AND 80),
  laps_today smallint NOT NULL DEFAULT 0 CHECK (laps_today BETWEEN 0 AND 2),
  version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
  last_step_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT imap_walk_state_consistent
    CHECK (laps_today = steps_today / 40 AND current_square = (steps_today % 40) + 1)
);

-- ---------------------------------------------------------------------
-- Step history (kept 30 days). Unique keys make duplicate steps impossible.
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_walk_steps (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  walk_day date NOT NULL,
  step_number smallint NOT NULL CHECK (step_number BETWEEN 1 AND 80),
  from_square smallint NOT NULL CHECK (from_square BETWEEN 1 AND 40),
  to_square smallint NOT NULL CHECK (to_square BETWEEN 1 AND 40),
  lap_completed smallint CHECK (lap_completed BETWEEN 1 AND 2),
  state_version bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT imap_walk_steps_request_unique UNIQUE (citizen_id, request_id),
  CONSTRAINT imap_walk_steps_number_unique UNIQUE (citizen_id, walk_day, step_number),
  CONSTRAINT imap_walk_steps_sequential CHECK (to_square = (from_square % 40) + 1),
  CONSTRAINT imap_walk_steps_lap_flag CHECK ((lap_completed IS NOT NULL) = (to_square = 1))
);
CREATE INDEX imap_walk_steps_created_at ON public.imap_walk_steps (created_at);

-- ---------------------------------------------------------------------
-- Lap completions: permanent, independent of step-history cleanup (step_id and
-- request_id are copied, not foreign keys). Primary key = one record per lap,
-- which future reward records will reference for idempotent payment.
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_lap_completions (
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  walk_day date NOT NULL,
  lap_number smallint NOT NULL CHECK (lap_number BETWEEN 1 AND 2),
  step_id bigint NOT NULL UNIQUE,
  request_id uuid NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  reward_status text NOT NULL DEFAULT 'not_configured'
    CHECK (reward_status IN ('not_configured', 'pending', 'paid')),
  PRIMARY KEY (citizen_id, walk_day, lap_number)
);

-- ---------------------------------------------------------------------
-- Walk blocks (future mandatory encounters). While one is unresolved the server
-- refuses every step: across refreshes, devices, sign-outs and midnight resets.
-- This phase never creates blocks.
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_walk_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('encounter')),
  reference_id uuid,
  step_id bigint REFERENCES public.imap_walk_steps(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CHECK (resolved_at IS NULL OR resolved_at >= created_at)
);
CREATE UNIQUE INDEX imap_walk_blocks_one_open ON public.imap_walk_blocks (citizen_id) WHERE resolved_at IS NULL;

-- ---------------------------------------------------------------------
-- Access. RLS on with no browser policies, and every browser privilege revoked:
-- browsers can only use the two RPCs below. service_role may read (support),
-- and may pause/resume walking.
-- ---------------------------------------------------------------------
ALTER TABLE public.imap_walk_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_walk_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_walk_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_lap_completions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_walk_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_walk_settings, public.imap_walk_state, public.imap_walk_steps,
  public.imap_lap_completions, public.imap_walk_blocks FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.imap_walk_steps_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.imap_walk_settings, public.imap_walk_state, public.imap_walk_steps,
  public.imap_lap_completions, public.imap_walk_blocks TO service_role;
GRANT UPDATE (walking_enabled, updated_at) ON public.imap_walk_settings TO service_role;

-- ---------------------------------------------------------------------
-- Internal helpers (no browser execute rights)
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_walk_today() RETURNS date
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (now() AT TIME ZONE 'UTC')::date;
$$;

-- Effective walking state with the midnight-UTC reset applied on read.
CREATE FUNCTION public.imap_walk_state_json(p_citizen_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  cfg public.imap_walk_settings;
  s public.imap_walk_state;
  blk public.imap_walk_blocks;
  today date := public.imap_walk_today();
  max_steps integer;
  steps integer := 0; square integer := 1; laps integer := 0; ver bigint := 0;
  reason text;
BEGIN
  SELECT * INTO cfg FROM public.imap_walk_settings WHERE singleton;
  max_steps := cfg.square_count * cfg.max_laps_per_day;
  SELECT * INTO s FROM public.imap_walk_state WHERE citizen_id = p_citizen_id;
  IF FOUND THEN
    ver := s.version;
    IF s.walk_day >= today THEN steps := s.steps_today; square := s.current_square; laps := s.laps_today; END IF;
  END IF;
  SELECT * INTO blk FROM public.imap_walk_blocks WHERE citizen_id = p_citizen_id AND resolved_at IS NULL;
  reason := CASE
    WHEN NOT cfg.walking_enabled THEN 'disabled'
    WHEN blk.id IS NOT NULL THEN 'blocked'
    WHEN steps >= max_steps THEN 'daily_limit'
  END;
  RETURN jsonb_build_object(
    'walk_day', today,
    'current_square', square,
    'steps_today', steps,
    'steps_remaining', max_steps - steps,
    'laps_today', laps,
    'max_steps', max_steps,
    'max_laps', cfg.max_laps_per_day,
    'square_count', cfg.square_count,
    'version', ver,
    'can_step', reason IS NULL,
    'reason', reason,
    'block', CASE WHEN blk.id IS NULL THEN NULL ELSE
      jsonb_build_object('id', blk.id, 'kind', blk.kind, 'reference_id', blk.reference_id, 'created_at', blk.created_at) END,
    'next_reset_at', ((today + 1)::timestamp AT TIME ZONE 'UTC'),
    'server_now', now()
  );
END;
$$;

CREATE FUNCTION public.imap_walk_step_json(st public.imap_walk_steps) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', st.id::text, 'step_number', st.step_number, 'from_square', st.from_square,
    'to_square', st.to_square, 'lap_completed', st.lap_completed, 'walk_day', st.walk_day, 'created_at', st.created_at);
$$;

-- Encounter hook. Runs inside the same transaction as the step, so a future
-- encounter (and its walk block) is created atomically with the movement and
-- any lap completion. Phase 3 replaces this body with CREATE OR REPLACE.
CREATE FUNCTION public.imap_after_step(p_step_id bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN NULL; -- No encounters yet.
END;
$$;

-- ---------------------------------------------------------------------
-- Browser RPC: current walking state (read-only). Identity comes only from auth.uid().
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_get_walk_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE citizen uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = auth.uid();
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;
  RETURN public.imap_walk_state_json(citizen);
END;
$$;

-- ---------------------------------------------------------------------
-- Browser RPC: take exactly one step. Identity comes only from auth.uid().
--   p_request_id         new UUID per click; reuse it to retry the same click.
--   p_expected_version   `version` from the state the browser is showing.
--   p_expected_walk_day  `walk_day` from that state (refuses delayed requests from a previous UTC day).
-- Results: moved | replayed | stale | blocked | daily_limit | disabled
-- One call = one transaction: movement, step history, lap completion and the
-- encounter hook commit together or not at all.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_take_step(p_request_id uuid, p_expected_version bigint, p_expected_walk_day date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  citizen uuid;
  cfg public.imap_walk_settings;
  s public.imap_walk_state;
  prior public.imap_walk_steps;
  st public.imap_walk_steps;
  today date := public.imap_walk_today();
  max_steps integer;
  new_steps integer;
  new_square integer;
  lap integer;
  encounter jsonb;
  outcome text;
  stale_reason text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_walk_day IS NULL THEN
    RAISE EXCEPTION 'Request id, expected version and expected walk day are required.' USING ERRCODE = '22023';
  END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = v_user;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;

  -- Serialize every step for this citizen (tabs, devices, retries) on one row lock.
  -- Lock order for future rewards: imap_walk_state → citizen_private → citizen_xp.
  INSERT INTO public.imap_walk_state (citizen_id, walk_day) VALUES (citizen, today)
    ON CONFLICT (citizen_id) DO NOTHING;
  SELECT * INTO s FROM public.imap_walk_state WHERE citizen_id = citizen FOR UPDATE;

  -- A retry of a click that already moved (e.g. lost response) returns the original result.
  SELECT * INTO prior FROM public.imap_walk_steps WHERE citizen_id = citizen AND request_id = p_request_id;
  IF FOUND THEN
    RETURN jsonb_build_object('result', 'replayed', 'step', public.imap_walk_step_json(prior),
      'state', public.imap_walk_state_json(citizen), 'encounter', NULL);
  END IF;

  SELECT * INTO cfg FROM public.imap_walk_settings WHERE singleton FOR SHARE;
  max_steps := cfg.square_count * cfg.max_laps_per_day;

  stale_reason := CASE
    WHEN p_expected_walk_day <> today OR s.walk_day > today THEN 'day_changed'
    WHEN p_expected_version <> s.version THEN 'version_changed'
  END;
  outcome := CASE
    WHEN NOT cfg.walking_enabled THEN 'disabled'
    WHEN stale_reason IS NOT NULL THEN 'stale'
    WHEN EXISTS (SELECT 1 FROM public.imap_walk_blocks b WHERE b.citizen_id = citizen AND b.resolved_at IS NULL) THEN 'blocked'
  END;
  IF outcome IS NOT NULL THEN
    RETURN jsonb_build_object('result', outcome, 'stale_reason', CASE WHEN outcome = 'stale' THEN stale_reason END,
      'step', NULL, 'state', public.imap_walk_state_json(citizen), 'encounter', NULL);
  END IF;

  -- Midnight UTC reset: back to square 1 with a fresh allowance.
  IF s.walk_day < today THEN
    UPDATE public.imap_walk_state
       SET walk_day = today, steps_today = 0, current_square = 1, laps_today = 0,
           version = version + 1, updated_at = now()
     WHERE citizen_id = citizen RETURNING * INTO s;
  END IF;

  IF s.steps_today >= max_steps THEN
    RETURN jsonb_build_object('result', 'daily_limit', 'step', NULL, 'state', public.imap_walk_state_json(citizen), 'encounter', NULL);
  END IF;

  new_steps := s.steps_today + 1;
  new_square := (s.current_square % cfg.square_count) + 1;
  lap := CASE WHEN new_square = 1 THEN new_steps / cfg.square_count END;

  UPDATE public.imap_walk_state
     SET steps_today = new_steps, current_square = new_square, laps_today = new_steps / cfg.square_count,
         version = version + 1, last_step_at = now(), updated_at = now()
   WHERE citizen_id = citizen RETURNING * INTO s;

  INSERT INTO public.imap_walk_steps (citizen_id, request_id, walk_day, step_number, from_square, to_square, lap_completed, state_version)
  VALUES (citizen, p_request_id, today, new_steps, CASE WHEN new_square = 1 THEN cfg.square_count ELSE new_square - 1 END,
          new_square, lap, s.version)
  RETURNING * INTO st;

  IF lap IS NOT NULL THEN
    INSERT INTO public.imap_lap_completions (citizen_id, walk_day, lap_number, step_id, request_id)
    VALUES (citizen, today, lap, st.id, p_request_id);
  END IF;

  encounter := public.imap_after_step(st.id);

  -- Tell the citizen's other open tabs/devices to refresh (existing private channel).
  PERFORM realtime.send(jsonb_build_object('version', s.version), 'walk_changed',
    'citizen-balance:' || v_user::text, true);

  RETURN jsonb_build_object('result', 'moved', 'step', public.imap_walk_step_json(st),
    'state', public.imap_walk_state_json(citizen), 'encounter', encounter);
END;
$$;

REVOKE ALL ON FUNCTION public.imap_walk_today(), public.imap_walk_state_json(uuid),
  public.imap_walk_step_json(public.imap_walk_steps), public.imap_after_step(bigint),
  public.imap_get_walk_state(), public.imap_take_step(uuid, bigint, date)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.imap_get_walk_state(), public.imap_take_step(uuid, bigint, date) TO authenticated;

-- ---------------------------------------------------------------------
-- Housekeeping: delete step history older than 30 days. Lap completions and
-- walk blocks are kept. Replay safety does not depend on old history: every
-- step must carry today's UTC walk day, so an old request is always refused.
-- ---------------------------------------------------------------------
SELECT cron.schedule('imap-walk-steps-cleanup', '23 3 * * *',
  $job$DELETE FROM public.imap_walk_steps WHERE created_at < now() - interval '30 days'$job$);

COMMIT;
