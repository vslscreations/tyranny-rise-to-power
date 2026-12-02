-- Live Events: reusable event records, audited owner controls and leaderboard change signals.
--
-- * public.imap_events holds each event's presentation and state. Citizens read only visible,
--   non-draft events (imap_events_read); the owner reads and edits every event through
--   imap_admin_events_get / imap_admin_event_update. Every edit is written to the existing
--   owner audit history (public.imap_admin_audit, domain 'events') with a request id, so a retried
--   save is applied once.
-- * Winner determination is locked off (CHECK constraint) until the final competition rules are
--   approved. No rewards, titles or powers are granted by anything in this migration.
-- * Realtime: one private topic, imap-events:live, readable by any signed-in citizen. Its policy
--   references no table, so it can never block other private channels (see 20261203000010).
--   'event_changed' is sent when the owner saves an event; 'leaderboard_changed' is sent after
--   balance changes, at most once every 5 seconds and only while an event is active, so a burst of
--   transactions never fans out into a burst of leaderboard reloads.
BEGIN;

DO $pre$
BEGIN
  IF to_regclass('public.imap_admin_audit') IS NULL THEN
    RAISE EXCEPTION 'public.imap_admin_audit is missing (20261202000040); refusing to continue.';
  END IF;
  IF to_regprocedure('public.imap_live_cash_leaderboard(integer,integer)') IS NULL THEN
    RAISE EXCEPTION 'imap_live_cash_leaderboard is missing (20261203000011); refusing to continue.';
  END IF;
END
$pre$;

CREATE TABLE public.imap_events (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{1,48}$'),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  details text NOT NULL DEFAULT '' CHECK (char_length(details) <= 10000),
  announcement text NOT NULL DEFAULT '' CHECK (char_length(announcement) <= 500),
  visible boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'concluded')),
  starts_at timestamptz,
  ends_at timestamptz,
  target_value numeric NOT NULL DEFAULT 1000000 CHECK (target_value > 0),
  ranking_criteria text NOT NULL DEFAULT 'cash_balance' CHECK (ranking_criteria = 'cash_balance'),
  reward_description text NOT NULL DEFAULT '' CHECK (char_length(reward_description) <= 500),
  winner_determination_enabled boolean NOT NULL DEFAULT false CHECK (NOT winner_determination_enabled),
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);
ALTER TABLE public.imap_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_events FROM PUBLIC, anon, authenticated, service_role;

-- Leaderboard signal throttle (one row).
CREATE TABLE public.imap_event_signal_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  last_sent_at timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO public.imap_event_signal_state DEFAULT VALUES;
ALTER TABLE public.imap_event_signal_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_event_signal_state FROM PUBLIC, anon, authenticated, service_role;

-- Public event fields only (no revision, no audit).
CREATE FUNCTION public.imap_event_public_json(e public.imap_events) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', e.id, 'title', e.title, 'details', e.details, 'announcement', e.announcement,
    'status', e.status, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'target_value', e.target_value,
    'ranking_criteria', e.ranking_criteria, 'reward_description', e.reward_description,
    'winner_determination_enabled', e.winner_determination_enabled);
$$;

CREATE FUNCTION public.imap_events_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.imap_event_public_json(e) ORDER BY e.id)
    FROM public.imap_events e WHERE e.visible AND e.status <> 'draft'), '[]'::jsonb);
END;
$$;

CREATE FUNCTION public.imap_admin_events_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_owner_for_authenticated_user(NULL), false) THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(public.imap_event_public_json(e) || jsonb_build_object('visible', e.visible,
      'revision', e.revision, 'updated_at', e.updated_at) ORDER BY e.id) FROM public.imap_events e), '[]'::jsonb);
END;
$$;

