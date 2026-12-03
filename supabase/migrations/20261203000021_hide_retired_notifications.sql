-- Hide previously generated non-social notifications from the feed and the unread badge.
-- Rows are kept (not deleted); only the two read functions filter them. Same retired set as 00017.
CREATE OR REPLACE FUNCTION public.game_notification_retired(p_event_key text, p_title text)
 RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $f$
  SELECT coalesce(p_event_key, '') ~ '^(casino|purchase|stock-trade|reward|clock-in|level-reward|settings):'
      OR coalesce(p_title, '') = 'Citizen profile updated';
$f$;
REVOKE ALL ON FUNCTION public.game_notification_retired(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.game_notification_retired(text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_game_notification_unread_count()
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE citizen uuid; registered timestamptz; result bigint;
BEGIN
  SELECT c.id, c.registration_date INTO citizen, registered
    FROM public.citizens c WHERE c.auth_user_id = auth.uid();
  IF citizen IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
  SELECT count(*) INTO result FROM public.game_notifications n
    WHERE (n.recipient_id = citizen OR
      (n.recipient_id IS NULL AND n.created_at >= coalesce(registered, '-infinity'::timestamptz)))
    AND NOT public.game_notification_retired(n.event_key, n.title)
    AND NOT EXISTS (SELECT 1 FROM public.game_notification_reads r
      WHERE r.citizen_id = citizen AND r.notification_id = n.id);
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_game_notifications(p_offset integer DEFAULT 0, p_unread_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_citizen uuid; v_registered timestamptz; v_result jsonb;
BEGIN
  SELECT c.id, c.registration_date INTO v_citizen, v_registered
  FROM public.citizens c WHERE c.auth_user_id = auth.uid();
  IF v_citizen IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
  IF p_offset IS NULL OR p_offset < 0 OR p_offset > 100000 THEN RAISE EXCEPTION 'Invalid offset.'; END IF;
  WITH visible AS (
    SELECT n.*, r.read_at
    FROM public.game_notifications n
    LEFT JOIN public.game_notification_reads r ON r.notification_id=n.id AND r.citizen_id=v_citizen
    WHERE (n.recipient_id=v_citizen OR (n.recipient_id IS NULL AND n.created_at >= coalesce(v_registered, '-infinity'::timestamptz)))
      AND NOT public.game_notification_retired(n.event_key, n.title)
  ), page AS (
    SELECT * FROM visible WHERE NOT p_unread_only OR read_at IS NULL
    ORDER BY created_at DESC, id DESC LIMIT 41 OFFSET p_offset
  )
  SELECT jsonb_build_object(
    'server_time', now(),
    'items', coalesce((SELECT jsonb_agg(to_jsonb(p) - 'recipient_id' - 'event_key' ORDER BY created_at DESC, id DESC)
      FROM (SELECT * FROM page ORDER BY created_at DESC, id DESC LIMIT 40) p),'[]'::jsonb),
    'has_more', (SELECT count(*) > 40 FROM page),
    'unread_count', (SELECT count(*) FROM visible WHERE read_at IS NULL)
  ) INTO v_result;
  RETURN v_result;
END;
$function$;
NOTIFY pgrst, 'reload schema';
