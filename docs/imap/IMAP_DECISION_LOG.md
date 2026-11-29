> **Current takeover state:** all 80 delivered files are registered and byte-verified (46 approved base images, 30 approved lighting-only overlays, four NPC production candidates). Owner approved building-mounted billboard option B; the two old plaza concepts stay inactive. Local functionality is implemented; remote TEST rollout, authenticated acceptance and capacity verification remain pending. See [takeover status](IMAP_TAKEOVER_STATUS.md) and [closed-beta release checklist](IMAP_CLOSED_BETA_RELEASE_CHECKLIST.md). This entry supersedes historical pending-art/placement/external-destination statements below.

# iMap Decision Log

Each entry: date · decision · status (Approved by developer / Technical, made by AI / Pending developer) · notes.

## 2026-11-24 — Session 1 (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 1 | iMap is a self-contained module in `imap/imap.js` and `imap/imap.css`. `app.js` only gets an `imap` catalog entry and a 4-line hook at the top of `openApp()`. | Technical | Keeps `app.js` (13k lines) almost untouched and easy to merge. |
| 2 | City is drawn as procedural SVG (no image generation was available). Layout uses a fixed random seed, so it looks the same everywhere. | Technical | The spec allows this as an initial foundation. Can be replaced or overlaid with raster art later without changing hotspots or the path. |
| 3 | All layers live in one SVG inside one CSS-transformed stage, so pan and zoom keep them in sync automatically. | Technical | |
| 4 | Entry point is a new **iMap** app icon on the home screen (first in the grid). | Pending developer (not yet answered) | Spec says "accessible from the existing virtual smartphone" but doesn't say how. Easy to move. |
| 5 | Building → app mapping: Fakebook→FakeBook (`social`), Town Hall→Voting booth (`voting`), Lucky 7→`lucky7`, Store→`store`, Local News→`localnews`, MoneyTree→`moneytree`. | Technical | |
| 6 | Nightclub, Community Park and Apartment Building open an info panel with "Coming soon". Billboards open an info panel. | Technical | No new gameplay added. |
| 7 | Take a Step works in **preview mode only**: the avatar moves on screen, nothing is saved, no rewards, and the button says "Preview · not saved". Daily limits are not enforced in preview. | **Approved** (2026-11-24) | Keep preview walking for visual testing until Phase 2. |
| 8 | HUD values with no live source yet (online count, crime rate, laps, steps, occupants, people nearby) show "—" instead of made-up numbers. | Technical | Follows the "no fabricated data" rule. |
| 9 | Presidential Billboard reads "Awaiting official election results" until real data is connected. No president name is shown. | Technical | No president table exists in the current migrations. |
| 10 | ~~Device local time drives lighting.~~ **Superseded by #13.** | Replaced | |
| 11 | After opening an app from a building, the phone's Home button goes to the home screen, not back to iMap. | **Resolved in Phase 2E (#66):** Home unchanged; a separate Return to iMap button was added | Returning to iMap instead would need a small change to the floating Home button in `app.js`. |
| 12 | Squares show their numbers 1–40; otherwise they look identical. No START marker. | Technical | Spec: all squares look identical. |

## 2026-11-24 — Session 2, Phase 1B (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 13 | Accelerated game clock: 1 game day = 4 real hours (1 game minute = 10 real seconds). Computed from UTC with a fixed epoch (2026-01-01 00:00 UTC = 12:00 AM game time), so every correctly-set device shows the same time. `TyrannyIMap.setServerTimeOffset(ms)` is ready for true server sync later. | **Approved** (clock length) / Technical (epoch) | The epoch only fixes *which* game hour it is now; changing it shifts all clocks equally. Game day numbers are not shown until a "Day 1" start date is chosen. |
| 14 | Daylight 6 AM–6 PM; lighting fades over 1 game hour around 6 AM and 6 PM, with a warm tint near sunrise/sunset. | **Approved** defaults (configurable constants in `CLOCK`) | Phase 5 crime "night" should use `CLOCK.gameTime().isDaylight`. |
| 15 | Daily walking reset stays at midnight UTC, independent of the game clock. | **Approved** | |
| 16 | Map avatar is one generic figure for everyone; the current citizen is marked with a gold ring under the figure. The citizen's photo appears only in the HUD. | **Approved** (generic design) / Pending developer (gold ring) | The ring doesn't change the avatar design. Remove it if every avatar must look exactly the same, including your own. |
| 17 | No lap rewards and no new backend gameplay during Phase 1B. | **Approved** | |
| 18 | Visual upgrade stays fully vector (SVG). Light-emitting parts (lit windows, shopfronts, neon, lamp pools) are copied into the glow layer above the night shading so they glow at night. | Technical | ~4,000 SVG elements; built in ~0.2 s in headless Chrome. |
| 19 | Perspective side walls: buildings away from the centre show the wall that faces the centre (up to 14 units wide). Buildings stay axis-aligned; nothing is rotated or randomly tilted. | Technical | Mimics the concept art's perspective. |
| 20 | A few decorative cars move slowly on CSS animations (off with "reduce motion"). This is not a gameplay feature, and driving stays locked. | Technical | Easy to remove (`drawTraffic`). |
| 21 | Presidential Billboard still shows "Awaiting official election results". It will show real presidential data once connected (Phase 6). | Technical | The approved requirement is real data, so no placeholder name is used. |

