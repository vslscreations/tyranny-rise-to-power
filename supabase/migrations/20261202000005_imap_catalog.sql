-- iMap shared building and application catalog (cross-phase review F3/F4).
-- Author: Claude, 2026-11-27.
--
-- One server-side catalog of stable building and application identifiers for features that the
-- SERVER must validate: presence/occupancy (Phase 7/8), building chat (Phase 8), billboard
-- destinations (Phase 9) and administrative building management (Phase 10).
--
-- Source of truth: the rows below mirror, key for key, the existing client definitions —
--   buildings: GEO.LOCATIONS in imap/imap.js (name, app association, soon/locked state)
--   apps:      appCatalog in app.js (keys, names, locked flag)
-- A drift test (tests/imap-catalog-database.test.cjs) fails if the two ever diverge, so there is no
-- competing definition: the client keeps geometry/artwork/icons; the server keeps identifiers and
-- availability needed for validation. Nothing here changes how any building or app behaves.
--
-- Safety: identifiers are lower-case slugs; there are no URL, HTML, icon or script columns; names are
-- plain text without control characters. No browser role can write; reads go through one RPC.
-- Billboard navigation stays OFF: destination_allowed is false for every row (owner decision D16).
-- Feature rows record what is planned; nothing is enabled (presence, occupancy and chat are not built).
--
-- Migration version 20261202000005: sorts after the world clock (…000) and before presence (…010),
-- chat/occupancy (…020), billboards (…030) and admin (…040), which may reference it later.
-- It has no dependency on those migrations and none of them depends on it today.

BEGIN;

CREATE TABLE public.imap_apps (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9]{1,23}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40 AND name !~ '[[:cntrl:]<>]'),
  availability text NOT NULL CHECK (availability IN ('open', 'locked', 'restricted')),
  -- May an ad (or other in-game link) open this app? Off everywhere until D16 is decided.
  destination_allowed boolean NOT NULL DEFAULT false,
  catalog_version integer NOT NULL DEFAULT 1,
  CONSTRAINT imap_apps_destination_open CHECK (NOT destination_allowed OR availability = 'open')
);

CREATE TABLE public.imap_buildings (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9]{1,23}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40 AND name !~ '[[:cntrl:]<>]'),
  kind text NOT NULL CHECK (kind IN ('landmark', 'billboard')),
  app_key text REFERENCES public.imap_apps(key),
  -- open: has an app; coming_soon: shown, nothing to do yet; locked: shown locked; display: billboard screen.
  availability text NOT NULL CHECK (availability IN ('open', 'coming_soon', 'locked', 'display')),
  map_col smallint NOT NULL CHECK (map_col BETWEEN 0 AND 2),
  map_row smallint NOT NULL CHECK (map_row BETWEEN 0 AND 3),
  destination_allowed boolean NOT NULL DEFAULT false,
  catalog_version integer NOT NULL DEFAULT 1,
  CONSTRAINT imap_buildings_position_unique UNIQUE (map_col, map_row),
  CONSTRAINT imap_buildings_open_has_app CHECK ((availability = 'open') = (app_key IS NOT NULL)),
  CONSTRAINT imap_buildings_billboard_display CHECK ((kind = 'billboard') = (availability = 'display')),
  CONSTRAINT imap_buildings_destination CHECK (NOT destination_allowed OR availability IN ('open', 'coming_soon'))
);

-- Feature availability per building (reserved for Phase 7/8). status: planned → enabled later.
CREATE TABLE public.imap_building_features (
  building_key text NOT NULL REFERENCES public.imap_buildings(key),
  feature text NOT NULL CHECK (feature IN ('occupancy', 'chat')),
  status text NOT NULL CHECK (status IN ('planned', 'enabled', 'disabled')),
  PRIMARY KEY (building_key, feature)
);

