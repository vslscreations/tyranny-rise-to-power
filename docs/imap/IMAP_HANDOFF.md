> **Current takeover state:** all 80 delivered files are registered and byte-verified (46 approved base images, 30 approved lighting-only overlays, four NPC production candidates). Owner approved building-mounted billboard option B; the two old plaza concepts stay inactive. Local functionality is implemented; remote TEST rollout, authenticated acceptance and capacity verification remain pending. See [takeover status](IMAP_TAKEOVER_STATUS.md) and [closed-beta release checklist](IMAP_CLOSED_BETA_RELEASE_CHECKLIST.md). This entry supersedes historical pending-art/placement/external-destination statements below.

# iMap Handoff

_Last updated: 2026-12-02 · Phase 6–11 integration active; live acceptance remains deferred_

## Codex takeover — artwork integration checkpoint

Owner authorization supersedes the earlier instruction to leave ordinary sprites unregistered. Starting checkpoint: `fe93d82`. All 20 ordinary sprites, 30 light overlays, and four NPC candidate sheets are now registered through the existing renderer. Landmark geometry, app destinations, hotspots, footprints, and walking rules are unchanged in this checkpoint. Billboard concepts remain unregistered. Approved bytes/dimensions are pinned by `approved-artwork.json` and the new delivery tests.

Focused asset/geometry/NPC checks: 30/30. Actual guarded TEST app and lazy-loader browser smoke: all 80 images decode, manifest validation has no errors, no runtime exception or failed asset load. This signed-out render is not authenticated gameplay acceptance. The untracked `imap/imap-buildings.js` is preserved for the functionality checkpoint. Full regression rerun with localhost access and `LC_ALL=C` remains pending after initial host restrictions prevented server binding and PostgreSQL locale initialization. No Production access or deployment.

See `IMAP_TAKEOVER_STATUS.md` for current work; older entries below are historical.

## Current development checkpoint
- Baseline: worktree `tyranny rise to power - phase6-11-integration`, branch `imap/integration-phase6-11`. The earlier building/chat and internal billboard-navigation checkpoints are `b480809` and `dd990c7`; this local checkpoint adds D22/D19, approved Batch 2B registration and the updated records below. Preserve unrelated worktree files, especially unregistered billboard concepts and `imap/assets/ordinary/`.
- Integrated baseline includes the Phase 5 settlement/eligibility fixes, Phase 6 clock, shared catalog, Phase 9 billboards, Phase 10 admin core and analytics, and Phase 11 Pages allowlist/preflight. The accepted moderator gate migration `20261201000016` and exact localhost origins for the moderation queue were carried into this worktree; they were not applied or deployed in this development task.
- Completed this increment: iMap feature scripts now load on first iMap open instead of at phone startup. The loader preserves module order, shares concurrent opens, retries failed loads, and reuses loaded scripts. The iMap package is not downloaded on initial page load. Phase 9 billboard artwork now has owner-scoped Storage policies, audited versioned attachment/removal, day/night owner controls, center-crop/downscale to 144:98 WebP, a 512 KB output limit, and project-config-derived public image URLs.
- Approved visual-art increment: official style is stylized urban miniature realism. The existing Town Hall block is player-facing Presidential Tower while the stable `townhall` key and Voting Booth mapping remain unchanged. A static, noninteractive encampment is reserved at `(632,222,136,133)` in the `props` layer with an SVG fallback; it changes no gameplay or map geometry. Exact asset and placement requirements are in the approved master spec, asset manifest, and production manifest.
- Batch 1 artwork accepted and registered: `imap/assets/landmarks/presidential-tower.webp` and `imap/assets/decorations/homeless-encampment.webp`. Files were used as supplied without regeneration, stretching, or modification. The tower keeps the existing `townhall` key, Voting Booth mapping, bounds, label, and hotspot; the encampment keeps its approved parcel, props layer, and ambient-NPC route bounds.
- Batch 2A final artwork accepted and registered: `lucky7.webp`, `fakebook.webp`, `moneytree.webp`, `apartments.webp`, `nightclub.webp`, and `store.webp` under `imap/assets/landmarks/`. Their revised architectural signage and branding are owner-approved. All six current files were re-inspected as 640×772 WebP images with alpha transparency; no art file was edited or regenerated. Existing city-block geometry, app mappings, default hotspots and labels, landmark rendering layer, and null night-art/vector fallback behavior remain unchanged. SHA-256: lucky7 `6dd10289e540aea72538ef1e5f7b674d2484db04d8b677023b0e3a4a9b4ab3f2`; fakebook `b27b7e9346b3ac479daadc122ef03cfa8f2a41ec23efd19ce05b6a93dc56252a`; moneytree `f390dc663d4903f60fce526131c2b213d3785b2d36522ab48e072e016d0213e7`; apartments `8eecd35e661e715c8d679e5207cf465f9ba2baf98c3131dc0d24e40aee243fd3`; nightclub `a98f18e595f02c3fc9646e1585b41e220dc1246a24892b091140e9b981221e71`; store `40131aa70b659998e2efc6934ace237f9b1217d63aecc7632c0730da76e1ffde`.
- Batch 2A validation: focused asset and geometry tests 21/21; runtime URL compatibility verified with the Phase 11 helper. Consolidated manual gameplay acceptance remains deferred.
- Validation for Batch 1: focused asset, geometry, and ambient-NPC suites 24/24; image format, alpha, and dimensions verified. No browser, account, database, or deployment work was performed.
- Artwork batch workflow for subsequent ChatGPT Work deliveries: (1) identify newly delivered assets; (2) verify exact filenames, dimensions, format, and transparency; (3) register them using the existing asset registry; (4) preserve geometry, hotspots, layers, and gameplay functionality; (5) run focused integration tests; (6) create a scoped Git checkpoint. Do not regenerate, stretch, or modify approved artwork. Keep consolidated visual review deferred until the functional landmark collection is integrated.
- Validation: billboard image, renderer, and admin suites 34/34; lazy-loader increment focused iMap client tests 82/82, moderator visibility tests 7/7, Pages artifact tests 6/6, and local Pages artifact build/preflight passed. No browser acceptance test was run.
- Phase 11 runtime asset URL versioning is implemented: packaged local resources receive the build ID in their query string across HTML, CSS, the web manifest, and service-worker resources; dynamic app, iMap, tutorial, and service-worker registrations use the same runtime helper. External URLs, navigation fields, and persisted asset identifiers are not rewritten.
- Phase 11 checkpoint validation: focused Pages/iMap tests 31/31; Pages artifact build and production preflight passed. The full regression suite run without dependency configuration could not load `@electric-sql/pglite` and `pg`; using the existing nearby installs through `NODE_PATH` completed 359 tests with 355 passed and 4 failed. At that checkpoint, the failures were stale `Town Hall` expectations in client/database catalog checks (the approved display name is `Presidential Tower`) and a reward test checking lazy module order in `index.html` even though that page intentionally includes only the lazy loader. That run was not a passing full suite.
- Follow-up regression verification: corrected the catalog assertions and added a forward-only migration to align the server catalog display name; corrected the reward test to assert dependency order in the actual lazy-loader script list. With the existing nearby dependencies resolved through `NODE_PATH`, the latest full run passed 361/361. This does not constitute manual gameplay acceptance or remote deployment.
- Completed locally in this continuation: Phase 7 presence/social encounters, Phase 8 occupancy/chat, internal catalog-backed billboard destinations, D22 read-only citizen inspection, D19 owner-configurable encounter/economy/walking rules, and approved Batch 2B prop/texture registration. D22/D19 PGlite/UI tests and the focused asset suite pass. This does not constitute manual gameplay acceptance or remote deployment.
- Remaining implementation: D16 external HTTPS destinations need stable owner-managed allowlist keys and UI/RPC support; no external destinations are currently available. Billboard relocation was investigated only: both blocks stay at `(620,849)` and `(620,1347)` pending separate owner approval. Do not register the billboard concept images or ordinary sprites. Full regression now passes 388/388; local checkpoint review, consolidated artwork review, capacity verification and live gameplay acceptance remain outstanding.
- Confirmed defects addressed: eager loading of iMap modules, missing Phase 9 billboard image upload/storage, missing runtime asset URL versioning, D19 zero-XP constraint handling, category quiet-step semantics, proposal locking, and nested rules-payload validation. No remote migrations or deployment were performed.
- Deferred live acceptance: owner-controlled TEST gameplay and MoneyTree acceptance; isolated authenticated A/B/MOD browser verification; real-device iOS/Android checks; Pages deployment and production release gates. These are pending, not passed. Browser/account/Keychain work is paused by the owner.
- Outstanding owner decisions or gates: external D16 destination allowlist entries and policy details; presence and social/building behavior still need manual gameplay acceptance; D22 inspection and D19 rules need full regression and owner acceptance. D16's external HTTPS scope is approved in principle, but implementation must not store arbitrary URLs. Do not infer acceptance from local tests.
- Guardrails: no Production access, Pages deployment, security weakening, economic-rule changes, gameplay bypasses, or TEST account recovery.

