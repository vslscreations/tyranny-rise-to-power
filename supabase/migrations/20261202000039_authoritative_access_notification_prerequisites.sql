-- Narrow TEST prerequisite restoration, sourced from the existing approved
-- definitions in 20261130000018, 20261130000019, 20261130000021 and
-- 20261130000035. It intentionally does not import polls, newsroom content,
-- social schemas, seed owner/moderator memberships, or attach broad triggers.
--
-- Apply this version explicitly before 20261202000040. It is out of timestamp
-- order relative to already accepted 00050/00058; do not use a blanket repair
-- or db push --include-all to work around that ordering.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.citizens') IS NULL THEN
    RAISE EXCEPTION 'Requires existing public.citizens';
  END IF;
  IF to_regclass('public.moneytree_moderators') IS NULL THEN
    RAISE EXCEPTION 'Requires existing public.moneytree_moderators';
  END IF;
  IF to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'Requires Supabase auth.uid()';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'citizens' AND column_name = 'auth_user_id'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'citizens' AND column_name = 'registration_date'
  ) THEN
    RAISE EXCEPTION 'Requires existing citizens.auth_user_id and citizens.registration_date';
  END IF;
  IF to_regclass('public.moneytree_owners') IS NOT NULL
     OR to_regprocedure('public.is_owner_for_authenticated_user(uuid)') IS NOT NULL
     OR to_regprocedure('public.is_newsroom_moderator_for_authenticated_user()') IS NOT NULL
     OR to_regclass('public.game_notifications') IS NOT NULL
     OR to_regclass('public.game_notification_reads') IS NOT NULL
     OR to_regprocedure('public.emit_game_notification(uuid,text,text,text,text,uuid,text,uuid,jsonb)') IS NOT NULL
     OR to_regprocedure('public.get_game_notifications(integer,boolean)') IS NOT NULL
     OR to_regprocedure('public.read_game_notifications(uuid,timestamp with time zone)') IS NOT NULL THEN
    RAISE EXCEPTION 'A prerequisite object already exists; inspect it before applying this migration';
  END IF;
END;
$$;

-- Existing owner registry design: the registry is private and membership is
-- granted only by a trusted database operator after identity verification.
CREATE TABLE public.moneytree_owners (
  citizen_id uuid PRIMARY KEY REFERENCES public.citizens(id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.moneytree_owners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.moneytree_owners FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.moneytree_owners TO service_role;
CREATE POLICY moneytree_owners_no_browser_insert ON public.moneytree_owners
  FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY moneytree_owners_no_browser_update ON public.moneytree_owners
  FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
CREATE POLICY moneytree_owners_no_browser_delete ON public.moneytree_owners
  FOR DELETE TO authenticated USING (false);

-- Existing owner authorization logic from 20261130000019. auth.uid() is the
-- sole identity source; a mismatched caller-supplied identity is rejected.
CREATE FUNCTION public.is_owner_for_authenticated_user(p_user_id uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user uuid;
BEGIN
  v_user := auth.uid();
  IF v_user IS NULL THEN
    RETURN false;
  END IF;

  IF p_user_id IS NOT NULL AND p_user_id <> v_user THEN
    RAISE EXCEPTION 'User context mismatch.' USING ERRCODE = '42501';
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.citizens AS c
    JOIN public.moneytree_owners AS mo ON mo.citizen_id = c.id
    WHERE c.auth_user_id = v_user
  );
END;
$$;
ALTER FUNCTION public.is_owner_for_authenticated_user(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_owner_for_authenticated_user(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_owner_for_authenticated_user(uuid) TO authenticated;

-- Existing newsroom moderator check from 20261130000021. It uses only the
-- already-existing moneytree_moderators membership and authenticated user.
CREATE FUNCTION public.is_newsroom_moderator_for_authenticated_user()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user uuid;
  v_citizen_id uuid;
BEGIN
  v_user := auth.uid();
  IF v_user IS NULL THEN
    RETURN false;
  END IF;

  SELECT c.id INTO v_citizen_id
  FROM public.citizens AS c
  WHERE c.auth_user_id = v_user
  LIMIT 1;

  IF v_citizen_id IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.moneytree_moderators AS mm
    WHERE mm.citizen_id = v_citizen_id
  );
END;
$$;
ALTER FUNCTION public.is_newsroom_moderator_for_authenticated_user() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_newsroom_moderator_for_authenticated_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_newsroom_moderator_for_authenticated_user() TO authenticated;

-- Existing notification persistence and RPC helpers from 20261130000035.
-- Event-table triggers remain with their owning feature migrations; no
-- unrelated social/news/poll schema is imported by this prerequisite patch.
CREATE TABLE public.game_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid REFERENCES public.citizens(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('moneytree','social','messages','account','world')),
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  target text NOT NULL,
  target_id uuid,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  event_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX game_notifications_recipient_time
  ON public.game_notifications(recipient_id, created_at DESC, id DESC);

CREATE TABLE public.game_notification_reads (
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  notification_id uuid NOT NULL REFERENCES public.game_notifications(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (citizen_id, notification_id)
);
ALTER TABLE public.game_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_notification_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.game_notifications, public.game_notification_reads FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.emit_game_notification(
  p_recipient uuid, p_category text, p_title text, p_body text,
  p_target text, p_target_id uuid, p_event text,
  p_actor uuid DEFAULT NULL, p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_recipient IS NULL AND p_category <> 'world' THEN RETURN; END IF;
  IF p_recipient IS NOT NULL AND p_recipient = p_actor THEN RETURN; END IF;
  INSERT INTO public.game_notifications(recipient_id, category, title, body, target, target_id, payload, event_key)
  VALUES(p_recipient, p_category, p_title, p_body, p_target, p_target_id, p_payload,
         p_event || ':' || coalesce(p_recipient::text, 'world'))
  ON CONFLICT(event_key) DO NOTHING;
END;
$$;
ALTER FUNCTION public.emit_game_notification(uuid,text,text,text,text,uuid,text,uuid,jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.emit_game_notification(uuid,text,text,text,text,uuid,text,uuid,jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.get_game_notifications(p_offset integer DEFAULT 0, p_unread_only boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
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
    WHERE n.recipient_id=v_citizen OR (n.recipient_id IS NULL AND n.created_at >= coalesce(v_registered, '-infinity'::timestamptz))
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
$$;

CREATE FUNCTION public.read_game_notifications(p_id uuid DEFAULT NULL, p_before timestamptz DEFAULT now())
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_citizen uuid; v_registered timestamptz;
BEGIN
  SELECT c.id, c.registration_date INTO v_citizen, v_registered
  FROM public.citizens c WHERE c.auth_user_id=auth.uid();
  IF v_citizen IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.game_notification_reads(citizen_id, notification_id)
  SELECT v_citizen,n.id FROM public.game_notifications n
  WHERE (n.recipient_id=v_citizen OR (n.recipient_id IS NULL AND n.created_at>=coalesce(v_registered,'-infinity'::timestamptz)))
    AND (p_id IS NULL OR n.id=p_id) AND n.created_at<=least(coalesce(p_before, now()),now())
  ON CONFLICT DO NOTHING;
END;
$$;
ALTER FUNCTION public.get_game_notifications(integer,boolean) OWNER TO postgres;
ALTER FUNCTION public.read_game_notifications(uuid,timestamptz) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_game_notifications(integer,boolean), public.read_game_notifications(uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_game_notifications(integer,boolean), public.read_game_notifications(uuid,timestamptz) TO authenticated;

COMMIT;
