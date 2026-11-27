-- iMap Phase 10 — read-only administrative analytics (first set).
-- Author: Claude, 2026-11-27. Depends on 20261202000040_imap_admin_core (owner gate), the walking
-- engine (20261130000047), the encounter engine (20261130000051) and Phase 9 billboards (…030).
--
-- Aggregates only, over stable existing tables. It never reads encounter text, choices, answers,
-- outcomes, presentations, rolls or settlement/ledger data (economic metrics wait for Copilot's
-- Phase 5 settlement work), never returns citizen identifiers, and writes nothing.
-- "Unavailable" is reported explicitly (null + reason), never as zero:
--   * walking history older than the 30-day step retention is unavailable;
--   * fixture (development) encounter content is reported separately from approved content.
-- No individual-citizen inspection (owner decision D22 unresolved).
--
-- Migration version 20261202000041 (after 20261202000040).

BEGIN;

DO $$ BEGIN
  IF to_regprocedure('public.imap_admin_require(text)') IS NULL THEN
    RAISE EXCEPTION 'Requires the Phase 10 admin core migration 20261202000040.';
  END IF;
  IF to_regclass('public.imap_walk_steps') IS NULL OR to_regclass('public.imap_encounters') IS NULL THEN
    RAISE EXCEPTION 'Requires the walking (…0047) and encounter (…0051) migrations.';
  END IF;
END $$;

CREATE FUNCTION public.imap_admin_analytics(p_days integer DEFAULT 7) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  today date := (now() AT TIME ZONE 'UTC')::date;   -- walking days are UTC days
  retention constant integer := 30;                  -- imap_walk_steps keeps 30 days
  from_day date; walking jsonb; enc jsonb; open_now jsonb; inv jsonb; cats jsonb; ads jsonb;
