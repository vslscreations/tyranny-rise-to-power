-- Building occupancy follows active presence sessions; room chat is private and opt-in by building.
BEGIN;

DO $$ BEGIN
  IF to_regclass('public.imap_presence_sessions') IS NULL OR to_regclass('public.imap_presence') IS NULL
     OR to_regprocedure('public.is_newsroom_moderator_for_authenticated_user()') IS NULL THEN
    RAISE EXCEPTION 'iMap building chat requires active presence and newsroom moderation.';
  END IF;
  IF to_regclass('public.imap_buildings') IS NULL OR to_regclass('public.imap_building_features') IS NULL
     OR to_regprocedure('public.imap_catalog_feature_enabled(text,text)') IS NULL THEN
    RAISE EXCEPTION 'iMap building chat requires the shared building catalog.';
  END IF;
  IF to_regclass('realtime.messages') IS NULL OR to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NULL THEN
    RAISE EXCEPTION 'iMap building chat requires private Realtime broadcasts.';
  END IF;
END $$;

UPDATE public.imap_building_features SET status = CASE
  WHEN building_key IN ('townhall', 'nightclub') THEN 'enabled' ELSE 'disabled' END
 WHERE feature = 'chat';

ALTER TABLE public.imap_presence_sessions
  ADD COLUMN location_kind text NOT NULL DEFAULT 'street' CHECK (location_kind IN ('street', 'building')),
  ADD COLUMN building_key text REFERENCES public.imap_buildings(key);
ALTER TABLE public.imap_presence_sessions ADD CONSTRAINT imap_presence_session_location_check
  CHECK ((location_kind = 'building') = (building_key IS NOT NULL));
CREATE INDEX imap_presence_sessions_location ON public.imap_presence_sessions
  (building_key, last_seen_at DESC) WHERE ended_at IS NULL AND location_kind = 'building';

ALTER TABLE public.imap_presence
  ADD COLUMN location_kind text NOT NULL DEFAULT 'street' CHECK (location_kind IN ('street', 'building')),
  ADD COLUMN building_key text REFERENCES public.imap_buildings(key);
ALTER TABLE public.imap_presence ADD CONSTRAINT imap_presence_location_check
  CHECK ((location_kind = 'building') = (building_key IS NOT NULL));

CREATE FUNCTION public.imap_reconcile_building_location(p_citizen uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE location text; building text;
BEGIN
  SELECT s.location_kind, s.building_key INTO location, building
    FROM public.imap_presence_sessions s
   WHERE s.citizen_id = p_citizen AND s.ended_at IS NULL
     AND s.last_seen_at > now() - interval '135 seconds'
   ORDER BY s.last_seen_at DESC, s.started_at DESC, s.session_id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.imap_presence SET location_kind = location, building_key = building
   WHERE citizen_id = p_citizen;
END;
$$;

CREATE FUNCTION public.imap_presence_location_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.imap_reconcile_building_location(NEW.citizen_id);
  RETURN NULL;
END;
$$;
CREATE TRIGGER imap_presence_session_location_reconcile
  AFTER INSERT OR UPDATE OF last_seen_at, location_kind, building_key, ended_at
  ON public.imap_presence_sessions FOR EACH ROW
  EXECUTE FUNCTION public.imap_presence_location_changed();

CREATE FUNCTION public.imap_building_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); citizen uuid; result jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', b.key, 'name', b.name,
      'chat_enabled', public.imap_catalog_feature_enabled(b.key, 'chat'), 'occupants', coalesce(o.occupants, 0)) ORDER BY b.map_row, b.map_col), '[]'::jsonb)
    INTO result FROM public.imap_buildings b
    LEFT JOIN (
      SELECT building_key, count(*)::integer AS occupants FROM (
        SELECT DISTINCT ON (s.citizen_id) s.citizen_id, s.building_key
          FROM public.imap_presence_sessions s
         WHERE s.ended_at IS NULL AND s.last_seen_at > now() - interval '135 seconds'
         ORDER BY s.citizen_id, s.last_seen_at DESC, s.started_at DESC, s.session_id DESC
      ) current_location WHERE building_key IS NOT NULL GROUP BY building_key
    ) o ON o.building_key = b.key
     WHERE b.kind = 'landmark';
  RETURN jsonb_build_object('items', result, 'server_now', now());
END;
$$;

