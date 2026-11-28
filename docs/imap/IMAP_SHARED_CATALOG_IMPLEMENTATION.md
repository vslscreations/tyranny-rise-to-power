# iMap Shared Building and Application Catalog: Implementation Record

Author: Claude, 2026-11-27. Branch `imap/shared-catalog`, based on `d57966c`. It is **independent** of the Phase 6, 9 and 10 patches. **Local only**: no database access, nothing applied, pushed or merged.

## Purpose
This is the single catalog from the cross-phase review (Phase 11 §12, F3/F4). It gives the server stable building and app identifiers, so it can validate:
- presence and occupancy (Phase 7/8);
- building chat (Phase 8);
- billboard destinations (Phase 9);
- administrative building management (Phase 10).

## No competing source of truth
- **Client:** keeps everything visual and navigational exactly where it is.
  - `GEO.LOCATIONS` in `imap/imap.js` keeps geometry, artwork, icons and the `soon`/`locked` panel behaviour.
  - `appCatalog` in `app.js` keeps app names, icons and the locked flag.
  - `imap/imap-catalog.js` **derives** its view from those two objects. It holds no copy.
- **Server:** `20261202000005_imap_catalog.sql` stores only the identifiers and availability that server-side checks need.
- **Drift protection:** `tests/imap-catalog-database.test.cjs` loads `GEO.LOCATIONS` from `imap.js` and evaluates the `appCatalog` literal from `app.js`. It fails if any key, name, app association, availability or grid position differs from the server rows.

## Server catalog (`20261202000005`)
- **`imap_apps`:** 14 apps from `appCatalog`.
  - availability `open`, `locked` (Dark Web) or `restricted` (Moderator);
  - `destination_allowed = false` everywhere.
- **`imap_buildings`:** 12 buildings from `GEO.LOCATIONS`.
  - kind `landmark` or `billboard`;
  - availability `open` (has an app), `coming_soon`, `locked` (Stock Exchange) or `display` (both billboards);
  - `app_key` and grid position, with grid positions unique;
  - `destination_allowed = false` everywhere.
- **`imap_building_features`:** `occupancy` is planned for all 10 landmarks, and `chat` is planned for Town Hall, Nightclub and Community Park. Those are the panels that already say "Public chat · Coming later". **Nothing is enabled.** The final chat list is owner decision D10.
- **Integrity rules:**
  - Keys must be slugs (`^[a-z][a-z0-9]{1,23}$`).
  - Names are plain text with no control characters and no `<` or `>`.
  - An `open` building must have an app.
  - Billboards are always `display`.
  - Locked apps and locked buildings can never become destinations.
  - There are no URL, icon, HTML or script columns.
- **Seeding:** `INSERT … ON CONFLICT DO NOTHING` (idempotent, tested).
- **Access:**
  - RLS is on, and `anon` and `authenticated` have no table privileges.
  - `imap_get_catalog()` is readable by signed-in users only (`SECURITY DEFINER`, `search_path = ''`).
  - The internal boundaries `imap_catalog_destination_valid(type, key)` and `imap_catalog_feature_enabled(building, feature)` have no browser execute rights. They are for Phase 7, 8, 9 and 10 server code.
- **Version:** `20261202000005`, between the clock (`…000`) and presence (`…010`). It doesn't depend on other new migrations, and none depends on it yet.

## Client provider (`imap/imap-catalog.js`, `window.TyrannyIMapCatalog`)
- `buildings()`, `apps()`, `building(key)`, `app(key)` are derived live from `GEO.LOCATIONS` and `appCatalog`. They need no network.
- `buildingForLocation(key)` gives the stable key and name for future presence displays.
- `occupancyStatus(key)` and `chatStatus(key)` return `planned`, `enabled`, `disabled` or `none` from the server catalog once `load()` has run. Today they enable nothing.
- `canNavigate(dest)` and `navigateTo(dest)` are the navigation boundary. They are **off** (`navigationEnabled: false`, D16). Even when switched on, they require:
  - a known slug destination of type `app` or `building`, never a URL;
  - the server's `destination_allowed`;
  - an open target.
  - Navigation then goes through the existing `openApp` and `TyrannyIMap` paths.
- `verifyAgainstServer()` reports drift without changing behaviour. `describe()` gives the read-only view for the Control Center.
- **Existing behaviour is unchanged.** The provider doesn't hook into `imap.js` or `app.js`, so `openLocation()` and `openApp()` behave as before.

## Files
| File | Change |
|---|---|
| `supabase/migrations/20261202000005_imap_catalog.sql` | New |
| `imap/imap-catalog.js` | New |
| `index.html` | One script line after `supabase-client.js`, away from the Phase 6, 9 and 10 lines |
| `tests/imap-catalog-database.test.cjs` | New (5 subtests) |
| `tests/imap-catalog-client.test.cjs` | New (5 tests) |
| `docs/imap/IMAP_SHARED_CATALOG_IMPLEMENTATION.md` | New (this record) |

## Tests
11/11 passed (PGlite and client). They cover:
- initialization and stable identifiers;
- idempotent seeding;
- **client/server drift check**;
- unauthorized reads, writes and function calls;
- invalid destinations (URLs, traversal, locked targets);
- executable or markup content rejected;
- existing navigation semantics;
- the inert navigation, presence, occupancy and chat boundaries;
- network failure.

Real PostgreSQL 17 in deployment order was checked together with the analytics package (4/4).

## Later phases that use it
- **Phase 7/8:** presence and occupancy rows reference `imap_buildings(key)`. Chat enablement updates `imap_building_features`, gated by `imap_catalog_feature_enabled`.
- **Phase 9:** after D16, a migration widens `imap_ads.destination_type` to `app` and `building`, adds a CHECK that calls `imap_catalog_destination_valid`, and sets `destination_allowed` for approved targets. The client wires `TyrannyBillboards`' `navigate` to `TyrannyIMapCatalog.navigateTo`.
- **Phase 10:** a Buildings section reads `imap_get_catalog()`. Edits go through audited owner RPCs, which are not built yet.