## 2026-11-24 — Session 3, Phase 1C (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 22 | Stop adding vector detail; move to a hybrid 2.5D image-based renderer with the vector art kept as fallback. | **Approved** by developer | |
| 23 | Manifest is a JavaScript data file (`imap/imap-assets.js`, sets `window.TyrannyIMapAssets`) rather than JSON. | Technical | Loads with a normal `<script>` tag, works on GitHub Pages and from local files, and needs no fetch request. It's still data only. |
| 24 | Artwork loads progressively. The vector city draws first, and each image replaces its slot only after it has fully loaded. A failed image keeps the vector art and logs a console warning. | Technical | The map is never blank or broken by a missing file. |
| 25 | When a building image loads, that building's vector shadow and vector night lights are hidden. Shadows must be baked into the artwork; night lights come from `nightSrc`. | Technical | Prevents double shadows and stray lit windows. |
| 26 | Night overlay (`nightSrc`) is drawn above the night shading and fades in with darkness. Either a lights-only image or a full night painting works. | Technical | |
| 27 | Landmark images cover the whole 160 × 193 block (including sidewalk and plaza) and scale to fit, centred. Ordinary sprites are chosen by shape, scaled to fit and bottom-aligned. Nothing is ever stretched. | Technical | Keeps the consistent straight, nearly top-down look. |
| 28 | Props and textures are replaced through the shared SVG symbols and patterns, so one image updates every copy on the map with no extra elements. | Technical | Car images lose the vector cars' colour variety. Colour variants can be added later if wanted. |
| 29 | Hotspot and label overrides in the manifest always apply, even if the image fails to load. Image placement and billboard screen overrides apply only once the image loads. | Technical | Hotspots and labels are layout data; screen placement depends on the artwork. |
| 30 | Recommended resolution: buildings and textures 4× world units, props 8×. Format WebP with alpha. | Technical | Balances sharpness at zoom and download size. See asset manifest. |
| 31 | Building rendering order: lower `z` first; default `z` = the slot's bottom edge. Street props (street trees, lamps, parked cars) are on their own layer above buildings. | Technical | |

## 2026-11-24 — Session 4, Phase 2A architecture (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 32 | Replaceable asset architecture approved. Artwork will be produced separately and integrated gradually. No more vector art work. | **Approved** by developer | |
| 33 | Walking is server-authoritative: all rules run in the `imap_take_step` database function. Browsers can't read or write the walking tables. | Proposed | Same pattern as MoneyTree clock-in, Store and XP. |
| 34 | Daily reset is applied lazily (when the citizen reads or steps), using `now() AT TIME ZONE 'UTC'`. No scheduled job is needed for resets. | Proposed | A midnight job would have to update every citizen at once; lazy reset is exact and cheap. |
| 35 | Layered duplicate protection: button lock, request id (replay), row lock, expected version (stale), unique keys, consistency CHECK. | Proposed | See architecture §5. |
| 36 | Encounter hook = generic `imap_walk_blocks` table + `imap_after_step()` called inside the step transaction. | Proposed | Phase 3 plugs in without changing the step function or the browser contract. |
| 37 | Lap-reward hook = `imap_lap_completions` (primary key citizen + day + lap). No rewards until amounts are approved. | Proposed | Future payment reuses the existing balance-guard flag pattern and `award_citizen_xp`. |
| 38 | Other tabs are notified through a new `walk_changed` event on the existing private `citizen-balance:<uid>` channel. | Proposed | No new realtime policy. One listener line in `live-balance.js`. |
| 39 | Draft migration and test live in `docs/imap/proposals/` until approved, so they can't be applied by `supabase db push` by mistake. | Technical | |

## 2026-11-24 — Session 5, Phase 2B walking backend (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 40 | Phase 2A architecture approved. Step history kept 30 days; lap completions and future reward records kept separately and permanently. | **Approved** by developer | |
| 41 | A stale tab is refused and given fresh state. | **Approved** | `result: stale`, `stale_reason: version_changed` |
| 42 | Signed-out preview walking stays for development and artwork testing only, and never touches real data. | **Approved** | Current preview code makes no server calls. Phase 2C must keep it that way. |
| 43 | Completed laps go in the owner activity feed via the existing `capture_world_activity` trigger (area `imap`, label "iMap"). Steps don't. | **Approved** | |
| 44 | `imap_take_step` requires `p_expected_walk_day`. A request carrying a previous UTC day, or arriving after another tab already started the new day, is refused (`day_changed`). | Technical (safeguard) | Prevents delayed requests from spending the new day's steps. |
| 45 | Lap completions store copies of `step_id` and `request_id` (no FK), so step cleanup never changes them. Future reward records key on `(citizen_id, walk_day, lap_number)`. | Technical (safeguard) | Keeps reward validation possible after 30-day cleanup, and the activity feed free of cleanup noise. |
| 46 | No remote apply: the only linked Supabase project (`msbaewlbbipflcmvjkjf`) is the one the live game uses, so it's production. Testing used local PostgreSQL 17.12 (same major version as the project) and PGlite. | Technical (safety) | A TEST project must be created or identified before any remote apply. |
| 47 | Walking frontend integration moved to Phase 2C, after the migration is on a TEST project. | Technical | Shipping RPC calls now would point at production, where the functions don't exist. |

