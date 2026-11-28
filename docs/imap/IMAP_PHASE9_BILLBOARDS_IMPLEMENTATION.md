# iMap Phase 9: Billboard Core Implementation Record

Author: Claude, 2026-11-27. Branch `imap/phase9-billboards`, based on commit `d57966c`. **Local only**: no database access, nothing applied, pushed or merged. This change is independent of the Phase 6 patch, and both patches apply in either order.

## Approved requirements and how they are met
| Requirement | Status | Implementation |
|---|---|---|
| The Presidential Billboard shows actual presidential information only; otherwise "Awaiting official election results" | **Approved** (addendum §12, #21) | The existing placeholder stays as the vacancy state. A holder is shown only from a current, started `government_officeholders` row with `source = 'election'`. Nothing writes that table yet. |
| The Community Advertising Billboard is independently controlled by administrators | **Approved** | `imap_ads` plus settings, managed by service-role SQL until the Phase 10 security core adds audited owner RPCs. |
| Rotation interval, scheduling, ordering, enable/disable, caching, day/night, states | Proposed defaults (routine configuration) | Implemented as configuration. Rotation defaults to 12 s, allowed range 5–120 s, in `imap_billboard_settings`. |

## Deferred (owner decisions or missing shared infrastructure)
- **Navigation from ads** depends on D16 and the shared destination catalog. `destination_type` is CHECK-limited to `'none'`. The client has a `navigate` boundary that is off by default, and `activate()` returns false.
- **Image storage:** no bucket exists, and Storage availability on TEST is unconfirmed. Image paths are strictly validated references (`ads/<uuid>.(webp|png|jpg)`). The client builds image URLs only from an `https:` base in `window.TYRANNY_BILLBOARD_IMAGE_BASE`, which is unset, so ads are text-only.
- **President:** no portrait and no extra information (D15), no appointment (D14), no elections.
- **Admin RPCs and the dashboard** belong to Phase 10, so no second authorization system was created here.
- **Citizen-purchased ads:** columns are reserved and CHECK-locked to administrator ads.
- **Realtime change signal:** clients refresh with an etag instead (see below).
- **Catalog:** this migration creates **no** building or destination catalog. The shared catalog migration (Phase 11 §12, F3) must widen `destination_type` later.

## Files
| File | Change |
|---|---|
| `supabase/migrations/20261202000030_imap_billboards.sql` | **New.** Tables `imap_billboard_settings`, `imap_ads`, `government_officeholders` (RLS on, no browser grants); touch triggers; read RPC `imap_get_billboards(p_etag)`. |
| `imap/imap-billboards.js` | **New.** Data provider and renderer for the two existing screens (`window.TyrannyBillboards`). |
| `imap/imap.js` | **Two lines:** `TyrannyBillboards?.start(root)` at the end of `open()`, and `TyrannyBillboards?.stop()` in `close()`. Artwork, camera, walking, encounters and navigation are unchanged. |
| `index.html` | **One line:** script tag after `imap/imap-assets.js`. This is far from the Phase 6 line, so the two patches don't conflict. |
| `tests/imap-billboards-database.test.cjs` | **New.** 6 database subtests. |
| `tests/imap-billboards-client.test.cjs` | **New.** 10 client tests. |
| `docs/imap/IMAP_PHASE9_BILLBOARDS_IMPLEMENTATION.md` | **New.** This record. |

## Server contract: `imap_get_billboards(p_etag text DEFAULT NULL) → jsonb`
- **Callers:** authenticated users only. Anonymous calls get `42501`; calls with no user get `28000`. The function is `SECURITY DEFINER` with `search_path = ''` and never writes.
- **Full payload:** `{etag, server_now_ms, rotation_seconds, ads[], president, next_change_ms}`.
  - `ads`: only rows that are enabled, approved and not deleted, with `starts_at ≤ now < ends_at`, ordered by `sort_order`.
  - `president`: `{state:'vacant'}` or `{state:'holder', name, term_start_ms, portrait:null}`.
- **Unchanged data:** when `p_etag` matches, the response is `{not_modified:true, etag, server_now_ms, next_change_ms}`.
- **What changes the etag:** any change to an ad's version or to the live set, the settings version, or the officeholder.

## Safety
- **Database:** text is plain only.
  - Title is 1–40 characters, trimmed; body is at most 120.
  - Control characters and bidirectional override characters are rejected.
  - Kinds are allow-listed and image paths are validated against a pattern; there are no URLs, so no traversal and no SVG images.
  - A schedule must end after it starts. A night image requires a day image.
- **Client:** it re-validates everything.
  - Unsafe items are dropped, and an unsafe officeholder name shows the vacancy.
  - Ads are rechecked against server time, so a cached or expired ad can never show.
  - Text is set only with `textContent`, never HTML.
  - Images are drawn as SVG `<image>` (no script execution) and only from the configured `https:` base.

## Client behaviour
- **Rotation:** `floor(serverTime / rotation) mod n` over the live ads, the same on every device. A timer wakes at the next shared slot; with fewer than two live ads it re-checks once a minute for schedule edges and day/night, with no network request.
- **Refresh:** on iMap open, when the page becomes visible (if the last fetch was at least 60 s ago), on `online`, at the server-reported `next_change_ms`, and every 15 minutes while open. Requests are single-flight and send the etag.
- **Failure:** what's shown stays. Otherwise the last payload cached in `localStorage` is used (still schedule-filtered). Otherwise the placeholder stays. Retries come after 10 s, 30 s and 120 s.
- **Clock provider:** `window.TyrannyWorldClock.serverNow()` from the Phase 6 patch when present; otherwise device time corrected by `server_now_ms` from each response. Day/night uses the renderer's `TyrannyIMap.clock.gameTime`.
- **States** (`data-state` on each screen):
  - Ads: `loading` and `empty` keep the original placeholder artwork; `ad` shows a live ad.
  - President: `vacant` keeps the original text; `holder` replaces only the two vacancy lines.
- **Cleanup:** one rotation timeout, one refresh timeout and two listeners. `stop()` (called by `close()`) removes all of them.

## Tests (local)
- **New:** `imap-billboards-database` (6 subtests) and `imap-billboards-client` (10 tests). Together they cover:
  - Schedule boundaries (start inclusive, end exclusive), disabled, expired, future and deleted ads, and empty inventory.
  - Ordering, the etag and not_modified behaviour, and settings changes.
  - Unsafe and invalid content in both layers, and unauthorized reads and writes for `anon` and `authenticated`.
  - President vacancy, holder and deleted-citizen handling, with no appointments.
  - Rotation consistency across devices with skewed clocks.
  - Network failure, cache, backoff and reconnect; etag and visibility refetch.
  - Day and night images, text-only mode, timer and listener cleanup, and compatibility with the existing renderer and its integration hooks.
- **Re-run with the modified `imap.js`:** `imap-clock`, `imap-assets`, `imap-geometry` and `imap-return-nav`.
- **48/48 passed.** The full regression suite and the concurrency suites were not run, because no shared database objects changed.

## Phase 6 integration dependencies
None required. When the Phase 6 patch is present, billboards automatically use `TyrannyWorldClock.serverNow()`. Without it, billboard rotation is still consistent across devices, because each response carries `server_now_ms`.

## Remaining Phase 9 work
1. The shared catalog migration (buildings, app destinations, feature flags), then widen `destination_type` and implement ad navigation after D16.
2. A Storage bucket and policies, after confirming Storage on TEST. Then set the image base URL in config.
3. Phase 10 owner RPCs: create, edit, schedule, reorder (atomic, deferred unique), enable and disable, preview, all with audit.
4. Realtime `billboard_changed` on `imap-world`, if it's wanted on top of the etag refresh.
5. Presidential portrait and information after D15. Election certification belongs to the future political system.
6. TEST deployment (owner authorization): apply `20261202000030` individually, run the privilege audit, insert one test ad with service-role SQL, then remove it.
