# iMap Phase 10: Admin Security Core, Control Center Shell and Billboard Management

Author: Claude, 2026-11-27. Branch `imap/phase10-admin-core`, **stacked on** `imap/phase9-billboards`. The baseline is `d57966c` with the Phase 9 patch applied. **Local only**: no database access, nothing applied, pushed or merged.

## Scope
**Built:**
- Administrative security core that reuses the existing owner check.
- Audit log.
- Idempotent, version-checked requests.
- Reusable proposal → apply configuration versioning.
- Owner-only Control Center shell with all nine sections.
- Working **Overview**, **Billboards** (text ads) and **Audit history** sections.

**Not built (restrictions or unresolved decisions):**
- Payout and emergency-stop controls (Copilot is changing Phase 5).
- Economy, encounter, walking, presence, chat and analytics controls.
- Image uploads, ad destinations, presidential changes, purchased ads.
- Delegated administrators (D17).
- Recent-sign-in checks for the highest-risk actions (no such action exists yet).

## Security guarantees
1. **One owner system.** Every admin RPC calls `imap_admin_require(capability)`, which calls the existing `is_owner_for_authenticated_user()`, backed by `moneytree_owners`, enrolled server-side only. Capability names are recorded for the future, but today each one means "owner". There is no grants table and no delegation.
2. **Server-side only.** The browser hides the entry button for non-owners, but access is decided on the server. Tests call every RPC as a citizen, signed out and anonymous, and all are denied. The owner can't read or write the tables directly either; RPCs are the only path.
3. **Least privilege.**
   - Admin tables have RLS enabled and no grants to `anon` or `authenticated`.
   - Internal helpers are revoked from browser roles.
   - Twelve entry points are granted to `authenticated` only.
   - Every function pins `search_path = ''`.
4. **Audit.** `imap_admin_audit` is permanent and insert-only: UPDATE, DELETE and TRUNCATE are blocked by trigger. Each successful mutation writes exactly one row in the same transaction, with actor, capability, action, target, **reason** (5–300 characters), **before** and **after** values, and the result. Failed or denied calls write nothing.
5. **Idempotency.** Every mutation takes a request id (uuid), serialized with an advisory lock. A replay returns the stored result with `replayed: true`. Reusing an id for another action or actor is refused.
6. **Concurrency.**
   - Ad edits, enable/disable and delete require the expected row version; a stale version gets `40001`.
   - Reorder requires a list etag and the complete permutation, and uses a deferred unique constraint.
   - Creates take an ordering lock.
   - Configuration uses proposal → apply. A proposal is bound to its proposer and the base version, expires after 10 minutes, and can be applied once; a stale base gets `40001`.
7. **Validation.**
   - Only whitelisted fields are accepted: `kind`, `title`, `body`, `starts_at`, `ends_at`. Images, destinations, source, sponsor and sort order are refused.
   - Table CHECKs from Phase 9 still apply, and their errors are mapped to clear validation messages.
   - Configuration is validated per domain. `billboards.rotation_seconds` must be a whole number from 5 to 120, and unknown keys and domains are refused.
8. **No unsafe rendering.** The dashboard builds the DOM with `textContent`; it never uses `innerHTML`, and a test DOM throws if `innerHTML` is used.

## Files
| File | Change |
|---|---|
| `supabase/migrations/20261202000040_imap_admin_core.sql` | **New.** Audit, config versions and active pointer, helpers, 12 owner RPCs. Refuses to run without `20261130000019` and `20261202000030`. |
| `admin/imap-admin.js` | **New.** Control Center shell, section registry, Overview and Audit sections, owner-only entry button in the iMap overlay. |
| `admin/imap-admin-billboards.js` | **New.** Billboard management section. |
| `admin/imap-admin.css` | **New.** Styling in the iMap palette. |
| `index.html` | **3 lines:** one stylesheet link and two scripts, placed away from the Phase 6 and Phase 9 lines. |
| `tests/helpers/imap-admin-env.cjs` | **New.** Test schema, using the real owner check extracted verbatim from `…0019`. |
| `tests/imap-admin-database.test.cjs` | **New.** 13 subtests. |
| `tests/imap-admin-dashboard.test.cjs` | **New.** 9 tests, including end-to-end against the real migrations. |
| `tests/manual/imap-admin-concurrency.cjs` | **New.** Real PostgreSQL 17 concurrency checks. |
| `docs/imap/IMAP_PHASE10_ADMIN_CORE_IMPLEMENTATION.md` | **New.** This record. |

No existing runtime file other than `index.html` changed: not `app.js`, not `imap.js`, not the settlement code.

