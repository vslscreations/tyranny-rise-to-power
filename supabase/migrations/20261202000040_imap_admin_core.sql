-- iMap Phase 10 — administrative security core + community billboard management.
-- Author: Claude, 2026-11-27. Design: docs/imap/IMAP_PHASE9_10_ARCHITECTURE.md §2–§4 with the
-- corrections in docs/imap/IMAP_PHASE11_RELEASE_ARCHITECTURE.md §12 (F3, F5, F11).
--
-- Depends on:
--   * 20261130000019_voting_booth_polling: public.is_owner_for_authenticated_user() (the existing,
--     trusted owner check backed by public.moneytree_owners). This migration REUSES it; it adds no
--     second owner system and no delegated administrators (owner decision D17 unresolved).
--   * 20261202000030_imap_billboards (Phase 9 patch): imap_ads, imap_billboard_settings.
--
-- Security model:
--   * Every admin RPC is SECURITY DEFINER, search_path = '', executable by `authenticated` only and
--     starts with public.imap_admin_require(capability) → owner check on the server. Capabilities are
--     recorded for the future, but today every capability means "owner".
--   * Every mutation requires a reason (5–300 chars) and a request id (uuid). It writes exactly one
--     row to imap_admin_audit in the same transaction with the previous and new values. Replaying a
--     request id returns the stored result; reusing it for a different actor/action is refused.
--   * Ad edits use optimistic concurrency (expected version); reorder uses a list etag; config
--     changes use proposal → apply against a base version (no secret tokens needed).
--   * Audit and request rows are insert-only (UPDATE/DELETE/TRUNCATE blocked by trigger).
--
-- Deliberately NOT included: payout/emergency-stop controls (Phase 5 settlement is being changed by
-- Copilot), economy/encounter/walking configuration, image uploads, ad destinations, presidential
-- changes, purchased ads, delegated roles, recent-sign-in (L3) checks (no L3 action exists yet).
--
-- Migration version 20261202000040 (Phase 10 slot; must be applied after 20261202000030).

BEGIN;

DO $$ BEGIN
  IF to_regprocedure('public.is_owner_for_authenticated_user(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Requires public.is_owner_for_authenticated_user (migration 20261130000019).';
  END IF;
  IF to_regclass('public.imap_ads') IS NULL OR to_regclass('public.imap_billboard_settings') IS NULL THEN
    RAISE EXCEPTION 'Requires the Phase 9 billboard migration 20261202000030.';
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 1. Audit log (permanent, insert-only).
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  request_id uuid NOT NULL UNIQUE,
  actor_citizen_id uuid NOT NULL,
  actor_auth_uid uuid NOT NULL,
  capability text NOT NULL,
  action text NOT NULL,
  domain text NOT NULL,
  target_id text,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 300),
  before jsonb,
  after jsonb,
  result jsonb NOT NULL,
  db_role text NOT NULL DEFAULT current_user
);
CREATE INDEX imap_admin_audit_domain_idx ON public.imap_admin_audit (domain, id DESC);

CREATE FUNCTION public.imap_admin_audit_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Administrative audit records cannot be changed or deleted.' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER imap_admin_audit_no_update BEFORE UPDATE OR DELETE ON public.imap_admin_audit
  FOR EACH ROW EXECUTE FUNCTION public.imap_admin_audit_immutable();
CREATE TRIGGER imap_admin_audit_no_truncate BEFORE TRUNCATE ON public.imap_admin_audit
  FOR EACH STATEMENT EXECUTE FUNCTION public.imap_admin_audit_immutable();

-- ---------------------------------------------------------------------
-- 2. Versioned configuration with proposal → apply (reusable; only 'billboards' is registered).
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_config_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  domain text NOT NULL CHECK (domain IN ('billboards')),
  payload jsonb NOT NULL,
  base_version_id bigint REFERENCES public.imap_config_versions(id),
  status text NOT NULL CHECK (status IN ('active', 'proposed', 'superseded', 'rejected', 'expired')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  activated_at timestamptz,
  reason text NOT NULL
);
CREATE TABLE public.imap_config_active (
  domain text PRIMARY KEY CHECK (domain IN ('billboards')),
  version_id bigint NOT NULL REFERENCES public.imap_config_versions(id)
);
CREATE UNIQUE INDEX imap_config_one_active ON public.imap_config_versions (domain) WHERE status = 'active';