-- Seed (idempotent: re-running inserts nothing and changes nothing).
INSERT INTO public.imap_apps (key, name, availability) VALUES
  ('imap', 'iMap', 'open'), ('social', 'FakeBook', 'open'), ('associates', 'Contacts', 'open'),
  ('messages', 'Messages', 'open'), ('moneytree', 'MoneyTree', 'open'), ('mylife', 'MyLife', 'open'),
  ('store', 'Store', 'open'), ('lucky7', 'LUCKY 7', 'open'), ('localnews', 'Local News', 'open'),
  ('voting', 'Voting booth', 'open'), ('history', 'History book', 'open'), ('darkweb', 'Dark Web', 'locked'),
  ('tutorial', 'Tutorial', 'open'), ('moderator', 'Moderator', 'restricted')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.imap_buildings (key, name, kind, app_key, availability, map_col, map_row) VALUES
  ('fakebook',   'Fakebook',               'landmark',  'social',    'open',        0, 0),
  ('townhall',   'Town Hall',              'landmark',  'voting',    'open',        1, 0),
  ('lucky7',     'Lucky 7',                'landmark',  'lucky7',    'open',        2, 0),
  ('localnews',  'Local News',             'landmark',  'localnews', 'open',        0, 1),
  ('presboard',  'Presidential Billboard', 'billboard', NULL,        'display',     1, 1),
  ('store',      'Store',                  'landmark',  'store',     'open',        2, 1),
  ('moneytree',  'MoneyTree',              'landmark',  'moneytree', 'open',        0, 2),
  ('park',       'Community Park',         'landmark',  NULL,        'coming_soon', 1, 2),
  ('nightclub',  'Nightclub',              'landmark',  NULL,        'coming_soon', 2, 2),
  ('stocks',     'Stock Exchange',         'landmark',  NULL,        'locked',      0, 3),
  ('commboard',  'Community Billboard',    'billboard', NULL,        'display',     1, 3),
  ('apartments', 'Apartment Building',     'landmark',  NULL,        'coming_soon', 2, 3)
ON CONFLICT (key) DO NOTHING;

-- Planned features, as the current building panels already announce them (nothing enabled):
-- occupancy for every non-billboard building ("Citizens here —"), public chat where the panel says
-- "Public chat · Coming later" (Town Hall, Nightclub, Community Park). Final chat list: owner decision D10.
INSERT INTO public.imap_building_features (building_key, feature, status)
SELECT b.key, 'occupancy', 'planned' FROM public.imap_buildings b WHERE b.kind = 'landmark'
ON CONFLICT DO NOTHING;
INSERT INTO public.imap_building_features (building_key, feature, status) VALUES
  ('townhall', 'chat', 'planned'), ('nightclub', 'chat', 'planned'), ('park', 'chat', 'planned')
ON CONFLICT DO NOTHING;

ALTER TABLE public.imap_apps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_buildings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_building_features ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_apps, public.imap_buildings, public.imap_building_features FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- Server-side boundaries for later phases (internal, no browser execute rights).
-- ---------------------------------------------------------------------
-- Destination validation (Phase 9 ads, future links): only known, open, explicitly allowed targets.
CREATE FUNCTION public.imap_catalog_destination_valid(p_type text, p_key text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE p_type
    WHEN 'none' THEN p_key IS NULL
    WHEN 'app' THEN EXISTS (SELECT 1 FROM public.imap_apps a WHERE a.key = p_key AND a.availability = 'open' AND a.destination_allowed)
    WHEN 'building' THEN EXISTS (SELECT 1 FROM public.imap_buildings b WHERE b.key = p_key AND b.availability IN ('open', 'coming_soon') AND b.destination_allowed)
    ELSE false END
$$;

-- Feature gate for presence/occupancy/chat (Phase 7/8): true only when the feature is enabled.
CREATE FUNCTION public.imap_catalog_feature_enabled(p_building text, p_feature text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.imap_building_features f WHERE f.building_key = p_building AND f.feature = p_feature AND f.status = 'enabled')
$$;

-- ---------------------------------------------------------------------
-- Read RPC (authenticated). Public, non-sensitive data only.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_get_catalog() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to use iMap.' USING ERRCODE = '28000'; END IF;
  RETURN jsonb_build_object(
    'catalog_version', greatest((SELECT max(catalog_version) FROM public.imap_buildings), (SELECT max(catalog_version) FROM public.imap_apps)),
    'apps', (SELECT coalesce(jsonb_agg(jsonb_build_object('key', a.key, 'name', a.name, 'availability', a.availability,
              'destination_allowed', a.destination_allowed) ORDER BY a.key), '[]'::jsonb) FROM public.imap_apps a),
    'buildings', (SELECT coalesce(jsonb_agg(jsonb_build_object('key', b.key, 'name', b.name, 'kind', b.kind, 'app_key', b.app_key,
              'availability', b.availability, 'map_col', b.map_col, 'map_row', b.map_row, 'destination_allowed', b.destination_allowed,
              'features', coalesce((SELECT jsonb_object_agg(f.feature, f.status) FROM public.imap_building_features f WHERE f.building_key = b.key), '{}'::jsonb))
              ORDER BY b.map_row, b.map_col), '[]'::jsonb) FROM public.imap_buildings b));
END;
$$;

ALTER FUNCTION public.imap_catalog_destination_valid(text, text) OWNER TO postgres;
ALTER FUNCTION public.imap_catalog_feature_enabled(text, text) OWNER TO postgres;
ALTER FUNCTION public.imap_get_catalog() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_catalog_destination_valid(text, text), public.imap_catalog_feature_enabled(text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.imap_get_catalog() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.imap_get_catalog() TO authenticated;

COMMIT;