## RPC contract (all `authenticated`; owner required unless noted)
- `imap_admin_whoami()` → `{is_owner, sections}`. Safe for anyone; reveals only whether the caller is the owner.
- `imap_admin_overview()`
- `imap_admin_ads_list()` → `{list_etag, rotation_seconds, config_version_id, ads[]}`, with a status of live, scheduled, disabled or expired for each ad.
- `imap_admin_ad_create(p_ad jsonb, p_enabled bool, p_reason, p_request_id)`
- `imap_admin_ad_update(p_id, p_expected_version, p_changes jsonb, p_reason, p_request_id)`
- `imap_admin_ad_set_enabled(p_id, p_expected_version, p_enabled, p_reason, p_request_id)`
- `imap_admin_ad_delete(p_id, p_expected_version, p_reason, p_request_id)`: soft delete; the row and history are kept.
- `imap_admin_ads_reorder(p_ids uuid[], p_list_etag, p_reason, p_request_id)`
- `imap_admin_config_get(p_domain)`, `imap_admin_config_propose(p_domain, p_payload, p_base_version_id, p_reason, p_request_id)`, `imap_admin_config_apply(p_proposal_id, p_reason, p_request_id)`. Only the `billboards` domain is registered.
- `imap_admin_audit_list(p_domain, p_before_id, p_limit ≤ 200)`

**Phase 9 contract preserved:** `imap_get_billboards` and its rotation and scheduling behaviour are unchanged. After an authorized change, the dashboard restarts the public billboard module, which refetches with its etag.

## Control Center
- **Entry:** an owner-only ⚙ button injected into the iMap overlay after `imap_admin_whoami` confirms ownership. `TyrannyIMapAdmin.open()` also works.
- **Sections:** Overview, Encounters, Economy, Walking, Citizens & presence, Buildings & chat, Billboards, Analytics, Audit history.
  - A section is usable only when the **server** lists it **and** its module is registered.
  - The rest show "Not available yet", with no controls, numbers or requests.
- **Billboards:**
  - List with status, schedule and order.
  - Create (new ads start **disabled**) and edit (only changed fields are sent).
  - Schedule start and end in local time, stored as UTC.
  - Enable/disable, move up/down, delete.
  - Live SVG preview of the billboard screen.
  - Reasons are required for every change.
  - Clear messages for validation errors and conflicts, with an automatic reload after a conflict.
- **Extending:** Copilot adds sections with `TyrannyIMapAdmin.registerSection({ id, render(ctx, mount) })` and lists the section id in `imap_admin_whoami` once its backend exists.

## Tests
- `imap-admin-database` (PGlite): **13/13**. Covers:
  - Owner check reuse.
  - Denial for citizens, signed-out and anonymous callers on all 11 owner RPCs, and no direct table access.
  - Forged requests (JWT and parameter mismatch); ownership changes take effect immediately.
  - Create, schedule, enable and public reflection.
  - Invalid input (13 cases, plus reason and request id).
  - Duplicate requests and refusal of reused ids.
  - Optimistic concurrency.
  - Reorder rules.
  - Soft delete.
  - Configuration: propose and apply, stale base, competing proposals, expiry, proposer binding, validation.
  - Audit immutability and completeness.
  - Function hardening.
- `imap-admin-dashboard`: **9/9**. Covers:
  - Non-owner refusal.
  - Navigation and unavailable sections.
  - Error display.
  - Create, edit, reorder and enable flows.
  - Plain-text rendering.
  - Helpers.
  - **End to end against the real migrations:** the owner creates and enables an ad, and it appears in the public Phase 9 payload; the same code run as a citizen gets nothing.
- **Real PostgreSQL 17** (`tests/manual/imap-admin-concurrency.cjs`): **6/6 in two runs**. Covers:
  - 12 simultaneous duplicate requests produce one ad.
  - Concurrent creates produce a gap-free order.
  - 12 conflicting edits produce one winner.
  - Reorders racing edits always end in a valid permutation.
  - Concurrent config applies produce one active version.
  - Audit rows match successful mutations exactly.
- **Phase 9 suites re-run with this patch:** billboard client and database, all passing. The full combined regression was not run; no existing runtime files changed except `index.html`.

## Remaining verification
- Run `npm test` in the integrated worktree (with Phase 6 + 9 + 10).
- On TEST, with your authorization: apply `20261202000040` after `20261202000030`, then run the privilege audit and the advisors.
- Manual owner check on a phone: the ⚙ button appears only for the owner; create, enable and disable an ad, and confirm the billboard updates.
- Before payout or economy controls are added: recent-sign-in (L3) support, plus the Phase 5 settlement-terms work (F1).

## Integration sequence (Copilot)
1. Run `Claude outputs/phase9-billboards/APPLY_PHASE9_WORKTREE.sh`. This creates branch `imap/phase9-billboards`.
2. Run `Claude outputs/phase10-admin-core/APPLY_PHASE10_WORKTREE.sh`, which:
   - creates `imap/phase10-admin-core` from the Phase 9 branch;
   - verifies the baseline and Phase 9;
   - checks migration order, disk space and conflicts;
   - dry-runs the patch, applies it and runs the focused tests.
3. Optionally apply the Phase 6 patch on top. All three patches apply together in any order that keeps Phase 10 after Phase 9.
4. After Phase 5 is finished, merge in this order: Phase 6, Phase 9, Phase 10. Run `npm test`.
5. Apply migrations to TEST in order `20261202000000`, `…030`, `…040`, each with your authorization.
