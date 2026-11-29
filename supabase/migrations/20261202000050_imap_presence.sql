-- iMap presence: visible, signed-in citizens only. Position updates are coalesced by
-- sector and emitted in 10-second batches; the roster is never client-authored.
-- Requires the walking engine and private Realtime support (0047, 0049).
BEGIN;

DO $$ BEGIN
  IF to_regclass('public.imap_walk_state') IS NULL OR to_regprocedure('public.imap_get_walk_state()') IS NULL THEN
    RAISE EXCEPTION 'iMap presence requires the walking engine.';
  END IF;
  IF to_regclass('realtime.messages') IS NULL OR to_regprocedure('realtime.topic()') IS NULL THEN
    RAISE EXCEPTION 'iMap presence requires private Realtime broadcasts.';
  END IF;
END $$;

CREATE TABLE public.imap_presence_sessions (
  session_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  end_reason text CHECK (end_reason IN ('leave', 'expired', 'replaced')),
  CHECK ((ended_at IS NULL) = (end_reason IS NULL))
) WITH (fillfactor = 70);
CREATE INDEX imap_presence_sessions_open_citizen ON public.imap_presence_sessions (citizen_id)
  WHERE ended_at IS NULL;

CREATE TABLE public.imap_presence (
  citizen_id uuid PRIMARY KEY REFERENCES public.citizens(id) ON DELETE CASCADE,
  presence_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  current_square smallint NOT NULL CHECK (current_square BETWEEN 1 AND 40),
  sector smallint NOT NULL CHECK (sector BETWEEN 0 AND 7),
  since timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0)
) WITH (fillfactor = 70);
CREATE INDEX imap_presence_sector ON public.imap_presence (sector, presence_id);