CREATE FUNCTION public.imap_admin_event_update(
  p_id text, p_revision integer, p_title text, p_details text, p_announcement text, p_visible boolean,
  p_status text, p_starts_at timestamptz, p_ends_at timestamptz, p_reason text, p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_citizen uuid;
  v_prior public.imap_events;
  v_next public.imap_events;
  v_done jsonb;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_result jsonb;
BEGIN
  IF v_uid IS NULL OR NOT coalesce(public.is_owner_for_authenticated_user(NULL), false) THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'A request id is required' USING ERRCODE = '22023'; END IF;
  -- A retried save returns the original result and changes nothing.
  SELECT a.result INTO v_done FROM public.imap_admin_audit a WHERE a.request_id = p_request_id;
  IF FOUND THEN RETURN v_done; END IF;

  IF char_length(v_reason) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'Enter a reason of 5–300 characters.' USING ERRCODE = '22023';
  END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 100
     OR p_details IS NULL OR char_length(p_details) > 10000
     OR p_announcement IS NULL OR char_length(p_announcement) > 500
     OR p_visible IS NULL OR p_status IS NULL OR p_status NOT IN ('draft', 'active', 'paused', 'concluded')
     OR (p_starts_at IS NOT NULL AND p_ends_at IS NOT NULL AND p_ends_at <= p_starts_at) THEN
    RAISE EXCEPTION 'Invalid event values' USING ERRCODE = '22023';
  END IF;

  SELECT c.id INTO v_citizen FROM public.citizens c WHERE c.auth_user_id = v_uid;
  SELECT * INTO v_prior FROM public.imap_events WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Event not found' USING ERRCODE = 'P0002'; END IF;
  IF v_prior.revision <> p_revision THEN
    RAISE EXCEPTION 'This event was changed by someone else. Reload before saving.' USING ERRCODE = '40001';
  END IF;

  UPDATE public.imap_events SET title = btrim(p_title), details = p_details, announcement = p_announcement,
    visible = p_visible, status = p_status, starts_at = p_starts_at, ends_at = p_ends_at,
    revision = revision + 1, updated_at = now()
  WHERE id = p_id RETURNING * INTO v_next;

  v_result := public.imap_event_public_json(v_next) || jsonb_build_object('visible', v_next.visible,
    'revision', v_next.revision, 'updated_at', v_next.updated_at);
  INSERT INTO public.imap_admin_audit (request_id, actor_citizen_id, actor_auth_uid, capability, action, domain,
    target_id, reason, before, after, result)
  VALUES (p_request_id, v_citizen, v_uid, 'events.edit', 'update', 'events', p_id, v_reason,
    to_jsonb(v_prior), to_jsonb(v_next), v_result);

  PERFORM realtime.send('{}'::jsonb, 'event_changed', 'imap-events:live', true);
  RETURN v_result;
END;
$$;

-- Balance changes → at most one leaderboard signal every 5 seconds, only while an event is active.
-- SKIP LOCKED: a transaction never waits on another one's signal; it simply skips sending.
CREATE FUNCTION public.imap_event_signal_leaderboard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.imap_events e WHERE e.visible AND e.status = 'active') THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM public.imap_event_signal_state s
   WHERE s.singleton AND s.last_sent_at < now() - interval '5 seconds'
   FOR UPDATE SKIP LOCKED;
  IF FOUND THEN
    UPDATE public.imap_event_signal_state SET last_sent_at = now() WHERE singleton;
    PERFORM realtime.send('{}'::jsonb, 'leaderboard_changed', 'imap-events:live', true);
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER imap_event_leaderboard_signal AFTER UPDATE OF balance ON public.citizen_private
  FOR EACH STATEMENT EXECUTE FUNCTION public.imap_event_signal_leaderboard();

-- Any signed-in citizen may receive the live-events topic. No table is referenced.
CREATE POLICY imap_events_receive_live ON realtime.messages
FOR SELECT TO authenticated
USING (extension = 'broadcast' AND topic = 'imap-events:live' AND topic = (SELECT realtime.topic()));

-- Owner console lists the new section.
CREATE OR REPLACE FUNCTION public.imap_admin_whoami() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('is_owner', false); END IF;
  RETURN jsonb_build_object('is_owner', coalesce(public.is_owner_for_authenticated_user(NULL), false),
    'sections', CASE WHEN coalesce(public.is_owner_for_authenticated_user(NULL), false)
      THEN jsonb_build_array('overview','encounters','economy','walking','citizens','buildings','billboards','events','analytics','audit') ELSE '[]'::jsonb END);
END;
$$;

ALTER FUNCTION public.imap_event_public_json(public.imap_events) OWNER TO postgres;
ALTER FUNCTION public.imap_events_read() OWNER TO postgres;
ALTER FUNCTION public.imap_admin_events_get() OWNER TO postgres;
ALTER FUNCTION public.imap_admin_event_update(text,integer,text,text,text,boolean,text,timestamptz,timestamptz,text,uuid) OWNER TO postgres;
ALTER FUNCTION public.imap_event_signal_leaderboard() OWNER TO postgres;
ALTER FUNCTION public.imap_admin_whoami() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_event_public_json(public.imap_events), public.imap_event_signal_leaderboard()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.imap_events_read(), public.imap_admin_events_get(),
  public.imap_admin_event_update(text,integer,text,text,text,boolean,text,timestamptz,timestamptz,text,uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.imap_events_read(), public.imap_admin_events_get(),
  public.imap_admin_event_update(text,integer,text,text,text,boolean,text,timestamptz,timestamptz,text,uuid)
  TO authenticated;

-- The inaugural beta event. Starts hidden as a draft; the owner reveals it from the owner console
-- (audited). Text approved for the beta announcement.
INSERT INTO public.imap_events (id, title, details, announcement, reward_description) VALUES (
  'race-to-million',
  'RACE TO $1,000,000',
  E'Your rise to power begins now.\n\nDuring the Tyranny beta, citizens will compete to become the wealthiest player in the nation.\n\nThe first eligible citizen to reach $1,000,000 will win the presidency. If no citizen reaches the target before the official launch, the eligible citizen closest to $1,000,000 at the conclusion of the beta will be declared the winner.\n\nThe winner will become the first president of Tyranny.\n\nThe powers, privileges, responsibilities and exclusive benefits of the presidency will be revealed at a later date.',
  'Presidential perks and responsibilities will be announced later.',
  'Become the first president of Tyranny.'
);

COMMIT;