## 2026-11-24 — Session 6, Phase 2B TEST verification (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 48 | TEST environment = repo `…/tyranny rise to power - TEST`, Supabase project `lbudrtbplhztjsazbito` (separate organization from production `msbaewlbbipflcmvjkjf`). | Verified from the repos' `supabase/.temp` files | |
| 49 | Don't apply `…0047` to TEST unchanged: TEST lacks `capture_world_activity` (`…0043`) and `pg_cron` (`…0038`). Don't bring TEST to parity blindly: `…0007`–`…0009` reuse version numbers with different content. | Technical (safety) | Proven locally: the migration rolls back with no leftovers on a TEST-shaped database. |
| 50 | Proposed: move the lap activity-feed trigger from `…0047` into a new `…0048_imap_lap_activity_feed.sql`, so the walking engine can be verified on TEST with only `pg_cron` enabled. | **Pending developer** | `…0047` was never applied, so changing it is allowed. |
| 51 | Apply to TEST only from the TEST repo after a project-ref check, the read-only preflight and a `db push --dry-run` that lists only iMap migrations. Never `db push` from the main repo (linked to production). | Technical (safety) | Full steps in the handoff. |

## 2026-11-24 — Session 7, migration split (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 52 | Option 1 adopted: `…0047` = walking engine (no journal dependency); `…0048_imap_lap_activity.sql` = the single lap feed trigger. | **Approved** by developer | `…0047` was never applied, so editing it is allowed. |
| 53 | `…0048` has no backfill and one trigger; re-applying it fails ("already exists"), so records can't be duplicated. It writes only to `world_activity`: no money, no XP. | Technical | Tested. |
| 54 | On TEST, apply `…0047` alone with an explicit-file method (not an unrestricted `db push`); keep `…0048` pending. | Technical (safety) | See handoff procedure. |

## 2026-11-25 — Session 8, TEST verification complete (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 55 | Remote tests run with a forced final exception, so every change rolls back regardless of how the tool wraps transactions. | Technical | Verified 0 rows left afterwards. |
| 56 | History reconciled by inserting the `…0047` record (what `migration repair --status applied` does) after confirming the installed objects are byte-identical to the repo file. The `statements` field holds a provenance note and the file's md5 instead of a full copy of the SQL. | Technical | No CLI in this environment; Supabase docs: repair only edits the tracking table. |
| 57 | Security-advisor findings for iMap (RLS on with no policy; definer RPCs callable by `authenticated`) are intentional. | Technical | Deny-all tables; the two RPCs are the designed API. |

## 2026-11-25 — Session 9, Phase 2C walking frontend (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 58 | Walking sync uses a dedicated private topic `imap-walk:<auth uid>` (`…0049`): a SELECT policy on `realtime.messages` limited to the caller's own topic, plus an AFTER trigger on `imap_walk_state` that sends `walk_changed {version, walk_day}`. The `…0041` balance policy is not imported or widened. | Technical (security) | Payload has no position; clients re-read state through the RPC. |
| 59 | The browser keeps an unanswered step as `{id, version, walk_day}` in sessionStorage (`tyranny_imap_pending_step:<uid>`), and resends that same request after errors, refresh or reopen. | Technical | The server replays it; never a second step. |
| 60 | Error handling: connection errors and transient SQLSTATE classes 08/40/53/57 retry (2 s doubling to 30 s); any other database error, or account errors, show "Walking unavailable" and clear the pending request. | Technical | Found in live testing: a permanent error must not retry forever. |
| 61 | Sync does not depend on realtime alone: the client also refreshes on focus, reconnect, stale results and at `next_reset_at`. | Technical | |
| 62 | Two TEST-only accounts exist for walking tests: `imap-walk-test-a@example.test`, `imap-walk-test-b@example.test` (citizens "iMap Walk Test A/B"). The password isn't stored in the repo. | Technical | Delete or keep at the developer's choice. |

## 2026-11-25 — Session 10, Phase 2D verification prep (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 63 | Local TEST runs go through `tools/dev-test-server.cjs`. It serves the repo but answers `/supabase-config.js` with the TEST repo's config, replaces the service worker with one that unregisters, adds a red TEST banner, and blocks dotfiles, `supabase/`, `tests/`, `tools/`. It refuses to start unless the config URL is the TEST project. | Technical (safety) | No file on disk changes; separate origin (localhost / LAN IP), so sessions never mix with the live site. |
| 64 | `…0049` is compatible with production: production's only `realtime.messages` policy in the repo is `…0041` `citizen_receive_own_balance_signal`. Policies are permissive (OR), names don't clash, neither grants INSERT, so neither topic can be read or written by another citizen. Needs `…0047` first (trigger target). Production may also have dashboard-made policies; check them read-only before applying. | Technical | Production not accessed. |
| 65 | The avatar is hidden in live mode until the citizen's own state loads. | Technical | Found reviewing check 8 (account switch). |

## 2026-11-25 — Session 12, Phase 2D passed; Phase 2E building navigation (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 66 | Phase 2D manual gameplay checks (persistence, cross-tab sync, navigation, physical phone) **passed** (developer, 2026-11-25). The missing way back from building apps is tracked separately as Phase 2E. | **Approved** by developer | |
| 67 | One shared Return to iMap button, created once by `app.js` next to `#floatingHome`. The rules live in `imap/imap-return.js`. The only call sites are `openApp()` (`options.source === 'imap'` starts a visit), `returnHome()` (clears it) and sign-out (clears it and closes iMap). No per-app code. | Technical | |
| 68 | A building visit lasts through in-app links (e.g. Fakebook → Messages) and ends on Home, on any route back into iMap, on sign-out, or when the signed-in account changes (the context stores the auth user id). | Technical | Opening an app from the phone never starts a visit. |
| 69 | Returning = `returnHome()` + `TyrannyIMap.open()`. iMap keeps its own camera across close/open. The walking controller re-reads state from the server (one `imap_get_walk_state`, never `imap_take_step`). | Technical | Verified: 0 steps, same camera and square for all 6 buildings. |
| 70 | Button placement: same column as Home, 64 px above it, same size and style, gold outline and "iMap" label. Smaller on short screens. | Technical | No app control under its centre in any of the 6 apps at 390×844 or 1440×900. |

