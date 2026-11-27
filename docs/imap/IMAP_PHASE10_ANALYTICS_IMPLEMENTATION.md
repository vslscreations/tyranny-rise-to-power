# iMap Phase 10: Read-only Analytics, Implementation Record

Author: Claude, 2026-11-27. Branch `imap/phase10-analytics`, **stacked on** `d57966c` → Phase 9 → Phase 10 admin core → shared catalog. **Local only**: no database access, nothing applied, pushed or merged.

## What it adds
- **Migration `20261202000041_imap_admin_analytics.sql`:**
  - `imap_admin_analytics(p_days 1–90)`: owner-only through the Phase 10 gate (`imap_admin_require('admin.read')`), `SECURITY DEFINER`, `search_path = ''`, read-only.
  - It also replaces `imap_admin_whoami()` so the server lists the `analytics` section. The owner rule is unchanged.
  - It refuses to run without `…040` and the walking and encounter migrations.
- **`admin/imap-admin-analytics.js`:** the Analytics section of the Control Center, with Today / 7 days / 30 days buttons.
- **`index.html`:** one script line after `admin/imap-admin-billboards.js`.

## Metrics (stable existing contracts only)
| Metric | Source | Notes |
|---|---|---|
| Citizens (all time) | `citizens` | Count only |
| Steps, walkers, laps per UTC day | `imap_walk_steps`, `imap_lap_completions` | Days older than the **30-day step retention** are returned as `null` ("Unavailable"), never 0 |
| Encounters by category: assigned, resolved, open, cancelled, resolution rate | `imap_encounters` (status, category, walk_day, content_status) | Approved content only; the rate is resolved ÷ (assigned − open), or `null` when there's nothing to compare |
| Unresolved encounters now (and older than 1 day) | `imap_encounters` | Approved and fixture content counted separately |
| Published inventory per category | `imap_encounter_definitions` | Counts only |
| Category availability | `imap_encounter_categories` | Enabled, weight, cooldown, disabled reason |
| Billboard inventory and changes | `imap_ads`, `imap_admin_audit` | Counts only |
| Explicitly unavailable | — | Economy (waits for Phase 5 settlement), presence, chat |

## Privacy and hidden-content protection
- Aggregates only. No citizen identifiers are returned, and a test checks the output against every test citizen and auth id.
- It never reads encounter versions or choices, answers, result text, outcomes, presentations, rolls, or the ledger and settlement data. Tests check both the output and the function source.
- There is no individual-citizen inspection (D22 unresolved) and no message inspection.

## Tests
- `tests/imap-admin-analytics.test.cjs` (PGlite): **3/3**.
  - The empty dataset shows real zeros versus "unavailable" beyond retention.
  - Aggregates are accurate on synthetic data, including the date filter.
  - Owner-only: citizens, signed-out and anonymous callers are denied; invalid ranges are rejected.
  - No content or ids are leaked, and the function never writes.
  - The dashboard renders real data, the analytics tab becomes available, a citizen gets nothing, and the range switch works.
- `tests/manual/imap-catalog-analytics-postgres.cjs` on **real PostgreSQL 17**: **4/4**.
  - The catalog, billboards, admin core and analytics apply in deployment order.
  - Catalog access rules hold.
  - Analytics is denied to non-owners.
  - 10 analytics reads run concurrently with 10 owner writes, with exact final counts.

## Remaining
- Economic metrics (rewards, losses, investments, crime) once Copilot's Phase 5 settlement-terms work lands.
- Presence, occupancy and chat metrics after Phases 7 and 8.
- Daily rollups (Phase 11 [P]) if raw aggregate queries become slow. Today they use the indexes on walk_day and status.