CREATE FUNCTION public.imap_building_occupants(p_building_key text, p_after uuid DEFAULT NULL, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); citizen uuid; items jsonb; cursor_id uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;
  IF p_building_key IS NULL OR NOT EXISTS (SELECT 1 FROM public.imap_buildings WHERE key = p_building_key AND kind = 'landmark') THEN
    RAISE EXCEPTION 'Building not found.' USING ERRCODE = 'P0002';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Limit must be 1–100.' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('citizen_id', x.id, 'public_name', x.public_name)
      ORDER BY x.id), '[]'::jsonb) INTO items FROM (
    SELECT c.id, c.public_name FROM (
      SELECT DISTINCT ON (s.citizen_id) s.citizen_id, s.location_kind, s.building_key,
        s.last_seen_at, s.started_at, s.session_id
        FROM public.imap_presence_sessions s
       WHERE s.ended_at IS NULL AND s.last_seen_at > now() - interval '135 seconds'
       ORDER BY s.citizen_id, s.last_seen_at DESC, s.started_at DESC, s.session_id DESC
    ) active JOIN public.citizens c ON c.id = active.citizen_id
     WHERE active.location_kind = 'building' AND active.building_key = p_building_key
       AND (p_after IS NULL OR c.id > p_after)
     ORDER BY c.id LIMIT p_limit
  ) x JOIN public.citizens c ON c.id = x.id;
  IF jsonb_array_length(items) > 0 THEN cursor_id := (items -> -1 ->> 'citizen_id')::uuid; END IF;
  RETURN jsonb_build_object('items', items, 'next_cursor', cursor_id);
END;
$$;

CREATE FUNCTION public.imap_enter_building(p_session_id uuid, p_building_key text) RETURNS jsonb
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
    'chat_enabled', chat_enabled, 'last_message_id', last_message);
END;
$$;

CREATE FUNCTION public.imap_leave_building(p_session_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); citizen uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;
  UPDATE public.imap_presence_sessions SET location_kind = 'street', building_key = NULL, last_seen_at = now()
   WHERE session_id = p_session_id AND citizen_id = citizen AND ended_at IS NULL;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE TABLE public.imap_building_chat_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  building_key text NOT NULL REFERENCES public.imap_buildings(key),
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 500),
  client_msg_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by_citizen_id uuid REFERENCES public.citizens(id) ON DELETE SET NULL,
  moderation_note text,
  UNIQUE (citizen_id, client_msg_id),
  CHECK ((deleted_at IS NULL) = (deleted_by_citizen_id IS NULL))
);
CREATE INDEX imap_building_chat_history ON public.imap_building_chat_messages (building_key, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX imap_building_chat_rate ON public.imap_building_chat_messages (citizen_id, created_at DESC);

CREATE TABLE public.imap_building_chat_reports (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  message_id bigint NOT NULL REFERENCES public.imap_building_chat_messages(id) ON DELETE CASCADE,
  reporter_citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reviewed', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by_citizen_id uuid REFERENCES public.citizens(id) ON DELETE SET NULL,
  UNIQUE (message_id, reporter_citizen_id)
);
CREATE INDEX imap_building_chat_reports_pending ON public.imap_building_chat_reports (created_at, id) WHERE status = 'pending';

ALTER TABLE public.imap_buildings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_building_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_building_chat_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_buildings, public.imap_building_chat_messages, public.imap_building_chat_reports FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.imap_building_chat_messages_id_seq, public.imap_building_chat_reports_id_seq FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.imap_building_chat_can_access(p_citizen uuid, p_building text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.imap_catalog_feature_enabled(p_building, 'chat')
    AND EXISTS (SELECT 1 FROM public.imap_presence_sessions s
      WHERE s.citizen_id = p_citizen AND s.location_kind = 'building' AND s.building_key = p_building
        AND s.ended_at IS NULL AND s.last_seen_at > now() - interval '135 seconds');
$$;

CREATE FUNCTION public.imap_building_chat_history(p_building_key text, p_before_id bigint DEFAULT NULL, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); citizen uuid; items jsonb; cursor_id bigint;
BEGIN
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF uid IS NULL OR citizen IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  IF NOT public.imap_building_chat_can_access(citizen, p_building_key) THEN RAISE EXCEPTION 'Enter the building to read chat.' USING ERRCODE = '42501'; END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Limit must be 1–100.' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'body', x.body, 'public_name', x.public_name,
      'created_at', x.created_at) ORDER BY x.id), '[]'::jsonb) INTO items FROM (
    SELECT m.id, m.body, c.public_name, m.created_at FROM public.imap_building_chat_messages m
      JOIN public.citizens c ON c.id = m.citizen_id
     WHERE m.building_key = p_building_key AND m.deleted_at IS NULL AND (p_before_id IS NULL OR m.id < p_before_id)
     ORDER BY m.id DESC LIMIT p_limit
  ) x;
  IF jsonb_array_length(items) > 0 THEN cursor_id := (items -> 0 ->> 'id')::bigint; END IF;
  RETURN jsonb_build_object('items', items, 'next_cursor', cursor_id);
