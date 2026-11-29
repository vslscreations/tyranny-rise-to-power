-- Owner-approved HTTPS billboard destinations. Public ads store only stable keys;
-- URLs are resolved afresh for a live ad when the citizen explicitly opens it.
BEGIN;
CREATE FUNCTION public.imap_external_url_valid(p_url text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT coalesce(char_length(p_url) BETWEEN 12 AND 2048
   AND p_url ~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}([/?#][!-~]*)?$'
   AND position(chr(92) IN p_url) = 0, false)
$$;
CREATE TABLE public.imap_external_destinations (
 key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_-]{1,47}$'),
 name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80 AND name !~ '[[:cntrl:]]'),
 url text NOT NULL CHECK (public.imap_external_url_valid(url)),
 enabled boolean NOT NULL DEFAULT false,
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.imap_external_destinations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_external_destinations FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.imap_ads DROP CONSTRAINT imap_ads_destination_pair;
ALTER TABLE public.imap_ads ADD CONSTRAINT imap_ads_destination_pair CHECK (
 (destination_type = 'none' AND destination_key IS NULL)
 OR (destination_type IN ('app','building') AND destination_key ~ '^[a-z][a-z0-9]{1,23}$')
 OR (destination_type = 'external' AND destination_key ~ '^[a-z][a-z0-9_-]{1,47}$')
);
CREATE OR REPLACE FUNCTION public.imap_catalog_destination_valid(p_type text, p_key text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT CASE p_type
  WHEN 'none' THEN p_key IS NULL
  WHEN 'app' THEN EXISTS(SELECT 1 FROM public.imap_apps WHERE key=p_key AND availability='open' AND destination_allowed)
  WHEN 'building' THEN EXISTS(SELECT 1 FROM public.imap_buildings WHERE key=p_key AND availability IN ('open','coming_soon') AND kind='landmark' AND destination_allowed)
  WHEN 'external' THEN EXISTS(SELECT 1 FROM public.imap_external_destinations WHERE key=p_key AND enabled)
  ELSE false END
$$;
CREATE FUNCTION public.imap_admin_external_destinations_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM public.imap_admin_require('billboards.manage');
 IF NOT public.is_owner_for_authenticated_user(auth.uid()) THEN RAISE EXCEPTION 'Owner access required.' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.key) FROM public.imap_external_destinations d),'[]'::jsonb);
END $$;
CREATE FUNCTION public.imap_admin_external_destination_save(p_key text,p_name text,p_url text,p_enabled boolean,
 p_expected_version bigint,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; old public.imap_external_destinations; updated public.imap_external_destinations;
BEGIN
 actor:=public.imap_admin_require('billboards.manage');
 IF NOT public.is_owner_for_authenticated_user(auth.uid()) THEN RAISE EXCEPTION 'Owner access required.' USING ERRCODE='42501'; END IF;
 prior:=public.imap_admin_replay(p_request_id,p_reason,'external.destination.save',actor);
 IF prior IS NOT NULL THEN RETURN prior; END IF;
 IF p_key IS NULL OR p_key !~ '^[a-z][a-z0-9_-]{1,47}$' OR p_name IS NULL
  OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 80 OR p_name ~ '[[:cntrl:]]'
  OR NOT public.imap_external_url_valid(p_url) OR p_enabled IS NULL OR p_expected_version IS NULL THEN
  RAISE EXCEPTION 'Use a stable key, a name, and a public HTTPS URL without credentials or custom ports.' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_key, 5781));
 SELECT * INTO old FROM public.imap_external_destinations WHERE key=p_key FOR UPDATE;
 IF coalesce(old.version,0)<>p_expected_version THEN RAISE EXCEPTION 'Destination changed. Reload and try again.' USING ERRCODE='40001'; END IF;
 INSERT INTO public.imap_external_destinations(key,name,url,enabled) VALUES(p_key,btrim(p_name),p_url,p_enabled)
 ON CONFLICT(key) DO UPDATE SET name=EXCLUDED.name,url=EXCLUDED.url,enabled=EXCLUDED.enabled,
  version=imap_external_destinations.version+1,updated_at=now() RETURNING * INTO updated;
 RETURN public.imap_admin_record(p_request_id,actor,'billboards.manage','external.destination.save','billboards',p_key,
  p_reason,to_jsonb(old),to_jsonb(updated),jsonb_build_object('destination',to_jsonb(updated)));
END $$;
CREATE OR REPLACE FUNCTION public.imap_admin_destinations_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM public.imap_admin_require('billboards.manage');
 RETURN jsonb_build_object(
  'apps',coalesce((SELECT jsonb_agg(jsonb_build_object('type','app','key',key,'name',name) ORDER BY name) FROM public.imap_apps WHERE destination_allowed AND availability='open'),'[]'::jsonb),
  'buildings',coalesce((SELECT jsonb_agg(jsonb_build_object('type','building','key',key,'name',name) ORDER BY name) FROM public.imap_buildings WHERE destination_allowed AND availability IN ('open','coming_soon') AND kind='landmark'),'[]'::jsonb),
  'external',coalesce((SELECT jsonb_agg(jsonb_build_object('type','external','key',key,'name',name) ORDER BY name) FROM public.imap_external_destinations WHERE enabled),'[]'::jsonb));
END $$;
CREATE FUNCTION public.imap_resolve_external_destination(p_ad_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to open a destination.' USING ERRCODE='28000'; END IF;
 SELECT jsonb_build_object('type','external','key',d.key,'name',d.name,'url',d.url,'version',d.version)
 INTO result FROM public.imap_ads a JOIN public.imap_external_destinations d ON d.key=a.destination_key
 WHERE a.id=p_ad_id AND a.destination_type='external' AND a.enabled AND a.deleted_at IS NULL
 AND a.review_status='approved' AND a.starts_at<=now() AND (a.ends_at IS NULL OR a.ends_at>now()) AND d.enabled;
 IF result IS NULL THEN RAISE EXCEPTION 'This website link is no longer available.' USING ERRCODE='P0002'; END IF;
 RETURN result;
END $$;
ALTER FUNCTION public.imap_external_url_valid(text) OWNER TO postgres;
ALTER FUNCTION public.imap_admin_external_destinations_list() OWNER TO postgres;
ALTER FUNCTION public.imap_admin_external_destination_save(text,text,text,boolean,bigint,text,uuid) OWNER TO postgres;
ALTER FUNCTION public.imap_resolve_external_destination(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_external_url_valid(text),public.imap_admin_external_destinations_list(),
 public.imap_admin_external_destination_save(text,text,text,boolean,bigint,text,uuid),public.imap_resolve_external_destination(uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.imap_admin_external_destinations_list(),
 public.imap_admin_external_destination_save(text,text,text,boolean,bigint,text,uuid),public.imap_resolve_external_destination(uuid) TO authenticated;
-- Extend the owner response without exposing website URLs in public billboard feeds.
ALTER FUNCTION public.imap_admin_ads_list() RENAME TO imap_admin_ads_list_before_external;
REVOKE ALL ON FUNCTION public.imap_admin_ads_list_before_external() FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.imap_admin_ads_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE base jsonb;
BEGIN
 base:=public.imap_admin_ads_list_before_external();
 RETURN base || jsonb_build_object('destination_options',public.imap_admin_destinations_list(),
   'external_destinations',public.imap_admin_external_destinations_list());
END $$;
ALTER FUNCTION public.imap_admin_ads_list() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_admin_ads_list() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.imap_admin_ads_list() TO authenticated;

-- Existing assignment RPC reuses the extended validator and existing audit/version checks.
COMMIT;
