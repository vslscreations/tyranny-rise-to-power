-- Realtime private-channel authorization repair, plus a reputation-change signal.
--
-- Problem: Supabase Realtime authorizes every private channel join by querying realtime.messages
-- as the joining user, with all SELECT policies combined. Two policies (20261202000050 live-city
-- presence, 20261202000052 building chat) read public.imap_presence_sessions and
-- public.imap_buildings directly. authenticated has no privilege on those tables, and PostgreSQL
-- checks table privileges for every table a policy references, so EVERY private channel join was
-- refused with "permission denied for table imap_presence_sessions" — including each citizen's
-- own balance/XP channel (citizen-balance:<uid>) and walking channel (imap-walk:<uid>). Players
-- only saw payments after the 60 s fallback refresh or a page reload.
--
-- Fix: the two policies keep exactly the same conditions, but the table lookups move into
-- SECURITY DEFINER helpers (owner postgres, search_path pinned, EXECUTE for authenticated only).
-- The helpers only answer "may the current user receive this topic"; they expose no rows.
--
-- Also: citizens are signalled on their own private channel when their public reputation
-- category changes, so open profiles refresh without polling. The payload carries no score.
BEGIN;

DO $pre$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'realtime' AND tablename = 'messages'
                  AND policyname = 'imap_presence_receive_live_city')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'realtime' AND tablename = 'messages'
                  AND policyname = 'imap_building_chat_receive') THEN
    RAISE EXCEPTION 'Expected realtime policies from 20261202000050/52 are missing; refusing to continue.';
  END IF;
  IF to_regclass('citizen_reputation.accounts') IS NULL THEN
    RAISE EXCEPTION 'citizen_reputation.accounts is missing (20261203000000); refusing to continue.';
  END IF;
END
$pre$;

-- Live city presence topics: the caller must have an active presence session (same rule as before).
CREATE FUNCTION public.imap_realtime_can_receive_city(p_topic text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (p_topic = 'imap-city:stats' OR p_topic ~ '^imap-city:[0-7]$')
     AND EXISTS (
       SELECT 1
         FROM public.imap_presence_sessions s
         JOIN public.citizens c ON c.id = s.citizen_id
        WHERE c.auth_user_id = auth.uid()
          AND s.ended_at IS NULL
          AND s.last_seen_at > now() - interval '135 seconds');
$$;

-- Building chat topics: the caller must currently be inside that chat-enabled building (same rule as before).
CREATE FUNCTION public.imap_realtime_can_receive_building(p_topic text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_topic ~ '^imap-building:[a-z][a-z0-9_-]{1,39}$'
     AND EXISTS (
       SELECT 1
         FROM public.imap_buildings b
         JOIN public.imap_presence_sessions s ON s.building_key = b.key AND s.location_kind = 'building'
        WHERE public.imap_catalog_feature_enabled(b.key, 'chat')
          AND p_topic = 'imap-building:' || b.key
          AND s.ended_at IS NULL
          AND s.last_seen_at > now() - interval '135 seconds'
          AND EXISTS (SELECT 1 FROM public.citizens c WHERE c.id = s.citizen_id AND c.auth_user_id = auth.uid()));
$$;

ALTER FUNCTION public.imap_realtime_can_receive_city(text) OWNER TO postgres;
ALTER FUNCTION public.imap_realtime_can_receive_building(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_realtime_can_receive_city(text), public.imap_realtime_can_receive_building(text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.imap_realtime_can_receive_city(text), public.imap_realtime_can_receive_building(text)
  TO authenticated;

DROP POLICY imap_presence_receive_live_city ON realtime.messages;
CREATE POLICY imap_presence_receive_live_city ON realtime.messages
FOR SELECT TO authenticated
USING (
  extension = 'broadcast'
  AND topic = (SELECT realtime.topic())
  AND (topic = 'imap-city:stats' OR topic ~ '^imap-city:[0-7]$')
  AND public.imap_realtime_can_receive_city(topic)
);

DROP POLICY imap_building_chat_receive ON realtime.messages;
CREATE POLICY imap_building_chat_receive ON realtime.messages
FOR SELECT TO authenticated
USING (
  extension = 'broadcast'
  AND topic = (SELECT realtime.topic())
  AND topic ~ '^imap-building:[a-z][a-z0-9_-]{1,39}$'
  AND public.imap_realtime_can_receive_building(topic)
);

-- Reputation category change → private signal to that citizen (no score, no reason, no history).
CREATE FUNCTION citizen_reputation.signal_category_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE recipient uuid;
BEGIN
  IF citizen_reputation.classify(NEW.score) IS NOT DISTINCT FROM citizen_reputation.classify(OLD.score) THEN
    RETURN NEW;
  END IF;
  SELECT c.auth_user_id INTO recipient FROM public.citizens c WHERE c.id = NEW.citizen_id;
  IF recipient IS NOT NULL THEN
    PERFORM realtime.send('{}'::jsonb, 'reputation_changed', 'citizen-balance:' || recipient::text, true);
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION citizen_reputation.signal_category_change() OWNER TO postgres;
REVOKE ALL ON FUNCTION citizen_reputation.signal_category_change() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER signal_reputation_category_change AFTER UPDATE OF score ON citizen_reputation.accounts
  FOR EACH ROW WHEN (NEW.score IS DISTINCT FROM OLD.score)
  EXECUTE FUNCTION citizen_reputation.signal_category_change();

COMMIT;
