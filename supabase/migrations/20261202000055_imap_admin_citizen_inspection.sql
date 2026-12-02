-- D22: owner-only, reasoned, audited inspection of an individual citizen's iMap activity.
-- Exposes gameplay metadata and settlements only; never content, messages, credentials, or auth data.
BEGIN;

DO $$ BEGIN
  IF to_regclass('public.imap_walk_steps') IS NULL OR to_regclass('public.imap_lap_completions') IS NULL
     OR to_regclass('public.imap_encounters') IS NULL OR to_regclass('public.imap_reward_ledger') IS NULL
     OR to_regprocedure('public.imap_admin_record(uuid,uuid,text,text,text,text,text,jsonb,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Citizen inspection requires iMap walking, encounter, reward, and admin audit migrations.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.imap_admin_require(p_capability text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); cid uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required.' USING ERRCODE = '28000'; END IF;
  IF p_capability IS NULL OR p_capability NOT IN ('admin.read', 'billboards.manage', 'config.billboards',
      'config.buildings', 'citizens.inspect', 'audit.read') THEN
    RAISE EXCEPTION 'Unknown capability.' USING ERRCODE = '22023';
  END IF;
  IF NOT coalesce(public.is_owner_for_authenticated_user(NULL), false) THEN
    RAISE EXCEPTION 'Owner access required.' USING ERRCODE = '42501';
  END IF;
  SELECT c.id INTO cid FROM public.citizens c WHERE c.auth_user_id = uid;
  IF cid IS NULL THEN RAISE EXCEPTION 'Owner citizen record not found.' USING ERRCODE = '42501'; END IF;
  RETURN cid;
END;
$$;

CREATE OR REPLACE FUNCTION public.imap_admin_whoami() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('is_owner', false); END IF;
  RETURN jsonb_build_object('is_owner', coalesce(public.is_owner_for_authenticated_user(NULL), false),
    'sections', CASE WHEN coalesce(public.is_owner_for_authenticated_user(NULL), false)
      THEN jsonb_build_array('overview', 'encounters', 'economy', 'walking', 'citizens', 'buildings', 'billboards', 'analytics', 'audit')
      ELSE '[]'::jsonb END);
END;
$$;

CREATE FUNCTION public.imap_admin_citizen_inspection(p_citizen_id uuid, p_days integer, p_reason text, p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; citizen record; today date := (now() AT TIME ZONE 'UTC')::date;
  from_day date; retained_from date; result jsonb; access_scope jsonb; receipt jsonb;
BEGIN
  actor := public.imap_admin_require('citizens.inspect');
  IF p_citizen_id IS NULL THEN RAISE EXCEPTION 'Choose a citizen.' USING ERRCODE = '22023'; END IF;
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 THEN RAISE EXCEPTION 'Inspection period must be 1–90 days.' USING ERRCODE = '22023'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 5 AND 300 THEN RAISE EXCEPTION 'A reason of 5–300 characters is required.' USING ERRCODE = '22023'; END IF;
  SELECT c.id, c.public_name INTO citizen FROM public.citizens c WHERE c.id = p_citizen_id;
  IF citizen.id IS NULL THEN RAISE EXCEPTION 'Citizen not found.' USING ERRCODE = 'P0002'; END IF;
  from_day := today - (p_days - 1);
  retained_from := greatest(from_day, today - 29);
  access_scope := jsonb_build_object('from_day', from_day, 'to_day', today, 'days', p_days,
    'categories', jsonb_build_array('walking', 'encounters', 'rewards'));
  prior := public.imap_admin_replay(p_request_id, p_reason, 'citizen.inspect', actor);
  IF prior IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.imap_admin_audit a WHERE a.request_id = p_request_id
      AND a.target_id = p_citizen_id::text AND a.after = access_scope) THEN
    RAISE EXCEPTION 'This request id was used for a different inspection.' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_build_object(
    'citizen', jsonb_build_object('id', citizen.id, 'public_name', citizen.public_name),
    'from_day', from_day, 'to_day', today,
    'walking', jsonb_build_object(
      'available_from', retained_from,
      'unavailable_before', CASE WHEN from_day < retained_from THEN from_day ELSE NULL END,
      'by_day', coalesce((SELECT jsonb_agg(jsonb_build_object('day', d.walk_day, 'steps', d.steps) ORDER BY d.walk_day DESC)
        FROM (SELECT st.walk_day, count(*)::integer AS steps FROM public.imap_walk_steps st
          WHERE st.citizen_id = p_citizen_id AND st.walk_day BETWEEN retained_from AND today GROUP BY st.walk_day) d), '[]'::jsonb),
      'laps', coalesce((SELECT jsonb_agg(jsonb_build_object('day', l.walk_day, 'lap_number', l.lap_number,
          'completed_at', l.completed_at) ORDER BY l.walk_day DESC, l.lap_number DESC)
        FROM public.imap_lap_completions l WHERE l.citizen_id = p_citizen_id AND l.walk_day BETWEEN from_day AND today), '[]'::jsonb)),
    'encounters', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'category', e.category, 'status', e.status,
        'content_status', e.content_status, 'walk_day', e.walk_day, 'step_number', e.step_number, 'assigned_at', e.assigned_at,
        'resolved_at', e.resolved_at) ORDER BY e.assigned_at DESC)
      FROM public.imap_encounters e WHERE e.citizen_id = p_citizen_id AND e.walk_day BETWEEN from_day AND today), '[]'::jsonb),
    'rewards', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'category', r.category, 'status', r.status,
        'reason', r.reason, 'cash', r.cash, 'xp', r.xp, 'walk_day', r.walk_day, 'created_at', r.created_at)
        ORDER BY r.created_at DESC) FROM public.imap_reward_ledger r
        WHERE r.citizen_id = p_citizen_id AND r.walk_day BETWEEN from_day AND today), '[]'::jsonb))
  INTO result;

  IF prior IS NULL THEN
    receipt := public.imap_admin_record(p_request_id, actor, 'citizens.inspect', 'citizen.inspect', 'citizens',
      p_citizen_id::text, p_reason, NULL, access_scope, jsonb_build_object('scope', access_scope));
  ELSE
    receipt := prior;
  END IF;
  RETURN result || jsonb_build_object('audit_id', receipt->'audit_id', 'replayed', coalesce((receipt->>'replayed')::boolean, false));
END;
$$;

ALTER FUNCTION public.imap_admin_require(text) OWNER TO postgres;
ALTER FUNCTION public.imap_admin_whoami() OWNER TO postgres;
ALTER FUNCTION public.imap_admin_citizen_inspection(uuid, integer, text, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_admin_citizen_inspection(uuid, integer, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.imap_admin_citizen_inspection(uuid, integer, text, uuid) TO authenticated;

COMMIT;
