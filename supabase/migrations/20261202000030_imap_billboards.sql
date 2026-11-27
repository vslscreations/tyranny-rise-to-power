-- iMap Phase 9 — billboard core (Presidential and Community Advertising billboards).
-- Author: Claude, 2026-11-27. Design: docs/imap/IMAP_PHASE9_10_ARCHITECTURE.md §1, with the
-- corrections in docs/imap/IMAP_PHASE11_RELEASE_ARCHITECTURE.md §12.
--
-- Approved (spec addendum §12, decision #21): the Presidential Billboard shows actual presidential
-- information only, otherwise "Awaiting official election results"; the Community Advertising
-- Billboard is controlled by administrators. Nothing here fabricates an officeholder.
--
-- Deliberately NOT included (unresolved owner decisions or later phases):
--   * Elections, appointment of a president (D14), presidential portrait / extra info (D15).
--     `government_officeholders` is the integration contract for a future certified-election
--     system; this migration never writes to it and only accepts source = 'election'.
--   * Ad navigation (D16 and the shared building/app destination catalog are not built yet):
--     destination_type is limited to 'none'. A later migration widens the CHECK once the catalog exists.
--   * Image storage: no bucket is created (Storage availability unconfirmed). image paths are
--     validated references only; the client shows images only when a storage base URL is configured.
--   * Browser administration: no admin RPCs and no grants. Ads are managed with service-role SQL
--     until the Phase 10 security core adds audited owner RPCs (no duplicate authorization system).
--   * Citizen-purchased advertising (columns reserved; values locked to administrator ads).
--   * Realtime signals: clients refresh with an etag on open, visibility, reconnect, the next
--     schedule change and every 15 minutes (no polling loop).
--
-- Migration version 20261202000030 (Phase 9 slot from the architecture; unused).

BEGIN;

-- ---------------------------------------------------------------------
-- Settings (one row). Rotation interval is configuration, not a gameplay rule.
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_billboard_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  rotation_seconds smallint NOT NULL DEFAULT 12 CHECK (rotation_seconds BETWEEN 5 AND 120),
  version bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.imap_billboard_settings DEFAULT VALUES;

-- ---------------------------------------------------------------------
-- Advertisements.
-- Text: plain text only. Control characters and bidirectional overrides are rejected so text
-- cannot spoof or break layout; the client renders it as SVG text (never HTML).
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_ads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('announcement', 'promotion', 'event', 'employment')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 40 AND title = btrim(title)),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 120 AND body = btrim(body)),
  image_path text CHECK (image_path ~ '^ads/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg)$'),
  image_path_night text CHECK (image_path_night ~ '^ads/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg)$'),
  destination_type text NOT NULL DEFAULT 'none' CHECK (destination_type IN ('none')),
  destination_key text CHECK (destination_key IS NULL),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  enabled boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL,
  source text NOT NULL DEFAULT 'admin' CHECK (source IN ('admin')),
  sponsor_citizen_id uuid REFERENCES public.citizens(id) ON DELETE SET NULL CHECK (sponsor_citizen_id IS NULL),
  review_status text NOT NULL DEFAULT 'approved' CHECK (review_status IN ('approved')),
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT imap_ads_schedule CHECK (ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT imap_ads_image_night_needs_day CHECK (image_path_night IS NULL OR image_path IS NOT NULL),
  CONSTRAINT imap_ads_plain_text CHECK (
    title !~ '[[:cntrl:]‎‏‪-‮⁦-⁩]' AND body !~ '[[:cntrl:]‎‏‪-‮⁦-⁩]'),
  CONSTRAINT imap_ads_sort_order_unique UNIQUE (sort_order) DEFERRABLE INITIALLY IMMEDIATE
);
CREATE INDEX imap_ads_live_idx ON public.imap_ads (starts_at, ends_at) WHERE enabled AND deleted_at IS NULL;

-- Every change bumps the row version (drives the client etag).
CREATE FUNCTION public.imap_ads_touch() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.version := OLD.version + 1;
  NEW.updated_at := now();
  NEW.created_at := OLD.created_at;
  RETURN NEW;
END;
$$;
CREATE TRIGGER imap_ads_touch BEFORE UPDATE ON public.imap_ads FOR EACH ROW EXECUTE FUNCTION public.imap_ads_touch();

CREATE FUNCTION public.imap_billboard_settings_touch() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN NEW.version := OLD.version + 1; NEW.updated_at := now(); RETURN NEW; END;
$$;
CREATE TRIGGER imap_billboard_settings_touch BEFORE UPDATE ON public.imap_billboard_settings
  FOR EACH ROW EXECUTE FUNCTION public.imap_billboard_settings_touch();