-- Seed version 1 from the live billboard settings (nothing changes at deploy).
WITH v AS (
  INSERT INTO public.imap_config_versions (domain, payload, status, activated_at, reason)
  SELECT 'billboards', jsonb_build_object('rotation_seconds', s.rotation_seconds), 'active', now(), 'Initial values at Phase 10 deployment'
    FROM public.imap_billboard_settings s WHERE s.singleton
  RETURNING id)
INSERT INTO public.imap_config_active (domain, version_id) SELECT 'billboards', id FROM v;

ALTER TABLE public.imap_admin_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_config_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_config_active ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_admin_audit, public.imap_config_versions, public.imap_config_active FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Authorization and request helpers (internal).
-- ---------------------------------------------------------------------
-- Capabilities are named now so Phase 10 sections can share one gate; all mean "owner" until a
-- delegation decision (D17) is approved and implemented separately.
CREATE FUNCTION public.imap_admin_require(p_capability text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); cid uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required.' USING ERRCODE = '28000'; END IF;
  IF p_capability IS NULL OR p_capability NOT IN ('admin.read', 'billboards.manage', 'config.billboards', 'audit.read') THEN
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

-- Validates reason + request id and returns a stored result when the request was already applied.
-- A request id reused by another actor or for another action is refused (forged/confused replay).
CREATE FUNCTION public.imap_admin_replay(p_request_id uuid, p_reason text, p_action text, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE prior public.imap_admin_audit;
BEGIN
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'A request id is required.' USING ERRCODE = '22023'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'A reason of 5–300 characters is required.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request_id::text, 77));
  SELECT * INTO prior FROM public.imap_admin_audit WHERE request_id = p_request_id;
  IF prior.id IS NULL THEN RETURN NULL; END IF;
  IF prior.actor_citizen_id <> p_actor OR prior.action <> p_action THEN
    RAISE EXCEPTION 'This request id was already used for a different request.' USING ERRCODE = '22023';
  END IF;
  RETURN prior.result || jsonb_build_object('audit_id', prior.id, 'replayed', true);
END;
$$;

CREATE FUNCTION public.imap_admin_record(p_request_id uuid, p_actor uuid, p_capability text, p_action text,
  p_domain text, p_target text, p_reason text, p_before jsonb, p_after jsonb, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE aid bigint;
BEGIN
  INSERT INTO public.imap_admin_audit (request_id, actor_citizen_id, actor_auth_uid, capability, action, domain, target_id, reason, before, after, result)
  VALUES (p_request_id, p_actor, auth.uid(), p_capability, p_action, p_domain, p_target, btrim(p_reason), p_before, p_after, p_result)
  RETURNING id INTO aid;
  RETURN p_result || jsonb_build_object('audit_id', aid, 'replayed', false);
END;
$$;

-- ---------------------------------------------------------------------
-- 4. Ad helpers (internal).
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_admin_ad_json(a public.imap_ads) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'body', a.body,
    'starts_at', a.starts_at, 'ends_at', a.ends_at, 'enabled', a.enabled, 'sort_order', a.sort_order,
    'version', a.version, 'deleted_at', a.deleted_at,
    'status', CASE WHEN a.deleted_at IS NOT NULL THEN 'deleted' WHEN NOT a.enabled THEN 'disabled'
                   WHEN a.starts_at > now() THEN 'scheduled' WHEN a.ends_at IS NOT NULL AND a.ends_at <= now() THEN 'expired'
                   ELSE 'live' END)
$$;

-- Whitelisted, validated ad fields. Image, destination, source and sponsor fields are refused here
-- (not supported yet), so they cannot be smuggled in through the generic change object.
CREATE FUNCTION public.imap_admin_ad_fields(p jsonb, p_require_all boolean)
RETURNS TABLE (kind text, title text, body text, starts_at timestamptz, ends_at timestamptz, has_ends boolean)
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE k text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'Advertisement fields must be an object.' USING ERRCODE = '22023'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('kind', 'title', 'body', 'starts_at', 'ends_at') THEN
      RAISE EXCEPTION 'Field "%" cannot be set here.', k USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF p_require_all AND NOT (p ? 'kind' AND p ? 'title' AND p ? 'starts_at') THEN
    RAISE EXCEPTION 'kind, title and starts_at are required.' USING ERRCODE = '22023';
  END IF;
  BEGIN
    kind := p->>'kind'; title := p->>'title'; body := p->>'body';
    starts_at := (p->>'starts_at')::timestamptz;
    has_ends := p ? 'ends_at';
    ends_at := CASE WHEN jsonb_typeof(p->'ends_at') = 'null' THEN NULL ELSE (p->>'ends_at')::timestamptz END;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Invalid date or field value.' USING ERRCODE = '22023';
  END;
  IF p ? 'title' AND (title IS NULL OR title <> btrim(title)) THEN RAISE EXCEPTION 'Title must not start or end with spaces.' USING ERRCODE = '22023'; END IF;
  IF p ? 'body' AND (body IS NULL OR body <> btrim(body)) THEN RAISE EXCEPTION 'Text must not start or end with spaces.' USING ERRCODE = '22023'; END IF;
  RETURN NEXT;
END;
$$;

-- Turns table CHECK failures into a clean validation error (22023) for the dashboard.
CREATE FUNCTION public.imap_admin_check_message(p_constraint text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN p_constraint LIKE '%kind%' THEN 'Choose a valid advertisement type.'
    WHEN p_constraint LIKE '%title%' THEN 'Title must be 1–40 characters.'
    WHEN p_constraint LIKE '%body%' THEN 'Text must be at most 120 characters.'
    WHEN p_constraint LIKE '%plain_text%' THEN 'Text contains characters that are not allowed.'
    WHEN p_constraint LIKE '%schedule%' THEN 'The end time must be after the start time.'
    ELSE 'The advertisement is not valid.' END
$$;

-- List etag over all non-deleted ads (id:version:sort_order), used to protect reorder.
CREATE FUNCTION public.imap_admin_ads_etag() RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT md5(coalesce(string_agg(a.id::text || ':' || a.version || ':' || a.sort_order, ',' ORDER BY a.id), ''))
    FROM public.imap_ads a WHERE a.deleted_at IS NULL
$$;

-- ---------------------------------------------------------------------
-- 5. Public (authenticated) admin RPCs. Each one authorizes on the server first.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_admin_whoami() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('is_owner', false); END IF;
  -- Only reveals whether the caller is the owner (no other data).
  RETURN jsonb_build_object('is_owner', coalesce(public.is_owner_for_authenticated_user(NULL), false),
    'sections', CASE WHEN coalesce(public.is_owner_for_authenticated_user(NULL), false)
      THEN jsonb_build_array('overview', 'billboards', 'audit') ELSE '[]'::jsonb END);
END;
$$;

CREATE FUNCTION public.imap_admin_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE r jsonb;
BEGIN
  PERFORM public.imap_admin_require('admin.read');
  SELECT jsonb_build_object(
    'server_now', now(),
    'ads', jsonb_build_object(
      'live', count(*) FILTER (WHERE a.deleted_at IS NULL AND a.enabled AND a.starts_at <= now() AND (a.ends_at IS NULL OR a.ends_at > now())),
      'scheduled', count(*) FILTER (WHERE a.deleted_at IS NULL AND a.enabled AND a.starts_at > now()),
      'disabled', count(*) FILTER (WHERE a.deleted_at IS NULL AND NOT a.enabled),
      'expired', count(*) FILTER (WHERE a.deleted_at IS NULL AND a.enabled AND a.ends_at <= now())),
    'rotation_seconds', (SELECT s.rotation_seconds FROM public.imap_billboard_settings s WHERE s.singleton),
    'audit_entries', (SELECT count(*) FROM public.imap_admin_audit))
  INTO r FROM public.imap_ads a;
  RETURN r;
END;
$$;

CREATE FUNCTION public.imap_admin_ads_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.imap_admin_require('billboards.manage');
  RETURN jsonb_build_object(
    'list_etag', public.imap_admin_ads_etag(),
    'server_now', now(),
    'rotation_seconds', (SELECT s.rotation_seconds FROM public.imap_billboard_settings s WHERE s.singleton),
    'config_version_id', (SELECT version_id FROM public.imap_config_active WHERE domain = 'billboards'),
    'ads', coalesce((SELECT jsonb_agg(public.imap_admin_ad_json(a) ORDER BY a.sort_order, a.id)
                       FROM public.imap_ads a WHERE a.deleted_at IS NULL), '[]'::jsonb));
END;
$$;

CREATE FUNCTION public.imap_admin_ad_create(p_ad jsonb, p_enabled boolean, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; f record; row public.imap_ads; nxt integer;
BEGIN
  actor := public.imap_admin_require('billboards.manage');
  prior := public.imap_admin_replay(p_request_id, p_reason, 'ad.create', actor);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  SELECT * INTO f FROM public.imap_admin_ad_fields(p_ad, true);
  PERFORM pg_advisory_xact_lock(hashtextextended('imap_ads.order', 77));
  SELECT coalesce(max(a.sort_order), 0) + 1 INTO nxt FROM public.imap_ads a;
  BEGIN
    INSERT INTO public.imap_ads (kind, title, body, starts_at, ends_at, enabled, sort_order)
    VALUES (f.kind, f.title, coalesce(f.body, ''), f.starts_at, f.ends_at, coalesce(p_enabled, false), nxt)
    RETURNING * INTO row;
  EXCEPTION WHEN check_violation OR not_null_violation THEN
    RAISE EXCEPTION '%', public.imap_admin_check_message(SQLERRM) USING ERRCODE = '22023';
  END;
  RETURN public.imap_admin_record(p_request_id, actor, 'billboards.manage', 'ad.create', 'billboards', row.id::text,
    p_reason, NULL, public.imap_admin_ad_json(row), jsonb_build_object('ad', public.imap_admin_ad_json(row)));
END;
$$;

CREATE FUNCTION public.imap_admin_ad_update(p_id uuid, p_expected_version bigint, p_changes jsonb, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; f record; old public.imap_ads; row public.imap_ads;
BEGIN
  actor := public.imap_admin_require('billboards.manage');
  prior := public.imap_admin_replay(p_request_id, p_reason, 'ad.update', actor);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  SELECT * INTO f FROM public.imap_admin_ad_fields(p_changes, false);
  SELECT * INTO old FROM public.imap_ads a WHERE a.id = p_id AND a.deleted_at IS NULL FOR UPDATE;
  IF old.id IS NULL THEN RAISE EXCEPTION 'Advertisement not found.' USING ERRCODE = 'P0002'; END IF;
  IF p_expected_version IS NULL OR old.version <> p_expected_version THEN
    RAISE EXCEPTION 'This advertisement was changed by someone else. Reload and try again.' USING ERRCODE = '40001';
  END IF;
  BEGIN
    UPDATE public.imap_ads a SET
      kind = CASE WHEN p_changes ? 'kind' THEN f.kind ELSE a.kind END,
      title = CASE WHEN p_changes ? 'title' THEN f.title ELSE a.title END,
      body = CASE WHEN p_changes ? 'body' THEN f.body ELSE a.body END,
      starts_at = CASE WHEN p_changes ? 'starts_at' THEN f.starts_at ELSE a.starts_at END,
      ends_at = CASE WHEN f.has_ends THEN f.ends_at ELSE a.ends_at END
     WHERE a.id = p_id RETURNING * INTO row;
  EXCEPTION WHEN check_violation OR not_null_violation THEN
    RAISE EXCEPTION '%', public.imap_admin_check_message(SQLERRM) USING ERRCODE = '22023';
  END;
  RETURN public.imap_admin_record(p_request_id, actor, 'billboards.manage', 'ad.update', 'billboards', p_id::text,
    p_reason, public.imap_admin_ad_json(old), public.imap_admin_ad_json(row), jsonb_build_object('ad', public.imap_admin_ad_json(row)));
END;
$$;

CREATE FUNCTION public.imap_admin_ad_set_enabled(p_id uuid, p_expected_version bigint, p_enabled boolean, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; old public.imap_ads; row public.imap_ads; act text;
BEGIN
  actor := public.imap_admin_require('billboards.manage');
  act := CASE WHEN p_enabled THEN 'ad.enable' ELSE 'ad.disable' END;
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'enabled must be true or false.' USING ERRCODE = '22023'; END IF;
  prior := public.imap_admin_replay(p_request_id, p_reason, act, actor);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  SELECT * INTO old FROM public.imap_ads a WHERE a.id = p_id AND a.deleted_at IS NULL FOR UPDATE;
  IF old.id IS NULL THEN RAISE EXCEPTION 'Advertisement not found.' USING ERRCODE = 'P0002'; END IF;
  IF p_expected_version IS NULL OR old.version <> p_expected_version THEN
    RAISE EXCEPTION 'This advertisement was changed by someone else. Reload and try again.' USING ERRCODE = '40001';
  END IF;
  UPDATE public.imap_ads a SET enabled = p_enabled WHERE a.id = p_id RETURNING * INTO row;
  RETURN public.imap_admin_record(p_request_id, actor, 'billboards.manage', act, 'billboards', p_id::text,
    p_reason, public.imap_admin_ad_json(old), public.imap_admin_ad_json(row), jsonb_build_object('ad', public.imap_admin_ad_json(row)));
END;
$$;

CREATE FUNCTION public.imap_admin_ad_delete(p_id uuid, p_expected_version bigint, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; old public.imap_ads; row public.imap_ads;
BEGIN
  actor := public.imap_admin_require('billboards.manage');
  prior := public.imap_admin_replay(p_request_id, p_reason, 'ad.delete', actor);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  SELECT * INTO old FROM public.imap_ads a WHERE a.id = p_id AND a.deleted_at IS NULL FOR UPDATE;
  IF old.id IS NULL THEN RAISE EXCEPTION 'Advertisement not found.' USING ERRCODE = 'P0002'; END IF;
  IF p_expected_version IS NULL OR old.version <> p_expected_version THEN
    RAISE EXCEPTION 'This advertisement was changed by someone else. Reload and try again.' USING ERRCODE = '40001';
  END IF;
  -- Soft delete: the row and its history stay; it is never shown again.
  UPDATE public.imap_ads a SET deleted_at = now(), enabled = false WHERE a.id = p_id RETURNING * INTO row;
  RETURN public.imap_admin_record(p_request_id, actor, 'billboards.manage', 'ad.delete', 'billboards', p_id::text,
    p_reason, public.imap_admin_ad_json(old), public.imap_admin_ad_json(row), jsonb_build_object('ad', public.imap_admin_ad_json(row)));
END;
$$;

-- p_ids must be every non-deleted ad exactly once; p_list_etag must match the list the owner saw.
CREATE FUNCTION public.imap_admin_ads_reorder(p_ids uuid[], p_list_etag text, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; before_order jsonb; after_order jsonb; n integer; i integer;
BEGIN
  actor := public.imap_admin_require('billboards.manage');
  prior := public.imap_admin_replay(p_request_id, p_reason, 'ads.reorder', actor);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('imap_ads.order', 77));
  PERFORM 1 FROM public.imap_ads a WHERE a.deleted_at IS NULL ORDER BY a.id FOR UPDATE;
  IF p_list_etag IS NULL OR p_list_etag <> public.imap_admin_ads_etag() THEN
    RAISE EXCEPTION 'The advertisement list changed. Reload and try again.' USING ERRCODE = '40001';
  END IF;
  SELECT count(*) INTO n FROM public.imap_ads a WHERE a.deleted_at IS NULL;
  IF p_ids IS NULL OR cardinality(p_ids) <> n OR (SELECT count(DISTINCT x) FROM unnest(p_ids) x) <> n
     OR EXISTS (SELECT 1 FROM unnest(p_ids) x WHERE NOT EXISTS (SELECT 1 FROM public.imap_ads a WHERE a.id = x AND a.deleted_at IS NULL)) THEN
    RAISE EXCEPTION 'The new order must list every advertisement exactly once.' USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_agg(a.id ORDER BY a.sort_order) INTO before_order FROM public.imap_ads a WHERE a.deleted_at IS NULL;
  SET CONSTRAINTS public.imap_ads_sort_order_unique DEFERRED;
  -- Move deleted ads out of the way, then number the live list 1..n in the requested order.
  UPDATE public.imap_ads a SET sort_order = -1 * (1000000 + q.rn)
    FROM (SELECT a2.id, row_number() OVER (ORDER BY a2.sort_order) rn FROM public.imap_ads a2 WHERE a2.deleted_at IS NOT NULL) q
   WHERE a.id = q.id AND a.sort_order > 0;
  FOR i IN 1 .. n LOOP
    UPDATE public.imap_ads a SET sort_order = i WHERE a.id = p_ids[i] AND a.sort_order <> i;
  END LOOP;
  SET CONSTRAINTS public.imap_ads_sort_order_unique IMMEDIATE;
  after_order := to_jsonb(p_ids);
  RETURN public.imap_admin_record(p_request_id, actor, 'billboards.manage', 'ads.reorder', 'billboards', NULL,
    p_reason, jsonb_build_object('order', before_order), jsonb_build_object('order', after_order),
    jsonb_build_object('order', after_order, 'list_etag', public.imap_admin_ads_etag()));
END;
$$;

-- Configuration: proposal → apply. Proposals expire after 10 minutes and are bound to the proposer
-- and to the active version they were based on (stale proposals are refused).
CREATE FUNCTION public.imap_admin_config_get(p_domain text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.imap_config_versions;
BEGIN
  PERFORM public.imap_admin_require('config.billboards');
  IF p_domain IS DISTINCT FROM 'billboards' THEN RAISE EXCEPTION 'Unsupported configuration domain.' USING ERRCODE = '22023'; END IF;
  SELECT cv.* INTO v FROM public.imap_config_active ca JOIN public.imap_config_versions cv ON cv.id = ca.version_id WHERE ca.domain = p_domain;
  RETURN jsonb_build_object('domain', p_domain, 'version_id', v.id, 'payload', v.payload, 'activated_at', v.activated_at);
END;
$$;

CREATE FUNCTION public.imap_admin_config_validate(p_domain text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE k text; r integer;
BEGIN
  IF p_domain <> 'billboards' THEN RAISE EXCEPTION 'Unsupported configuration domain.' USING ERRCODE = '22023'; END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'Configuration must be an object.' USING ERRCODE = '22023'; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k <> 'rotation_seconds' THEN RAISE EXCEPTION 'Unknown setting "%".', k USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF jsonb_typeof(p->'rotation_seconds') <> 'number' OR (p->>'rotation_seconds') !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'Rotation must be a whole number of seconds.' USING ERRCODE = '22023';
  END IF;
  r := (p->>'rotation_seconds')::integer;
  IF r NOT BETWEEN 5 AND 120 THEN RAISE EXCEPTION 'Rotation must be between 5 and 120 seconds.' USING ERRCODE = '22023'; END IF;
  RETURN jsonb_build_object('rotation_seconds', r);
END;
$$;

CREATE FUNCTION public.imap_admin_config_propose(p_domain text, p_payload jsonb, p_base_version_id bigint, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; active_id bigint; cur jsonb; clean jsonb; pid bigint;
BEGIN
  actor := public.imap_admin_require('config.billboards');
  prior := public.imap_admin_replay(p_request_id, p_reason, 'config.propose', actor);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  clean := public.imap_admin_config_validate(p_domain, p_payload);
  SELECT ca.version_id, cv.payload INTO active_id, cur FROM public.imap_config_active ca
    JOIN public.imap_config_versions cv ON cv.id = ca.version_id WHERE ca.domain = p_domain;
  IF p_base_version_id IS DISTINCT FROM active_id THEN
    RAISE EXCEPTION 'The configuration changed. Reload and try again.' USING ERRCODE = '40001';
  END IF;
  INSERT INTO public.imap_config_versions (domain, payload, base_version_id, status, created_by, expires_at, reason)
  VALUES (p_domain, clean, active_id, 'proposed', actor, now() + interval '10 minutes', btrim(p_reason)) RETURNING id INTO pid;
  RETURN public.imap_admin_record(p_request_id, actor, 'config.billboards', 'config.propose', p_domain, pid::text, p_reason,
    cur, clean, jsonb_build_object('proposal_id', pid, 'base_version_id', active_id, 'current', cur, 'proposed', clean,
      'expires_at', now() + interval '10 minutes'));
END;
$$;

CREATE FUNCTION public.imap_admin_config_apply(p_proposal_id bigint, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; pr public.imap_config_versions; active_id bigint; cur jsonb;
BEGIN
  actor := public.imap_admin_require('config.billboards');
  prior := public.imap_admin_replay(p_request_id, p_reason, 'config.apply', actor);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  SELECT * INTO pr FROM public.imap_config_versions cv WHERE cv.id = p_proposal_id FOR UPDATE;
  IF pr.id IS NULL OR pr.status <> 'proposed' THEN RAISE EXCEPTION 'Proposal not found or already used.' USING ERRCODE = '22023'; END IF;
  IF pr.created_by <> actor THEN RAISE EXCEPTION 'Only the proposer can confirm this change.' USING ERRCODE = '42501'; END IF;
  IF pr.expires_at <= now() THEN
    UPDATE public.imap_config_versions SET status = 'expired' WHERE id = pr.id;
    RAISE EXCEPTION 'The proposal expired. Propose the change again.' USING ERRCODE = '22023';
  END IF;
  SELECT ca.version_id INTO active_id FROM public.imap_config_active ca WHERE ca.domain = pr.domain FOR UPDATE;
  IF active_id IS DISTINCT FROM pr.base_version_id THEN
    UPDATE public.imap_config_versions SET status = 'rejected' WHERE id = pr.id;
    RAISE EXCEPTION 'The configuration changed since this proposal. Propose again.' USING ERRCODE = '40001';
  END IF;
  SELECT payload INTO cur FROM public.imap_config_versions WHERE id = active_id;
  -- Apply to the live table (billboards domain), then switch the active version.
  UPDATE public.imap_billboard_settings s SET rotation_seconds = (pr.payload->>'rotation_seconds')::smallint WHERE s.singleton;
  UPDATE public.imap_config_versions SET status = 'superseded' WHERE id = active_id;
  UPDATE public.imap_config_versions SET status = 'active', activated_at = now() WHERE id = pr.id;
  UPDATE public.imap_config_active SET version_id = pr.id WHERE domain = pr.domain;
  RETURN public.imap_admin_record(p_request_id, actor, 'config.billboards', 'config.apply', pr.domain, pr.id::text, p_reason,
    cur, pr.payload, jsonb_build_object('version_id', pr.id, 'payload', pr.payload));
END;
$$;

CREATE FUNCTION public.imap_admin_audit_list(p_domain text DEFAULT NULL, p_before_id bigint DEFAULT NULL, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.imap_admin_require('audit.read');
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Limit must be 1–200.' USING ERRCODE = '22023'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'action', x.action, 'domain', x.domain,
      'target_id', x.target_id, 'reason', x.reason, 'before', x.before, 'after', x.after, 'actor_citizen_id', x.actor_citizen_id)
      ORDER BY x.id DESC)
    FROM (SELECT * FROM public.imap_admin_audit a
           WHERE (p_domain IS NULL OR a.domain = p_domain) AND (p_before_id IS NULL OR a.id < p_before_id)
           ORDER BY a.id DESC LIMIT p_limit) x), '[]'::jsonb);
END;
$$;

-- ---------------------------------------------------------------------
-- 6. Privileges: internals revoked; only the listed entry points for `authenticated`.
-- ---------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'imap_admin_audit_immutable()', 'imap_admin_require(text)', 'imap_admin_replay(uuid,text,text,uuid)',
    'imap_admin_record(uuid,uuid,text,text,text,text,text,jsonb,jsonb,jsonb)', 'imap_admin_ad_json(public.imap_ads)',
    'imap_admin_ad_fields(jsonb,boolean)', 'imap_admin_check_message(text)', 'imap_admin_ads_etag()',
    'imap_admin_config_validate(text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'imap_admin_whoami()', 'imap_admin_overview()', 'imap_admin_ads_list()',
    'imap_admin_ad_create(jsonb,boolean,text,uuid)', 'imap_admin_ad_update(uuid,bigint,jsonb,text,uuid)',
    'imap_admin_ad_set_enabled(uuid,bigint,boolean,text,uuid)', 'imap_admin_ad_delete(uuid,bigint,text,uuid)',
    'imap_admin_ads_reorder(uuid[],text,text,uuid)', 'imap_admin_config_get(text)',
    'imap_admin_config_propose(text,jsonb,bigint,text,uuid)', 'imap_admin_config_apply(bigint,text,uuid)',
    'imap_admin_audit_list(text,bigint,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;

COMMIT;