## 2026-11-25 — Session 13, Phase 2E passed; Phase 3A encounter architecture (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 71 | Phase 2E passed manual verification on desktop and mobile. | **Approved** by developer | |
| 72 | Encounters: 50% per accepted step. Distribution given a trigger: MoneyTree 15, Trivia/pop culture 25, Moral 25, Financial 15, Crime 10, Social 7, Rare 3. Probabilities, not quotas. Supersedes the earlier proposal. | **Approved** by developer | Spec §9 |
| 73 | Mandatory encounters: resolve before the next step; phone usable meanwhile; persist across refresh, sign-out, sessions, devices and resets; no skip/abandon/reroll/replace; selected in the step's transaction using walk blocks. Category rules as in spec §9. | **Approved** by developer | |
| 74 | Proposed: versioned, immutable encounter content; per-citizen instances with frozen presentation and outcome; answer keys and consequences server-only. | Proposed | Architecture §3 |
| 75 | Proposed: a category that can't serve (disabled, unavailable, exhausted) produces a **quiet step**, audited, with no redistribution and no substitute. | **Pending developer (D1)** | Effective rate 34% while MoneyTree, crime and social are unavailable |
| 76 | Proposed: resolution bumps the walk-state version, reusing the `…0049` broadcast for cross-device sync and stale protection. Lock order walk state → encounter → block. | Proposed | |
| 77 | Proposed: replaced `imap_take_step` returns the original encounter on `replayed`. | Proposed | |
| 78 | Next main-repo migration number is `…0051`, because TEST already has `…0050`. | Technical | |

## 2026-11-25 — Session 14, Phase 3B encounter backend (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 79 | D1: quiet step when the category is disabled, unavailable or empty; reason logged; no redistribution or reroll. | **Approved** by owner | Phase 3 effective rate 26.5% |
| 80 | D2: cooldowns from assignment: trivia 30 d, moral 7, financial 7, crime 3, rare 30; MoneyTree by its rules; social one day per target; no category-wide cooldowns; new versions can't bypass. | **Approved** by owner | Keyed on the stable definition id |
| 81 | D3: Phase 3 money/XP outcomes simulated, labelled, permanently ineligible for payment. | **Approved** by owner | `settlement` CHECK |
| 82 | D4A: MoneyTree unlocks walking on passing automatic validation; payment via the existing pipeline; auto-rejects don't unlock; later moderator rejection doesn't re-block or pay. | **Approved** by owner | Phase 4 |
| 83 | D4B: audited, server-authorized replacement of a genuinely unavailable MoneyTree question only. | **Approved** by owner | Phase 4 |
| 84 | D5: financial disabled until real settlement exists. D6: crime disabled until Phase 5. D13: social disabled until Phase 7; never fake citizens. | **Approved** by owner | Enforced by CHECK |
| 85 | D7: time-of-day from the server 4-hour game clock (later phase); never client time. | **Approved** by owner | |
| 86 | D8: owner-only, audited cancellation with a reason; unlocks walking without reward or replacement; never from the browser. | **Approved** by owner | service_role only until a `moneytree_owners`-gated wrapper exists |
| 87 | D9: 400-day retention for finished encounters and quiet logs; never auto-delete open encounters or required financial ledgers; 30-day steps unchanged. | **Approved** by owner | Cron `imap-encounters-retention` |
| 88 | D10: 500-encounter library, AI-drafted, owner-approved; not in Phase 3B. D11: trivia no time limit, one attempt, wrong answer no reward or penalty, answers server-only, cooldown from assignment. D12: every accepted step incl. step 80; survives midnight. | **Approved** by owner | |
| 89 | Approved values (50%, weights, cooldowns, Phase 3 categories) are fixed by CHECK constraints; changes need a reviewed migration. | Technical | Prevents runtime manipulation |
| 90 | Fixtures live outside `supabase/migrations`, are marked `fixture` (key prefix enforced, status permanent), and are selectable only with `allow_fixture_content = true`. | Technical | Can't become production content or obligations |
| 91 | After a wrong trivia answer, only `correct: false` and the chosen option's text are shown; the right option is not revealed. | Technical | Limits answer sharing; reversible later |
| 92 | Quiet steps are not exposed to the browser; retries return the same `null`. | Technical | Keeps squares mysterious |