-- ---------------------------------------------------------------------
-- Officeholders: integration contract for future certified election results. Nothing writes here yet.
-- A deleted citizen leaves the record with citizen_id NULL, which reads as a vacancy.
-- ---------------------------------------------------------------------
CREATE TABLE public.government_officeholders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  office_key text NOT NULL CHECK (office_key IN ('president')),
  citizen_id uuid REFERENCES public.citizens(id) ON DELETE SET NULL,
  source text NOT NULL CHECK (source IN ('election')),
  election_ref text NOT NULL CHECK (char_length(election_ref) BETWEEN 1 AND 100),
  certified_at timestamptz NOT NULL,
  term_start timestamptz NOT NULL,
  term_end timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT government_officeholders_term CHECK (term_end IS NULL OR term_end > term_start)
);
CREATE UNIQUE INDEX government_officeholders_one_current ON public.government_officeholders (office_key) WHERE term_end IS NULL;

ALTER TABLE public.imap_billboard_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_ads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.government_officeholders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_billboard_settings, public.imap_ads, public.government_officeholders FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- Read RPC. Returns only enabled, approved, non-deleted ads inside their schedule window, the
-- rotation interval, the president state and the next moment the active set changes.
-- p_etag: when it matches, the payload is omitted (not_modified) to save bandwidth.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_get_billboards(p_etag text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  at timestamptz := now(); s public.imap_billboard_settings; ads jsonb; pres jsonb;
  next_change timestamptz; tag text; holder record;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to use iMap.' USING ERRCODE = '28000'; END IF;
  IF p_etag IS NOT NULL AND char_length(p_etag) > 64 THEN RAISE EXCEPTION 'Invalid etag.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO s FROM public.imap_billboard_settings WHERE singleton;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'kind', a.kind, 'title', a.title, 'body', a.body,
           'image_path', a.image_path, 'image_path_night', a.image_path_night,
           'destination_type', a.destination_type,
           'starts_at_ms', floor(extract(epoch FROM a.starts_at) * 1000)::bigint,
           'ends_at_ms', CASE WHEN a.ends_at IS NULL THEN NULL ELSE floor(extract(epoch FROM a.ends_at) * 1000)::bigint END,
           'version', a.version) ORDER BY a.sort_order, a.id), '[]'::jsonb),
         md5(coalesce(string_agg(a.id::text || ':' || a.version, ',' ORDER BY a.sort_order, a.id), ''))
    INTO ads, tag
    FROM public.imap_ads a
   WHERE a.enabled AND a.deleted_at IS NULL AND a.review_status = 'approved'
     AND a.starts_at <= at AND (a.ends_at IS NULL OR a.ends_at > at);

  SELECT min(x) INTO next_change FROM (
    SELECT a.starts_at AS x FROM public.imap_ads a WHERE a.enabled AND a.deleted_at IS NULL AND a.starts_at > at
    UNION ALL
    SELECT a.ends_at FROM public.imap_ads a WHERE a.enabled AND a.deleted_at IS NULL AND a.ends_at > at) t;

  SELECT o.id, o.term_start, c.public_name INTO holder
    FROM public.government_officeholders o JOIN public.citizens c ON c.id = o.citizen_id
   WHERE o.office_key = 'president' AND o.term_end IS NULL AND o.term_start <= at AND o.source = 'election';
  IF holder.id IS NULL THEN
    pres := jsonb_build_object('state', 'vacant');
  ELSE
    -- Portrait and other approved information are reserved until owner decision D15.
    pres := jsonb_build_object('state', 'holder', 'name', holder.public_name,
      'term_start_ms', floor(extract(epoch FROM holder.term_start) * 1000)::bigint, 'portrait', NULL);
  END IF;

  tag := md5(tag || '|' || s.version || '|' || coalesce(holder.id::text, 'vacant'));
  IF p_etag IS NOT NULL AND p_etag = tag THEN
    RETURN jsonb_build_object('not_modified', true, 'etag', tag,
      'server_now_ms', floor(extract(epoch FROM at) * 1000)::bigint,
      'next_change_ms', CASE WHEN next_change IS NULL THEN NULL ELSE floor(extract(epoch FROM next_change) * 1000)::bigint END);
  END IF;
  RETURN jsonb_build_object('etag', tag, 'server_now_ms', floor(extract(epoch FROM at) * 1000)::bigint,
    'rotation_seconds', s.rotation_seconds, 'ads', ads, 'president', pres,
    'next_change_ms', CASE WHEN next_change IS NULL THEN NULL ELSE floor(extract(epoch FROM next_change) * 1000)::bigint END);
END;
$$;

ALTER FUNCTION public.imap_get_billboards(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_ads_touch(), public.imap_billboard_settings_touch() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.imap_get_billboards(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.imap_get_billboards(text) TO authenticated;

COMMIT;
