-- Pre-beta Phase 1: iMap tutorial progress and Tips & Tricks.
--
-- * public.citizen_tutorial_state stores, per citizen and tutorial, the highest version the citizen
--   has completed (or is part-way through). The client shows the iMap tutorial whenever the stored
--   completed version is lower than the current one, so every existing citizen sees the new tutorial
--   once and nobody sees it twice. Citizens read and write only their own row, through RPCs. Nothing
--   here touches balances, XP, possessions or walking progress.
-- * public.imap_tips holds the Tips & Tricks carousel. Citizens read only enabled, non-archived tips
--   (imap_tips_read). The owner creates, edits, enables/disables, archives and reorders tips through
--   audited RPCs (domain 'tips' in public.imap_admin_audit), with a request id so a retried save
--   applies once and a revision check so two edits never overwrite each other. Tips are plain text:
--   angle brackets are rejected and the client renders with textContent.
BEGIN;

DO $pre$
BEGIN
  IF to_regclass('public.imap_admin_audit') IS NULL THEN
    RAISE EXCEPTION 'public.imap_admin_audit is missing (20261202000040); refusing to continue.';
  END IF;
  IF to_regclass('public.imap_events') IS NULL THEN
    RAISE EXCEPTION 'public.imap_events is missing (20261203000012); refusing to continue.';
  END IF;
END
$pre$;

/* ------------------------------ tutorial progress ------------------------------ */
CREATE TABLE public.citizen_tutorial_state (
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  tutorial_key text NOT NULL CHECK (tutorial_key ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  completed_version integer NOT NULL DEFAULT 0 CHECK (completed_version >= 0),
  started_version integer NOT NULL DEFAULT 0 CHECK (started_version >= 0),
  last_card text CHECK (last_card IS NULL OR last_card ~ '^[a-z0-9-]{1,40}$'),
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (citizen_id, tutorial_key)
);
ALTER TABLE public.citizen_tutorial_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.citizen_tutorial_state FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.imap_tutorial_state(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_citizen uuid; v_row public.citizen_tutorial_state;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  SELECT c.id INTO v_citizen FROM public.citizens c WHERE c.auth_user_id = auth.uid();
  IF v_citizen IS NULL THEN RAISE EXCEPTION 'Citizen not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_row FROM public.citizen_tutorial_state s WHERE s.citizen_id = v_citizen AND s.tutorial_key = p_key;
  RETURN jsonb_build_object('completed_version', coalesce(v_row.completed_version, 0),
    'started_version', coalesce(v_row.started_version, 0), 'last_card', v_row.last_card, 'completed_at', v_row.completed_at);
END;
$$;

-- p_status: 'started' (records the current card) or 'completed'. Versions only move forward.
CREATE FUNCTION public.imap_tutorial_record(p_key text, p_version integer, p_status text, p_card text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_citizen uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  IF p_key IS NULL OR p_key !~ '^[a-z0-9][a-z0-9-]{1,39}$' OR p_version IS NULL OR p_version NOT BETWEEN 1 AND 1000
     OR p_status IS NULL OR p_status NOT IN ('started', 'completed')
     OR (p_card IS NOT NULL AND p_card !~ '^[a-z0-9-]{1,40}$') THEN
    RAISE EXCEPTION 'Invalid tutorial state' USING ERRCODE = '22023';
  END IF;
  SELECT c.id INTO v_citizen FROM public.citizens c WHERE c.auth_user_id = auth.uid();
  IF v_citizen IS NULL THEN RAISE EXCEPTION 'Citizen not found' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.citizen_tutorial_state AS s (citizen_id, tutorial_key, completed_version, started_version, last_card, completed_at)
  VALUES (v_citizen, p_key, CASE WHEN p_status = 'completed' THEN p_version ELSE 0 END, p_version,
    CASE WHEN p_status = 'completed' THEN NULL ELSE p_card END, CASE WHEN p_status = 'completed' THEN now() END)
  ON CONFLICT (citizen_id, tutorial_key) DO UPDATE SET
    started_version = greatest(s.started_version, excluded.started_version),
    completed_version = greatest(s.completed_version, excluded.completed_version),
    last_card = CASE WHEN p_status = 'completed' THEN NULL ELSE coalesce(excluded.last_card, s.last_card) END,
    completed_at = CASE WHEN p_status = 'completed' AND p_version > s.completed_version THEN now() ELSE s.completed_at END,
    updated_at = now();
  RETURN public.imap_tutorial_state(p_key);
END;
$$;

/* --------------------------------- tips & tricks --------------------------------- */
CREATE TABLE public.imap_tips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 60 AND title !~ '[<>]'),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 240 AND body !~ '[<>]'),
  sort_order integer NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT true,
  archived boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.imap_tips ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_tips FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.imap_tip_admin_json(t public.imap_tips) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', t.id, 'title', t.title, 'body', t.body, 'sort_order', t.sort_order,
    'enabled', t.enabled, 'archived', t.archived, 'revision', t.revision, 'updated_at', t.updated_at);
