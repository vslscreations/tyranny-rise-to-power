-- D16: safe, catalog-backed internal billboard destinations. Ad records store only stable slugs;
-- the server revalidates every assignment and navigation excludes locked targets.
BEGIN;

ALTER TABLE public.imap_ads DROP CONSTRAINT imap_ads_destination_type_check;
ALTER TABLE public.imap_ads DROP CONSTRAINT imap_ads_destination_key_check;
ALTER TABLE public.imap_ads ADD CONSTRAINT imap_ads_destination_pair CHECK (
  (destination_type = 'none' AND destination_key IS NULL)
  OR (destination_type IN ('app', 'building') AND destination_key ~ '^[a-z][a-z0-9]{1,23}$')
);

UPDATE public.imap_apps SET destination_allowed = true
 WHERE key IN ('social', 'associates', 'messages', 'moneytree', 'mylife', 'store', 'lucky7', 'localnews', 'voting', 'tutorial')
   AND availability = 'open';
UPDATE public.imap_buildings SET destination_allowed = true
 WHERE availability IN ('open', 'coming_soon') AND kind = 'landmark';

CREATE OR REPLACE FUNCTION public.imap_catalog_destination_valid(p_type text, p_key text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE p_type
    WHEN 'none' THEN p_key IS NULL
    WHEN 'app' THEN EXISTS (SELECT 1 FROM public.imap_apps a WHERE a.key = p_key AND a.availability = 'open' AND a.destination_allowed)
    WHEN 'building' THEN EXISTS (SELECT 1 FROM public.imap_buildings b WHERE b.key = p_key AND b.availability IN ('open', 'coming_soon') AND b.kind = 'landmark' AND b.destination_allowed)
    ELSE false END
$$;

CREATE OR REPLACE FUNCTION public.imap_admin_ad_json(a public.imap_ads) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'body', a.body,
    'starts_at', a.starts_at, 'ends_at', a.ends_at, 'enabled', a.enabled, 'sort_order', a.sort_order,
    'version', a.version, 'deleted_at', a.deleted_at, 'destination_type', a.destination_type,
    'destination_key', a.destination_key,
    'status', CASE WHEN a.deleted_at IS NOT NULL THEN 'deleted' WHEN NOT a.enabled THEN 'disabled'
                   WHEN a.starts_at > now() THEN 'scheduled' WHEN a.ends_at IS NOT NULL AND a.ends_at <= now() THEN 'expired'
                   ELSE 'live' END)
$$;

CREATE OR REPLACE FUNCTION public.imap_get_billboards(p_etag text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE at timestamptz := now(); s public.imap_billboard_settings; ads jsonb; pres jsonb;
  next_change timestamptz; tag text; holder record;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to use iMap.' USING ERRCODE = '28000'; END IF;
  IF p_etag IS NOT NULL AND char_length(p_etag) > 64 THEN RAISE EXCEPTION 'Invalid etag.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO s FROM public.imap_billboard_settings WHERE singleton;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'kind', a.kind, 'title', a.title, 'body', a.body,
           'image_path', a.image_path, 'image_path_night', a.image_path_night,
           'destination_type', a.destination_type, 'destination_key', a.destination_key,
           'starts_at_ms', floor(extract(epoch FROM a.starts_at) * 1000)::bigint,
           'ends_at_ms', CASE WHEN a.ends_at IS NULL THEN NULL ELSE floor(extract(epoch FROM a.ends_at) * 1000)::bigint END,
           'version', a.version) ORDER BY a.sort_order, a.id), '[]'::jsonb),
         md5(coalesce(string_agg(a.id::text || ':' || a.version, ',' ORDER BY a.sort_order, a.id), ''))
    INTO ads, tag FROM public.imap_ads a
   WHERE a.enabled AND a.deleted_at IS NULL AND a.review_status = 'approved'
     AND a.starts_at <= at AND (a.ends_at IS NULL OR a.ends_at > at);
  SELECT min(x) INTO next_change FROM (
    SELECT a.starts_at AS x FROM public.imap_ads a WHERE a.enabled AND a.deleted_at IS NULL AND a.starts_at > at
    UNION ALL SELECT a.ends_at FROM public.imap_ads a WHERE a.enabled AND a.deleted_at IS NULL AND a.ends_at > at) t;
  SELECT o.id, o.term_start, c.public_name INTO holder
    FROM public.government_officeholders o JOIN public.citizens c ON c.id = o.citizen_id
   WHERE o.office_key = 'president' AND o.term_end IS NULL AND o.term_start <= at AND o.source = 'election';
  IF holder.id IS NULL THEN pres := jsonb_build_object('state', 'vacant');
  ELSE pres := jsonb_build_object('state', 'holder', 'name', holder.public_name,
    'term_start_ms', floor(extract(epoch FROM holder.term_start) * 1000)::bigint, 'portrait', NULL); END IF;
  tag := md5(tag || '|' || s.version || '|' || coalesce(holder.id::text, 'vacant'));
  IF p_etag IS NOT NULL AND p_etag = tag THEN
    RETURN jsonb_build_object('not_modified', true, 'etag', tag, 'server_now_ms', floor(extract(epoch FROM at) * 1000)::bigint,
      'next_change_ms', CASE WHEN next_change IS NULL THEN NULL ELSE floor(extract(epoch FROM next_change) * 1000)::bigint END);
  END IF;
  RETURN jsonb_build_object('etag', tag, 'server_now_ms', floor(extract(epoch FROM at) * 1000)::bigint,
    'rotation_seconds', s.rotation_seconds, 'ads', ads, 'president', pres,
    'next_change_ms', CASE WHEN next_change IS NULL THEN NULL ELSE floor(extract(epoch FROM next_change) * 1000)::bigint END);