END;
$$;

CREATE FUNCTION public.imap_building_chat_send(p_building_key text, p_body text, p_client_msg_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); citizen uuid; clean_body text; prior public.imap_building_chat_messages; sent public.imap_building_chat_messages; clean_controls text;
BEGIN
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF uid IS NULL OR citizen IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  IF p_client_msg_id IS NULL THEN RAISE EXCEPTION 'Message id is required.' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(citizen::text, 52008));
  SELECT * INTO prior FROM public.imap_building_chat_messages WHERE citizen_id = citizen AND client_msg_id = p_client_msg_id;
  IF prior.id IS NOT NULL THEN
    IF prior.building_key <> p_building_key OR prior.body <> btrim(coalesce(p_body, '')) THEN
      RAISE EXCEPTION 'Message id was already used for different content.' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('id', prior.id, 'body', prior.body, 'created_at', prior.created_at, 'replayed', true);
  END IF;
  IF NOT public.imap_building_chat_can_access(citizen, p_building_key) THEN RAISE EXCEPTION 'Enter the building to chat.' USING ERRCODE = '42501'; END IF;
  clean_controls := translate(coalesce(p_body, ''),
    chr(1)||chr(2)||chr(3)||chr(4)||chr(5)||chr(6)||chr(7)||chr(8)||chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(14)||chr(15)||chr(16)||chr(17)||chr(18)||chr(19)||chr(20)||chr(21)||chr(22)||chr(23)||chr(24)||chr(25)||chr(26)||chr(27)||chr(28)||chr(29)||chr(30)||chr(31)||chr(127), '');
  clean_body := btrim(clean_controls);
  IF length(clean_body) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Message must contain 1–500 characters.' USING ERRCODE = '22023'; END IF;
  IF (SELECT count(*) FROM public.imap_building_chat_messages WHERE citizen_id = citizen AND created_at > now() - interval '10 seconds') >= 5 THEN
    RAISE EXCEPTION 'Chat rate limit reached.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.imap_building_chat_messages WHERE citizen_id = citizen AND body = clean_body
      AND created_at > now() - interval '30 seconds') THEN RAISE EXCEPTION 'Please do not repeat the same message.' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.imap_building_chat_messages (building_key, citizen_id, body, client_msg_id)
    VALUES (p_building_key, citizen, clean_body, p_client_msg_id) RETURNING * INTO sent;
  RETURN jsonb_build_object('id', sent.id, 'body', sent.body, 'created_at', sent.created_at, 'replayed', false);
END;
$$;

CREATE FUNCTION public.imap_building_chat_report(p_message_id bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); citizen uuid; msg public.imap_building_chat_messages; report public.imap_building_chat_reports;
BEGIN
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF uid IS NULL OR citizen IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT * INTO msg FROM public.imap_building_chat_messages WHERE id = p_message_id AND deleted_at IS NULL;
  IF msg.id IS NULL THEN RAISE EXCEPTION 'Message not found.' USING ERRCODE = 'P0002'; END IF;
  IF msg.citizen_id = citizen THEN RAISE EXCEPTION 'You cannot report your own message.' USING ERRCODE = '22023'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'Report reason must contain 5–500 characters.' USING ERRCODE = '22023'; END IF;
  IF NOT public.imap_building_chat_can_access(citizen, msg.building_key) THEN RAISE EXCEPTION 'Enter the building to report chat.' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.imap_building_chat_reports (message_id, reporter_citizen_id, reason)
    VALUES (msg.id, citizen, btrim(p_reason)) ON CONFLICT (message_id, reporter_citizen_id) DO NOTHING RETURNING * INTO report;
  IF report.id IS NULL THEN SELECT * INTO report FROM public.imap_building_chat_reports WHERE message_id = msg.id AND reporter_citizen_id = citizen; END IF;
  RETURN jsonb_build_object('report_id', report.id, 'status', report.status);
END;
$$;