**Phase 5 — private content publication and verification: COMPLETE on TEST.** All five Phase 5 migrations and the approved reward map plus nine content batches were applied and fingerprint-verified on `lbudrtbplhztjsazbito`. TEST contains 600 approved definitions (excluding canonical MoneyTree), 622 version rows, and the original 500 v1 records unchanged. Private publication history records 622 TEST versions and zero production versions.

- Fresh Advisors after migrations 12/13: security 22 warnings / 35 informational, unchanged from the pre-hardening Phase 5 advisor; no new snapshot-helper warning. Performance baseline remains 6 warnings / 36 info; all six warnings are pre-existing policy findings.
- Local PostgreSQL 17.12 concurrency harness: 8/8. Rollback-only TEST checks passed for Phase 5B rewards/laps/emergency stop; Phase 5C trivia, moral, financial and Petty Crime settlements; and MoneyTree moderation/replay/isolation. Post-rollback protected-state fingerprints matched.
- Payouts, Financial, and Crime are now enabled only on TEST through audited service-role RPCs; Social stays disabled. Direct browser-table privileges and RPC grants were verified; no authenticated browser HTTP request was made in this task.
- Next gate: owner-controlled TEST gameplay acceptance. Production remains prohibited.

## Phase 5 TEST acceptance checklist
- Start only with `npm run dev:test`; confirm the page title and red banner show TEST ref `lbudrtbplhztjsazbito`. The launcher must refuse a non-TEST config, serve no repository/tooling paths, and unregister the service worker.
- Use only a dedicated TEST account. Before a choice, confirm the UI shows the server presentation and current investment quote only; no settlement terms, answer key, outcome text, probability, or hidden roll is visible.
- After a choice, confirm the UI renders only the committed server outcome and reward block. Verify a refresh or lost response reconciles to the same committed encounter and request id.
- Confirm encounter weights, cooldowns, trigger rate, and fixture setting are unchanged. Social stays disabled. Do not use any probability boost, fixture, or client-side outcome override.
- With audited activation now enabled on TEST, verify financial decline and investment consent, Petty Crime resolution, balance/XP refresh, and the emergency stop. A stopped open payable encounter must resolve withheld with zero gain/loss and must not pay after re-enabling.
- Owner-controlled MoneyTree acceptance on the guarded TEST build: use a dedicated TEST account, confirm a naturally assigned question is eligible, submit through the player flow, then verify moderator approval credits exactly $10 + 5 XP once and refresh/retry does not duplicate it. Confirm the corrected server returns no assignment for a citizen under cooldown and skips a question where that citizen was the last non-rejected contributor; no player skip/reroll is available.
- Retain the existing Phase 5 checks: Financial decline and consented investment, Petty Crime, wallet/XP refresh, emergency stop, hidden-outcome privacy, and idempotent retry/refresh.
- Confirm privacy and idempotent refresh/retry behavior throughout; report any unexpected settlement or balance/XP change before continuing play.
- Stop on any hidden-outcome leak, unexplained balance/XP delta, changed content fingerprint, unexpected category, or new advisor finding.

## Phase 6–11 integration record
- The existing package worktrees were integrated on `imap/integration-phase6-11`; do not rerun their old-base setup scripts. Migration order is Phase 6 `20261202000000`, shared catalog `20261202000005`, Phase 9 `20261202000030`, Phase 10 admin `20261202000040`, analytics `20261202000041`, then billboard images `20261202000042`, with Phase 5 migrations through `20261201000016` preceding them.
- The Phase 6 implementation note below contains an outdated warning that settlement terms are live. It is superseded by `20261201000012_imap_immutable_settlement_terms.sql` and the Phase 11 finding F1 correction; settlement terms are snapshotted for new payable encounters.
- Existing `tests/manual/*-concurrency.cjs` are optional real-PostgreSQL suites; do not install dependencies or run them without need. Focused automated suites and local Pages preflight are the current validation gate.

## Previous phases
**Phase 3D.3 — Full encounter library on TEST: COMPLETE; OWNER PLAYTEST GATE (2026-11-25, Session 22, Claude).** Trivia 340, moral 115 and rare 45 were approved under the delegated workflow, published to TEST and verified exactly against the private approved files. Fixtures are excluded and settings are unchanged. Rollback-only RPC tests passed for all three categories and nothing persisted. Production untouched; no migrations. This entry does not change the Phase 4 MoneyTree status below, which is maintained separately by Copilot. Details: `IMAP_TEST_RESULTS.md` (Session 22), checklist 3D.3, content plan §12.

**Phase 3D.2 — Trivia batch 001 on TEST: INDEPENDENTLY VERIFIED; OWNER PLAYTEST GATE (2026-11-25, Session 21, Claude).** Copilot continued 3D.2 while Claude was unavailable. Claude then audited the result independently against the private repository and TEST. Production untouched; no migrations; `…0048` pending; no new batches.