END;
$$;

CREATE FUNCTION public.imap_admin_destinations_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.imap_admin_require('billboards.manage');
  RETURN jsonb_build_object(
    'apps', coalesce((SELECT jsonb_agg(jsonb_build_object('type', 'app', 'key', key, 'name', name) ORDER BY name)
      FROM public.imap_apps WHERE destination_allowed AND availability = 'open'), '[]'::jsonb),
    'buildings', coalesce((SELECT jsonb_agg(jsonb_build_object('type', 'building', 'key', key, 'name', name) ORDER BY name)
      FROM public.imap_buildings WHERE destination_allowed AND availability IN ('open', 'coming_soon') AND kind = 'landmark'), '[]'::jsonb));
END;
$$;

CREATE FUNCTION public.imap_admin_ad_destination_set(p_id uuid, p_expected_version bigint, p_type text, p_key text,
  p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; old public.imap_ads; updated public.imap_ads; before_value jsonb; after_value jsonb;
BEGIN
  actor := public.imap_admin_require('billboards.manage');
  prior := public.imap_admin_replay(p_request_id, p_reason, 'ad.destination', actor);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  IF NOT public.imap_catalog_destination_valid(p_type, p_key) THEN
    RAISE EXCEPTION 'Choose an available internal destination.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO old FROM public.imap_ads WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF old.id IS NULL THEN RAISE EXCEPTION 'Advertisement not found.' USING ERRCODE = 'P0002'; END IF;
  IF old.version <> p_expected_version THEN RAISE EXCEPTION 'This advertisement was changed. Reload and try again.' USING ERRCODE = '40001'; END IF;
  before_value := jsonb_build_object('type', old.destination_type, 'key', old.destination_key);
  UPDATE public.imap_ads SET destination_type = p_type, destination_key = p_key WHERE id = p_id RETURNING * INTO updated;
  after_value := jsonb_build_object('type', updated.destination_type, 'key', updated.destination_key);
  RETURN public.imap_admin_record(p_request_id, actor, 'billboards.manage', 'ad.destination', 'billboards', p_id::text,
    p_reason, before_value, after_value, jsonb_build_object('ad', public.imap_admin_ad_json(updated)));
END;
$$;

ALTER FUNCTION public.imap_catalog_destination_valid(text, text) OWNER TO postgres;
ALTER FUNCTION public.imap_admin_ad_json(public.imap_ads) OWNER TO postgres;
ALTER FUNCTION public.imap_get_billboards(text) OWNER TO postgres;
ALTER FUNCTION public.imap_admin_destinations_list() OWNER TO postgres;
ALTER FUNCTION public.imap_admin_ad_destination_set(uuid, bigint, text, text, text, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_catalog_destination_valid(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.imap_admin_destinations_list(), public.imap_admin_ad_destination_set(uuid, bigint, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.imap_admin_destinations_list(), public.imap_admin_ad_destination_set(uuid, bigint, text, text, text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.imap_get_billboards(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.imap_get_billboards(text) TO authenticated;
REVOKE ALL ON FUNCTION public.imap_admin_ad_json(public.imap_ads) FROM PUBLIC, anon, authenticated;

COMMIT;