CREATE TABLE public.imap_presence_stats (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  online_count integer NOT NULL DEFAULT 0 CHECK (online_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.imap_presence_stats DEFAULT VALUES;

CREATE TABLE public.imap_presence_outbox (
  presence_id uuid NOT NULL,
  sector smallint NOT NULL CHECK (sector BETWEEN 0 AND 7),
  event_kind text NOT NULL CHECK (event_kind IN ('upsert', 'leave')),
  current_square smallint CHECK (current_square BETWEEN 1 AND 40),
  version bigint NOT NULL CHECK (version > 0),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  queued_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (presence_id, sector),
  CHECK ((event_kind = 'upsert') = (current_square IS NOT NULL))
);
CREATE INDEX imap_presence_outbox_queued ON public.imap_presence_outbox (queued_at, sector);

ALTER TABLE public.imap_presence_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_presence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_presence_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_presence_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_presence_sessions, public.imap_presence, public.imap_presence_stats,
  public.imap_presence_outbox FROM PUBLIC, anon, authenticated, service_role;

-- Private receive-only topics: the global count and only the spatial sectors needed by the client.
CREATE POLICY imap_presence_receive_live_city ON realtime.messages
FOR SELECT TO authenticated
USING (
  extension = 'broadcast'
  AND topic = (SELECT realtime.topic())
  AND (topic = 'imap-city:stats' OR topic ~ '^imap-city:[0-7]$')
  AND EXISTS (
    SELECT 1
      FROM public.imap_presence_sessions s
      JOIN public.citizens c ON c.id = s.citizen_id
     WHERE c.auth_user_id = (SELECT auth.uid())
       AND s.ended_at IS NULL
       AND s.last_seen_at > now() - interval '135 seconds'
  )
);

CREATE FUNCTION public.imap_presence_queue(p_presence uuid, p_sector smallint, p_kind text,
  p_square smallint, p_version bigint) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.imap_presence_outbox
    (presence_id, sector, event_kind, current_square, version, last_seen_at, queued_at)
  VALUES (p_presence, p_sector, p_kind, p_square, p_version, now(), now())
  ON CONFLICT (presence_id, sector) DO UPDATE
    SET event_kind = EXCLUDED.event_kind, current_square = EXCLUDED.current_square,
        version = EXCLUDED.version, last_seen_at = EXCLUDED.last_seen_at, queued_at = EXCLUDED.queued_at;
$$;

CREATE FUNCTION public.imap_presence_emit_count() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n integer;
BEGIN
  SELECT online_count INTO n FROM public.imap_presence_stats WHERE singleton;
  PERFORM realtime.send(jsonb_build_object('online_count', coalesce(n, 0)),
    'presence_count', 'imap-city:stats', true);
END;
$$;

CREATE FUNCTION public.imap_presence_remove_if_idle(p_citizen uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old public.imap_presence;
BEGIN
  IF EXISTS (SELECT 1 FROM public.imap_presence_sessions s
      WHERE s.citizen_id = p_citizen AND s.ended_at IS NULL
        AND s.last_seen_at > now() - interval '135 seconds') THEN
    RETURN false;
  END IF;
  DELETE FROM public.imap_presence p WHERE p.citizen_id = p_citizen RETURNING p.* INTO old;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM public.imap_presence_queue(old.presence_id, old.sector, 'leave', NULL, old.version + 1);
  UPDATE public.imap_presence_stats SET online_count = online_count - 1, updated_at = now() WHERE singleton;
  PERFORM public.imap_presence_emit_count();
  RETURN true;
END;
$$;

CREATE FUNCTION public.imap_presence_sweep() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE expired record; n integer := 0;
BEGIN
  FOR expired IN
    SELECT s.session_id, s.citizen_id
      FROM public.imap_presence_sessions s
     WHERE s.ended_at IS NULL AND s.last_seen_at <= now() - interval '135 seconds'
     ORDER BY s.last_seen_at
     LIMIT 500
     FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.imap_presence_sessions
       SET ended_at = now(), end_reason = 'expired'
     WHERE session_id = expired.session_id AND ended_at IS NULL;
    IF FOUND THEN
      n := n + 1;
      PERFORM public.imap_presence_remove_if_idle(expired.citizen_id);
    END IF;
  END LOOP;
  RETURN n;
END;
$$;

CREATE FUNCTION public.imap_presence_join() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); citizen uuid; sid uuid; sq smallint; sec smallint;
  pid uuid; n integer; inserted integer; excess uuid; presence_row public.imap_presence;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;

  PERFORM public.imap_presence_sweep();
  UPDATE public.imap_presence_sessions SET ended_at = now(), end_reason = 'expired'
   WHERE citizen_id = citizen AND ended_at IS NULL AND last_seen_at <= now() - interval '135 seconds';
  PERFORM public.imap_presence_remove_if_idle(citizen);

  INSERT INTO public.imap_presence_sessions (citizen_id) VALUES (citizen) RETURNING session_id INTO sid;
  SELECT s.session_id INTO excess FROM public.imap_presence_sessions s
   WHERE s.citizen_id = citizen AND s.ended_at IS NULL
   ORDER BY s.last_seen_at DESC, s.started_at DESC OFFSET 3 LIMIT 1;
  IF excess IS NOT NULL THEN
    UPDATE public.imap_presence_sessions SET ended_at = now(), end_reason = 'replaced' WHERE session_id = excess;
  END IF;

  SELECT coalesce((SELECT w.current_square FROM public.imap_walk_state w
    WHERE w.citizen_id = citizen AND w.walk_day >= (now() AT TIME ZONE 'UTC')::date), 1)::smallint INTO sq;
  sec := ((sq - 1) / 5)::smallint;
  INSERT INTO public.imap_presence (citizen_id, current_square, sector)
    VALUES (citizen, sq, sec)
    ON CONFLICT (citizen_id) DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  SELECT p.presence_id, p.current_square, p.sector INTO pid, sq, sec
    FROM public.imap_presence p WHERE p.citizen_id = citizen FOR UPDATE;
  UPDATE public.imap_presence SET last_seen_at = now() WHERE citizen_id = citizen;
  IF inserted > 0 THEN
    UPDATE public.imap_presence_stats SET online_count = online_count + 1, updated_at = now()
      WHERE singleton RETURNING online_count INTO n;
    PERFORM public.imap_presence_queue(pid, sec, 'upsert', sq, 1);
    PERFORM public.imap_presence_emit_count();
  ELSE
    UPDATE public.imap_presence SET last_seen_at = now(), version = version + 1
      WHERE citizen_id = citizen RETURNING * INTO presence_row;
    PERFORM public.imap_presence_queue(presence_row.presence_id, presence_row.sector,
      'upsert', presence_row.current_square, presence_row.version);
    SELECT online_count INTO n FROM public.imap_presence_stats WHERE singleton;
  END IF;
  RETURN jsonb_build_object('session_id', sid, 'presence_id', pid, 'online_count', n,
    'heartbeat_ms', 45000, 'ttl_ms', 135000, 'sector', sec);
END;
$$;

CREATE FUNCTION public.imap_presence_heartbeat(p_session_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); citizen uuid; updated uuid; n integer; presence_row public.imap_presence;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;
  PERFORM public.imap_presence_sweep();
  UPDATE public.imap_presence_sessions s SET last_seen_at = now()
   WHERE s.session_id = p_session_id AND s.citizen_id = citizen AND s.ended_at IS NULL
     AND s.last_seen_at > now() - interval '135 seconds'
     AND s.last_seen_at <= now() - interval '30 seconds'
   RETURNING s.session_id INTO updated;
  IF updated IS NULL AND NOT EXISTS (SELECT 1 FROM public.imap_presence_sessions s
      WHERE s.session_id = p_session_id AND s.citizen_id = citizen AND s.ended_at IS NULL
        AND s.last_seen_at > now() - interval '135 seconds') THEN
    RETURN jsonb_build_object('ok', false, 'expired', true);
  END IF;
  UPDATE public.imap_presence pr SET last_seen_at = greatest(pr.last_seen_at,
    (SELECT max(s.last_seen_at) FROM public.imap_presence_sessions s
      WHERE s.citizen_id = citizen AND s.ended_at IS NULL AND s.last_seen_at > now() - interval '135 seconds')),
      version = CASE WHEN updated IS NULL THEN pr.version ELSE pr.version + 1 END
   WHERE pr.citizen_id = citizen RETURNING pr.* INTO presence_row;
  IF updated IS NOT NULL AND presence_row.presence_id IS NOT NULL THEN
    PERFORM public.imap_presence_queue(presence_row.presence_id, presence_row.sector,
      'upsert', presence_row.current_square, presence_row.version);
  END IF;
  SELECT online_count INTO n FROM public.imap_presence_stats WHERE singleton;
  RETURN jsonb_build_object('ok', true, 'online_count', n);
END;
$$;

CREATE FUNCTION public.imap_presence_leave(p_session_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); citizen uuid; ended uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF citizen IS NULL THEN RETURN jsonb_build_object('ok', true); END IF;
  UPDATE public.imap_presence_sessions s SET ended_at = now(), end_reason = 'leave'
   WHERE s.session_id = p_session_id AND s.citizen_id = citizen AND s.ended_at IS NULL
   RETURNING s.session_id INTO ended;
  IF ended IS NOT NULL THEN PERFORM public.imap_presence_remove_if_idle(citizen); END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE FUNCTION public.imap_presence_snapshot(p_sectors smallint[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
         AND s.last_seen_at > now() - interval '135 seconds'
         AND p.last_seen_at > now() - interval '135 seconds'
         AND (p_sectors IS NULL OR p.sector = ANY(p_sectors))
       GROUP BY p.presence_id, p.current_square, p.sector, p.version, p.last_seen_at
       ORDER BY p.presence_id LIMIT 1000
    ) x;
  RETURN jsonb_build_object('online_count', coalesce(n, 0), 'members', members,
    'snapshot_at', now(), 'heartbeat_ms', 45000, 'ttl_ms', 135000);
END;
$$;

CREATE FUNCTION public.imap_people_list(p_after uuid DEFAULT NULL, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); citizen uuid; items jsonb; last_id uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = uid;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Limit must be 1–100.' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('presence_id', x.presence_id,
      'public_name', x.public_name, 'square', x.current_square, 'location', 'street') ORDER BY x.presence_id), '[]'::jsonb)
    INTO items FROM (
      SELECT p.presence_id, c.public_name, p.current_square
        FROM public.imap_presence p
        JOIN public.citizens c ON c.id = p.citizen_id
        JOIN public.imap_presence_sessions s ON s.citizen_id = p.citizen_id
       WHERE p.citizen_id <> citizen AND s.ended_at IS NULL
         AND s.last_seen_at > now() - interval '135 seconds'
         AND p.last_seen_at > now() - interval '135 seconds'
         AND (p_after IS NULL OR p.presence_id > p_after)
       GROUP BY p.presence_id, c.public_name, p.current_square
       ORDER BY p.presence_id LIMIT p_limit
    ) x;
  IF jsonb_array_length(items) > 0 THEN
    last_id := (items -> -1 ->> 'presence_id')::uuid;
  END IF;
  RETURN jsonb_build_object('items', items, 'next_cursor', last_id);