CREATE FUNCTION public.imap_building_chat_remove(p_message_id bigint, p_reason text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); citizen uuid; msg public.imap_building_chat_messages; moderator boolean;
BEGIN
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF uid IS NULL OR citizen IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT * INTO msg FROM public.imap_building_chat_messages WHERE id = p_message_id FOR UPDATE;
  IF msg.id IS NULL THEN RAISE EXCEPTION 'Message not found.' USING ERRCODE = 'P0002'; END IF;
  moderator := public.is_newsroom_moderator_for_authenticated_user();
  IF msg.citizen_id <> citizen AND NOT moderator THEN RAISE EXCEPTION 'You may only remove your own message.' USING ERRCODE = '42501'; END IF;
  IF msg.deleted_at IS NULL THEN
    UPDATE public.imap_building_chat_messages SET deleted_at = now(), deleted_by_citizen_id = citizen,
      moderation_note = CASE WHEN moderator THEN left(btrim(coalesce(p_reason, 'Removed by newsroom moderator')), 500) ELSE 'Removed by author' END
     WHERE id = msg.id;
    IF moderator THEN
      UPDATE public.imap_building_chat_reports SET status = 'reviewed', reviewed_at = now(), reviewed_by_citizen_id = citizen
       WHERE message_id = msg.id AND status = 'pending';
    END IF;
  END IF;
  RETURN true;
END;
$$;

CREATE FUNCTION public.imap_building_chat_broadcast() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT c.public_name INTO n FROM public.citizens c WHERE c.id = NEW.citizen_id;
    PERFORM realtime.send(jsonb_build_object('id', NEW.id, 'body', NEW.body,
      'public_name', coalesce(n.public_name, 'Citizen'), 'created_at', NEW.created_at),
      'message', 'imap-building:' || NEW.building_key, true);
  ELSIF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    PERFORM realtime.send(jsonb_build_object('id', NEW.id), 'removed', 'imap-building:' || NEW.building_key, true);
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER imap_building_chat_broadcast_insert AFTER INSERT ON public.imap_building_chat_messages
  FOR EACH ROW EXECUTE FUNCTION public.imap_building_chat_broadcast();
CREATE TRIGGER imap_building_chat_broadcast_remove AFTER UPDATE OF deleted_at ON public.imap_building_chat_messages
  FOR EACH ROW EXECUTE FUNCTION public.imap_building_chat_broadcast();

CREATE POLICY imap_building_chat_receive ON realtime.messages FOR SELECT TO authenticated
USING (extension = 'broadcast' AND topic = (SELECT realtime.topic()) AND topic ~ '^imap-building:[a-z][a-z0-9_-]{1,39}$'
  AND EXISTS (SELECT 1 FROM public.imap_buildings b JOIN public.imap_presence_sessions s
      ON s.building_key = b.key AND s.location_kind = 'building'
     WHERE public.imap_catalog_feature_enabled(b.key, 'chat') AND topic = 'imap-building:' || b.key
       AND s.ended_at IS NULL AND s.last_seen_at > now() - interval '135 seconds'
       AND EXISTS (SELECT 1 FROM public.citizens c WHERE c.id = s.citizen_id AND c.auth_user_id = (SELECT auth.uid()))));

DO $$ DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'imap_reconcile_building_location(uuid)', 'imap_presence_location_changed()',
    'imap_building_summary()', 'imap_building_occupants(text,uuid,integer)', 'imap_enter_building(uuid,text)',
    'imap_leave_building(uuid)', 'imap_building_chat_can_access(uuid,text)',
    'imap_building_chat_history(text,bigint,integer)', 'imap_building_chat_send(text,text,uuid)',
    'imap_building_chat_report(bigint,text)', 'imap_building_chat_remove(bigint,text)', 'imap_building_chat_broadcast()'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', fn);
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.imap_reconcile_building_location(uuid), public.imap_presence_location_changed(),
  public.imap_building_chat_can_access(uuid,text), public.imap_building_chat_broadcast()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.imap_building_summary(), public.imap_building_occupants(text,uuid,integer),
  public.imap_enter_building(uuid,text), public.imap_leave_building(uuid),
  public.imap_building_chat_history(text,bigint,integer), public.imap_building_chat_send(text,text,uuid),
  public.imap_building_chat_report(bigint,text), public.imap_building_chat_remove(bigint,text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.imap_building_summary(), public.imap_building_occupants(text,uuid,integer),
  public.imap_enter_building(uuid,text), public.imap_leave_building(uuid),
  public.imap_building_chat_history(text,bigint,integer), public.imap_building_chat_send(text,text,uuid),
  public.imap_building_chat_report(bigint,text), public.imap_building_chat_remove(bigint,text)
  TO authenticated;

COMMIT;