BEGIN
  PERFORM public.imap_admin_require('admin.read');
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 THEN RAISE EXCEPTION 'Days must be 1–90.' USING ERRCODE = '22023'; END IF;
  from_day := today - (p_days - 1);

  -- Walking per UTC day. Days older than the retention window are "unavailable" (null), not zero.
  SELECT jsonb_agg(jsonb_build_object(
           'day', d.day,
           'available', d.day > today - retention,
           'steps', CASE WHEN d.day > today - retention THEN coalesce(s.steps, 0) END,
           'walkers', CASE WHEN d.day > today - retention THEN coalesce(s.walkers, 0) END,
           'laps', CASE WHEN d.day > today - retention THEN coalesce(l.laps, 0) END)
         ORDER BY d.day)
    INTO walking
    FROM (SELECT generate_series(from_day, today, interval '1 day')::date AS day) d
    LEFT JOIN (SELECT st.walk_day, count(*)::int AS steps, count(DISTINCT st.citizen_id)::int AS walkers
                 FROM public.imap_walk_steps st WHERE st.walk_day BETWEEN from_day AND today GROUP BY st.walk_day) s ON s.walk_day = d.day
    LEFT JOIN (SELECT lc.walk_day, count(*)::int AS laps
                 FROM public.imap_lap_completions lc WHERE lc.walk_day BETWEEN from_day AND today GROUP BY lc.walk_day) l ON l.walk_day = d.day;

  -- Encounters assigned in the window, approved content only, by category and status.
  SELECT coalesce(jsonb_object_agg(x.category, jsonb_build_object(
           'assigned', x.total, 'resolved', x.resolved, 'open', x.open, 'cancelled', x.cancelled,
           'resolution_rate', CASE WHEN x.total - x.open > 0 THEN round(x.resolved::numeric / (x.total - x.open), 4) END)), '{}'::jsonb)
    INTO enc
    FROM (SELECT e.category, count(*)::int total,
                 count(*) FILTER (WHERE e.status = 'resolved')::int resolved,
                 count(*) FILTER (WHERE e.status = 'open')::int open,
                 count(*) FILTER (WHERE e.status = 'cancelled')::int cancelled
            FROM public.imap_encounters e
           WHERE e.walk_day BETWEEN from_day AND today AND e.content_status = 'approved'
           GROUP BY e.category) x;

  -- All currently unresolved encounters (any age), approved and fixture separately.
  SELECT jsonb_build_object(
           'approved', count(*) FILTER (WHERE e.content_status = 'approved')::int,
           'approved_older_than_1_day', count(*) FILTER (WHERE e.content_status = 'approved' AND e.assigned_at < now() - interval '1 day')::int,
           'fixture', count(*) FILTER (WHERE e.content_status = 'fixture')::int)
    INTO open_now FROM public.imap_encounters e WHERE e.status = 'open';

  -- Published inventory (counts only).
  SELECT coalesce(jsonb_object_agg(y.category, jsonb_build_object(
           'approved_total', y.approved_total, 'published_enabled', y.published_enabled, 'retired', y.retired)), '{}'::jsonb)
    INTO inv
    FROM (SELECT d.category,
                 count(*) FILTER (WHERE d.content_status = 'approved')::int approved_total,
                 count(*) FILTER (WHERE d.content_status = 'approved' AND d.enabled AND d.published_version IS NOT NULL)::int published_enabled,
                 count(*) FILTER (WHERE d.content_status = 'retired')::int retired
            FROM public.imap_encounter_definitions d GROUP BY d.category) y;

  SELECT jsonb_agg(jsonb_build_object('key', c.key, 'enabled', c.enabled, 'weight_bp', c.weight_bp,
           'cooldown_days', c.cooldown_days, 'disabled_reason', c.disabled_reason) ORDER BY c.sort_order)
    INTO cats FROM public.imap_encounter_categories c;

  SELECT jsonb_build_object(
           'live', count(*) FILTER (WHERE a.deleted_at IS NULL AND a.enabled AND a.starts_at <= now() AND (a.ends_at IS NULL OR a.ends_at > now()))::int,
           'scheduled', count(*) FILTER (WHERE a.deleted_at IS NULL AND a.enabled AND a.starts_at > now())::int,
           'disabled', count(*) FILTER (WHERE a.deleted_at IS NULL AND NOT a.enabled)::int,
           'expired', count(*) FILTER (WHERE a.deleted_at IS NULL AND a.enabled AND a.ends_at <= now())::int,
           'changes_in_window', (SELECT count(*)::int FROM public.imap_admin_audit au WHERE au.domain = 'billboards' AND au.at >= from_day))
    INTO ads FROM public.imap_ads a;

  RETURN jsonb_build_object(
    'generated_at', now(), 'days', p_days, 'from_day', from_day, 'to_day', today,
    'citizens_total', (SELECT count(*)::int FROM public.citizens),
    'walking', jsonb_build_object('retention_days', retention, 'by_day', walking,
       'note', CASE WHEN p_days > retention THEN 'Step history is kept for 30 days; older days are unavailable.' END),
    'encounters', jsonb_build_object('by_category', enc, 'open_now', open_now),
    'inventory', inv,
    'categories', cats,
    'billboards', ads,
    'unavailable', jsonb_build_array(
      jsonb_build_object('metric', 'economy', 'reason', 'Rewards and losses wait for the Phase 5 settlement changes.'),
      jsonb_build_object('metric', 'presence', 'reason', 'Multiplayer presence is not built yet.'),
      jsonb_build_object('metric', 'chat', 'reason', 'Building chat is not built yet.')));
END;
$$;

-- Add the analytics section to the server's section list (same owner rule; nothing else changes).
CREATE OR REPLACE FUNCTION public.imap_admin_whoami() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('is_owner', false); END IF;
  RETURN jsonb_build_object('is_owner', coalesce(public.is_owner_for_authenticated_user(NULL), false),
    'sections', CASE WHEN coalesce(public.is_owner_for_authenticated_user(NULL), false)
      THEN jsonb_build_array('overview', 'billboards', 'analytics', 'audit') ELSE '[]'::jsonb END);
END;
$$;

ALTER FUNCTION public.imap_admin_analytics(integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_admin_analytics(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.imap_admin_analytics(integer) TO authenticated;

COMMIT;