END;
$$;

CREATE FUNCTION public.imap_presence_walk_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old_sector smallint; new_sector smallint; p public.imap_presence;
BEGIN
  new_sector := ((NEW.current_square - 1) / 5)::smallint;
  UPDATE public.imap_presence SET current_square = NEW.current_square, sector = new_sector,
    last_seen_at = greatest(last_seen_at, now()), version = version + 1
   WHERE citizen_id = NEW.citizen_id RETURNING * INTO p;
  IF NOT FOUND THEN RETURN NULL; END IF;
  old_sector := ((OLD.current_square - 1) / 5)::smallint;
  IF old_sector <> new_sector THEN
    PERFORM public.imap_presence_queue(p.presence_id, old_sector, 'leave', NULL, p.version);
  END IF;
  PERFORM public.imap_presence_queue(p.presence_id, new_sector, 'upsert', p.current_square, p.version);
  RETURN NULL;
END;
$$;
CREATE TRIGGER imap_presence_mirror_walk AFTER UPDATE OF current_square ON public.imap_walk_state
  FOR EACH ROW WHEN (OLD.current_square IS DISTINCT FROM NEW.current_square)
  EXECUTE FUNCTION public.imap_presence_walk_changed();

CREATE FUNCTION public.imap_presence_flush_batches() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE batch record; n integer := 0;
BEGIN
  FOR batch IN
    SELECT o.sector, jsonb_agg(jsonb_build_object('kind', o.event_kind, 'presence_id', o.presence_id,
      'square', o.current_square, 'version', o.version, 'last_seen_at', o.last_seen_at) ORDER BY o.presence_id) AS items
      FROM public.imap_presence_outbox o
     WHERE o.queued_at <= now() - interval '10 seconds'
     GROUP BY o.sector ORDER BY o.sector
  LOOP
    PERFORM realtime.send(jsonb_build_object('sector', batch.sector, 'items', batch.items),
      'presence_batch', 'imap-city:' || batch.sector::text, true);
    DELETE FROM public.imap_presence_outbox WHERE sector = batch.sector AND queued_at <= now() - interval '10 seconds';
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

