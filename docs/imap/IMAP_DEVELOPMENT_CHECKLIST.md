# iMap Development Checklist

Legend: `[x]` done · `[ ]` not started · `[~]` partly done / needs review

The phase split below is a proposal from the first session. The developer can re-order or merge phases.

## Codex development takeover — current

- [x] Inspect `fe93d82`, preserve tracked/untracked work and completed decisions.
- [x] Separate artwork checkpoint `539f464`: all 20 ordinary variants (including Office/Glass), all 30 overlays, all 4 NPC sheets, approved byte/dimension verification and actual TEST app loading.
- [x] Correct shelter occlusion, decorative bottom clipping, source framing, mobile labels, night-square visibility and overlay compositing without changing walking/gameplay geometry.
- [x] Present billboard alternatives; implement owner-selected **B**, mounted Tower/Store screens with independent host taps and live content geometry.
- [x] Complete stable-key HTTPS allowlist, room-report moderation and client race protection; preserve owner rules/inspection, settlement integrity and economic settings.
- [x] Coalesce counts, bound presence batches, retain queued movement updates; stop closed-map clock/billboard work; observe existing wallet/XP without extra polls.
- [x] Final full regression 408/408, focused artwork 35/35, actual browser and 23 JavaScript syntax checks.
- [x] Prepare TEST-only website and 17-migration offline package, explicit environment guards and authenticated acceptance matrix.
- [ ] Apply reviewed migrations to TEST after rollout authorization; verify real private sockets/RLS/cron and compare protected fingerprints/Advisors.
- [ ] Authenticated A/B/MOD acceptance, real iPhone/Android checks and approved 1,000-session capacity test.
- [ ] Production access/release: requires separate explicit authorization.

Older phase entries below are historical. Current evidence and exact regression results are in `IMAP_TAKEOVER_STATUS.md` and `IMAP_TEST_RESULTS.md`.

## Phase 6–11 integration continuation (local; 2026-12-02)
- [x] Server-backed world clock, presence and social encounters; building occupancy/chat; internal catalog-backed billboard destinations.
- [x] D22 owner-only, read-only citizen inspection with a 1–90 UTC-day range and reasoned audit.
- [x] D19 versioned owner proposal/apply for encounter, economy and walking settings; open encounters keep settlement snapshots, and walking changes activate the following UTC day.
- [x] Register approved Batch 2B props and textures only. Billboard concepts and ordinary-building art remain unregistered.
- [ ] D16 external HTTPS destinations: implement owner-managed stable allowlist keys. Do not accept arbitrary URLs.
- [ ] Relocate billboards only after separate owner approval. Current concept art does not fit the community billboard's existing block/screen geometry; current vector fallback and geometry remain unchanged.
- [x] Full local regression: 388/388 Node tests pass with configured existing dependencies.
- [ ] Owner-controlled gameplay acceptance, consolidated artwork review and capacity verification. No manual acceptance, remote migration, deployment or capacity result is claimed.

## Phase 0 — Project continuity
- [x] Create `docs/imap/` with master spec, checklist, handoff, decision log, test results.
- [x] Missing approved requirements recorded in master spec Section 12 (supplied by developer 2026-11-24).

## Phase 1 — Visual foundation (frontend only, no database)
- [x] iMap opens full-screen from a new **iMap** icon on the phone home screen.
- [x] Procedural SVG city: straight blocks, streets, sidewalks, crosswalks, lane markings, trees, streetlights, parked cars, filler buildings, expansion space around the edges.
- [x] Oblique "elevated top-down" buildings with visible facades (no rotated buildings).
- [x] 12 required locations placed (Fakebook, Lucky 7, Town Hall, Store, Local News, MoneyTree, Nightclub, Community Park, Stock Exchange, Apartment Building, Presidential Billboard, Community Billboard).
- [x] 40 identical squares on one closed loop.
- [x] Separate layers: ground → buildings → path → lighting → glow → billboards → labels → avatars → hotspots, all inside one transformed stage so they stay in sync.
- [x] Pinch-to-zoom, drag to pan (touch and mouse), mouse-wheel / trackpad zoom, +/− and re-center buttons.
- [x] Compact HUD: profile, level/XP, balance (real data), time, crime rate, laps, steps, online count (show "—" until a real source exists), info button.
- [x] Take a Step (preview only, not saved, no rewards), People in the Neighborhood (placeholder), Return to Phone.
- [x] Building panel: name, purpose, occupants ("—"), linked app, "Open app" button for functional buildings.
- [x] Stock Exchange shows a Coming Soon screen.
- [x] Day / dusk / night lighting from the device clock, with a preview switch in the info panel.
- [x] Geometry unit tests.
- [x] Developer review of Phase 1 → requested Phase 1B (visual refinement).

