-- iMap Phase 9 — secure community billboard image storage.
-- Depends on Phase 9 billboards and Phase 10 admin authorization/audit helpers.

BEGIN;

DO $$ BEGIN
  IF to_regclass('public.imap_ads') IS NULL OR to_regprocedure('public.imap_admin_require(text)') IS NULL
     OR to_regprocedure('public.imap_admin_replay(uuid,text,text,uuid)') IS NULL
     OR to_regprocedure('public.imap_admin_record(uuid,uuid,text,text,text,text,text,jsonb,jsonb,jsonb)') IS NULL
     OR to_regprocedure('public.is_owner_for_authenticated_user(uuid)') IS NULL
     OR to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL THEN
    RAISE EXCEPTION 'Requires Phase 9 billboards, Phase 10 admin core, owner authorization, and Supabase Storage.';
  END IF;
END $$;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('imap-billboards', 'imap-billboards', true, 524288, ARRAY['image/png', 'image/jpeg', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY imap_billboards_owner_upload ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'imap-billboards'
    AND name ~ '^ads/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg)$'
    AND owner_id = auth.uid()::text
    AND public.is_owner_for_authenticated_user(auth.uid())
  );

CREATE POLICY imap_billboards_owner_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'imap-billboards'
    AND name ~ '^ads/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg)$'
    AND owner_id = auth.uid()::text
    AND public.is_owner_for_authenticated_user(auth.uid())
  );

CREATE POLICY imap_billboards_owner_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'imap-billboards'
    AND name ~ '^ads/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg)$'
    AND owner_id = auth.uid()::text
    AND public.is_owner_for_authenticated_user(auth.uid())
  );

CREATE OR REPLACE FUNCTION public.imap_admin_ad_json(a public.imap_ads) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'body', a.body,
    'image_path', a.image_path, 'image_path_night', a.image_path_night,
    'starts_at', a.starts_at, 'ends_at', a.ends_at, 'enabled', a.enabled, 'sort_order', a.sort_order,
    'version', a.version, 'deleted_at', a.deleted_at,
    'status', CASE WHEN a.deleted_at IS NOT NULL THEN 'deleted' WHEN NOT a.enabled THEN 'disabled'
                   WHEN a.starts_at > now() THEN 'scheduled' WHEN a.ends_at IS NOT NULL AND a.ends_at <= now() THEN 'expired'
                   ELSE 'live' END)
$$;

CREATE FUNCTION public.imap_admin_ad_attach_image(
  p_id uuid, p_expected_version bigint, p_variant text, p_image_path text, p_reason text, p_request_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; prior jsonb; old public.imap_ads; row public.imap_ads; file_mime text; file_size text;
BEGIN
  actor := public.imap_admin_require('billboards.manage');
  prior := public.imap_admin_replay(p_request_id, p_reason, 'ad.image.set', actor);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  IF p_variant IS NULL OR p_variant NOT IN ('day', 'night') THEN RAISE EXCEPTION 'Choose a day or night image.' USING ERRCODE = '22023'; END IF;
  IF p_image_path IS NOT NULL AND p_image_path !~ '^ads/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg)$' THEN
    RAISE EXCEPTION 'Invalid billboard image path.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO old FROM public.imap_ads a WHERE a.id = p_id AND a.deleted_at IS NULL FOR UPDATE;
  IF old.id IS NULL THEN RAISE EXCEPTION 'Advertisement not found.' USING ERRCODE = 'P0002'; END IF;
  IF p_expected_version IS NULL OR old.version <> p_expected_version THEN
    RAISE EXCEPTION 'This advertisement was changed by someone else. Reload and try again.' USING ERRCODE = '40001';
  END IF;
  IF p_variant = 'night' AND p_image_path IS NOT NULL AND old.image_path IS NULL THEN
    RAISE EXCEPTION 'Add the day image before the night image.' USING ERRCODE = '22023';
  END IF;

  IF p_image_path IS NOT NULL THEN
    SELECT o.metadata ->> 'mimetype', coalesce(o.metadata ->> 'size', o.metadata ->> 'contentLength')
      INTO file_mime, file_size
      FROM storage.objects o
     WHERE o.bucket_id = 'imap-billboards' AND o.name = p_image_path AND o.owner_id = auth.uid()::text;
    IF NOT FOUND THEN RAISE EXCEPTION 'Upload the image in this owner session before attaching it.' USING ERRCODE = '42501'; END IF;
    IF file_mime NOT IN ('image/png', 'image/jpeg', 'image/webp')
       OR file_size IS NULL OR length(file_size) > 9 OR file_size !~ '^[0-9]+$'
       OR file_size::bigint < 1 OR file_size::bigint > 524288 THEN
      RAISE EXCEPTION 'Billboard images must be PNG, JPEG or WebP and no larger than 512 KB.' USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE public.imap_ads a SET
    image_path = CASE WHEN p_variant = 'day' THEN p_image_path ELSE a.image_path END,
    image_path_night = CASE WHEN p_variant = 'night' THEN p_image_path
                            WHEN p_variant = 'day' AND p_image_path IS NULL THEN NULL ELSE a.image_path_night END
   WHERE a.id = p_id RETURNING * INTO row;
  RETURN public.imap_admin_record(p_request_id, actor, 'billboards.manage', 'ad.image.set', 'billboards', p_id::text,
    p_reason, public.imap_admin_ad_json(old), public.imap_admin_ad_json(row), jsonb_build_object('ad', public.imap_admin_ad_json(row)));
END;
$$;

ALTER FUNCTION public.imap_admin_ad_json(public.imap_ads) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_admin_ad_json(public.imap_ads) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public.imap_admin_ad_attach_image(uuid, bigint, text, text, text, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_admin_ad_attach_image(uuid, bigint, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.imap_admin_ad_attach_image(uuid, bigint, text, text, text, uuid) TO authenticated;

COMMIT;