$$;

CREATE FUNCTION public.imap_tips_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'body', t.body) ORDER BY t.sort_order, t.id)
    FROM (SELECT * FROM public.imap_tips WHERE enabled AND NOT archived ORDER BY sort_order, id LIMIT 50) t), '[]'::jsonb);
END;
$$;

CREATE FUNCTION public.imap_admin_tips_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_owner_for_authenticated_user(NULL), false) THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(public.imap_tip_admin_json(t) ORDER BY t.archived, t.sort_order, t.id) FROM public.imap_tips t), '[]'::jsonb);
END;
$$;

-- Create (p_id NULL) or update one tip. Archiving is an update with p_archived = true.
CREATE FUNCTION public.imap_admin_tip_save(p_id uuid, p_revision integer, p_title text, p_body text,
  p_enabled boolean, p_archived boolean, p_reason text, p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid(); v_citizen uuid; v_done jsonb; v_reason text := btrim(coalesce(p_reason, ''));
  v_prior public.imap_tips; v_next public.imap_tips; v_action text; v_result jsonb;
BEGIN
  IF v_uid IS NULL OR NOT coalesce(public.is_owner_for_authenticated_user(NULL), false) THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'A request id is required' USING ERRCODE = '22023'; END IF;
  SELECT a.result INTO v_done FROM public.imap_admin_audit a WHERE a.request_id = p_request_id;
  IF FOUND THEN RETURN v_done; END IF;
  IF char_length(v_reason) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'Enter a reason of 5–300 characters.' USING ERRCODE = '22023';
  END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 60 OR p_title ~ '[<>]'
     OR p_body IS NULL OR char_length(btrim(p_body)) NOT BETWEEN 1 AND 240 OR p_body ~ '[<>]'
     OR p_enabled IS NULL OR p_archived IS NULL THEN
    RAISE EXCEPTION 'Invalid tip: title 1–60 and text 1–240 characters, without < or >.' USING ERRCODE = '22023';
  END IF;
  SELECT c.id INTO v_citizen FROM public.citizens c WHERE c.auth_user_id = v_uid;

  IF p_id IS NULL THEN
    INSERT INTO public.imap_tips (title, body, enabled, archived, sort_order)
    VALUES (btrim(p_title), btrim(p_body), p_enabled, p_archived,
      coalesce((SELECT max(sort_order) FROM public.imap_tips), 0) + 10)
    RETURNING * INTO v_next;
    v_action := 'create';
  ELSE
    SELECT * INTO v_prior FROM public.imap_tips WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Tip not found' USING ERRCODE = 'P0002'; END IF;
    IF v_prior.revision <> p_revision THEN
      RAISE EXCEPTION 'This tip was changed by someone else. Reload before saving.' USING ERRCODE = '40001';
    END IF;
    UPDATE public.imap_tips SET title = btrim(p_title), body = btrim(p_body), enabled = p_enabled, archived = p_archived,
      revision = revision + 1, updated_at = now()
    WHERE id = p_id RETURNING * INTO v_next;
    v_action := CASE WHEN p_archived AND NOT v_prior.archived THEN 'archive'
                     WHEN NOT p_archived AND v_prior.archived THEN 'restore' ELSE 'update' END;
  END IF;

  v_result := public.imap_tip_admin_json(v_next);
  INSERT INTO public.imap_admin_audit (request_id, actor_citizen_id, actor_auth_uid, capability, action, domain,
    target_id, reason, before, after, result)
  VALUES (p_request_id, v_citizen, v_uid, 'tips.edit', v_action, 'tips', v_next.id::text, v_reason,
    CASE WHEN v_prior.id IS NULL THEN NULL ELSE to_jsonb(v_prior) END, to_jsonb(v_next), v_result);
  RETURN v_result;
END;
$$;

-- Reorder: p_order lists every non-archived tip id exactly once, in display order.
CREATE FUNCTION public.imap_admin_tips_reorder(p_order uuid[], p_reason text, p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid(); v_citizen uuid; v_done jsonb; v_reason text := btrim(coalesce(p_reason, ''));
  v_before jsonb; v_result jsonb;
BEGIN
  IF v_uid IS NULL OR NOT coalesce(public.is_owner_for_authenticated_user(NULL), false) THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'A request id is required' USING ERRCODE = '22023'; END IF;
  SELECT a.result INTO v_done FROM public.imap_admin_audit a WHERE a.request_id = p_request_id;
  IF FOUND THEN RETURN v_done; END IF;
  IF char_length(v_reason) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'Enter a reason of 5–300 characters.' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.imap_tips WHERE NOT archived FOR UPDATE;
  IF p_order IS NULL OR cardinality(p_order) <> (SELECT count(DISTINCT x) FROM unnest(p_order) x)
     OR (SELECT array_agg(id ORDER BY id) FROM public.imap_tips WHERE NOT archived)
        IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(p_order) x) THEN
    RAISE EXCEPTION 'The tip list changed. Reload before reordering.' USING ERRCODE = '40001';
  END IF;
  SELECT c.id INTO v_citizen FROM public.citizens c WHERE c.auth_user_id = v_uid;
  SELECT jsonb_agg(id ORDER BY sort_order, id) INTO v_before FROM public.imap_tips WHERE NOT archived;
  UPDATE public.imap_tips t SET sort_order = o.pos * 10, revision = t.revision + 1, updated_at = now()
    FROM unnest(p_order) WITH ORDINALITY AS o(id, pos) WHERE t.id = o.id;
  v_result := jsonb_build_object('order', to_jsonb(p_order));
  INSERT INTO public.imap_admin_audit (request_id, actor_citizen_id, actor_auth_uid, capability, action, domain,
    target_id, reason, before, after, result)
  VALUES (p_request_id, v_citizen, v_uid, 'tips.edit', 'reorder', 'tips', NULL, v_reason,
    jsonb_build_object('order', v_before), v_result, v_result);
  RETURN v_result;
END;
$$;

-- Owner console lists the new section.
CREATE OR REPLACE FUNCTION public.imap_admin_whoami() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('is_owner', false); END IF;
  RETURN jsonb_build_object('is_owner', coalesce(public.is_owner_for_authenticated_user(NULL), false),
    'sections', CASE WHEN coalesce(public.is_owner_for_authenticated_user(NULL), false)
      THEN jsonb_build_array('overview','encounters','economy','walking','citizens','buildings','billboards','events','tips','analytics','audit') ELSE '[]'::jsonb END);
END;
$$;

ALTER FUNCTION public.imap_tutorial_state(text) OWNER TO postgres;
ALTER FUNCTION public.imap_tutorial_record(text,integer,text,text) OWNER TO postgres;
ALTER FUNCTION public.imap_tip_admin_json(public.imap_tips) OWNER TO postgres;
ALTER FUNCTION public.imap_tips_read() OWNER TO postgres;
ALTER FUNCTION public.imap_admin_tips_get() OWNER TO postgres;
ALTER FUNCTION public.imap_admin_tip_save(uuid,integer,text,text,boolean,boolean,text,uuid) OWNER TO postgres;
ALTER FUNCTION public.imap_admin_tips_reorder(uuid[],text,uuid) OWNER TO postgres;
ALTER FUNCTION public.imap_admin_whoami() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_tip_admin_json(public.imap_tips) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.imap_tutorial_state(text), public.imap_tutorial_record(text,integer,text,text),
  public.imap_tips_read(), public.imap_admin_tips_get(),
  public.imap_admin_tip_save(uuid,integer,text,text,boolean,boolean,text,uuid), public.imap_admin_tips_reorder(uuid[],text,uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.imap_tutorial_state(text), public.imap_tutorial_record(text,integer,text,text),
  public.imap_tips_read(), public.imap_admin_tips_get(),
  public.imap_admin_tip_save(uuid,integer,text,text,boolean,boolean,text,uuid), public.imap_admin_tips_reorder(uuid[],text,uuid)
  TO authenticated;

-- Initial tips: one sentence each, describing only what works in the beta today.
INSERT INTO public.imap_tips (title, body, sort_order) VALUES
  ('iMap', 'Go for a Walk moves you one square along the route; some steps lead to encounters, and your daily steps are limited.', 10),
  ('Race to $1,000,000', 'Tap the Race to $1,000,000 card to see the full live cash leaderboard and the event details.', 20),
  ('Your phone', 'Tap Phone to open your smartphone and every app; the Home button brings you back to iMap.', 30),
  ('MoneyTree', 'Join MoneyTree discussions and submit contributions; approved contributions can earn rewards after review.', 40),
  ('Store', 'Buy your High School Diploma first; other items depend on their price, availability and eligibility rules.', 50),
  ('MyLife', 'MyLife shows your balance, education, level, reputation and the assets you own.', 60),
  ('FakeBook', 'Post, comment and follow citizens on FakeBook, and tap any name to open their public profile.', 70),
  ('Messages', 'Start a private conversation from a citizen''s public profile and continue it in Messages.', 80),
  ('Contacts', 'Mark citizens as friends or enemies from their profile; Contacts keeps your list.', 90),
  ('Stock Exchange', 'The Stock Exchange app on your phone lets you buy and sell shares in fictional companies with your game balance.', 100),
  ('LUCKY 7', 'LUCKY 7 offers slots, roulette and baccarat with your game balance; you can lose as well as win.', 110),
  ('Local News', 'Read published stories in Local News to follow what is happening in Tyranny.', 120),
  ('Voting Booth', 'Vote in open civic polls from the Voting Booth, or enter it through Presidential Tower in iMap.', 130),
  ('Tutorial', 'The Tutorial app has short guides to every app and lets you replay the iMap Tutorial.', 140);

COMMIT;