## Phase 1B — Visual refinement and spec reconciliation (frontend only)
- [x] Accelerated game clock: 1 game day = 4 real hours, derived from UTC so all devices agree; `setServerTimeOffset()` hook for later server sync.
- [x] Daylight 6 AM–6 PM with smooth sunrise/sunset fades and a warm horizon tint; HUD shows "Game time".
- [x] Map avatar is the same generic figure for every citizen (gold ring marks "you"); profile photo only in the HUD.
- [x] Buildings: taller oblique facades, perspective side walls away from the centre, cast shadows, cornices, floor bands, pilasters, framed windows with sills, doors, lobbies, storefronts with awnings, brownstone stoops.
- [x] Five ordinary building styles (brownstone, office, glass tower, shop-house, modern) plus parking lots and pocket parks.
- [x] Rooftops: gravel, parapets, HVAC units, water tanks, stair bulkheads, skylights, solar panels, roof gardens.
- [x] Distinct landmarks: domed Town Hall with portico, glass Fakebook tower, Lucky 7 marquee and neon, Local News ticker, dishes and mast, Store awning and signage, MoneyTree roof garden, Nightclub neon and searchlights, classical Stock Exchange, brick balcony Apartments, billboards on legs with catwalks and spotlights.
- [x] Streets: textured asphalt, double-yellow ring road, lane dashes per block, crosswalks, stop lines, manholes, curbs, tiled sidewalks, tree pits, parked cars with lights, a few slowly moving cars.
- [x] Walking path separated from roads by curbs, edging, brick paving and gold edge lines; squares are raised tiles with shadow and bevel (all identical apart from numbers).
- [x] Landscaping: three tree types with shadows, lawn stripes, hedges, flower beds, benches, fountain.
- [x] Night: lit windows, shopfronts, neon, marquee bulbs, headlights and lamp light pools drawn above the night shading so they glow.
- [x] Clock tests added (14 iMap tests total).
- [ ] Developer tests on a real phone (iOS Safari and Android Chrome) and desktop browser.
- [x] Developer review → **stop vector art work; move to image-based 2.5D artwork** (Phase 1C).

## Phase 1C — Asset integration architecture (frontend only)
- [x] Every building is its own replaceable slot: artwork image, position, size, rendering order, independent hotspot, dynamic label, optional night-lights overlay, vector fallback.
- [x] 12 landmark slots + 67 ordinary-building slots (5 styles); sprite picked by best-fitting shape, never stretched, bottom-aligned to the street.
- [x] Reusable props (trees, cars, streetlight, bench, rooftop items) and tileable ground textures (asphalt, sidewalk, pavers, plaza, lawn) are replaceable from the manifest; optional single base-terrain image.
- [x] Billboard screens are independent content groups that refit into the artwork's screen rectangle.
- [x] Walking squares, avatars, labels, hotspots, HUD and navigation untouched by artwork.
- [x] `imap/imap-assets.js` manifest + `imap/assets/` folder + `docs/imap/IMAP_ASSET_MANIFEST.md` art spec. Approved landmark, prop and texture art is registered incrementally; unavailable/withheld assets retain vector fallbacks.
- [x] Debug tools: `?imapAssets=off`, `TyrannyIMap.assets.status() / slots() / validate()`, `TyrannyIMap.setLabel()`.
- [x] Tests: 10 manifest tests (24 iMap tests total); browser test with placeholder images and a deliberately missing file.
- [ ] Commission / create artwork per the asset manifest, then add it piece by piece.
- [ ] Developer tests on a real phone (iOS Safari and Android Chrome).

