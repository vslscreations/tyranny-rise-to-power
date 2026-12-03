-- Citizens inside a building are not on the street: the city presence feed hides them.
--  * The street snapshot excludes building occupants.
--  * Any 'upsert' queued for an occupant (heartbeat, walk) is sent as 'leave' instead.
--  * Entering a building sends 'leave' at once; leaving sends 'upsert' at the current square.
--    Both bump the presence version so clients order them after earlier events.
-- No new mechanics, no new data: same privacy (anonymous presence id, square, sector only),
-- same 135 s expiry, same 1000-member cap.

CREATE OR REPLACE FUNCTION public.imap_presence_queue(p_presence uuid, p_sector smallint, p_kind text, p_square smallint, p_version bigint)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 WITH k AS (
   SELECT CASE WHEN p_kind = 'upsert' AND EXISTS (SELECT 1 FROM public.imap_presence pr
                 WHERE pr.presence_id = p_presence AND pr.location_kind = 'building')
               THEN 'leave' ELSE p_kind END AS kind
 )
 INSERT INTO public.imap_presence_outbox(presence_id,sector,event_kind,current_square,version,last_seen_at,queued_at)
 SELECT p_presence,p_sector,k.kind,CASE WHEN k.kind = 'leave' THEN NULL ELSE p_square END,p_version,clock_timestamp(),clock_timestamp() FROM k
 ON CONFLICT(presence_id,sector) DO UPDATE SET event_kind=EXCLUDED.event_kind,current_square=EXCLUDED.current_square,
 version=EXCLUDED.version,last_seen_at=EXCLUDED.last_seen_at
 WHERE EXCLUDED.version>=imap_presence_outbox.version
$function$;

CREATE OR REPLACE FUNCTION public.imap_reconcile_building_location(p_citizen uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE location text; building text; row_ public.imap_presence;
BEGIN
  SELECT s.location_kind, s.building_key INTO location, building
    FROM public.imap_presence_sessions s
   WHERE s.citizen_id = p_citizen AND s.ended_at IS NULL
     AND s.last_seen_at > now() - interval '135 seconds'
   ORDER BY s.last_seen_at DESC, s.started_at DESC, s.session_id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.imap_presence SET location_kind = location, building_key = building,
         version = CASE WHEN location_kind IS DISTINCT FROM location THEN version + 1 ELSE version END
   WHERE citizen_id = p_citizen AND (location_kind IS DISTINCT FROM location OR building_key IS DISTINCT FROM building)
   RETURNING * INTO row_;
  IF row_.presence_id IS NOT NULL THEN
    -- queue() turns this into 'leave' while the citizen is inside a building.
    PERFORM public.imap_presence_queue(row_.presence_id, row_.sector, 'upsert', row_.current_square, row_.version);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.imap_presence_snapshot(p_sectors smallint[] DEFAULT NULL::smallint[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE uid uuid := auth.uid(); citizen uuid; n integer; members jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;
  IF p_sectors IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(p_sectors) s WHERE s < 0 OR s > 7) THEN
    RAISE EXCEPTION 'Invalid presence sector.' USING ERRCODE = '22023';
  END IF;
  PERFORM public.imap_presence_sweep();
  SELECT online_count INTO n FROM public.imap_presence_stats WHERE singleton;
  SELECT coalesce(jsonb_agg(jsonb_build_object('presence_id', x.presence_id,
      'square', x.current_square, 'sector', x.sector, 'version', x.version,
      'last_seen_at', x.last_seen_at) ORDER BY x.presence_id), '[]'::jsonb)
    INTO members FROM (
      SELECT p.presence_id, p.current_square, p.sector, p.version, p.last_seen_at
        FROM public.imap_presence p
        JOIN public.imap_presence_sessions s ON s.citizen_id = p.citizen_id
       WHERE p.citizen_id <> citizen AND s.ended_at IS NULL
         AND p.location_kind = 'street'
         AND s.last_seen_at > now() - interval '135 seconds'
         AND p.last_seen_at > now() - interval '135 seconds'
         AND (p_sectors IS NULL OR p.sector = ANY(p_sectors))
       GROUP BY p.presence_id, p.current_square, p.sector, p.version, p.last_seen_at
       ORDER BY p.presence_id LIMIT 1000
    ) x;
  RETURN jsonb_build_object('online_count', coalesce(n, 0), 'members', members,
    'snapshot_at', now(), 'heartbeat_ms', 45000, 'ttl_ms', 135000);
END;
$function$;