Reported by Copilot and **independently verified by Claude**:
- Final editorial approval of 25 trivia encounters by the delegated reviewer (ChatGPT). 11 are unchanged from Claude's drafts, 11 were reworded and 3 replaced earlier drafts. All approval records match the final content hashes.
- The private repository `vslscreations/tyranny-encounter-content` is connected and the local branch equals the pushed remote `main`. An anonymous Git read is refused (consistent with private; the GitHub API was not reachable from Claude's session to confirm visibility directly).
- Approved-only import SQL: the TEST file is byte-identical to a fresh regeneration. Validation 0 errors; private tool tests 10/10.
- Import into TEST (22:05 UTC): 25 non-fixture trivia definitions, 25 unique keys, all approved, enabled and published at version 1 and sealed. There are 100 choices, exactly one correct per encounter, and empty `{}` outcomes. **Each live encounter matches its approved content exactly** (per-encounter fingerprints).
- Anonymous and signed-in browser roles cannot read encounter definitions, choices or encounters.

Additionally verified by Claude (not in Copilot's report):
- All 20 iMap functions on TEST match the repository migrations; weights 15/25/25/15/10/7/3, the 50% trigger rate and the cooldowns are unchanged.
- No balance, citizen, walking, lap or encounter record has changed since the Phase 3C closure (last write 19:14 UTC, before the import).
- Rollback-only gameplay test through the real RPCs: a correct and a wrong trivia answer resolved correctly. No answer or outcome was visible before resolution, and outcomes were simulated and non-payable with the answer revealed only after resolution. Retries were idempotent and walking stayed blocked while the encounter was open. Nothing persisted.
- The public repository and its full history contain no private content. `Claude outputs/` was never tracked and is now gitignored, and the local `main` equals the public `HEAD`.

Findings:
- **Fixture selection is now OFF on TEST** (`allow_fixture_content = false`, 22:26 UTC; owner-requested; the audit table only records cancellations, so this doc is the record). All 7 fixture definitions and all history are preserved for future development testing: switching the flag back on restores them. Final configuration, verified: trivia pool 25 (all real), moral and rare pools 0, so their draws are logged as `pool_exhausted` quiet steps. Trigger rate 50%, weights and cooldowns unchanged, every outcome simulated and non-payable (enforced by a database CHECK).
- **Publication history had not been recorded** by Copilot. It is now recorded in the private repository, along with corrected source records for the 4 replacement or reworded questions whose recorded pages could not be loaded. These are editorial fields only, so the approvals are unaffected.
- **Private repository changes not yet committed:** `batches/approved/trivia-001.json`, `publication/history.json` and the new `publication/PUBLICATION_LOG.md` need a commit and push by the owner, because Claude has no Git shell on the Mac.
- **Never** copy content, review documents, approvals or generated SQL from the private repository into this public repository.

**Phase 3D.1 — Content architecture and standards: PROPOSED (2026-11-25).** Phase 3C complete (owner 15/15 manual checks; read-only closure verification passed). Plan: `docs/imap/IMAP_PHASE3D_CONTENT_PLAN.md`, with owner decisions P1–P10 pending. No content generated or published, no migrations, production untouched, `…0048` pending.

**Phase 3C — Encounter interface: IMPLEMENTED; migration 0052 applied to TEST (2026-11-25); owner manual TEST check pending.** Fixtures loaded on TEST. `imap/imap-encounter.js`, `imap/imap-encounter.css`, `imap/imap-encounter-assets.js`; `imap.js` and `index.html` wired. TEST history now ends `…0050`, `…0051`, `…0052`. Suite 158/158. Production untouched; `…0048` pending; Phase 3D not started. Encounter-specific artwork keys are deferred.

**Phase 3B — COMPLETE on TEST (2026-11-25).** `…0051` installed on `lbudrtbplhztjsazbito`, fingerprint-verified and recorded; the rollback-protected remote functional test passed with no residue (roll function, walking progress and balances unchanged); the TEST repo has the file. No fixtures loaded, `…0048` not applied, production untouched, Phase 3C not started.

**Phase 3B — Encounter engine backend: IMPLEMENTED LOCALLY (2026-11-25); not applied anywhere remote.** D1–D13 approved and recorded. Migration `supabase/migrations/20261130000051_imap_encounter_engine.sql`; TEST-only fixtures `supabase/fixtures/imap_encounter_dev_fixtures.sql`; tests `tests/imap-encounters-database.test.cjs` (25/25) and `tests/manual/imap-encounters-concurrency.cjs` (8/8); full suite 135/135. No UI, no MoneyTree, no money/XP, production untouched, `…0048` pending.

**Phase 3A — Encounter engine architecture: PROPOSED (2026-11-25).** Phase 2E passed manual testing (desktop + mobile). Approved encounter rules are recorded in the spec (§9) and decision log (#71–73). Proposal: `docs/imap/IMAP_PHASE3A_ENCOUNTER_ARCHITECTURE.md`. Nothing implemented; no migrations; production untouched.

**Phase 2E — Context-aware building navigation: COMPLETE (2026-11-25).** Phase 2D manual checks **passed** (developer, incl. physical phone). Apps opened from iMap buildings now show a shared Return to iMap button (`imap/imap-return.js`; wiring in `app.js` `openApp()`/`returnHome()`/sign-out; `index.html` loads it). `npm test` 110/110. No migrations, nothing deployed, production untouched, `…0048` pending.

**Phase 2D — Final walking verification: PREPARED, in-game checks pending (developer).** Local TEST launcher added; `…0049` reviewed for production; cross-citizen check passed on TEST; one fix (avatar hidden until the citizen's state loads). `npm test` 103/103. Production untouched; `…0048` pending; nothing deployed.

**Phase 2C — Walking frontend: COMPLETE on TEST (2026-11-25).** Signed-in citizens walk on the server engine through `imap/imap-walk.js`; signed-out visitors keep the local preview. New migration `…0049_imap_walk_realtime.sql` is applied to TEST and recorded. `…0048` is still pending. Production is untouched. `npm test` 101/101.

Previous status:
**Phase 2B — Walking backend: COMPLETE (2026-11-25).** Engine `…0047` verified on TEST and recorded in its history; `…0048` pending. Earlier status (kept for history): implemented, tested locally, TEST environment located. The migration has not been verified on TEST: TEST lacks two prerequisites (activity journal `…0043`, `pg_cron`), and its migration history diverges from production (see "TEST environment"). A developer decision is needed (options below). Full regression suite: **83/83 pass**. Migration `supabase/migrations/20261130000047_imap_walking_engine.sql`. Tests: 18/18 database checks (PGlite, in `npm test`), 7/7 concurrency checks on real PostgreSQL 17.12, and a TEST-project SQL script. The only linked Supabase project (`msbaewlbbipflcmvjkjf`) is production, so nothing was applied. **The iMap frontend doesn't call the walking RPCs yet** (Phase 2C); Take a Step is still preview-only.

Earlier phases: Phase 1C asset architecture **approved** (artwork is being produced separately; use `docs/imap/IMAP_ASSET_PRODUCTION_MANIFEST.md`). Vector art is frozen (decision #22).

## Last completed task
Session 6: located and verified the TEST repo and project, compared migrations, identified the missing prerequisites and the version conflict, ran the full `npm test` suite (83/83), re-verified the activity feed, cleanup job and security, and added a read-only TEST preflight script.

Session 5: Turned the approved Phase 2A design into a forward-only migration with the extra safeguards (delayed requests across midnight, lap records independent of cleanup, laps in the owner activity feed). Wrote and passed the database, concurrency and TEST-project tests. Added the "iMap" area label to the owner activity feed.

## Exact next task
1. **Owner:** commit and push the private repository's three audit changes (see findings above).
2. **Owner playtest** of the 25 trivia encounters through the local TEST build (instructions in the Session 21 report): walk with `npm run dev:test`. At a 12.5% trivia chance per step, a full 80-step day gives about 10 trivia encounters, so the full set takes about 3 days per citizen. Each question then has a 30-day cooldown for that citizen.
3. After playtesting: owner feedback, then the next batch (not started). Moral and rare batches, Phase 3E and Phase 4 are not started.

Production later, only with approval: `…0047`, `…0048`, `…0049`, `…0051`, `…0052` and the frontend files together.

**Later phases:** Phase 4 MoneyTree (D4A/D4B), Phase 5 crime, settlement/rewards phase, Phase 7 social, Phase 10 admin (replacing the temporary CHECK locks). Content: 500-encounter library (D10), owner-approved.

**Earlier session notes (kept for history):**

**TEST sign-in fix (Session 11, 2026-11-25).** The game's citizen lookup selects `citizens.avatar_background`, which TEST never had (production added it in `…0037_avatar_backgrounds.sql`: `text NOT NULL DEFAULT 'midnight'`, CHECK `citizens_avatar_background_check` in midnight/royal/crimson/emerald/imperial/violet). Applied **only the column + CHECK** to TEST as tracked migration `20261130000050_test_citizens_avatar_background` (file in the TEST repo only; not in this repo, not for production). Not imported from `…0037`: the authenticated UPDATE grant, `get_public_avatar_style()`, and the `create_citizen_and_private()` rewrite. Verified as citizen A: sign-in OK, the exact `checkCitizenRecord` query returns the row (background `midnight`), only own row visible, column not editable by the browser.

Remaining TEST gaps (none block sign-in; the app tolerates them): RPCs missing on TEST — `can_access_moderator_app`, `is_owner_for_authenticated_user` (both `allSettled`), `get_my_level_progress`, `read_game_notifications`, `read_creator_notifications`, `get_current_citizen_social_handle`, `get_public_avatar_style`, plus the social, messaging, polls, news, owner and clock-in RPCs, and tables `messages`, `message_threads`, `social_follows`. Edge function `get-citizen-profile` didn't answer (missing on TEST or CORS) → balance shows "Unavailable". TEST is a Store test project; those features can't be tested there without importing their migrations (not done).

**Guarded TEST profile hydration update (2026-11-27):** The historical missing-RPC/function note above is superseded for the wallet/XP path. An authenticated request from `localhost:8787` confirmed `get_my_level_progress` and the citizen XP record are available. The live failure was the Edge Function CORS allowlist omitting the guarded local origins. `get-citizen-profile` and `create-citizen` were deployed to TEST with only `http://localhost:8787` and `http://127.0.0.1:8787` added; both reject unlisted origins and unauthenticated requests. No database migration was needed. See the current results in `IMAP_TEST_RESULTS.md`.

**Run the game against TEST (Mac):**
1. Terminal: `cd "/Users/jamman/Downloads/coding projects/tyranny rise to power"` then `npm run dev:test:lan`. It reads the TEST repo's `supabase-config.js` (or pass `--test-config <path>`) and prints a Mac URL and a phone URL. A red "TEST DATABASE" bar must show at the top; if it doesn't, stop.
2. Mac: open `http://localhost:8787` in Chrome. For the mobile size, use DevTools → device toolbar → iPhone 14.
3. Phone (same Wi-Fi): open the printed `http://192.168.x.x:8787` address. If macOS asks to let `node` accept connections, allow it.
4. Sign in with `imap-walk-test-a@example.test` (and `-b` for check 8). Do checks 1–12 from the Phase 2D brief: steps, then full reload; open a building and come back; Home then reopen iMap; two tabs side by side; sign out and back in; switch A→B; signed out → preview only; desktop + phone size; buildings, zoom, pan.
5. Report what failed. Then, only with approval: Phase 3 (encounters).

Production later, only with approval: `…0047` + `…0048` + `…0049` together. Before that, read production's realtime policies (read-only) to confirm there are no dashboard-made ones beyond `…0041`.

**Phase 2C notes**
- `imap/imap-walk.js`: `createWalkController({rpc, subscribe, storage, uuid, onChange, onMove})` → `{start, stop, step, refresh, retryNow, view}`. All rules stay on the server.
- `imap/imap.js` → `startWalk()` picks preview (no session), live, or unavailable. `TyrannyIMap.walkView()` exposes the state for debugging.
- `index.html` loads `imap/imap-walk.js` before `imap/imap.js`.
- Dev-only page: `tests/browser/imap-walk-live-test.html` (open via file://; refuses any project except TEST; key and password typed at runtime).
- TEST walking accounts: `imap-walk-test-a@example.test`, `imap-walk-test-b@example.test`.
- Discovered: the Phase 1C `imap/imap.js` never reached this folder (an older copy was written). Fixed in this session; all iMap files now match.

## Files created
- `imap/imap.js` — the whole iMap module (game clock, geometry, procedural city, pan/zoom, HUD, panels, preview walking). Exposes `window.TyrannyIMap = { open, close, isOpen, refresh, geometry, clock, setServerTimeOffset }`. `GEO` and `CLOCK` are also exported for Node tests.
- `imap/imap.css` — iMap styles, all scoped to `#imap-screen` / `.imap-*`.
- `images/icons/imap.svg` — home-screen icon.
- `tests/imap-geometry.test.cjs` — geometry tests (runs with `npm test`).
- `tests/imap-clock.test.cjs` — game clock tests (Phase 1B).
- `imap/imap-assets.js` — artwork manifest (Phase 1C). Every entry is empty, so the vector art shows.
- `imap/assets/README.md` — artwork folder (`landmarks/`, `ordinary/`, `props/`, `textures/`).
- `tests/imap-assets.test.cjs` — manifest logic tests (Phase 1C).
- `docs/imap/IMAP_ASSET_PRODUCTION_MANIFEST.md` — complete asset production brief, including mandatory beta and optional art.
- `docs/imap/IMAP_PHASE2A_WALKING_ARCHITECTURE.md` — walking engine design (approved; Phase 2B changes listed at the top).
- `supabase/migrations/20261130000047_imap_walking_engine.sql` — walking engine migration (Phase 2B, not applied).
- `tests/imap-walking-database.test.cjs` + `tests/helpers/imap-walking-env.cjs` — 18 database checks (Phase 2B, in `npm test`).
- `tests/manual/imap-walking-concurrency.cjs` — real-PostgreSQL concurrency test (manual; needs `embedded-postgres` + `pg`, installed with `--no-save`).
- `supabase/tests/imap_walking_test.sql` — TEST-project check script (rolls back).
- `supabase/tests/imap_walking_preflight.sql` — read-only TEST prerequisite check (Session 6).
- `docs/imap/proposals/*` — superseded Phase 2A drafts (now notes pointing to the real files).
- `docs/imap/*.md` — these five documents.

## Files modified
- `app.js`
  - `appCatalog`: added an `imap` entry (first key) → shows the iMap icon on the home grid.
  - `openApp()`: added at the very top: `if (appId === 'imap') { window.TyrannyIMap?.open(); return; }`
- `index.html`: added `<link rel="stylesheet" href="./imap/imap.css" />` after `scipt.css`, and `<script defer src="./imap/imap-assets.js"></script>` (Phase 1C) plus `<script defer src="./imap/imap.js"></script>` after `app.js`. The manifest must load before `imap.js`.

No other existing files were changed, except `activity-center.js` (Phase 2B: added the "iMap" area label and a coverage note to the owner activity feed). Phase 1B changed only `imap/imap.js`, `imap/imap.css`, `tests/` and `docs/imap/`. Phase 1C changed `imap/imap.js`, added the manifest, assets folder, test and doc, and added one script line to `index.html`.

## TEST environment (verified 2026-11-24, Session 6)
| Item | Value |
|---|---|
| TEST repository | `/Users/jamman/Downloads/coding projects/tyranny rise to power - TEST` (no `tyranny-rise-to-power-test` folder was needed) |
| TEST Supabase project | **`lbudrtbplhztjsazbito`** — "Tyranny: Rise to Power - Store TEST", organization `kmorimnwbeilkymespul`, PostgreSQL 17.12 (from `supabase/.temp/` in the TEST repo) |
| Production project | `msbaewlbbipflcmvjkjf` — "tyranny-rise-to-power", organization `lnjzwgxyqgdsgwmpunpt`. **Different project and different organization from TEST.** The main repo is linked to production. |
| TEST repo migrations | 28 files. `20261108` … `20261130000002` are identical to production. `…0003`–`…0006` (Store) have **different content**. `…0007` `create_citizen_rpc`, `…0008` `store_education_authorized_guard` and `…0009` `store_balance_authorized_guard` are **TEST-only and reuse production's version numbers** (production's `…0007`–`…0009` are store guard fix, trigger ACL hardening and the Lucky 7 schema). Production's `…0010`–`…0046` are absent. |
| What TEST has actually applied | **Unknown.** The repo can't show the remote history, and this environment can't reach Supabase. Run `supabase/tests/imap_walking_preflight.sql` (read-only) in the TEST SQL editor to see it (row 12). |

### Walking migration prerequisites
| Prerequisite | Production source | TEST (per repo) |
|---|---|---|
| `public.citizens(id uuid, auth_user_id)` | base schema | present |
| `auth.uid()` | Supabase built-in | present |
| `realtime.send(jsonb,text,text,boolean)` | Supabase built-in (used since `…0041`) | expected; preflight row 6 confirms |
| `pg_cron` extension (30-day cleanup job) | `…0038_web_push` | **not in repo** |
| `public.capture_world_activity()` + `world_activity` (lap feed trigger) | `…0043_world_activity` | **not in repo** |
| `realtime.messages` policy for `citizen-balance:<uid>` (browser receives `walk_changed`) | `…0041` | not in repo. Not needed to apply; needed for Phase 2C realtime. |

Verified locally: on a TEST-shaped database the migration **fails safely**. It stops at `capture_world_activity()` (or the `cron` schema) and leaves no objects behind, because it runs in one transaction. On a production-shaped database it applies. **So it can't be applied to TEST unchanged.**

`…0043` can't simply be added to TEST either: it attaches audit triggers to tables from `…0009`–`…0042` (casino, polls, news, notifications, web push, …). Applying those runs into the `…0007`–`…0009` version-number collision: `supabase db push` would treat production's `…0007`–`…0009` as already applied (same versions), skip the Lucky 7 schema, and then fail at `…0010`.

### Options for verifying the walking migration on TEST (developer decides)
1. **Recommended: split the lap activity-feed trigger into its own migration.**
   - `…0047` keeps the walking engine. Its prerequisites become citizens, `auth.uid`, `realtime.send` and `pg_cron`.
   - A new `…0048_imap_lap_activity_feed.sql` holds only the `audit_world_activity` trigger.
   - Allowed because `…0047` has never been applied anywhere.
   - TEST then needs only `pg_cron` enabled, matching production's `CREATE EXTENSION IF NOT EXISTS pg_cron`. It verifies the walking engine (the risky part); the 3-line feed trigger stays verified locally until TEST has the journal.
   - Production applies `…0047` + `…0048` together.
2. **Bring TEST to production parity first.** This makes TEST a true staging mirror (also best for Phase 2C). It's a separate reconciliation task: inspect TEST's real history, resolve the `…0003`–`…0009` conflicts with `supabase migration repair`, and apply `…0007`–`…0046` in order with checks. Higher effort and risk; never blind.
3. ~~Apply a TEST-only modified copy, or stub the journal on TEST~~. Rejected: it verifies a different artifact and pollutes TEST.

### Safest procedure to apply the walking migration to TEST (after the option is chosen)
1. Work in the **TEST repo folder only**. **Never run `supabase db push` from the main repo** (it's linked to production).
2. `cat supabase/.temp/project-ref` must print `lbudrtbplhztjsazbito`. If not, stop. To relink: `supabase link --project-ref lbudrtbplhztjsazbito`.
3. In the TEST dashboard (address contains `lbudrtbplhztjsazbito`), run `supabase/tests/imap_walking_preflight.sql`. It must say **READY**; with option 1, rows 8–9 aren't required for `…0047`. Record row 12 (applied versions).
4. If `pg_cron` is missing on TEST, enable it (Dashboard → Database → Extensions → pg_cron), as production did in `…0038`.
5. Preferred (no unrestricted push): in the TEST SQL editor, paste the full contents of `20261130000047_imap_walking_engine.sql` and run it. It's a single transaction: it either fully applies or changes nothing. Then record it in the migration history:
   ```sql
   INSERT INTO supabase_migrations.schema_migrations(version, name) VALUES ('20261130000047','imap_walking_engine');
   ```
   (If the table has no `name` column, insert `version` only.)
6. Alternative (CLI): copy **only** `…0047` into the TEST repo and run `supabase db push --dry-run`. Continue only if it lists exactly `20261130000047`. Never copy `…0048` yet.
7. Never apply `…0048` to TEST until the preflight shows the activity journal present.
8. In the TEST SQL editor, run `supabase/tests/imap_walking_test.sql`. Expect "imap walking checks passed"; it rolls back. With option 1, drop its activity-feed assertion until TEST has the journal. Then re-run the preflight: rows 10–11 should now show the migration as present.
9. In the TEST SQL editor: `SELECT jobname, schedule, command FROM cron.job WHERE jobname = 'imap-walk-steps-cleanup';` shows the real cleanup job.
10. Record results in `IMAP_TEST_RESULTS.md`. Production stays untouched.

## Database migrations
**Phase 2C:** `supabase/migrations/20261130000049_imap_walk_realtime.sql` — policy `imap_walk_receive_own_signal` on `realtime.messages` (own `imap-walk:<uid>` topic only), function `imap_broadcast_walk_change()` and trigger `imap_walk_state_broadcast`. Applied to TEST and recorded; not on production.

**New, not applied anywhere remote:** `supabase/migrations/20261130000047_imap_walking_engine.sql` (forward-only; the previous latest is `…046_moneytree_five_xp.sql`). It adds:
- 5 tables: `imap_walk_settings`, `imap_walk_state`, `imap_walk_steps`, `imap_lap_completions`, `imap_walk_blocks`.
- 2 browser RPCs: `imap_get_walk_state()` and `imap_take_step(p_request_id uuid, p_expected_version bigint, p_expected_walk_day date)`.
- Internal helpers: `imap_walk_today`, `imap_walk_state_json`, `imap_walk_step_json`, and `imap_after_step` (the encounter hook).
- An `audit_world_activity` trigger on lap completions.
- The cron job `imap-walk-steps-cleanup` (daily 03:23 UTC, 30-day retention).

It modifies no existing table or function. Linked Supabase project `msbaewlbbipflcmvjkjf` = **production**; never apply there without explicit approval.

## Technical architecture (existing game)
- Static site (GitHub Pages): `index.html`, one large `app.js` (~13k lines), `scipt.css` (spelled that way), helper modules (`leveling.js`, `live-balance.js`, `notifications.js`, `onboarding.js`, `tutorials.js`, …).
- Phone UI: `.phone-screen` holds screens; apps open through `openApp(appId)` into `#app-layer`, keyed by `appCatalog` in `app.js`. `returnHome()` goes back to the home grid.
- Player data globals in `app.js`: `player` (name, formatted `balance`), `profileState.citizen` (`id`, `public_name`, avatar fields), `getCitizenAvatarUrl(citizen)`. Level/XP is rendered by `leveling.js` into `#playerLevel`, `#playerXpTotal`, `#playerXpProgress`.
- Backend: Supabase (migrations in `supabase/migrations`, edge functions in `supabase/functions`). Economy changes go through security-definer RPCs. Live balance/XP updates use a private realtime broadcast channel (`live-balance.js`).
- MoneyTree: submission RPC in `20261130000001_moneytree_submit_contribution_rpc_ambiguous_id_fix.sql` and later fixes, reward crediting in `20261126000000_moneytree_automatic_reward_crediting.sql`. Read these before Phase 4.

## Technical architecture (iMap)
- `#imap-screen` overlay is created inside `.phone-screen` on first open (z-index 26, above apps, hides the floating Home button).
- World is 1400×2100 SVG units. Walking-loop centre line: L=270, R=1130, T=470, B=1670. Square 1 is top-middle-right; numbering runs clockwise. Corner waypoints keep the avatar on the rounded path.
- Layers (bottom→top): ground, shadows, buildings, props, path, traffic, lighting (warm + night tint), glow (emissive copies and night overlays), billboards (frames + independent screens), labels, avatars, hotspots.
- **Asset slots (Phase 1C):** `slot(id, info, draw)` gives each building a `<g data-asset>` in the buildings layer. It holds a `.asset-fallback` group (vector art) plus, once loaded, an `<image class="asset-img">`. Each slot also has its own group in the shadows layer and in the glow layer. `applyAssets(manifest)` runs after the vector city is built: it loads images, then hides that slot's fallback, shadow and vector glow, and adds the night overlay. Props and textures swap the content of shared `<symbol>` / `<pattern>` definitions. Pure helpers in `ASSETS` (`resolveLandmark`, `pickSprite`, `validate`, `url`) are exported for tests.
- Slot ids: landmark keys (`fakebook`, `townhall`, …) and `ordinary-0` … `ordinary-66` (style in `arch`). List them with `TyrannyIMap.assets.slots()`.
- Rendering helpers: `drawBuilding()` draws any oblique building from a footprint (roof, facade, optional side wall, cast shadow, ground floor, roof items). `ARCH` defines the five ordinary styles. `LANDMARK.<key>()` draws each functional location. `emit(node)` copies a light source into the glow layer.
- Window patterns are snapped to the pattern grid so windows line up with building edges. Each pattern has a lit-only `…L` twin used in the glow layer.
- Game clock: `CLOCK` (top of `imap.js`). Lighting reads `CLOCK.darkness()` / `CLOCK.warmth()` into CSS variables `--imap-dark` / `--imap-warm`. The HUD refreshes every 10 s (1 game minute).
- Pan/zoom: one CSS transform on `.imap-stage`. Pointer events handle pan and pinch; a tap counts if the pointer moved < 8px, then the `[data-imap-hotspot]` under it opens.
- HUD reads existing data only. Values without a source show "—".
- Lighting classes on the overlay: `lights-on` (dark > 0.3) and `is-night` (dark > 0.75). The ⓘ panel has Auto/Day/Dusk/Night previews.

## Known bugs / limitations
- Preview walking (signed out only) resets when the page reloads, by design.
- Home from a building app goes to the phone by design; Return to iMap goes back (Phase 2E).
- Not yet tested on real phones.
- Building icons use simple text glyphs and one emoji (🛒); look may vary slightly by device.

- Game time comes from the device clock against UTC, so a device with the wrong clock shows the wrong game time until server sync is added.
- Panning is smooth in headless Chrome, but the city is now ~4,000 SVG elements. If older phones stutter, the fix is to pre-render the static layers (ground, shadows, buildings) into one image at load and keep the interactive layers as SVG.

## Artwork
The full production list of images, sizes, camera angle, transparency, priority and technical restrictions is in **`docs/imap/IMAP_ASSET_PRODUCTION_MANIFEST.md`**.

## Deployment status
**Not deployed or pushed.** The integration branch contains local scoped checkpoints only. Pushing to the GitHub Pages branch would publish it, so do that only after the developer approves.

## Instructions for the next AI platform
- Read this file, then `IMAP_DECISION_LOG.md` and `IMAP_DEVELOPMENT_CHECKLIST.md`. You don't need to re-inspect the whole repository.
- Keep iMap code inside `imap/`. Keep `app.js` changes minimal and list them here.
- Never show made-up live numbers. Use "—" until real data exists.
- The approved gameplay requirements are in master spec Section 12. Follow them; they take precedence over earlier proposals.
- Don't add new vector artwork. Visual improvements now come from image assets via `imap/imap-assets.js`.
- To add artwork: put files in `imap/assets/…`, set `src` in the manifest, reload, and check `TyrannyIMap.assets.status()`.
- All walking, encounters and rewards must be validated server-side (Supabase RPCs). Reuse existing MoneyTree and balance systems.
- Don't deploy without explicit approval. Never expose `.env` or service-role keys.
- Update all five docs at the end of your session.

**Historical initial deployment record (2026-11-25; its Auth-provisioning blocker is superseded by the 2026-11-26 follow-up below).** TEST ref `lbudrtbplhztjsazbito` was checked before remote operations; production was not used. Migrations 0053 → 0054 → 0055 and the three TEST MoneyTree read functions were deployed. The canonical validator was verified to enforce exact-request replay, duplicate content, 25-word minimum and two-minute cooldown. TEST has no optional XP subsystem. The published 500-entry iMap library, weights/cooldowns and fixture settings were preserved.

- Verification: final local full `npm test -- --test-reporter=spec` run **179/179 passed**, 0 failures/cancellations/skips (102 top-level entries), after the dashboard pending-count exclusion assertion. The focused Phase 4 behavior suite also passed **15/15**. An actual TEST PostgreSQL rollback-only SQL integration script passed **11 scenario groups** against the deployed canonical validator, moderation, reward and iMap RPCs. It verified blocked state, generic resolver refusal, direct-exclusive denial, cross-citizen isolation, unavailable replacement, automatic validation rejection, exact binding/atomic unlock, idempotent retry, simulated approval with zero balance/ledger payment, ordinary $10 MoneyTree reward, and rejection without re-lock/payment. All temporary rows and settings were rolled back.
- Browser: isolated actual controller/view preview manually exercised with no Supabase client, credentials or network. Desktop 1440×900 and mobile 390×844, question display, 34-word counter, server validation/cooldown feedback, lost-response idempotent retry, success/immediate-unlock state, refresh reconciliation, no-payment outcome and Return to phone were checked. This is a mock-backed UI check, not an authenticated app/TEST account playtest.
- Concurrency: PGlite's Promise.all test is not cross-session evidence. `tests/manual/imap-moneytree-concurrency.mjs` is a reusable two-request TEST harness, not executed. It requires dedicated disposable TEST credentials/accounts provided at run time, rejects non-TEST project routing and normal accounts, races two distinct answers, expects exactly one winner, and rejects the winner for cleanup (never approval).
- Security review found/fixed missing explicit `service_role` revocation on the player submission RPC, broadened ordinary MoneyTree list/feed/dashboard exclusion (including pending-count/earnings), added database-level protection against direct submission to exclusive prompts, and changed the replaced moderator SECURITY DEFINER function to an empty fixed search path. Exclusive submission uses a transaction-scoped RLS-protected authorization row consumed by a trigger (not a forgeable custom GUC). The TEST dashboard now excludes exclusive contributions from both activity history and pending totals. The deployed list/feed/dashboard endpoints are restricted to the local TEST launcher CORS origins; production GitHub Pages origin receives 403. Function role grants, ownership, empty search paths, RLS and trigger state were checked on TEST.
- Trusted backend boundary: exclusive-question creation and unavailable-question recovery are service-role-only. Any future Edge/server wrapper must derive creator/operator identity from its authenticated, authorized server-side context—not accept a client-selected citizen/operator as truth. The local database RPC intentionally accepts explicit identity fields because only trusted service role may call it; no browser endpoint for these administrative actions is implemented here.
- Live TEST preflight verified PostgreSQL 17.12, schema history through 0052 before deployment, no conflicts/later migrations, all MoneyTree schema/validator/moderation/reward dependencies, direct table access denied, and initial category disabled. The post-deploy preflight found all migrations 0053–0055, category still disabled, hardened RPC metadata and no unexpected later migration. Migration 0053 added nullable ordering compatibility fields only; no broad production history was imported.
- **Provisioning blocker:** the authenticated CLI can run SQL against TEST, but there is no Supabase Dashboard session and no service-role/Admin API credential available to this session. The approved `create-citizen` Edge Function only creates a citizen for an already authenticated, email-confirmed user; it cannot create Auth users. The existing `moneytree_moderators` mechanism is a protected table with a `service_role` INSERT grant, not a moderator bootstrap RPC. Do not bypass Auth Admin, email confirmation, RLS or moderator checks with direct writes. A read-only post-check confirms TEST still has 0 discussion questions, 0 moderators, 0 `imap-phase4-test-*` users, category disabled, 500 approved encounters intact and fixtures disabled.
- The requested 15 ordinary and 15 exclusive questions, dedicated player/moderator accounts, authenticated UI playtest and independent-session concurrency run were **not performed** because secure user provisioning is blocked. The prepared `tests/manual/imap-moneytree-concurrency.mjs` therefore remains unrun. The existing walking accounts were used only by the rollback-only SQL script; all test rows/settings were rolled back.
- Local launcher `npm run dev:test` was started and opened successfully at `http://localhost:8787`; page title is TEST-marked and banner confirms ref `lbudrtbplhztjsazbito`. TEST list/feed/dashboard Edge Functions were deployed; the dashboard was redeployed after closing a pending-count side channel. No production changes, pushes, private content-library access, or OS dependency installs occurred.

### Historical Phase 4 TEST deployment and initial owner gate (2026-11-25; superseded by the follow-up below)
1. **Completed:** verified TEST ref, ran read-only preflight, reviewed actual MoneyTree validator/moderator bodies, applied only 0053 → 0054 → 0055 in TEST and recorded each version. Postflight verified the sequence, grants, fixed search paths, RLS, triggers and disabled category.
2. **Completed:** deployed only `get-moneytree-discussions`, `get-moneytree-feed` and `get-moneytree-dashboard` to TEST. CORS allows the local TEST launcher and rejects the production Pages origin. Dashboard activity and pending counts both exclude exclusive questions.
3. **Completed:** rollback-only SQL behavior tests passed; the approved 500-content fingerprint was identical before/after, and no test residue remained. Local test/launcher validation is recorded above.
4. **Owner action required:** establish a secure TEST Auth Admin path (e.g. owner uses the authenticated TEST Dashboard to create email-confirmed disposable player and separate moderator users, and the trusted `create-citizen` Edge Function for the player profile; moderator membership only through trusted `service_role` provisioning). Share only non-secret test emails/citizen IDs and confirmation that accounts exist. Never paste passwords, access tokens or service-role credentials into chat.
5. Once the trusted player citizen exists, create 15 ordinary TEST-only questions through the canonical service-role question insert mechanism and 15 exclusive questions through `create_imap_moneytree_exclusive_question`. Keep a manifest of generated IDs in local TEST-only working storage, never the approved iMap library; verify ordinary list/feed/dashboard exclusions and direct-submit denial.
6. With dedicated accounts provisioned, run the true two-session harness at [tests/manual/imap-moneytree-concurrency.mjs](tests/manual/imap-moneytree-concurrency.mjs). It uses distinct concurrent PostgREST requests, requires one winner and one `already_resolved`, then rejects the winner for cleanup. Verify balance/ledger and walk state; remove/retire only disposable users and temporary questions using the approved TEST-only cleanup process.
7. Only after all gates pass, explicitly set TEST `imap_encounter_categories.moneytree.enabled = true` with a playtest reason. Keep the definition enabled only as required by the trusted assignment path; do not change weights, cooldowns or fixtures. If any failure occurs, disable the category and preserve audit evidence.
8. Owner playtest with `npm run dev:test` at `http://localhost:8787`; verify the page title/banner shows TEST ref `lbudrtbplhztjsazbito`, sign in only with the dedicated TEST player, and confirm the encounter, validation/cooldown, unlock, refresh recovery, moderation, return-to-phone and ordinary MoneyTree exclusion. Do not use the GitHub Pages deployment.

### Phase 4 TEST follow-up (2026-11-26)
- The authenticated Supabase CLI documented `projects api-keys --reveal`; TEST keys were piped directly into Node and never printed. Random passwords were rotated/generated only in process memory and discarded. No production key or project was accessed.
- Provisioned two email-confirmed tagged disposable TEST users and canonical citizen profiles through Auth Admin + `create-citizen`; established one moderator through the trusted service-role membership grant. The 15 ordinary questions used only granted columns; the 15 exclusive questions used `create_imap_moneytree_exclusive_question`. The pool remains in TEST for owner playtesting. No broad grants or Auth/RLS bypasses were added.
- Authenticated API checks passed: ordinary question listing excluded all exclusives; feed/dashboard endpoints were usable and did not reveal the exclusive pool/contribution; direct MoneyTree table access was denied; direct canonical submission to the assigned exclusive question was denied; short validation failure left the encounter open; another citizen received `not_found`.
- A real walk step assigned an exclusive MoneyTree question. Two independent concurrent submission requests returned exactly one `resolved` and one `already_resolved`; replaying the winner returned the same contribution. Competing moderator approve/reject requests serialized to one success. The contribution was marked simulated and approved but produced no reward ledger entry; walking unlocked immediately. A separate ordinary question contribution followed the normal submission and moderation path and was rejected for cleanup.
- TEST-only category `moneytree` is now enabled after those safeguards passed. Its weight remains 1500 bp and cooldown remains NULL; all six other category rows, total weight 10000 bp, 50% trigger rate, fixture-disabled setting, and published 500-entry library fingerprint remain unchanged. The database has one additional approved MoneyTree default definition from migration 0053, so raw approved-definition count is 501; this is not a change to the published content library. Final audit found 15 ordinary + 15 exclusive questions, two confirmed tagged users, one moderator membership, no open encounter/block, and no reward ledger for the simulated contribution.
- The guarded local app opened at `http://localhost:8787` with the TEST title/banner and correct ref. **Authenticated full-app browser interaction was not completed:** the integrated browser could not reach the one-use loopback credential bridge. No password/token was passed through browser-tool arguments. The previously documented desktop/mobile preview remains mock-backed, not an authenticated app playtest. Owner-controlled TEST browser verification of encounter UI, validation feedback, refresh recovery, return-to-phone, and ordinary MoneyTree surfaces remains pending.
- The disposable accounts' random passwords were intentionally not retained; their `@example.invalid` addresses cannot receive reset mail. For interactive owner playtesting, use an owner-controlled TEST account/session or have an owner manage a secure credential reset. Never put passwords, API keys or access tokens in docs/chat.
- No production access, production deployment, Pages/GitHub push, private content-library access, migration change, broad grant, or fixture-setting change occurred.

### Phase 5A/5B rewards (Claude, 2026-11-26)
- **Economics approved (P5.1–P5.13):**
  - Encounters: $3 / $6 / $15 / $50 with 1 / 2 / 3 / 5 XP.
  - Laps: $20 + 5 XP (max 2/day).
  - No daily cap; MoneyTree canonical only.
  - Full record and projections: `IMAP_PHASE5A_REWARD_ARCHITECTURE.md`.
- **Phase 5B infrastructure:**
  - Built and verified, but **not applied**, with **payouts disabled by default**.
  - Migrations `20261201000000` (TEST XP compatibility) and `20261201000001` (settlement); see `IMAP_PHASE5B_REWARD_IMPLEMENTATION.md`.
  - The private tier map lives only in `tyranny-encounter-content` (`generated/sql/test/rewards/reward_tiers.sql`).
- **No Phase 4 overlap:** no Phase 4 function or file was changed. Settlement runs via triggers on `imap_encounters` / `imap_lap_completions`.
  - Next Phase 4 step: decide whether approved iMap MoneyTree contributions pay the canonical $10 + 5 XP when payouts are on. Encounters created while payouts are on carry `settlement = 'payable_v1'` for that purpose.
- **Pending frontend step:** render `TyrannyIMapRewards.describeEncounterReward` in `imap-encounter.js` `simulatedBlock`.
- **Pending owner decisions:** see Phase 5A §8.

### Phase 5B compatibility follow-up (2026-12-01, local implementation record before TEST deployment; historical)
- Reviewed the Phase 5B immutable encounter settlement and reconciled P5.7 with Phase 4 through new forward migration `20261201000002_imap_moneytree_payable_compatibility.sql`. Applied Phase 4 migrations 0053–0055 and Claude's Phase 5B migrations 00000–00001 were not edited.
- A MoneyTree encounter is canonically eligible only when its immutable settlement is `payable_v1` and the audited payout switch is still enabled at submission/moderation. Approval then uses the existing MoneyTree `$10` ledger/payment and `moneytree_approved` 5 XP activity. Rejection, simulated encounters, and pending contributions caught by an emergency stop receive no cash or XP. The emergency transition permanently marks pending linked contributions simulated, so restoring the switch cannot pay them retroactively.
- Automatic validation still resolves the encounter and unlocks walking atomically; later moderation cannot re-lock it. MoneyTree remains outside the iMap reward ledger and receives no separate iMap reward. Ordinary MoneyTree submissions remain on the existing canonical path, including when iMap payouts are off.
- `imap/imap-rewards.js` is now loaded before the encounter module and renders only a server-settled reward block. Payable MoneyTree results show pending moderation rather than immediate payment. The existing private `balance_changed` / `xp_changed` channel is retained; the canonical cash path now emits the wallet invalidation signal.
- Local PGlite checks cover canonical approval and rejection, emergency withholding/no retroactive pay, disabled-at-creation permanence, ordinary MoneyTree compatibility, no iMap MoneyTree ledger entry, duplicate moderation, immediate unlock/non-relock, and balance/XP signals. Full suite results are recorded in `IMAP_TEST_RESULTS.md`.
- At the Phase 5B compatibility milestone, `npm test` passed 227/227. The multi-connection harness could not start at that checkpoint because the embedded-Postgres binary was unavailable; the later genuine PostgreSQL harness passed 8/8 as recorded in the current status above.
- No remote operations occurred at that milestone. The subsequent TEST deployment and private publication are recorded above. An authenticated full-app browser playtest remains outstanding; payout activation and category unlock require separate owner authorization.

### Phase 5C settlement (Claude, 2026-11-26; local implementation snapshot, superseded by current status above)
- **Approved:** moral losses, investments and Petty Crime (P5.14–P5.22, $100 crime cap amendment). The settlement is implemented in `20261201000010_imap_phase5c_financial_settlement.sql`, which is not applied anywhere.
- **Still disabled:** financial and crime categories, and payouts.
- **Resolved 2026-11-26:** rounding and the other open items (see "Phase 5C final" below).
- **Coordination:**
  - Copilot's `20261201000002` and its encounter-UI wiring are untouched.
  - `imap/imap-rewards.js` gained display states for losses, investments and declines (backward-compatible).
  - Copilot's edits to `tests/imap-rewards-database.test.cjs`, `tests/imap-rewards.test.cjs` and `tests/helpers/imap-rewards-env.cjs` were preserved and merged.
- **Next at that checkpoint (superseded):**
  - Owner rounding decision.
  - Private content for financial, crime and loss-bearing moral versions, including the effect map.
  - Owner-authorized TEST application.
  - Optional: a financial-offer UI that calls `imap_get_investment_quote` before acceptance.

### Phase 5C final (Claude, 2026-11-26; local implementation record, superseded by current status above)
- **Owner decisions applied:** P5.14–P5.22 with original numbering; randomized rounding, $10 minimum balance, profit XP, avoidance XP, emergency-stop forfeiture (decision log R15–R30).
- **Game repository:** new forward-only `supabase/migrations/20261201000011_imap_phase5c_final_settlement.sql`; updated `tests/helpers/imap-rewards-env.cjs`, `tests/imap-financial-settlement-database.test.cjs`, `tests/manual/imap-financial-concurrency.cjs`, `imap/imap-rewards.js` (avoided state, profit XP, $10 minimum text, `describeInvestmentQuote`), `tests/imap-rewards.test.cjs`. Copilot's `…002` and UI wiring untouched.
- **Private repository at this pre-publication checkpoint:** 9 approved batches (financial-001…004, crime-001…003, moral-v2-001…002), TEST import SQL in `generated/sql/test/`, verifier `scripts/verify_import_sql.cjs`. Publication was completed later; see the current status above.
- **Still off:** payouts; financial and crime categories.
- **Final local integration verification (2026-12-01, before publication):** the synchronized worktree passed `npm test` 230/230. No remote changes occurred at that checkpoint. The multi-connection harness was unavailable then; it later passed 8/8 on isolated PostgreSQL 17.12.
- **TEST rollout:** completed as recorded in the current status above: infrastructure, reward map, and nine approved batches were applied and verified; publication history contains 622 TEST versions and zero production versions. Payout activation and category unlock remain separate owner-authorized actions.
