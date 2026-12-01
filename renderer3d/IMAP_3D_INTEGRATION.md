# iMap 3D city — game integration

The approved v0.6 city renderer (three.js r0.187) is integrated into the real iMap. It is the
default view on devices with WebGL2; the existing 2D SVG map remains the automatic compatibility
fallback. The renderer is **presentation only**: every gameplay value it shows comes from the
existing iMap controllers, which keep all rules on the server.

## Files

| File | Role |
|---|---|
| `renderer3d/src/*` | Renderer source (v0.6, demo code removed). Build input only — not shipped. |
| `renderer3d/build.mjs` | `npm run build:renderer3d` → `imap/imap-city-renderer.js`; `--check` fails if the committed bundle is stale or contains demo code. |
| `imap/imap-city-renderer.js` | Committed bundle (738 KB, 208 KB gzip). Exposes `window.TyrannyCityRenderer`. |
| `imap/imap-loader.js` | Loads the bundle as an **optional** script before `imap.js`; if it fails, iMap opens in 2D. |
| `imap/imap.js` | Wiring (below). |
| `imap/imap.css` | `.imap-3d` host, hides the SVG stage in 3D mode. |
| `app.js` | Sign-out calls `TyrannyIMap.release('logout')` after `close()`. |
| `supabase/migrations/20261202000060_imap_nightclub_display_name.sql` | Catalog display name “Club Tyranny” (key stays `nightclub`). **Local only — not applied to TEST.** |
| `renderer3d/test/*` | The 51 renderer checks, now run against the committed game bundle (`npm run test:renderer3d`). |
| `tests/imap-3d-integration.test.cjs` | Bundle freshness, no demo data, wiring, fallback, sign-out release, Club Tyranny. |
| `tools/imap-3d-harness/*` | Test-only browser harness: real `imap.js` + real iMap SQL in PGlite (never shipped). |

## Data flow (authoritative → renderer)

| Game source | Renderer call |
|---|---|
| Walk controller, confirmed step (`onWalkMove → animateStep`) | `setPlayerSquare(to, { animate: to is the next square })` |
| Walk state load / reload / preview square (`placeAvatar(n, false)`) | `setPlayerSquare(n, { animate: false })` |
| Avatar visibility rule (`renderWalk`: preview, or live state loaded) | `setPlayerVisible(bool)` |
| Presence controller `onChange` (`renderPresence`) | `setPresence(view.members)` (≤ 6 per square, ≤ 300 shown) |
| Presence sector subscription (`visiblePresenceSectors`) | `city3d.visibleSectors()` — same `floor((n−1)/5)` rule; `visibleSectors` event re-syncs |
| Game clock / server time offset / lighting preview (`refreshClock`) | `setDarkness(dark)` |
| Catalog labels (`TyrannyIMap.setLabel`) | `setLandmarkName(key, text)` |
| Billboard module (`TyrannyBillboards`, authorised content) | `createBillboardAdapter({ screensRoot })` observes the existing screens; never starts/stops the module |
| HUD buttons zoom in / out / ◎ recenter / ⌂ home (new) | `zoomBy`, `recenter`, `home` (2D: `zoomAt`, `centerOn`, `fitNeighborhood`) |
| Renderer `landmarkTap(key)` | existing `openLocation(key)` sheet (destinations, occupancy, chat unchanged) |
| Renderer `backgroundTap` | closes an open sheet |
| Renderer `fallback(reason)` | `fallbackTo2D` — destroys 3D, restores the SVG camera, re-renders presence |

Nothing flows back: the renderer never calls the server, never moves the citizen and never
decides a reward or encounter. Encounter, sheet, toast and HUD layers are the existing DOM,
stacked above the canvas.

## Lifecycle

* `build()` creates the renderer once (`init3D`), unless `?imap2d`, `localStorage['tyranny.imap.renderer']='2d'`, the bundle is missing, or `isSupported()` fails.
* `open()` → safe area, authoritative square (no animation), `city3d.open()`, billboards start.
* `close()` → billboards stop, renderer suspends (session cache kept; reopen ≈ 15 ms in tests).
* Account change → `resetInputs()` before the new citizen's state arrives (no cross-account square or crowd).
* Sign-out / memory pressure → `TyrannyIMap.release(reason)` frees GPU/CPU resources; the next open rebuilds.
* Context loss → renderer recovers itself; if it cannot, `fallback` switches to 2D.
* Ambient 2D NPCs are not scheduled in 3D (the city has its own decorative pedestrians).

## Diagnostics

`TyrannyIMap.renderer()` → `{ mode: '3d'|'2d', status, reason, stats }` (stats include draw calls,
triangles, fps, frame ms, player square, visible citizens).

## Performance configuration (patch 0009, final — renderer frozen)

Defaults (explicit `create()` options still override):

| Setting | Phone (min screen side < 500 px) | Desktop / tablet |
|---|---|---|
| Starting pixel ratio | 1.25 | device ratio (cap 2.5) |
| Adaptive resolution | fast: proportional step-down each 1 s; step-up +0.25 only after 3 fast windows (< 13 ms), ≥ 8 s apart, never back to a level that was too slow | same |
| Shadow map | 1024 | 4096; one-way drop to 1024 if still slow (> 24 ms) at pixel ratio 1 for 4 s |
| Tree LOD | on (zoomed-out view only) | on |
| Shader precompile | off (no measured benefit) | off |

The controller lives in `renderer3d/src/adaptive.js` and is unit-tested (`tests/imap-3d-adaptive.test.cjs`).
Measured on an Intel Mac (Iris Plus 640, headless Chrome) — not a phone figure: combined
configuration 34.5 fps vs 15.5 fps for the pre-optimisation baseline at fixed pixel ratio 2.
Physical device acceptance: `MOBILE_DEVICE_ACCEPTANCE.md`.