## Phase 2A — Walking engine architecture (proposal stage)
Full design: `docs/imap/IMAP_PHASE2A_WALKING_ARCHITECTURE.md`.
- [x] Reviewed iMap code and existing Supabase patterns (auth mapping, definer RPCs, RLS, idempotency, lock order, realtime channel, PGlite tests).
- [x] Proposed data model: `imap_walk_settings`, `imap_walk_state`, `imap_walk_steps`, `imap_lap_completions`, `imap_walk_blocks`.
- [x] Proposed RPCs: `imap_get_walk_state()`, `imap_take_step(request_id, expected_version)` with results moved / replayed / stale / blocked / daily_limit / disabled.
- [x] Encounter hook (walk blocks + `imap_after_step`) and lap-reward hook (lap completions), with no rewards and no encounters.
- [x] Draft migration `docs/imap/proposals/20261130000047_imap_walking_engine.sql` + draft test (15 checks, all pass on PGlite).
- [x] **Developer approved the architecture** (2026-11-24) with added safeguards (decisions #40–#47).

## Phase 2B — Walking backend implementation
- [x] Reviewed the draft against the approval safeguards. Fixed: delayed requests across midnight (required expected walk day), and lap records made independent of step cleanup.
- [x] Forward-only migration `supabase/migrations/20261130000047_imap_walking_engine.sql` (no earlier migration changed).
- [x] Owner activity feed: lap completions only (`capture_world_activity`, area "iMap"); `activity-center.js` label.
- [x] `tests/imap-walking-database.test.cjs`: 18 checks (PGlite), all pass.
- [x] `tests/manual/imap-walking-concurrency.cjs`: 7 checks on real PostgreSQL 17.12 with simultaneous connections, all pass (3 runs).
- [x] `supabase/tests/imap_walking_test.sql`: TEST-project check script (rolls back); verified on local PostgreSQL 17.12.
- [x] Security review (RLS, grants, SECURITY DEFINER, search paths, identity from `auth.uid()`). See test results.
- [x] Full regression suite (`node --test tests/*.test.cjs`, PGlite 0.6.0 as locked): **83/83 pass** (50 pre-existing + 33 iMap). Run in Claude's Linux workspace on a mirror of the repo. Re-running on the developer's Mac is still recommended.
- [x] TEST repository located: `/Users/jamman/Downloads/coding projects/tyranny rise to power - TEST`.
- [x] TEST project verified distinct from production: `lbudrtbplhztjsazbito` (different organization); production `msbaewlbbipflcmvjkjf`.
- [x] Migration prerequisites compared. TEST repo lacks `…0043` (activity journal) and `…0038` (`pg_cron`). Its `…0003`–`…0009` conflict with production (different content / reused version numbers). The migration fails safely (no leftovers) on a TEST-shaped database.
- [x] Activity-feed integration re-verified: same trigger function and name as the existing 38 audit triggers; `supabase/tests/world_activity_test.sql` (needs ≥ 38) stays compatible; owner deletion cascades cleanly.
- [x] Cleanup is real: the migration creates the pg_cron job `imap-walk-steps-cleanup` (daily 03:23 UTC); its command was executed in tests. Requires `pg_cron` (production has it since `…0038`).
- [x] Security re-verified in the full run (RLS, grants, SECURITY DEFINER, `search_path=""`, identity from `auth.uid()`).
- [x] Read-only preflight script `supabase/tests/imap_walking_preflight.sql`, verified locally on three database shapes.
- [ ] Developer runs the preflight on TEST and shares the result (shows TEST's real applied migrations).
- [x] Developer chose option 1. Lap feed trigger moved to `20261130000048_imap_lap_activity.sql`; `…0047` has no journal dependency (prerequisites: citizens, `auth.uid`, `realtime.send`, `pg_cron`).
- [x] `…0047` confirmed never applied before editing: created locally in Session 5, not in the TEST repo, no push was ever run. Preflight row 5 confirms on TEST.
- [x] Tests split: `tests/imap-walking-database.test.cjs` runs 0047 with **no** journal; new `tests/imap-lap-activity.test.cjs` covers 0048. Full suite 88/88; concurrency (engine only) 7/7.
- [x] Preflight rewritten for the split (history, version conflicts, dependencies, pg_cron, existing objects); verified locally.
- [x] TEST preflight: READY (developer, 2026-11-25). pg_cron 1.6.4 enabled on TEST; `…0047` executed manually in the TEST SQL editor.
- [x] Remote inspection via Supabase MCP (TEST `lbudrtbplhztjsazbito` only): 5 tables, 6 functions, grants, RLS, search paths and the active cleanup job all as designed. No triggers. The installed functions and constraints are byte-identical to repo `…0047`.
- [x] The 42883 error was traced in the TEST logs to running the **contents of `…0048`** (06:33 UTC). It rolled back with no effect. The walking test script never referenced the journal; no correction needed.
- [x] Remote walking test (`imap_walking_test.sql` logic, forced rollback) **passed on TEST**. Verified afterwards: 0 rows left, walking enabled, no stray realtime messages.
- [x] Migration history reconciled for `…0047` only (equivalent of `supabase migration repair --status applied 20261130000047`). File added to the TEST repo so CLI history stays in sync.
- [x] **Phase 2B complete.**
- [ ] `…0048` stays **pending** on TEST until the activity journal (`…0043`) exists there. Production gets `…0047` + `…0048` together, only with approval.
- [ ] Production migration **only with explicit approval** (not during Phase 2B).
- [ ] Lap completion reward — **do not implement until amounts are approved** (hook ready: `imap_lap_completions`).

## Phase 2C — Walking frontend integration — COMPLETE on TEST (2026-11-25)
- [x] Realtime: new `…0049_imap_walk_realtime.sql` (own-topic receive policy + broadcast trigger). Does not use or widen the `…0041` balance policy. Applied to TEST and recorded in its history.
- [x] `imap/imap-walk.js` controller: load on open, one step at a time, same request id on retry (sessionStorage, survives refresh), stale → refresh, realtime/focus/online/reset resync, daily-limit countdown, block/disabled/unavailable states.
- [x] `imap/imap.js` wired to the controller; avatar moves only after confirmation; HUD laps/steps; Take a Step disabled while pending.
- [x] Preview walking only when signed out; it never calls the walking RPCs. Signed in but unreachable → "Walking unavailable", never preview.
- [x] Non-retryable database errors stop retrying and show unavailable; connection-type errors keep retrying with the same id.
- [x] `npm test` 101/101; headless UI check; authenticated browser test against TEST (see test results).
- [x] `live-balance.js` change not needed: iMap listens on its own `imap-walk:<uid>` channel.
- [ ] Developer: manual check in the real game page on desktop and a phone, signed in to TEST.
- [ ] Production: `…0047` + `…0048` + `…0049` together, only with explicit approval.

## Phase 2D — Final walking verification (2026-11-25)
- [x] Local TEST launcher `tools/dev-test-server.cjs` (`npm run dev:test`, `npm run dev:test:lan`). Uses the TEST repo's config at request time and refuses anything else. Production `supabase-config.js` untouched.
- [x] `…0049` reviewed against production's realtime policies (repo migrations only; production not accessed).
- [x] Cross-citizen request ids verified on TEST.
- [x] Fix: avatar hidden until the signed-in citizen's state loads (no flash of the previous citizen's square).
- [x] `npm test` 103/103.
- [x] **Developer:** all 12 in-game checks passed on the Mac and a physical phone (2026-11-25). **Phase 2D complete.**

## Phase 2E — Context-aware building navigation (2026-11-25)
- [x] Track app origin (iMap building vs phone): `imap/imap-return.js`, wired in `openApp()` / `returnHome()` / sign-out.
- [x] Shared Return to iMap button, only for building visits; Home unchanged.
- [x] Return restores camera, zoom and the server-confirmed position; no step, no reset, no events.
- [x] Context cleared on Home, re-entering iMap, sign-out and account switch.
- [x] All 6 functional buildings; mobile and desktop layout checked.
- [x] Tests: 7 unit tests; end-to-end in the real game page (headless, simulated backend). `npm test` 110/110.
- [x] Developer: manual check on desktop and mobile passed (2026-11-25). **Phase 2E complete.**

## Phase 3A — Encounter engine architecture (2026-11-25)
- [x] Approved probability (50%), distribution and mandatory/category rules recorded (spec §9, decisions #71–#73).
- [x] `docs/imap/IMAP_PHASE3A_ENCOUNTER_ARCHITECTURE.md`: schema, RPCs, lifecycle, selection/resolution, security, concurrency, realtime, failures, cooldowns, TEST compatibility, sequence, test plan.
- [x] Dependencies checked (repo + TEST, read-only): Phase 3B needs nothing TEST lacks. Next migration number is `…0051` (TEST already has `…0050`).
- [x] **Owner approved D1–D13** (2026-11-25).

## Phase 3B — Encounter engine backend (2026-11-25, local only)
- [x] Decisions D1–D13 recorded (architecture §17, decision log #79–#92).
- [x] Migration `20261130000051_imap_encounter_engine.sql`: categories, definitions, immutable versions and choices, server-only answer keys and outcomes, per-citizen encounters, quiet-step log, admin audit, cooldowns, retention job, FK from walk blocks.
- [x] Walking integration: one roll per accepted step inside the step transaction; quiet steps logged; retries return the original assignment (no reroll).
- [x] RPCs `imap_get_encounter`, `imap_resolve_encounter` (browser); `imap_admin_cancel_encounter` (service role only).
- [x] Development fixtures `supabase/fixtures/imap_encounter_dev_fixtures.sql` (TEST only; outside migrations).
- [x] Tests: 25 database checks (PGlite) + 8 real-PostgreSQL concurrency checks; full suite 135/135; walking concurrency 7/7.
- [x] TEST read-only compatibility check: `…0051` free; `…0047` functions on TEST identical to the repo; pgcrypto and pg_cron available.
- [x] **Owner approved the TEST procedure** (2026-11-25).
- [x] Files restored to the project, checksums identical to the archive; suite 135/135 and concurrency 8/8 + 7/7 run on the project's own files.
- [x] `…0051` applied to TEST, fingerprint-verified, history recorded, advisor reviewed, TEST repo copy verified.
- [x] Rollback-protected remote functional test **passed** on TEST; no residue; roll function, walking progress, balances and history unchanged. **Phase 3B complete on TEST.**
- [ ] Load development fixtures on TEST (separate approval).
- [ ] Phase 10: replace the temporary CHECK locks with secure owner-adjustable settings.
- [ ] Phase 3C (encounter UI): only after the above.

## Phase 3C — Encounter interface (2026-11-25)
- [x] Fixtures loaded on TEST (6 published + 1 draft; fixtures enabled; approved weights, trigger rate and cooldowns unchanged; only trivia, moral and rare selectable).
- [x] `imap/imap-encounter.js` (controller + view + artwork), `imap/imap-encounter.css`, `imap/imap-encounter-assets.js`; wiring in `imap.js` and `index.html`.
- [x] Automatic presentation, mandatory block, Return to phone/reopen/refresh restore, idempotent confirm with a persisted request id, retry, cross-device outcome, account isolation, outcome screen with TEST-simulation labels.
- [x] Tests: 16 controller tests, proposal test, 58 headless UI checks (phone + desktop), navigation regression (12 buildings × viewports); full suite 152/152; encounter concurrency 8/8.
- [x] **Owner approved 0052** for TEST; applied, verified and recorded; rollback-protected remote test passed; TEST repo copy verified.
- [x] **Owner:** all 15 manual TEST checks passed (2026-11-25), including a physical phone, desktop, cross-tab, account isolation, offline recovery and resolution. Read-only closure verification on TEST passed. **Phase 3C complete.**
- [ ] Deferred: `art_key` for encounter-specific artwork (after the content library and art requirements are final).

## Phase 3D — Encounter content
### 3D.1 Content architecture and standards (2026-11-25)
- [x] `docs/imap/IMAP_PHASE3D_CONTENT_PLAN.md`: allocation, standards, category guidelines, authoring and review formats, availability maths, workflow, QA, import strategy, deferred dependencies.
- [x] **Owner:** P1–P10 approved (2026-11-25): playable library 500 (trivia 340, moral 115, rare 45); deferred 180; eventual 680; tiers; private repository; 30/40/30 difficulty.
### 3D.2 Secure content infrastructure and trivia batch 001 (2026-11-25)
- [x] Plan and supporting docs updated with P1–P10 and the 680 roadmap.
- [x] Security audit of the public deployment (plan §11). No secrets or real content exposed.
- [x] Private content workspace `tyranny-encounter-content`: schema, authoring guide, validator, review generator, approvals bound to content hashes, deterministic import-SQL generator, publication history, inventory. Tool tests 10/10 on synthetic content.
- [x] Private repository placed at `coding projects/tyranny-encounter-content` and pushed to `vslscreations/tyranny-encounter-content` (Copilot; local equals remote verified; anonymous read refused).
- [x] Owner decision: add `Claude outputs/` to `.gitignore` before the next push.
- [x] Private repository `vslscreations/tyranny-encounter-content` created, connected, and pushed with the working tree clean.
- [x] Batch 001 review stays draft-only and ready for owner review at `reviews/trivia-001.review.md` in the private repo.
- [x] Trivia batch 001: 25 drafted and source-checked (easy 8, medium 10, hard 7); validation clean; private review document generated.
- [x] Delegated editorial review: ChatGPT approves the 11 unchanged encounters; the owner will validate via in-game playtesting instead of individual manual reviews.
- [x] All 25 approved by delegated review (11 unchanged, 11 reworded, 3 replacements) with approvals bound to final hashes; imported to TEST by Copilot.
- [x] **Independent audit (Claude, Session 21):** exact content match on TEST, rules, server-only answers, functions, probabilities and cooldowns unchanged, no unexpected data changes, rollback-only gameplay test passed, no public exposure.
- [x] Private publication history recorded; 4 source records corrected.
- [ ] **Owner:** commit and push the private repository audit changes.
- [x] Fixture selection turned off on TEST (`allow_fixture_content = false`); fixtures and history preserved; trivia pool 25, moral and rare quiet (decision #118).
- [ ] **Owner:** playtest the 25 trivia encounters in the local TEST build.

### 3D.3 Full content library (2026-11-25)
- [x] Library written and validated in the private repository: trivia 340 (102 easy / 136 medium / 102 hard), moral 115, rare 45. Every trivia answer is source-checked; moral balance is 50% (the self-interested choice pays most in about half); no blocking duplicates; private tool tests 10/10.
- [x] Approved by Claude under the owner's delegated autonomous workflow (approvals bound to content hashes). Neither the owner nor ChatGPT reviewed the new encounters individually.
- [x] Published to TEST (Claude): 500 live and matching the approved files exactly; fixtures excluded; settings unchanged; private publication history recorded.
- [x] Rollback-only gameplay tests passed for trivia (correct and incorrect), moral and rare; nothing persisted (test results 2026-11-25, Session 22).
- [ ] **Owner:** push the private repository (`vslscreations/tyranny-encounter-content`).
- [ ] **Owner:** playtest the full library in the local TEST build.

## Phase 3 — later steps
- [ ] Use the Phase 2A hooks: replace `imap_after_step()` to roll encounters; create an `imap_walk_blocks` row for each triggered encounter; resolve it when answered.
- [ ] Data-driven encounter tables (id, title, description, category, weight, choices, correct answer, outcomes, money, XP, cooldown, time-of-day, enabled, eligibility).
- [ ] ~50% trigger rate, category weights configurable.
- [ ] Encounter persisted with original choices at step time (no reroll on refresh).
- [ ] Mandatory resolution flow in UI.
- [ ] Starter encounter library (trivia, moral, financial, social, political).

## Phase 4 — MoneyTree encounters (deployed to TEST; owner-playtest gates pending)
- [x] Forward-only migrations 0053–0055: keep category/definition disabled; atomic server submission using the canonical MoneyTree validator; exact encounter association; immediate unlock; idempotent retry; simulated balance, ledger-payment and optional activity-XP suppression; exclusive question creation, browsing/direct-submit isolation, replacement and cancellation.
- [x] PGlite behavioral coverage: all eight owner-required cases, normal MoneyTree approval/payment/XP regression, simulated reward suppression, disabled-by-default assertion, grants/ownership/search paths/RLS, generic resolver bypass, exclusive listing/feed/dashboard and direct-submit restrictions.
- [x] Controller checks for word minimum, same-request retry and validation/cooldown rejection with preserved draft.
- [x] Local browser mock preview: real controller and view, no Supabase client/network; desktop 1440×900 and mobile 390×844; no horizontal overflow; question, input, server validation error, lost-response replay, success/unlock, refresh reconciliation and phone-return affordance.
- [x] Reusable independent-session TEST race harness prepared at `tests/manual/imap-moneytree-concurrency.mjs`; NOT RUN. Uses two independent PostgREST RPC requests, dedicated disposable account checks, distinct answers, expects one winner and one already-resolved result, rejects winner for cleanup, never approves/pays.
- [x] Local Phase 4 focused test set after security/filter fixes: updated behavior suite 15/15 passed.
- [x] Final local full suite after all latest changes: 179/179 passed; 0 failed/cancelled/skipped.
- [x] TEST read-only preflight (before and after deploy): project ref explicitly `lbudrtbplhztjsazbito`; actual history confirmed through 0052 before deployment; all core schema/RPC/signature checks passed; category disabled. Postflight shows complete sequence 0053–0055, no later versions, disabled category, security metadata OK, optional XP subsystem absent. The validation logic was manually inspected because the preflight marks source-text screening as REVIEW.
- [x] Applied exactly 0053 → 0054 → 0055 to TEST and recorded each version. No broad migrations or data imports. Approved 340/115/45 encounter inventory fingerprint and fixture settings were verified unchanged.
- [x] TEST database rollback-only integration: 11 scenario groups passed against actual deployed PostgreSQL RPCs; all transaction data/settings rolled back. Includes cross-citizen isolation, direct exclusive denial, exact association, generic bypass refusal, invalid blocked state, replacement, idempotency, unlock, simulated moderation with no balance/ledger and ordinary $10 reward.
- [x] Deployed only `get-moneytree-discussions`, `get-moneytree-feed` and `get-moneytree-dashboard` to TEST. Dashboard pending counts and activity both exclude exclusive questions. CORS preflight allows local TEST launcher and rejects production Pages origin; unauthenticated GET returns 401.
- [x] Local TEST build launched at `http://localhost:8787`; page title/banner confirm TEST project ref.
- [x] Provision dedicated email-confirmed TEST Auth player and moderator through the authorized CLI-revealed TEST key path; rotate random passwords only in process memory; create citizen profiles through `create-citizen` and moderator membership through the service-role grant. No credentials were printed or persisted.
- [x] Create and verify 15 ordinary plus 15 iMap-exclusive TEST questions using only granted ordinary columns and the exclusive-question RPC. Ordinary list/feed/dashboard and direct-exclusive protections passed.
- [x] Run independent authenticated TEST RPC requests against a real assigned encounter: exactly one concurrent submission won, one returned `already_resolved`, same-request retry replayed the same contribution, and competing moderator decisions serialized to one success. The simulated approval created no reward ledger entry and the player unlocked walking.
- [x] Enable only the MoneyTree category in TEST after the server-side safeguards passed. Its 1500-bp weight and null cooldown, all other category weights/cooldowns, encounter trigger settings, 500 approved library entries, and fixture-disabled setting remain unchanged. The temporary 15+15 question pool is retained.
- [ ] Authenticated full-app browser playtest (validation UI, refresh recovery, phone return) remains unverified: the integrated browser cannot reach the local one-use credential bridge. Do not send passwords or tokens through chat/browser-tool arguments; owner can playtest using an owner-controlled TEST account/session.
- [ ] Before wiring any service-role Edge/server wrapper for exclusive-question creation or recovery, bind creator/operator attribution to authenticated authorized server context; never trust a client-supplied citizen/operator ID.
- [x] No production database operation, GitHub push, production deploy, private content-repository access or OS dependency installation occurred.

## Phase 5 — Rewards (Claude, 2026-11-26)
### 5A Economics
- [x] Reward architecture and model comparison; owner approved P5.1–P5.13 (`IMAP_PHASE5A_REWARD_ARCHITECTURE.md`).
- [x] Projections recalculated with approved amounts (expected, perfect-play, theoretical ceilings).
- [x] Owner decisions for moral loss limits, investment distribution, crime loss distribution, rounding, XP, and withheld outcomes are resolved in Phase 5C. Payout activation remains a separate authorization.
### 5B Infrastructure (applied to TEST; content published, payouts off)
- [x] TEST XP compatibility migration `20261201000000` (no-op where leveling exists).
- [x] Settlement migration `20261201000001`: locked tiers/XP rules, immutable settlement, atomic encounter and lap settlement, insert-only ledger, scoped balance flag, summary RPC, audited emergency switch; payouts **off** by default.
- [x] Forward-only `20261201000002_imap_moneytree_payable_compatibility.sql`: payable iMap MoneyTree submissions use only canonical moderated $10 + 5 XP; simulated, rejected, and emergency-stopped contributions stay unpaid; ordinary MoneyTree remains independent of the iMap switch.
- [x] Private tier map for the 500 approved encounters (814 rows) generated in the private repository.
- [x] PGlite regressions cover canonical approval/rejection, emergency stop and no retroactive pay, immediate unlock/non-relock, no iMap MoneyTree ledger, ordinary MoneyTree behavior, and both balance/XP signals.
- [x] `imap/imap-rewards.js` loaded before `imap/imap-encounter.js`; real encounter rewards render from server outcomes, while MoneyTree shows pending moderation without claiming immediate payment.
- [x] Local targeted Phase 4/5B regressions passed. Full suite result recorded in `IMAP_TEST_RESULTS.md`.
- [x] Owner-authorized migrations `20261201000000`–`20261201000002` applied and verified on TEST; payouts remain disabled.
- [x] The approved 814-row private reward map was applied before moral-v2 publication and verified with zero orphan mappings.
- [ ] Payout activation and financial/crime category enablement remain separately authorized; a forward migration is required before either category can be enabled.
- [ ] Production: not started.

### 5C Moral penalties, investments and Petty Crime (migrations and content published to TEST)
- [x] P5.14–P5.22 recorded with the owner's original numbering restored (decision log R15–R30, master spec, reward architecture §6, §8, §10–§15).
- [x] Migration `20261201000010` (forward-only; numbering coordinated). Adds:
  - locked rules;
  - the choice-effect map (insert-only, category-bound);
  - investment obligations (one open per citizen);
  - debit/detail ledger columns;
  - atomic class-driven settlement;
  - an investment quote RPC;
  - a summary with losses and net.
  It enables no category and changes no weight or content.
- [x] Per-stake expected return for $1–$100 under four rounding options; crime and moral losses at $0–$100,000; net projections by balance.
- [x] Tests:
  - PGlite: 18/18.
  - Display helper (`imap-rewards.test.cjs`, including Copilot's UI-wiring test): 8/8.
  - Real-PostgreSQL concurrency: 6/6, twice, including a CSPRNG chi-square.
  - Combined regression across all 23 test files: **227/227**.
- [x] Owner decisions (2026-11-26): randomized whole-dollar rounding, $10 minimum balance, profit XP, avoidance XP, emergency-stop forfeiture of gains and losses.
- [x] Migration `20261201000011` (final rules). PGlite 21/21; concurrency 8/8 ×3; combined regression 230/230.
- [x] Private content approved under delegation: 60 financial, 40 Petty Crime, 22 moral version 2 (19% of moral); all nine batches published to TEST in the approved order and fingerprint-verified.
- [x] Final projections with the actual inventory (reward architecture §15).
- [x] Migrations `20261201000010` and `20261201000011` applied and verified on TEST. Payouts remain off; financial, crime, and social categories remain disabled.
- [x] TEST inventory verified: 600 approved definitions excluding canonical MoneyTree; 622 version rows; all 622 version fingerprints match; 500 original v1 records unchanged.
- [x] Fresh TEST Advisors reviewed: security 22 warnings/35 informational versus historical 19/16; performance 6 warnings/36 informational with six pre-existing policy warnings.
- [x] Genuine PostgreSQL 17.12 concurrency harness passed 8/8; rollback-only TEST settlement checks passed for rewards/laps, trivia/moral, investments, crime and MoneyTree. Protected-state fingerprints matched after rollback.
- [x] Private publication history records 622 TEST versions and zero production versions.
- [ ] Financial/crime category unlock and payout activation remain separate owner-authorized actions.

### Final hardening and conditional activation (2026-12-01; TEST activation complete; owner acceptance blocked)
- [x] Migrations `20261201000012` and `20261201000013` applied individually to TEST, rollback-verified, and recorded. Migration 12 snapshots payable economics at creation and refuses ambiguous open/pending payable work; migration 13 permits only Financial/Crime in the category gate.
- [x] Migration `20261201000014_imap_audited_restricted_category_activation.sql` applied individually, rollback-verified, and recorded on TEST. SHA-256: `0294de83722533753681200e8ba12e6b0313c9ff6b3e62fecb0356169400759b`.
- [x] Financial enabled through the audited category RPC (audit 5, request `f6f11bed-9af9-4023-882e-5f4d983d75d1`); Crime enabled separately (audit 6, request `6368a348-ed32-43ed-a939-3512c593c588`); payouts enabled through the independent audited payout RPC (audit 19, request `97b340a1-780d-4f83-873c-e2f98056656b`). Actor: `Jam Man (owner-authorized TEST operator)`. Audit `db_role=postgres` reflects CLI execution; service-role grants were separately tested under `SET ROLE service_role`.
- [x] Final TEST state verified: Financial/Crime/payouts on; Social and fixture selection off; six enabled fixture definitions remain unselectable; weights/cooldowns unchanged; no open payable encounters or pending payable MoneyTree.
- [x] Activation-state rollback check passed locally and live on TEST: one payable trivia settlement credited wallet/XP; the audited emergency stop withheld the next settlement, made no balance/XP change, and re-enabling did not pay it retroactively. All temporary writes rolled back.
- [x] Protected state unchanged: approved-content fingerprint `08735c459adb32fd0ce8a5b74255d20e`; wallet `b2ff7c7514e9206a245f1a1f2b3c091f`; XP `67d4de6be4b60a10e0fb2d1e7a059dfe`; XP/reward ledgers empty (`d41d8cd98f00b204e9800998ecf8427e`); eight historical encounters remain simulated/nonpayable.
- [x] Focused admin/concurrency suite 10/10; full `npm test` 243/243; guarded local TEST frontend smoke passed. Supabase CLI 2.114.0 retrieved fresh linked TEST Advisors: Security 22 WARN / 36 INFO; Performance 6 WARN / 36 INFO. The 36th Security INFO is the expected deny-all `public.imap_category_admin_audit` notice.
- [x] Authenticated, rollback-only player-RPC settlement passed on TEST for correct Trivia, Moral, Rare, Financial investment and decline, Crime, and eligible MoneyTree submit/moderation. Ledger, wallet/XP, idempotent replay, hidden-field, and historical simulated invariants passed; no writes persisted.
- [x] A natural MoneyTree attempt confirmed the current selector can assign a question that violates existing cooldown/last-contributor rules. The submit RPC rejects it without reward and the UI leaves the encounter open. Five of six idle TEST citizens were eligible for the selected question at inspection; the latest-question helper ignores its citizen parameter.
- [x] Corrected MoneyTree assignment and trusted recovery in forward-only migration `20261201000015`; it reuses the canonical cooldown and last-contributor rules, keeps submission validation, quiet-step/no-reroll behavior, and audited recovery. SHA-256 `563e925cbf12a2cc5f1876032b5d454c9ff97108dfc1125ef1786f13905cff9b`; applied, rollback-verified, and recorded on TEST.
- [x] Local verification: focused selector/recovery suites 24/24; reward/MoneyTree suites 46/46; real PostgreSQL two-session cooldown race 6/6; full `npm test` 250/250.
- [x] Two authenticated TEST rollback-only natural-walk samples each approved one eligible MoneyTree contribution, verified $10 + 5 XP exactly once, historical simulated nonpayability, recent open-chat cooldown no-assignment, and last-contributor alternative selection. All 38 protected-state hashes matched before/after; payouts, Financial, and Crime remain on; Social and fixtures remain off.
- [x] Fresh TEST Advisors: Security 22 WARN / 36 INFO (unchanged); Performance 6 WARN / 34 INFO (same warnings, two fewer INFO). No finding names the new helper/selector.
- [ ] Owner gameplay acceptance on the guarded TEST build: natural eligible assignment, player submission, moderator approval exactly once, refresh/retry, Financial decline/consent, Crime, emergency stop, and hidden-outcome privacy. Do not add a player skip/reroll. Production remains out of scope.
- [x] No production access, frontend deployment, GitHub push, or Claude integration.
