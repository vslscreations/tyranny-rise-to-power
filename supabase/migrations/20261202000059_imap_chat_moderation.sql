-- Complete the existing newsroom-moderator/owner report workflow. No new moderator roles.
BEGIN;
CREATE FUNCTION public.imap_require_chat_moderator() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE citizen uuid;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required.' USING ERRCODE='28000'; END IF;
 IF NOT (coalesce(public.is_newsroom_moderator_for_authenticated_user(),false) OR coalesce(public.is_owner_for_authenticated_user(NULL),false)) THEN
  RAISE EXCEPTION 'Chat moderator access required.' USING ERRCODE='42501';
 END IF;
 SELECT id INTO citizen FROM public.citizens WHERE auth_user_id=auth.uid();
 IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen not found.' USING ERRCODE='42501'; END IF;
 RETURN citizen;
END $$;
CREATE FUNCTION public.imap_building_chat_reports(p_building_key text DEFAULT NULL,p_after bigint DEFAULT NULL,p_limit integer DEFAULT 25) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE items jsonb;
BEGIN
 PERFORM public.imap_require_chat_moderator();
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Limit must be 1–50.' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id),'[]'::jsonb) INTO items FROM (
  SELECT r.id,r.message_id,m.building_key,m.body,c.public_name AS author_name,reporter.public_name AS reporter_name,
   r.reason,r.created_at,m.deleted_at IS NOT NULL AS removed
  FROM public.imap_building_chat_reports r JOIN public.imap_building_chat_messages m ON m.id=r.message_id
  JOIN public.citizens c ON c.id=m.citizen_id JOIN public.citizens reporter ON reporter.id=r.reporter_citizen_id
  WHERE r.status='pending' AND (p_building_key IS NULL OR m.building_key=p_building_key) AND (p_after IS NULL OR r.id>p_after)
  ORDER BY r.id LIMIT p_limit
 ) r;
 RETURN jsonb_build_object('items',items,'next_cursor',CASE WHEN jsonb_array_length(items)=p_limit THEN (items->-1->>'id')::bigint ELSE NULL END);
END $$;
CREATE FUNCTION public.imap_building_chat_report_resolve(p_report_id bigint,p_action text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; report public.imap_building_chat_reports; msg public.imap_building_chat_messages; mid bigint; result jsonb;
BEGIN
 actor:=public.imap_require_chat_moderator();
 prior:=public.imap_admin_replay(p_request_id,p_reason,'chat.report.resolve',actor); IF prior IS NOT NULL THEN RETURN prior; END IF;
 IF p_action IS NULL OR p_action NOT IN ('remove','dismiss') THEN RAISE EXCEPTION 'Choose remove or dismiss.' USING ERRCODE='22023'; END IF;
 SELECT message_id INTO mid FROM public.imap_building_chat_reports WHERE id=p_report_id;
 -- Match the existing removal lock order: message first, then report rows.
 SELECT * INTO msg FROM public.imap_building_chat_messages WHERE id=mid FOR UPDATE;
 SELECT * INTO report FROM public.imap_building_chat_reports WHERE id=p_report_id FOR UPDATE;
 IF report.id IS NULL THEN RAISE EXCEPTION 'Report not found.' USING ERRCODE='P0002'; END IF;
 IF report.status<>'pending' THEN RAISE EXCEPTION 'Report already reviewed. Reload.' USING ERRCODE='40001'; END IF;
 IF p_action='remove' THEN
  UPDATE public.imap_building_chat_messages SET deleted_at=now(),deleted_by_citizen_id=actor,moderation_note=btrim(p_reason)
   WHERE id=mid AND deleted_at IS NULL;
  UPDATE public.imap_building_chat_reports SET status='reviewed',reviewed_at=now(),reviewed_by_citizen_id=actor WHERE message_id=mid AND status='pending';
 ELSE
  UPDATE public.imap_building_chat_reports SET status='dismissed',reviewed_at=now(),reviewed_by_citizen_id=actor WHERE id=p_report_id;
 END IF;
 result:=jsonb_build_object('report_id',p_report_id,'action',p_action,'message_removed',p_action='remove');
 RETURN public.imap_admin_record(p_request_id,actor,'chat.moderate','chat.report.resolve','buildings',p_report_id::text,p_reason,
  jsonb_build_object('status',report.status,'message_id',mid),jsonb_build_object('status',CASE WHEN p_action='remove' THEN 'reviewed' ELSE 'dismissed' END),result);
END $$;
CREATE INDEX imap_building_chat_reports_pending_id ON public.imap_building_chat_reports(id) WHERE status='pending';

CREATE OR REPLACE FUNCTION public.imap_enter_building(p_session_id uuid, p_building_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); citizen uuid; building public.imap_buildings; occupants integer; last_message bigint; chat_enabled boolean;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO building FROM public.imap_buildings WHERE key = p_building_key AND kind = 'landmark';
  IF building.key IS NULL THEN RAISE EXCEPTION 'Building not found.' USING ERRCODE = 'P0002'; END IF;
  UPDATE public.imap_presence_sessions SET location_kind = 'building', building_key = p_building_key,
      last_seen_at = now()
   WHERE session_id = p_session_id AND citizen_id = citizen AND ended_at IS NULL
     AND last_seen_at > now() - interval '135 seconds';
  IF NOT FOUND THEN RAISE EXCEPTION 'Presence session is no longer active.' USING ERRCODE = 'P0002'; END IF;
  SELECT count(*)::integer INTO occupants FROM (
    SELECT DISTINCT ON (s.citizen_id) s.citizen_id, s.location_kind, s.building_key,
      s.last_seen_at, s.started_at, s.session_id FROM public.imap_presence_sessions s
     WHERE s.ended_at IS NULL AND s.last_seen_at > now() - interval '135 seconds'
     ORDER BY s.citizen_id, s.last_seen_at DESC, s.started_at DESC, s.session_id DESC
  ) active WHERE active.location_kind = 'building' AND active.building_key = p_building_key;
  chat_enabled := public.imap_catalog_feature_enabled(p_building_key, 'chat');
  IF chat_enabled THEN
    SELECT max(id) INTO last_message FROM public.imap_building_chat_messages WHERE building_key = p_building_key AND deleted_at IS NULL;
  END IF;
  RETURN jsonb_build_object('building_key', p_building_key, 'occupants', occupants,
    'can_moderate', (coalesce(public.is_newsroom_moderator_for_authenticated_user(),false) OR coalesce(public.is_owner_for_authenticated_user(NULL),false)), 'chat_enabled', chat_enabled, 'last_message_id', last_message);
END;
$$;
ALTER FUNCTION public.imap_require_chat_moderator() OWNER TO postgres;
ALTER FUNCTION public.imap_building_chat_reports(text,bigint,integer) OWNER TO postgres;
ALTER FUNCTION public.imap_building_chat_report_resolve(bigint,text,text,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_require_chat_moderator(),public.imap_building_chat_reports(text,bigint,integer),public.imap_building_chat_report_resolve(bigint,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.imap_building_chat_reports(text,bigint,integer),public.imap_building_chat_report_resolve(bigint,text,text,uuid) TO authenticated;
COMMIT;
