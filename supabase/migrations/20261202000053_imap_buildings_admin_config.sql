-- Extend Phase 10's proposal/apply and audit flow to owner-controlled building chat.
-- Defaults are copied from the Phase 8 feature rows; changes affect future room access only.
BEGIN;

DO $$ BEGIN
  IF to_regclass('public.imap_building_features') IS NULL
     OR to_regprocedure('public.imap_admin_config_apply(bigint,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'Building admin config requires Phase 8 and Phase 10 migrations.';
  END IF;
END $$;

ALTER TABLE public.imap_config_versions DROP CONSTRAINT imap_config_versions_domain_check;
ALTER TABLE public.imap_config_versions ADD CONSTRAINT imap_config_versions_domain_check CHECK (domain IN ('billboards', 'buildings'));
ALTER TABLE public.imap_config_active DROP CONSTRAINT imap_config_active_domain_check;
ALTER TABLE public.imap_config_active ADD CONSTRAINT imap_config_active_domain_check CHECK (domain IN ('billboards', 'buildings'));

WITH seeded AS (
  INSERT INTO public.imap_config_versions (domain, payload, status, activated_at, reason)
  SELECT 'buildings', jsonb_build_object('chat_enabled', jsonb_object_agg(f.building_key, f.status = 'enabled')),
    'active', now(), 'Initial building chat values at Phase 10 deployment'
    FROM public.imap_building_features f WHERE f.feature = 'chat'
  RETURNING id
)
INSERT INTO public.imap_config_active (domain, version_id) SELECT 'buildings', id FROM seeded;

CREATE OR REPLACE FUNCTION public.imap_admin_require(p_capability text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE uid uuid := auth.uid(); cid uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required.' USING ERRCODE = '28000'; END IF;
  IF p_capability IS NULL OR p_capability NOT IN ('admin.read', 'billboards.manage', 'config.billboards', 'config.buildings', 'audit.read') THEN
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

CREATE OR REPLACE FUNCTION public.imap_admin_config_get(p_domain text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.imap_config_versions; capability text;
BEGIN
  capability := CASE p_domain WHEN 'buildings' THEN 'config.buildings' ELSE 'config.billboards' END;
  PERFORM public.imap_admin_require(capability);
  IF p_domain NOT IN ('billboards', 'buildings') THEN RAISE EXCEPTION 'Unsupported configuration domain.' USING ERRCODE = '22023'; END IF;
  SELECT cv.* INTO v FROM public.imap_config_active ca JOIN public.imap_config_versions cv ON cv.id = ca.version_id WHERE ca.domain = p_domain;
  RETURN jsonb_build_object('domain', p_domain, 'version_id', v.id, 'payload', v.payload, 'activated_at', v.activated_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.imap_admin_config_validate(p_domain text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE k text; r integer; enabled jsonb; expected integer; actual integer;
BEGIN
  IF p_domain NOT IN ('billboards', 'buildings') THEN RAISE EXCEPTION 'Unsupported configuration domain.' USING ERRCODE = '22023'; END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'Configuration must be an object.' USING ERRCODE = '22023'; END IF;
  IF p_domain = 'billboards' THEN
    FOR k IN SELECT jsonb_object_keys(p) LOOP
      IF k <> 'rotation_seconds' THEN RAISE EXCEPTION 'Unknown setting "%".', k USING ERRCODE = '22023'; END IF;
    END LOOP;
    IF jsonb_typeof(p->'rotation_seconds') <> 'number' OR (p->>'rotation_seconds') !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'Rotation must be a whole number of seconds.' USING ERRCODE = '22023';
    END IF;
    r := (p->>'rotation_seconds')::integer;
    IF r NOT BETWEEN 5 AND 120 THEN RAISE EXCEPTION 'Rotation must be between 5 and 120 seconds.' USING ERRCODE = '22023'; END IF;
    RETURN jsonb_build_object('rotation_seconds', r);
  END IF;
  IF NOT (p ? 'chat_enabled') OR (SELECT count(*) FROM jsonb_object_keys(p)) <> 1 OR jsonb_typeof(p->'chat_enabled') <> 'object' THEN
    RAISE EXCEPTION 'Buildings config must contain only chat_enabled.' USING ERRCODE = '22023';
  END IF;
  enabled := p->'chat_enabled';
  SELECT count(*)::integer INTO expected FROM public.imap_building_features WHERE feature = 'chat';
  SELECT count(*)::integer INTO actual FROM jsonb_object_keys(enabled);
  IF actual <> expected THEN RAISE EXCEPTION 'Include every chat-enabled building setting.' USING ERRCODE = '22023'; END IF;
  FOR k IN SELECT jsonb_object_keys(enabled) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.imap_building_features f WHERE f.feature = 'chat' AND f.building_key = k)
       OR jsonb_typeof(enabled->k) <> 'boolean' THEN
      RAISE EXCEPTION 'Invalid chat setting for building "%".', k USING ERRCODE = '22023';
    END IF;
  END LOOP;
  RETURN jsonb_build_object('chat_enabled', enabled);
END;
$$;

CREATE OR REPLACE FUNCTION public.imap_admin_config_propose(p_domain text, p_payload jsonb, p_base_version_id bigint, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; active_id bigint; cur jsonb; clean jsonb; pid bigint; capability text;
BEGIN
  capability := CASE p_domain WHEN 'buildings' THEN 'config.buildings' ELSE 'config.billboards' END;
  actor := public.imap_admin_require(capability);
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
  RETURN public.imap_admin_record(p_request_id, actor, capability, 'config.propose', p_domain, pid::text, p_reason,
    cur, clean, jsonb_build_object('proposal_id', pid, 'base_version_id', active_id, 'current', cur, 'proposed', clean,
      'expires_at', now() + interval '10 minutes'));
END;
$$;

CREATE OR REPLACE FUNCTION public.imap_admin_config_apply(p_proposal_id bigint, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; pr public.imap_config_versions; active_id bigint; cur jsonb; capability text;
BEGIN
  SELECT * INTO pr FROM public.imap_config_versions cv WHERE cv.id = p_proposal_id;
  capability := CASE pr.domain WHEN 'buildings' THEN 'config.buildings' ELSE 'config.billboards' END;
  actor := public.imap_admin_require(capability);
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
  IF pr.domain = 'billboards' THEN
    UPDATE public.imap_billboard_settings s SET rotation_seconds = (pr.payload->>'rotation_seconds')::smallint WHERE s.singleton;
  ELSE
    UPDATE public.imap_building_features f SET status = CASE WHEN (pr.payload->'chat_enabled'->>f.building_key)::boolean THEN 'enabled' ELSE 'disabled' END
     WHERE f.feature = 'chat';
  END IF;
  UPDATE public.imap_config_versions SET status = 'superseded' WHERE id = active_id;
  UPDATE public.imap_config_versions SET status = 'active', activated_at = now() WHERE id = pr.id;
  UPDATE public.imap_config_active SET version_id = pr.id WHERE domain = pr.domain;
  RETURN public.imap_admin_record(p_request_id, actor, capability, 'config.apply', pr.domain, pr.id::text, p_reason,
    cur, pr.payload, jsonb_build_object('version_id', pr.id, 'payload', pr.payload));
END;
$$;

CREATE OR REPLACE FUNCTION public.imap_admin_whoami() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('is_owner', false); END IF;
  RETURN jsonb_build_object('is_owner', coalesce(public.is_owner_for_authenticated_user(NULL), false),
    'sections', CASE WHEN coalesce(public.is_owner_for_authenticated_user(NULL), false)
      THEN jsonb_build_array('overview', 'buildings', 'billboards', 'analytics', 'audit') ELSE '[]'::jsonb END);
END;
$$;

COMMIT;