CREATE FUNCTION public.imap_presence_citizen_deleted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE p public.imap_presence;
BEGIN
  DELETE FROM public.imap_presence WHERE citizen_id = OLD.id RETURNING * INTO p;
  IF FOUND THEN
    PERFORM public.imap_presence_queue(p.presence_id, p.sector, 'leave', NULL, p.version + 1);
    UPDATE public.imap_presence_stats SET online_count = greatest(0, online_count - 1), updated_at = now() WHERE singleton;
    PERFORM public.imap_presence_emit_count();
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER imap_presence_citizen_deleted BEFORE DELETE ON public.citizens
  FOR EACH ROW EXECUTE FUNCTION public.imap_presence_citizen_deleted();

DO $$ BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    PERFORM cron.schedule('imap-presence-flush', '*/10 * * * * *',
      'SELECT public.imap_presence_flush_batches()');
    PERFORM cron.schedule('imap-presence-expiry', '*/30 * * * * *',
      'SELECT public.imap_presence_sweep()');
  END IF;
END $$;

ALTER FUNCTION public.imap_presence_queue(uuid,smallint,text,smallint,bigint) OWNER TO postgres;
ALTER FUNCTION public.imap_presence_emit_count() OWNER TO postgres;
ALTER FUNCTION public.imap_presence_remove_if_idle(uuid) OWNER TO postgres;
ALTER FUNCTION public.imap_presence_sweep() OWNER TO postgres;
ALTER FUNCTION public.imap_presence_walk_changed() OWNER TO postgres;
ALTER FUNCTION public.imap_presence_flush_batches() OWNER TO postgres;
ALTER FUNCTION public.imap_presence_citizen_deleted() OWNER TO postgres;
ALTER FUNCTION public.imap_presence_join() OWNER TO postgres;
ALTER FUNCTION public.imap_presence_heartbeat(uuid) OWNER TO postgres;
ALTER FUNCTION public.imap_presence_leave(uuid) OWNER TO postgres;
ALTER FUNCTION public.imap_presence_snapshot(smallint[]) OWNER TO postgres;
ALTER FUNCTION public.imap_people_list(uuid,integer) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.imap_presence_queue(uuid,smallint,text,smallint,bigint),
  public.imap_presence_emit_count(), public.imap_presence_remove_if_idle(uuid),
  public.imap_presence_sweep(), public.imap_presence_walk_changed(),
  public.imap_presence_flush_batches(), public.imap_presence_citizen_deleted()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.imap_presence_join(), public.imap_presence_heartbeat(uuid),
  public.imap_presence_leave(uuid), public.imap_presence_snapshot(smallint[]),
  public.imap_people_list(uuid,integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.imap_presence_join(), public.imap_presence_heartbeat(uuid),
  public.imap_presence_leave(uuid), public.imap_presence_snapshot(smallint[]),
  public.imap_people_list(uuid,integer) TO authenticated;

COMMIT;