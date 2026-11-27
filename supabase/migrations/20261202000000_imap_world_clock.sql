-- iMap Phase 6 — server-authoritative world clock (core).
-- Author: Claude, 2026-11-27. Design: docs/imap/IMAP_PHASE6_8_ARCHITECTURE.md §1 with the
-- corrections in docs/imap/IMAP_PHASE11_RELEASE_ARCHITECTURE.md §12.
--
-- Approved mechanics implemented (decision log #13–#15, D7 #85):
--   * One game day = 4 real hours (14,400,000 ms) → 6 game days per real day; 1 real minute = 6 game minutes.
--   * Daylight 06:00–18:00 game time; a 1-game-hour fade centred on 06:00 and 18:00 (matches the
--     existing client renderer: sunrise 05:30–06:30, sunset 17:30–18:30).
--   * Every citizen shares one clock derived from server UTC; the device clock is never trusted.
--   * The walking allowance keeps resetting at midnight UTC (public.imap_walk_today is NOT touched).
--
-- Configuration boundary: the epoch (2026-01-01 00:00 UTC = game 12:00 AM) is a technical constant
-- (decision #13). All values live in one CHECK-locked row so a future owner-approved change (Phase 10)
-- is a single audited update, not a code change. The cycle counter returned by the RPC is technical:
-- displaying a "City day N" number is an unresolved owner decision (D2) and is NOT implemented.
--
-- Not included (deliberately): time-dependent crime probability (Phase 6 hook deferred until Phase 5
-- work closes), encounter/settlement table changes, scheduled jobs, Realtime signals (the config is
-- locked, so there is nothing to signal yet). No function in this migration writes to any table.
--
-- Migration version: 20261202000000 (first Phase 6 slot; no existing or planned file uses it;
-- 20261201000003–09 remain reserved for Copilot's Phase 5 work).

BEGIN;

CREATE TABLE public.imap_world_clock_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  epoch_utc timestamptz NOT NULL DEFAULT '2026-01-01 00:00:00+00',
  real_ms_per_game_day integer NOT NULL DEFAULT 14400000,
  daylight_start_min smallint NOT NULL DEFAULT 360,
  daylight_end_min smallint NOT NULL DEFAULT 1080,
  twilight_game_min smallint NOT NULL DEFAULT 60,
  config_version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Approved / technical values are locked until Phase 10 provides audited owner configuration.
  CONSTRAINT imap_world_clock_settings_approved CHECK (
    epoch_utc = '2026-01-01 00:00:00+00' AND real_ms_per_game_day = 14400000
    AND daylight_start_min = 360 AND daylight_end_min = 1080 AND twilight_game_min = 60
    AND config_version = 1)
);
INSERT INTO public.imap_world_clock_settings DEFAULT VALUES;

ALTER TABLE public.imap_world_clock_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_world_clock_settings FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- Pure calculation (internal). Mirrors CLOCK.gameTime / CLOCK.darkness in imap/imap.js.
--   cycle        0-based count of game days since the epoch (technical, not displayed; D2)
--   game_minute  0–1439 (whole minutes), hour 0–23, minute 0–59
--   phase        'night' | 'sunrise' | 'day' | 'sunset'  (fade windows of the renderer)
--   is_daylight  06:00 ≤ t < 18:00 (same rule as the client)
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_game_time(p_at timestamptz)
RETURNS TABLE (cycle bigint, game_ms_into_day bigint, game_minute integer, hour integer, minute integer,
               phase text, is_daylight boolean, config_version integer)
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  cfg public.imap_world_clock_settings;
  elapsed bigint; into_day bigint; m integer; half integer;
BEGIN
  IF p_at IS NULL THEN RAISE EXCEPTION 'A timestamp is required.' USING ERRCODE = '22004'; END IF;
  SELECT * INTO cfg FROM public.imap_world_clock_settings WHERE singleton;
  elapsed := floor((extract(epoch FROM p_at) - extract(epoch FROM cfg.epoch_utc)) * 1000)::bigint;
  cycle := floor(elapsed::numeric / cfg.real_ms_per_game_day)::bigint;            -- floor also below the epoch
  into_day := elapsed - cycle * cfg.real_ms_per_game_day;                           -- 0 ≤ into_day < day length
  game_ms_into_day := into_day * 6;                                                 -- 1 real ms = 6 game ms
  m := floor(into_day::numeric * 1440 / cfg.real_ms_per_game_day)::integer;
  game_minute := m; hour := m / 60; minute := m % 60;
  half := cfg.twilight_game_min / 2;
  phase := CASE
    WHEN m >= cfg.daylight_start_min - half AND m < cfg.daylight_start_min + half THEN 'sunrise'
    WHEN m >= cfg.daylight_end_min - half AND m < cfg.daylight_end_min + half THEN 'sunset'
    WHEN m >= cfg.daylight_start_min + half AND m < cfg.daylight_end_min - half THEN 'day'
    ELSE 'night' END;
  is_daylight := m >= cfg.daylight_start_min AND m < cfg.daylight_end_min;
  config_version := cfg.config_version;
  RETURN NEXT;
END;
$$;

-- ---------------------------------------------------------------------
-- Time-sync RPC (authenticated). No writes. server_now_ms uses clock_timestamp() so the value
-- reflects the moment of execution (not the transaction start) for accurate latency compensation.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_get_world_clock() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  cfg public.imap_world_clock_settings; at timestamptz := clock_timestamp(); gt record;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to use iMap.' USING ERRCODE = '28000'; END IF;
  SELECT * INTO cfg FROM public.imap_world_clock_settings WHERE singleton;
  SELECT * INTO gt FROM public.imap_game_time(at);
  RETURN jsonb_build_object(
    'server_now_ms', floor(extract(epoch FROM at) * 1000)::bigint,
    'epoch_utc_ms', floor(extract(epoch FROM cfg.epoch_utc) * 1000)::bigint,
    'real_ms_per_game_day', cfg.real_ms_per_game_day,
    'daylight_start_min', cfg.daylight_start_min,
    'daylight_end_min', cfg.daylight_end_min,
    'twilight_game_min', cfg.twilight_game_min,
    'config_version', cfg.config_version,
    'game_minute', gt.game_minute,
    'phase', gt.phase,
    'is_daylight', gt.is_daylight);
END;
$$;

ALTER FUNCTION public.imap_game_time(timestamptz) OWNER TO postgres;
ALTER FUNCTION public.imap_get_world_clock() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_game_time(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.imap_get_world_clock() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.imap_get_world_clock() TO authenticated;

COMMIT;
