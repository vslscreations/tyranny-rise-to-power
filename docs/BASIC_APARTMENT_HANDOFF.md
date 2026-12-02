# Basic Home → Basic Apartment: integration handoff (Work)

Historical feature-branch handoff for `feature/basic-apartment`, based on frozen iMap checkpoint `1d0b8e8`.
The accepted revision at `e969716` is integrated in `integration/closed-beta-test`. See [`UNIFIED_TEST_DELIVERY_REPORT.md`](UNIFIED_TEST_DELIVERY_REPORT.md) for current TEST migration and verification status. The source branch remains preserved and the iMap renderer is unchanged.

## What changed
| Area | Change |
|---|---|
| Store, Asset Map, details, tutorials | Player-facing name **Basic Apartment**; new description |
| Internal | `product_key` stays **`basic_home`**; prices, Price-TBD gating, purchase disablement, requirements and inventory/ownership logic unchanged |
| Existing owners | Ownership is read from `citizen_inventory.item_id → store_catalog.id`, so current owners see the apartment immediately. Stored receipt/inventory names ("Basic Home") are not rewritten; the client shows them as "Basic Apartment" (`displayItemName`) |
| Asset Map | New backdrop rendered from the iMap Apartment Building (same geometry, materials and signage) set back behind a front lawn, hedges and a public sidewalk, with the resident parking lot beyond the curb. The owned vehicle is drawn in the RESIDENT bay at the building's scale; without a vehicle the bay is shown empty (dashed, still tappable → Store). No housing: the backdrop stays dimmed like any unowned asset |
| Store | Listing and detail artwork show the same building (`apartment-store.webp`) |

## Files
| File | Change |
|---|---|
| `app.js` | `basic_home` config (name, description, `image`, new `storeImage`); `displayItemName` for receipts, history and career-path inventory names; vehicle bay markup |
| `scipt.css` | vehicle position from the render, empty-bay marker, still backdrop on hover |
| `tutorials.js` | two lines of text |
| `assets/asset-map/apartment-background.webp` (1344×1200), `apartment-store.webp` (1024×1024) | new artwork. The old `house-background.*` files are no longer referenced and are kept |
| `tools/asset-art/render-basic-apartment.mjs` | regenerates the artwork from `imap/imap-city-renderer.js` (renderer not modified); writes `tools/asset-art/out/stall.json` |
| `tools/asset-art/verify/*` | test-only UI harness (real index.html/app.js/CSS, mocked Supabase) |
| `tests/basic-apartment.test.cjs` | 7 tests: rename, unchanged key/gating/ownership, artwork sizes, vehicle-on-bay geometry, migration on the real store migrations |
| `supabase/migrations/20261202000061_basic_apartment_display_name.sql` | **local only, for review**: `store_catalog` `product_name`/`description` for `basic_home`; nothing else |

## Database (Work applies; not applied anywhere)
* `20261202000061` updates one catalog row's display text. Idempotent. No schema, RLS, price or ownership change.
* Not required for the client: the UI already uses the frontend name; the migration keeps catalog reads (admin, receipts for new purchases) consistent.
* Check its number/order against Citizen Reputation migrations before applying (iMap's `…0060` is also pending).

## Verification (cloud workspace)
* Full suite **432/432** (425 + 7 new). Renderer bundle unchanged (`check:renderer3d` passes).
* UI harness **35/35**, mobile 390×844 and desktop 1280×900: no housing; apartment without vehicle (empty bay);
  apartment + vehicle; legacy "Basic Home" owner; Store listing + modal (Price TBD, purchase disabled);
  legacy purchase history and receipt names.
* Not verified: signed-in TEST data and physical devices.

Run on the Mac: `npm test` · `node tools/asset-art/verify/verify-basic-apartment.mjs` (screenshots in `tools/asset-art/verify/out/`).

## Revision 2 (final, approved)
The apartment is set back from the parking lot: foundation hedges, front lawn with an entrance path,
low hedges, public sidewalk and curb, then the resident lot. The vehicle layer position in `scipt.css`
follows the new render (`stall.json`); Store and Asset Map artwork re-rendered. No change to names,
product key, price gating, ownership, the migration or the iMap renderer.
Delivered as an incremental commit on top of the original Basic Apartment commit.