## 2026-11-25 — Session 15, Phase 3B applied to TEST (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 93 | The CHECK-locked rate, weights, cooldowns and enabled categories are a **temporary Phase 3 security measure**. Phase 10 admin must allow secure owner adjustment (gated, validated, audited, versioned) without a migration per routine change. | **Approved** by owner | Architecture §18 clarifications |
| 94 | Recommendation: reveal the correct trivia answer only after permanent resolution. Current behaviour (decision #91) is unchanged until Phase 3C finalizes the presentation. | Recommended; decide in 3C | |
| 95 | `…0051` applied to TEST with the approved procedure (exact file, atomic, fingerprint-verified, history recorded). Fixtures not loaded. `…0048` still pending. | Done (TEST) | Production untouched |

## 2026-11-25 — Session 17, Phase 3C encounter interface (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 96 | Phase 3B accepted complete on TEST. Development fixtures loaded on TEST only (owner-authorized). | **Approved** by owner | |
| 97 | Encounter UI is a separate module (`imap-encounter.js` + css + artwork manifest); `imap.js` only wires it in; `app.js` untouched. | Technical | |
| 98 | The confirmed choice is final from the moment it is sent: its request id persists per auth user and is resent unchanged after errors, refresh or reopen. | Technical | Prevents changing the answer after a possibly received submission |
| 99 | The encounter API being unreachable never covers the map unless walking is actually blocked. | Technical | Walking stays usable |
| 100 | The trivia answer reveal needs a server change: 0052 (`imap_resolve_encounter` adds `correct_choice_key` to the frozen outcome). | **Approved** by owner for TEST; applied 2026-11-25 | See #102 |
| 101 | Encounter-specific artwork needs an `art_key` from the server. | **Deferred** by owner until the content library and art requirements are final | Category artwork is sufficient for now |

## 2026-11-25 — Session 18, migration 0052 on TEST (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 102 | `20261130000052_imap_trivia_answer_reveal` moved from proposals to `supabase/migrations/` and applied to TEST (atomic, fingerprint-verified, history recorded). Production: only with explicit approval, after `…0047`–`…0051`. | Done (TEST) | The proposal file now only points to the migration |

## 2026-11-25 — Session 19, Phase 3C closed; Phase 3D.1 content plan (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 103 | Phase 3C accepted complete: all 15 owner manual checks passed (physical phone, desktop, cross-tab, account isolation, offline recovery, resolution). | **Approved** by owner | Read-only closure verification passed |
| 104 | Content library target 500 with proposed allocation trivia 200, moral 100, MoneyTree 60, financial 60, crime 40, social 20, rare 20. | **Proposed** (owner) | Plan §1; P1 |
| 105 | Editorial metadata (subcategory, difficulty, sources, review status, author, art_key) lives in content files, not the database; no new columns are needed. | Technical | Plan §4.1 |
| 106 | Availability: at maximum activity (80 steps/day) trivia needs about 300–335 and rare about 36–48 unique encounters to avoid exhaustion; the proposed 200/20 give about a 21.7% effective rate instead of 26.5% after about 3 weeks. | Analysis | Plan §5; P2/P3 pending |
| 107 | Risk: answer keys in files under the published site would be public. Content and import SQL should live outside the published tree. | **Pending owner (P5)** | Repository visibility not verifiable from here |

## 2026-11-25 — Session 20, Phase 3D.2 secure content infrastructure (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 108 | P1–P3: initial playable library 500 (trivia 340, moral 115, rare 45). MoneyTree 60, financial 60, crime 40 and social 20 are written later in their own phases; eventual total 680. No content for unavailable categories yet. Supersedes #104. | **Approved** by owner | Plan §1 |
| 109 | P4: reward tiers Common, Moderate, High, Exceptional (plus none). Amounts deferred to Phase 5; until then imported outcomes are `{}`. | **Approved** by owner | Plan §4.4 |
| 110 | P5: all real content, answer keys, hidden outcomes, approvals and import SQL live in a private repository `tyranny-encounter-content`. The public game repository holds none. Resolves #107. | **Approved** by owner | Plan §8 |
| 111 | P6: batches of 25 trivia or 15 moral or rare; smaller final batches allowed. P7: trivia 30/40/30 (102/136/102), plan subject mix, tracked cumulatively. P8: limits 50/280/60/200. | **Approved** by owner | Plan §2, §3 |
| 112 | P9: the self-interested choice pays most in about 50% of moral dilemmas; no predictable strategy. P10: 25 new trivia questions a month after launch. | **Approved** by owner | Plan §3, §5 |
| 113 | Trivia questions have exactly 4 choices; wrong answers carry tier `none`. Approvals are bound to a sha256 of the gameplay content, and any edit voids them. Generated SQL is deterministic, idempotent and verifies stored content by md5, aborting if a published version differs. | Technical | Private repo `README.md` |
| 114 | Security audit: repository public and served by Pages; migrations downloadable (accepted, server logic must not rely on obscurity); `supabase/.temp` link metadata tracked (no secrets); no secrets in history; `Claude outputs/` would publish on next push. | Findings; `.gitignore` change pending owner | Plan §11 |
| 115 | Private repository setup: the local repo `/Users/jamman/Downloads/coding projects/tyranny-encounter-content` was configured against the intended private GitHub repository `vslscreations/tyranny-encounter-content`, and the initial push succeeded with the same commit hash on both local and remote `main`. `node_modules` existed in previous history but was removed from the current Git index without rewriting history; the dependency directory remains untracked locally only. `package-lock.json` remains in the repo because it is a valid reproducible dependency lock. | **Approved** by owner | Private repo setup complete |
| 116 | Batch 001 editorial review: 11 unchanged encounters were approved by delegated ChatGPT review; revised and replacement encounters remain pending final wording review. The owner will conduct experiential validation in-game instead of manually checking each question. | **Public-safe** | 3D.2 review model |

## 2026-11-25 — Session 21, Copilot handover audit (Claude)

| # | Decision | Status | Notes |
|---|---|---|---|
| 117 | Trivia batch 001 (25) imported into TEST by Copilot at 22:05 UTC with approved-only SQL. Independently verified by Claude: exact content match for all 25, the 4-choice and single-correct-answer rules, empty outcomes, sealed versions, server-only answers, unchanged functions, probabilities and cooldowns, no unexpected data changes, and a rollback-only gameplay test passing. Supersedes the "pending wording review" status in #116: all 25, including revised and replacement questions, carry delegated ChatGPT approval bound to final hashes. | Done (TEST) | Production not published |
| 118 | Fixture content remains enabled on TEST (`allow_fixture_content = true` since Phase 3C), so fixtures can still be served during playtesting. Recommendation: turn it off on TEST before the owner playtest. | **Done** (owner-requested, 22:26 UTC) | TEST setting only; fixtures preserved; no change to probabilities, cooldowns or rewards |
| 119 | Private publication history recorded for TEST (25 versions). Source records corrected for 4 questions (editorial only; approvals unaffected). | Done (private repo, commit pending) | |

## 2026-12-01 — Phase 5B MoneyTree compatibility review (local)

| # | Decision | Status | Notes |
|---|---|---|---|
| 120 | P5.7 reconciliation: a payable iMap MoneyTree encounter may receive only the canonical moderated $10 + 5 XP after approval; no iMap MoneyTree bonus/ledger entry. Simulated encounters and contributions pending when the audited payout switch is stopped are permanently unpaid. Rejection never pays or re-locks walking. | Implemented locally; no remote apply | Forward migration `20261201000002`; payouts remain disabled. Ordinary MoneyTree behavior is preserved. |
| 121 | Encounter reward presentation uses `imap/imap-rewards.js` only for server-settled real reward blocks. MoneyTree remains pending until moderation; the interface must not imply payment at automatic-validation/unlock time. | Implemented locally | `index.html` loads the helper before the encounter module. Authenticated full-app UI verification remains pending. |

## Open questions for the developer
- **Run the TEST preflight** (`supabase/tests/imap_walking_preflight.sql`) and share the output.
- Lap reward amounts (money and XP).
- #4 iMap icon placement, #16 gold "you" ring.
- Who produces the artwork (commissioned artist, asset pack or AI image tool), and in what order. The suggested order is in the handoff.
- Game "Day 1" start date, if day numbers should appear in the HUD.
- Final encounter category weights.
- MoneyTree recovery behaviour when no eligible question exists.

## 2026-12-01 — Phase 4 MoneyTree encounter implementation (local only)
| # | Decision | Status | Notes |
|---|---|---|---|
| 120 | Keep the MoneyTree encounter category and definition disabled by default; enabling is a separate explicit TEST release action after all readiness checks. | Technical / release gate | Migration 0053 writes disabled; local test harness enables only inside disposable PGlite. |
| 121 | A MoneyTree encounter is completed only by the atomic encounter-submission RPC, not generic `imap_resolve_encounter`. | Implemented locally | Calls canonical `submit_moneytree_contribution`, pins the exact contribution, resolves encounter and unlocks walking in one transaction. |
| 122 | iMap MoneyTree submissions are simulated and cannot create MoneyTree ledger payments, balance credit or activity XP after moderator approval. | Implemented locally | Ordinary MoneyTree approvals retain existing payment and XP behavior; both paths tested. |
| 123 | Questions created specifically for iMap must be hidden from ordinary lists, feeds and dashboards, and ordinary submission RPC calls must reject them even if the caller knows the UUID. | Implemented locally | Exclusive filter/read paths and DB trigger enforce this; only assigned encounter's atomic transaction temporarily authorizes validator insertion. |
| 124 | TEST dependency preparation must be forward-only and must not synchronize the divergent TEST migration history wholesale. | Approved constraint | 0053 added only nullable question-order compatibility columns/index if absent. Actual TEST history and runtime validator/moderator bodies were inspected during the controlled deployment; no broad history was imported. |
| 125 | PGlite Promise.all is not independent PostgreSQL-session evidence. | Technical | A separate-session harness is prepared but not executed; no race-safety claim until authorized TEST verification. |
| 126 | During the initial local-verification phase, do not access live databases, install system dependencies, apply migrations, deploy, push or access the private encounter-content repository. | Prior-phase constraint; superseded only for TEST by #128 | No production operation, system install, push or private content-library access occurred. |
| 127 | Service-role-only exclusive-question creation/recovery must be wrapped only by trusted server code that derives creator/operator attribution from verified authorization. | TEST release gate | No browser wrapper is implemented. Never expose these RPCs or trust client-supplied identity fields. |
| 128 | Controlled Phase 4 deployment is authorized only to TEST ref `lbudrtbplhztjsazbito`; no production operations, unrestricted `db push`, GitHub push, or private content-library access. | Developer authorization (2026-11-25) | Applied only 0053–0055 and deployed only the three required TEST MoneyTree read functions. |
| 129 | Preserve the published 500 iMap encounter library, fingerprints, weights, cooldowns and disabled fixtures during Phase 4 rollout. | Release invariant | TEST fingerprint stayed `cd6a3dcfbe73fe724f8b731c61436127`; 340 trivia, 115 moral, 45 rare, 7 existing fixtures, fixture selection false. |
| 130 | Do not enable MoneyTree encounters for owner playtesting until TEST has an active question pool and independent-session concurrency passes with a dedicated disposable account/moderator. | TEST release gate | Gate passed 2026-11-26: TEST has 15 ordinary and 15 exclusive questions; two confirmed disposable users and a separate moderator; real concurrent RPCs produced one winner/one `already_resolved`, with replay and moderation-race checks. Category enabled only in TEST afterward. |
| 131 | TEST-specific MoneyTree browse/feed/dashboard functions may serve only the local TEST launcher, not the production Pages origin. | Security boundary | Deployed CORS preflights allow `http://localhost:8787`; `https://vslscreations.github.io` receives 403. |
| 132 | Do not provision Auth users by direct SQL or bypass email confirmation/RLS/moderator checks when admin credentials are unavailable. | Security invariant | Preserved. On 2026-11-26, the authenticated CLI's documented `--reveal` path securely supplied TEST keys to a Node process without printing them; users were created through Auth Admin, citizens through `create-citizen`, and moderator membership through the service-role grant. Random passwords were memory-only and discarded. |
| 133 | Keep the MoneyTree category disabled until dedicated TEST player/moderator, temporary question pool and genuine independent-session concurrency checks are complete. | TEST release gate | Gate passed on 2026-11-26. Category enabled only in TEST after the checks; weight 1500, null cooldown, other category weights/cooldowns, encounter trigger settings, 500-entry published library and fixture-disabled setting are unchanged. Authenticated full-app browser playtest remains pending. |

## 2026-11-26 — Phase 5A approval and Phase 5B reward infrastructure (Claude)
Numbered R1–R14 to avoid colliding with Phase 4 numbering.

| # | Decision | Status | Notes |
|---|---|---|---|
| R1 | P5.1 encounter cash: Common $3, Moderate $6, High $15, Exceptional $50. | **Approved** by owner | CHECK-locked in `imap_reward_tiers` until Phase 10. |
| R2 | P5.2 XP: Common 1, Moderate 2, High 3, Exceptional 5. | **Approved** by owner | Rows in `xp_activity_rules` (`imap_encounter_*`). |
| R3 | P5.3 lap: $20 + 5 XP per lap, max 2/day. | **Approved** by owner | `imap_reward_settings.lap_cash`, rule `imap_lap`. |
| R4 | P5.4 no daily cash cap; 80-step limit is the volume limit. | **Approved** by owner | No cap implemented. |
| R5 | P5.5 incorrect trivia: no reward, no penalty. | **Approved** by owner | Ledger `no_reward` / `incorrect`. |
| R6 | P5.6 moral gains, losses and neutral outcomes; hidden until resolution. | **Approved** by owner | Positive and neutral implemented. Loss limits pending, and approved content is not rewritten. |
| R7 | P5.7 MoneyTree: canonical moderated $10 + 5 XP only, no iMap bonus. | **Approved** by owner | No iMap settlement for MoneyTree. Phase 4 currently suppresses payment of iMap contributions; reconciliation is an open item. |
| R8 | P5.8 investments: 10% of balance, cap $100, 95% expected gross return, consent, immediate settlement, one at a time. | **Approved** by owner | Not implemented; outcome distribution pending. |
| R9 | P5.9 crime losses up to 10% of available balance, never negative. | **Approved** by owner | Not implemented; distribution pending. |
| R10 | P5.10 simulated encounters permanently non-payable; no retroactive rewards or conversion. | **Approved**; implemented | Settlement fixed at insert, immutable; settlement raises on simulated rows. |
| R11 | P5.11 all payment safeguards; P5.13 Phase 10 admin configuration. | **Approved**; safeguards implemented | Admin configuration deferred to Phase 10. |
| R12 | P5.12 change amounts only after reviewing real data; no automatic move to Balanced. | **Approved** by owner | Monitoring list in Phase 5A §9. |
| R13 | Payouts disabled by default; settlement attached by triggers so Phase 4 functions stay unchanged; tier map is server-only, insert-only private reference data (trivia stored per version with key `*`). | Technical | Migrations `20261201000000`/`…01`, not applied. |
| R14 | Rewards withheld during an emergency stop are forfeited, not paid later. | Technical default — owner to confirm | Ledger `withheld` / `payouts_disabled`. |

## 2026-11-26 — Phase 5C decisions P5.14–P5.22 and settlement (Claude)
Continues the R-numbering. The owner restored the **original P5.14–P5.22 numbering** on 2026-11-26 (final Phase 5C approval). An earlier draft of this log used a reconstructed order (stake as P5.15, outcomes as P5.16); that is corrected below. Refinements approved on 2026-11-26 are recorded under their own decision, without renumbering.

| # | Decision | Status | Notes |
|---|---|---|---|
| R15 | **P5.14 moral financial penalties:** $3 / $6 / $15 / $50 by tier, ≤ floor(10% of balance), never negative. Only new versioned content may carry losses. | **Approved**; implemented | `imap_moral_loss_tiers` + `imap_encounter_choice_effects` (`moral_loss`). Original versions unchanged. 2026-11-26: 22 of 115 moral encounters (19%) get a version 2 with loss choices (R30). |
| R16 | **P5.15 investment outcome distribution:** 10% ×2 · 30% ×1.5 · 20% ×1 · 20% ×0.5 · 20% ×0 (expected return 95%). | **Approved**; implemented | Picker maps 10,000 rolls exactly. **Refinement (2026-11-26):** profitable investments earn XP by net profit after rounding — $1–5: 1 · $6–15: 2 · $16–49: 3 · $50+: 5; break-even, negative and declined: 0. XP and any level-up cash settle in the same transaction. |
| R17 | **P5.16 minimum investment stake:** stake = floor(10% of balance), minimum $1, maximum $100, never more than 10%. | **Approved**; implemented | **Refinement (2026-11-26):** minimum available balance **$10**; below $10 the citizen is ineligible and the offer resolves with no payment or loss (`below_minimum`). Explicit consent; the stake is quoted when the offer appears, revalidated at settlement and never exceeds the quoted amount (`least(quoted, current)`). Supersedes R25. |
| R18 | **P5.17 Petty Crime:** 40% avoided · 30% lose 2% · 20% lose 5% · 10% lose 10%; floor to whole dollars; **max $100**; ≤ floor(10%); never negative. Major Crime stays future-only. | **Approved**; implemented | **Refinement (2026-11-26):** 1 XP only for the avoidance outcome; a losing outcome that rounds to $0 gives no XP (`no_reward` / `no_loss`). |
| R19 | **P5.18 financial rounding:** whole-dollar economy; percentage losses and stakes round down. | **Approved**; implemented | **Refinement (2026-11-26):** investment returns use unbiased, server-authoritative randomized rounding ($7.50 → $7 or $8 with equal probability), drawn once at atomic settlement and persisted; retries return the stored outcome. Preserves the 95% expected return for every integer stake. Resolves R24. |
| R20 | **P5.19 negative-outcome XP:** negative outcomes award 0 XP; existing XP is never deducted. | **Approved**; implemented | Ledger CHECK: charged rows carry no XP; settled rows carry XP only when cash > debit. |
| R21 | **P5.20 MoneyTree payments:** canonical $10 + 5 XP after approval, no iMap bonus. Copilot owns the integration. | **Approved**; Copilot | Phase 5C does not touch MoneyTree. |
| R22 | **P5.21 emergency-stop forfeiture:** blocked outcomes are forfeited permanently. | **Approved**; implemented | **Confirmed (2026-11-26)** for gains **and** losses: encounter and lap rewards, investments, moral penalties, Petty Crime, associated XP, indirect level-up cash and payable iMap MoneyTree rewards. Ordinary MoneyTree is unaffected. |
| R23 | **P5.22 owner-only payout activation**, separately for TEST and production; default off. | **Approved** | No activation performed. |
| R24 | Investment gross-return rounding. | **Resolved** by R19 refinement | `investment_return_rounding = 'randomized_dollar'` (CHECK-locked), migration `20261201000011`. |
| R25 | $1 stake for balances $1–$9.99. | **Superseded** by R17 refinement | Balances below $10 cannot invest. |
| R26 | Major Crime is a documented future expansion only. | **Approved** direction | No content, thresholds or limits added. |
| R27 | Migration numbering: `20261201000003`–`09` left for Copilot; Phase 5 uses `20261201000010`+. | Coordination | `…010` (settlement) and `…011` (final approved rules). |
| R28 | Content cannot override mechanics: amounts, odds, caps and XP live only in locked server tables; content supplies a tier or an effect. Financial and crime text may not contain amounts, digits or currency symbols. | Technical | Enforced by the private validator and the database. |
| R29 | The owner delegated editorial review and approval of Phase 5C content to Claude (2026-11-26). | **Approved** | 60 financial, 40 Petty Crime and 22 moral version-2 encounters approved under delegation; recorded in each approval file. |
| R30 | Moral revisions: 22 of 115 (19%). Chosen where greed always paid (now it can backfire) plus a few where generosity is exploited or simply costs; some greedy choices still succeed and some outcomes stay neutral. | Claude editorial, under R29 | Keeps losses an occasional surprise rather than a pattern; about 1 in 9 moral encounters ends in a loss for a typical player. |

## 2026-12-02 — Phase 6–11 integration continuation
| # | Decision | Status | Notes |
|---|---|---|---|
| 134 | Building occupancy and chat use server-authoritative presence, bounded occupancy, persisted chat history, and the approved per-building access policy. | Implemented locally; checkpoint `b480809` | No manual gameplay acceptance or remote migration. |
| 135 | Billboard navigation stores stable internal catalog slugs and revalidates availability when assigned and opened. | Implemented locally; checkpoint `dd990c7` | External HTTPS destinations are also approved in principle, but require a stable owner-managed allowlist; not implemented. Arbitrary URLs remain disallowed. |
| 136 | Do not move either billboard during this integration. The current blocks are `(620,849)` and `(620,1347)`; changing them would affect city layout, hotspots, labels and screen coordinates. | Investigation only | No map geometry or artwork changed. Relocation requires a separate owner-approved placement. |
| 137 | D22 inspection is read-only, owner-only, limited to a chosen citizen and 1–90 UTC days; audit records request scope and reason, not activity details. | Implemented locally | Migration `20261202000055`; local UI and PGlite checks. No remote apply. |
| 138 | D19 rules use versioned owner proposal/apply with reasons, request-id idempotency, audit, safety bounds, and immutable settlement snapshots for open encounters. Walking changes schedule for the next UTC day, within the fixed 40-square route and four-lap maximum. | Implemented locally | Migration `20261202000056`; zero XP is allowed and disables the activity rule; category draw shares are not redistributed when a category is disabled, consistent with the earlier approved quiet-step rule. |
| 139 | Register only approved Batch 2B props and textures; keep billboard concepts and ordinary-building art unregistered. | Implemented locally | Ten props and five textures registered after pixel-dimension checks; focused asset suite passes. |

## Codex takeover — current owner authorization

- Owner transferred sole implementation responsibility to Codex, superseding the earlier hold on ordinary-building registration and visual renderer corrections. Preserve existing work and maintain scoped local checkpoints.
- Approved artwork inventory: 46 base + 30 nighttime overlays. Four NPC sheets are production candidates; integration is authorized, while gait/placement acceptance remains open.
- Existing billboard placement stays unchanged until options are previewed and an owner choice is received.
- Target concurrency is 1,000 citizens. Local unit tests alone must not be represented as production capacity evidence. Production and GitHub Pages deployment require separate explicit authorization.
