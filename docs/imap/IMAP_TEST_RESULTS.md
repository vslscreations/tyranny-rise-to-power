## Final takeover verification — 2026-11-29

- Complete local regression: **408/408 passed**,0 failed/cancelled/skipped;174.9 seconds. Includes real temporary PostgreSQL concurrency cases. Command: `LC_ALL=C LANG=C NODE_PATH='../tyranny rise to power/node_modules' npm test`. Log: `/private/tmp/imap-closed-beta-final.log`.
- Focused final artwork/geometry/NPC suite:35/35, repeated after the final defensive invalid-manifest fallback guard. JavaScript syntax checks:23 changed/new files. `git diff --check`: clean.
- Accepted artwork:80/80 hashes, exact dimensions and format;75 transparent sprites/overlays and5 opaque terrain files. All unique, no missing approved file. Actual renderer: all20 ordinary day/night variants represented, all scheduled assets loaded, no manifest/runtime exceptions.
- Browser: guarded TEST actual game index/lazy loader;390×844 mobile and full-map day/night captures; mounted screen and separate Tower/Store label taps. Local room and owner website form fixtures passed. Explicit fixture boundaries and evidence: `IMAP_VISUAL_QA_TAKEOVER.md`.
- New database cases verify owner-only stable HTTPS targets, live expiration/revocation, no URL leak in public ad feed, report moderation authorization/replay/audit/removal and1,000-entry bounded presence draining/count coalescing. These local harnesses do not establish hosted Supabase private-socket acceptance or1,000-session capacity.
- TEST website preparation/preflight passed:667 files. Environment guard tests reject Production configuration in TEST builds and omit deferred billboard concepts.17 migration checksums verified; offline package prepared without applying anything.
- Earlier verification runs:407/407 before the final variant-coverage test, and35/35 focused after that renderer correction. One intervening run failed only on a quoting typo in the new cron test; it was corrected before the final408/408 run. No failure is hidden in the final result.
- Not performed: remote writes/migrations/Edge deploys, authenticated A/B/MOD gameplay, real-device performance, real1,000-session load, Production access or Pages deployment. See `IMAP_CLOSED_BETA_RELEASE_CHECKLIST.md`.

> **Current takeover state:** all 80 delivered files are registered and byte-verified (46 approved base images, 30 approved lighting-only overlays, four NPC production candidates). Owner approved building-mounted billboard option B; the two old plaza concepts stay inactive. Local functionality is implemented; remote TEST rollout, authenticated acceptance and capacity verification remain pending. See [takeover status](IMAP_TAKEOVER_STATUS.md) and [closed-beta release checklist](IMAP_CLOSED_BETA_RELEASE_CHECKLIST.md). This entry supersedes historical pending-art/placement/external-destination statements below.

# iMap Test Results

## 2026-11-27 — Guarded TEST profile hydration CORS correction

Target was explicitly `lbudrtbplhztjsazbito` (TEST). Production was not accessed. Only `get-citizen-profile` and `create-citizen` were deployed; no migrations or economic settings were changed.

| Check | Result |
|---|---|
| Guarded server | **Pass**: both processes served the main worktree at `e139d1b`; the `--lan` duplicate was stopped and only the loopback listener remained. Runtime config and observed Supabase traffic used TEST only. |
| CORS preflight | **Pass**: both functions returned 204 with the exact ACAO for `http://localhost:8787` and `http://127.0.0.1:8787`; an unauthorized origin returned 403 without ACAO. |
| Authentication | **Pass**: unauthenticated function POSTs returned 401. The authenticated existing citizen retrieved their own private profile. A forged `citizen_id` body did not change the returned profile; direct `citizen_private` reads remained denied by RLS. |
| Wallet, XP and UI | **Pass**: authenticated wallet endpoint returned the actual $0 TEST balance; `get_my_level_progress` returned Level 1 / 0 XP. After reload, the phone showed `$0`, Level 1 and 0 XP; iMap showed `0`, Level 1 and 0 XP. Profile role hydrated. |
| Existing citizen create guard | **Pass**: `create-citizen` returned 409 for an already-linked authenticated citizen, with no mutation. |
| Refresh regression | **Pass**: focused XP, settlement-signal and live-balance tests 40/40; full `npm test` 250/250. No settlement was executed against the owner account. |
| New citizen end-to-end | **Not run**: no disposable authenticated TEST account/admin credential was available for a create-and-cleanup cycle. Existing initialization migrations and regression tests remain unchanged; no account was created. |
| Database changes | **None**: no migration required; RLS and function JWT verification remain enabled. |

## 2026-12-02 — MoneyTree question eligibility correction

Target was explicitly `lbudrtbplhztjsazbito` (TEST); Production `msbaewlbbipflcmvjkjf` was not accessed. Migration 15 was applied individually after local verification and recorded only after rollback-only live checks.

| Check | Result |
|---|---|
| Root cause | **Confirmed**: `imap_moneytree_pending_question_for_citizen(p_citizen)` ignored the citizen identity and returned the newest active question. Canonical submission separately enforces a two-minute question/open-chat cooldown and the same-discussion last-contributor restriction, so the assigned encounter could be rejected with SQLSTATE `23514`. No incorrect payment occurred. |
| Implementation | **Pass**: `20261201000015_imap_moneytree_question_eligibility.sql` adds a non-callable shared eligibility helper and filters both initial assignment and trusted service-only recovery. Empty pools keep the existing quiet step; there is no reroll or probability redistribution. Submission-time checks, exclusive-question controls, and audited no-reroll recovery remain. |
| Migration checksum and history | **Pass**: SHA-256 `563e925cbf12a2cc5f1876032b5d454c9ff97108dfc1125ef1786f13905cff9b`; TEST history records `20261201000015`. |
| Local verification | **Pass**: focused MoneyTree suites 24/24; Phase 5 reward/MoneyTree suites 46/46; real PostgreSQL two-session eligibility race 6/6; full `npm test` 250/250. The race proved only one of concurrent open-chat and encounter submissions can pass the shared cooldown. |
| TEST eligibility checks | **Pass**: two authenticated natural-walk rollback samples each assigned and resolved an eligible MoneyTree encounter, approved exactly one canonical $10 + 5 XP credit, and reported all eligibility checks true. A recent open-chat contribution yielded no question; after cooldown expiry, the last-contributed question was skipped for an eligible alternative. No test changes persisted. |
| Broader random gameplay coverage | Across the two rollback samples, correct paid Trivia and Financial declines were both observed, along with Moral, Rare, Crime, and MoneyTree. Each individual sample returned `PARTIAL_PATHS_ACCOUNTED` because CSPRNG walking did not cover every prior Phase 5 category outcome in that one run; this does not affect the targeted MoneyTree assertions. |
| Simulated history and privacy | **Pass**: historical simulated encounters remain permanently nonpayable; authenticated payloads expose no hidden outcomes; the existing cross-citizen privacy and exclusive-question tests remain green locally. |
| Protected-state restoration | **Pass**: counts and content hashes for all 38 TEST iMap, MoneyTree, economic, wallet, and XP tables exactly matched the pre-deployment snapshot. Payouts/Financial/Crime remain on; Social and fixture selection remain off; weights, cooldowns, and reward values are unchanged. |
| Advisors | Supabase CLI `2.114.0`: Security **22 WARN / 36 INFO**, unchanged from prior; Performance **6 WARN / 34 INFO**, same warning count and two fewer INFO. No Advisor finding names the new eligibility helper or selector. |
| Local checkpoint | Implementation/test checkpoint `2d9571e` (`fix(imap): filter MoneyTree questions by citizen eligibility`). |
| Owner acceptance | Still required: use the guarded TEST build and dedicated account to verify natural assignment, player submission, moderator approval exactly once, refreshed result, and ordinary Phase 5 acceptance. No player-controlled skip/reroll. |

## 2026-12-02 — Authenticated player-RPC settlement verification (before migration 00015)

Target was explicitly `lbudrtbplhztjsazbito` (TEST). Production `msbaewlbbipflcmvjkjf` was not accessed. Every gameplay run used authenticated role/JWT context and the actual walking, encounter, resolution, quote, MoneyTree submission, and moderation RPCs. The SQL test is rollback-only and does not directly insert or update encounter rows.

| Check | Result |
|---|---|
| Latest deployed function path | **Verified**: live hashes match the deployed `imap_take_step`, `imap_after_step`, `imap_resolve_encounter`, settlement trigger/helper, and MoneyTree RPCs. The resolver body writes a provisional simulated outcome; the enabled before-update settlement trigger replaces it for payable Trivia/Moral/Rare/Financial/Crime. |
| Authenticated public-RPC settlement | **Pass**: one rollback-only run covered 6 correct paid Trivia, 17 Moral, 1 Rare, 1 Financial investment, 5 Financial declines, 5 Crime, and 1 MoneyTree contribution approved by an authenticated moderator. All resolved outcomes were payable/non-simulated where expected; quote eligibility, idempotent resolver replay, wallet/XP deltas, ledger rows, and refresh state matched. |
| Hidden-data privacy | **Pass**: open encounter payloads contained no outcome, correct answer, or settlement terms; only player-visible choices were submitted. No encounter text, labels, answers, hidden rolls, auth IDs, or secrets are recorded here. |
| Historical simulations | **Pass**: all eight historical simulated encounters remain classified `simulated_never_payable`, resolved, and without reward-ledger entries; the sampled row was unchanged across the transaction. |
| MoneyTree assignment mismatch | **Defect confirmed**: the latest deployed `imap_moneytree_pending_question_for_citizen` ignores its citizen parameter and returns the latest active question without checking the canonical two-minute general cooldown or same-discussion last-contributor rule. An authenticated natural-walk attempt reached the player submit RPC and received SQLSTATE `23514` (`Cooldown has not expired`); it correctly failed closed, leaving the encounter open. The frontend returns to the open state and displays a wait/retry message. Five of six idle TEST citizens were eligible for the currently assigned question in a separate aggregate check; one was the current question's last contributor. |
| Required correction | A forward migration is required to make question assignment filter candidates using the same existing cooldown and last-contributor rules as `submit_moneytree_contribution`, or return no MoneyTree encounter when none is eligible. Do not weaken the canonical submission protections. No migration was created/applied, and no deployment or push occurred. Payouts were not disabled because this mismatch rejects submissions rather than mispaying; disabling all Phase 5 payouts would not fix eligibility. |
| Post-rollback state | **Pass**: payouts remain enabled; Financial/Crime enabled; Social and fixtures disabled; zero open payable encounters; eight historical simulations; zero rollback-test MoneyTree contributions or moderation records. |
| Advisors | Supabase CLI `2.114.0`; fresh linked TEST Security Advisor: **22 WARN / 36 INFO**; Performance Advisor: **6 WARN / 36 INFO**. The increase from 35 to 36 Security INFO is the expected `rls_enabled_no_policy` finding for `public.imap_category_admin_audit` (deny-all). |
| Owner acceptance | **Blocked** until the MoneyTree assignment correction is authorized, applied, and retested on TEST. Then use a dedicated TEST citizen/moderator pair to verify eligible question assignment, submit, moderation, exactly $10 + 5 XP, refreshed outcome, and no open encounter. Separately accept Financial consent/decline, Crime, other category outcomes, hidden-field privacy, and refresh/retry behavior. |

## 2026-12-01 — Phase 5 migration 14 and conditional TEST activation

Target was explicitly `lbudrtbplhztjsazbito` (TEST). Production `msbaewlbbipflcmvjkjf` was not accessed. No production deployment, GitHub push, frontend deployment, or Claude integration occurred.

| Check | Result |
|---|---|
| Migration 14 | **Pass**: `20261201000014_imap_audited_restricted_category_activation.sql` applied individually, live rollback-verified, and recorded after checks. SHA-256 `0294de83722533753681200e8ba12e6b0313c9ff6b3e62fecb0356169400759b`. |
| Audited activation | **Pass**: Financial audit 5, request `f6f11bed-9af9-4023-882e-5f4d983d75d1`; Crime audit 6, request `6368a348-ed32-43ed-a939-3512c593c588`; payouts audit 19, request `97b340a1-780d-4f83-873c-e2f98056656b`. Actor recorded as `Jam Man (owner-authorized TEST operator)`. `db_role=postgres` reflects the CLI query connection; service-role-only grants were separately exercised under `SET ROLE service_role`. |
| Final configuration | **Pass**: payouts, Financial, Crime enabled; Social disabled; fixture gate false; six enabled fixture definitions remain unselectable. Weights and cooldowns unchanged. Zero open payable encounters and zero pending payable MoneyTree. |
| Activation settlement and emergency stop | **Pass**: rollback-only test settled temporary correct trivia and verified wallet/XP credit; a second temporary encounter was withheld with zero value under the audited payout stop and did not settle retroactively after re-enable. Local PGlite and live TEST runs both passed and rolled back. |
| Post-rollback protected state | **Pass**: approved content `08735c459adb32fd0ce8a5b74255d20e`; wallet `b2ff7c7514e9206a245f1a1f2b3c091f`; XP `67d4de6be4b60a10e0fb2d1e7a059dfe`; XP and reward ledgers empty (`d41d8cd98f00b204e9800998ecf8427e`). Eight historical encounters remain simulated/nonpayable. |
| Tests | **Pass**: focused migration/admin/concurrency tests 10/10; full `npm test` 243/243. |
| Guarded local TEST frontend | **Pass**: page status 200, TEST banner/ref correct, no Production ref, protected paths 404, service worker unregisters; anon-key presence checked without printing its value. |
| Advisors at that checkpoint | As of 2026-12-01, a fresh post-activation scan had not been retrievable with the CLI path then used. Superseded by the fresh CLI 2.114.0 Security and Performance reports recorded in the 2026-12-02 section above. |
| Owner acceptance | Pending: financial decline/investment consent, Petty Crime resolution, wallet/XP refresh, emergency-stop behavior, hidden-outcome/privacy checks, and confirmation of no unexpected settlement in the guarded TEST app. |

## 2026-12-01 — Phase 5 private content publication and live TEST verification

Target was explicitly `lbudrtbplhztjsazbito` (TEST). Production `msbaewlbbipflcmvjkjf` was not accessed. No encounter text, answers, hidden outcomes, or private mappings are included here.

| Check | Result |
|---|---|
| Private source checkpoint and imports | **Pass**: private checkpoint matched; all ten SQL files were fingerprint-verified and applied individually. The reward map ran first, followed by four financial batches, three crime batches, then two moral-v2 batches. |
| Published inventory | **Pass**: 600 approved definitions excluding canonical MoneyTree; 622 version rows; 600 v1 records including the unchanged original 500; 22 moral v2 records. All 622 approved version fingerprints match TEST. |
| Reward/effect maps and settings | **Pass**: 879 reward-tier rows, 124 financial effects, 82 crime effects, 65 moral-v2 tier mappings, and 25 moral-loss choices. Fixtures and category weights are unchanged; payouts and financial/crime/social categories remain off. |
| Access controls | **Pass**: six protected content/reward/effect tables retain RLS with no policies or anon/authenticated table privileges. Payout administration and settlement helpers remain non-callable by browsers. |
| Security Advisor | **Reviewed**: 22 warnings / 35 informational versus historical 19/16. Three added warnings are scoped caller SECURITY DEFINER RPC advisories; 19 added informational notices cover protected RLS tables. No direct browser table access was found. |
| Performance Advisor | **Reviewed**: 6 warnings / 36 informational. Six warnings concern pre-existing policy findings on `citizens`, `store_purchases`, and `citizen_inventory`; Phase 5 index/FK suggestions are informational follow-up. |
| Genuine concurrency | **Pass**: real PostgreSQL 17.12 harness passed 8/8 on an isolated local server, not a Supabase project. |
| Rollback-only Phase 5B checks | **Pass**: six real paid encounters, lap reward, level-up accounting, replay/idempotency, emergency stop, simulated nonpayable settlement, and other-citizen isolation. |
| Rollback-only Phase 5C checks | **Pass**: correct/incorrect trivia; positive/neutral/negative moral; quotes and settlements at $9/$10/$1,000; explicit decline; 60 investment samples (26 fractional returns, both rounding coins); 100 Petty Crime settlements (40 avoided, exactly 1 XP each). |
| Rollback-only MoneyTree checks | **Pass**: 11 scenario groups including simulated approval with no cash/XP, ordinary approval with $10 + 5 XP, replay, isolation, replacement, rejection, and canonical moderation. |
| No persistent gameplay changes | **Pass**: protected table fingerprints matched before/after each transaction; balances, XP, walking, encounters, ledgers, audits, investments, quotes, and settings were restored. Payouts/categories remain off. |
| Browser verification limit | SQL privileges and caller-scoped RPC behavior were checked; no authenticated browser HTTP request was made. |
| Publication history | **Pass**: private history has 600 unique TEST keys and 622 TEST versions; production remains at zero. |
| Operations not performed | No production access, payout activation, category unlock, frontend deployment, GitHub push, or Gemini worktree edits. |

## 2026-11-26 — Owner-authorized Phase 5 TEST infrastructure deployment (historical checkpoint; superseded by 2026-12-01 results above)

| Check | Result |
|---|---|
| Project identity and checkpoints | **Pass**: metadata confirmed `lbudrtbplhztjsazbito` as Tyranny: Rise to Power - Store TEST; requested game/private checkpoint hashes matched. Production ref was not targeted. |
| Migration checksums and history | **Pass**: all five checksums matched the manifest. `20261201000000`, `20261201000001`, `20261201000002`, `20261201000010`, and `20261201000011` applied individually, verified, then recorded in order. No bulk `db push`. |
| Original content and existing state | **Pass**: all 500 published v1 encounters (340 trivia, 115 moral, 45 rare) retain the pre-deployment fingerprint. Citizen balances, XP values, walking state/steps/blocks, encounters, and category weights/flags match baseline. |
| Required infrastructure and defaults | **Pass**: reward/XP, investment, and Petty Crime settlement structures exist. Payouts remain off; financial, crime, and social remain disabled. Investment rounding is `randomized_dollar`; minimum eligible balance is $10; Petty Crime maximum is $100 and additionally capped at 10% of balance. |
| Protected settlement access | **Pass**: all 19 protected XP/settlement tables have RLS, no policies, and no anon/authenticated table privileges for reads or writes. Payout administration and settlement helpers are not browser-callable; only intended user-scoped progress, summary, and quote RPCs are callable by authenticated users. No browser accessed protected settlement infrastructure. |
| Rollback-only infrastructure checks | **Pass**: audited payout-toggle transaction, audit insertion, stake/rounding helpers, outcome boundaries, and locked minimum/crime-cap constraints passed. The transaction rolled back; payouts remained off and no audit, ledger, mapping, investment, quote, balance, XP, or walking residue remained. No private mappings or content-dependent settlements were tested. |
| Security Advisor | At this checkpoint, the dashboard returned HTTP 401 and the historical baseline was 19 warnings / 16 informational. Refreshed Advisors were reviewed on 2026-12-01; see the latest results above. |
| Genuine PostgreSQL concurrency | Not run at this checkpoint because the embedded-Postgres binary was unavailable. The harness later passed 8/8 on isolated PostgreSQL 17.12; see the latest results above. |
| Private content and activation | Private content had not yet been imported at this checkpoint; publication and content-dependent rollback verification were completed on 2026-12-01. Payouts remain off and categories remain locked; no frontend deployment or GitHub push occurred. |

## 2026-12-01 — Phase 5B MoneyTree compatibility and reward UI (local only)

| Check | Result |
|---|---|
| Full project regression `npm test` | **230/230 passed**, 0 failures/cancellations/skips (fresh run on the final synchronized local worktree, including Phase 5C migrations 0010 and 0011) |
| Phase 4 + Phase 5B focused PGlite regressions | Passed: canonical payable MoneyTree approval credits exactly $10 + 5 XP; rejection pays neither; encounter created while off stays permanently simulated; emergency stop permanently withholds pending contributions; no iMap MoneyTree ledger/bonus; duplicate moderation refused; ordinary MoneyTree remains payable with iMap payouts off; automatic unlock and no re-lock preserved |
| Realtime and account updates | Canonical cash emits private `balance_changed`; XP awards emit `xp_changed`. Database test asserts both signals; existing `live-balance.test.cjs` and leveling tests pass in the full suite. |
| Reward helper integration | `index.html` loads `imap-rewards.js` before the encounter view. Helper only renders server-settled reward blocks; MoneyTree shows pending moderation and the canonical reward, never immediate payment. Static integration check passed. |
| Isolated browser UI preview | Local file preview at 390×844, in-memory RPC only and no Supabase/network/credentials: MoneyTree submit showed immediate walking unlock plus “Pending moderator review” and canonical $10 + 5 XP/no-iMap-bonus text. A synthetic server-settled trivia outcome rendered “High reward: $15.00 · +3 XP” through the helper. |
| True multi-connection Phase 5B harness | **Not run:** missing `pg` initially; the documented temporary dependency install warned `ENOSPC` and did not install the macOS embedded-Postgres binary. The harness then stopped before starting PostgreSQL or opening any connection. The full PGlite suite still passed afterward. |
| Remote/prod operations | **None:** no Supabase access, migration application, remote setting change, payout enablement, push or deployment. Payouts remain disabled by default. |
| Not tested | Authenticated full-app UI against TEST; real-PostgreSQL concurrency for the new Phase 4/5B migration; remote rollback-only test. The local concurrency harness requires disk space and its platform binary; remote tests require separate owner approval. |

## 2026-11-25 — Phase 3D.3 full content library on TEST (Claude, Session 22)
Target confirmed as `lbudrtbplhztjsazbito` before any database operation. Production was not accessed. Questions, answers and outcomes are kept in the private repository and not reproduced here.

| Check | Result |
|---|---|
| Live library matches the approved private files | **Pass**: a single fingerprint digest over all 500 approved encounters matches the private approved batches exactly |
| Live inventory | **Pass**: 340 trivia, 115 moral and 45 rare, all approved, enabled, published at v1 and sealed |
| Content rules | **Pass**: exactly one correct answer per trivia question; every outcome is `{}` (simulated, no amounts) |
| Fixtures excluded | **Pass**: `allow_fixture_content = false`; live candidate pools are 340/115/45 with 0 fixtures; deferred categories have empty pools |
| Rollback-only gameplay, through the real RPCs (`imap_get_walk_state`, `imap_take_step`, `imap_get_encounter`, `imap_resolve_encounter`) | **Pass**, 4 scenarios: trivia answered correctly, trivia answered incorrectly, moral, rare |
| Hidden data before resolution | **Pass**: the open encounter exposes only choice keys and labels; outcome and chosen key are null; no result text, correctness or reward fields |
| Walking blocked and released | **Pass**: while an encounter is open, a step attempt records no step and the walk version does not change; after resolution walking is allowed and no encounter is open |
| Idempotency and duplicates | **Pass**: the same request replays (`replayed`) with an identical outcome; a new request on a resolved encounter returns `already_resolved` with the same outcome; no extra rows |
| Outcomes | **Pass**: trivia correctness is revealed only after resolution (correct = true or false as expected); moral and rare outcomes have no correctness; all outcomes are `simulated = true`, `payable = false`, money 0 and XP 0 |
| Balances and XP | **Pass**: citizen balance unchanged; TEST has no stored XP column |
| No persistence | **Pass**: walk steps, encounters, quiet steps, blocks, walk state, laps, admin audit, all balances, store purchases, category weights, encounter settings, walk settings and content state are identical before and after testing |
| Settings | **Pass**: category weights, cooldowns, trigger rate and walk settings are unchanged. The approved-weights check constraint refused a temporary in-transaction weight change, which rolled back; the tests then used real random rolls, with non-matching steps undone through savepoints |
| Security advisors | No new findings from this publication |

## 2026-11-25 — TEST final configuration for owner playtesting (Claude, Session 21)
Change: `imap_encounter_settings.allow_fixture_content` set from true to false (the only value changed).

| Check | Result |
|---|---|
| Fixture definitions and history preserved | **Pass**: 32 definitions (7 fixtures), 32 versions, 118 choices, 5 encounters, 16 quiet steps and 62 walk steps, all unchanged |
| Eligible pools for a citizen | **Pass**: trivia 25 (all approved, real), moral 0, rare 0 |
| Rollback-only walk of 79 steps through the real RPCs | **Pass**: 11 encounters, all real trivia. Quiet steps: moral 11 and rare 1 (`pool_exhausted`); MoneyTree, financial and crime `category_disabled`. No fixture served. Nothing persisted |
| Probabilities, cooldowns, frequency | **Pass**: trigger rate 5000 bp; weights 15/25/25/15/10/7/3; cooldowns trivia 30, moral 7, rare 30 (unchanged) |
| Rewards simulated and permanently non-payable | **Pass**: all encounters `simulated_never_payable` (database CHECK); outcomes `simulated: true`, `payable: false`, money 0 |

## 2026-11-25 — Trivia batch 001 on TEST: independent audit (Claude, Session 21)
Copilot reported the import. Claude re-checked everything below directly against TEST (read-only, plus one rollback-only test) and the private repository.

| Check | Copilot reported | Claude verified |
|---|---|---|
| 25 non-fixture trivia definitions, 25 unique keys, all approved, enabled, published | Yes | **Pass**; also version 1 sealed, one version each, selection weight 1 |
| Live content equals approved content | Not reported | **Pass**: 25/25 fingerprints and deterministic ids match |
| 100 choices; exactly 1 correct per encounter | Yes | **Pass**: 4 choices each, 1 correct each |
| Outcomes | Not reported | **Pass**: all `{}` (reward amounts deferred to Phase 5) |
| Approval hashes | Yes | **Pass**: 25/25 match final content; SQL byte-identical to regeneration |
| Publication history | Not reported | **Was empty**; now recorded (25 versions, TEST) |
| Browser roles cannot read definitions or choices | Yes | **Pass**: also encounters; all 8 encounter tables RLS deny-all |
| Functions, weights, trigger rate, cooldowns | Not reported | **Pass**: 20/20 function fingerprints match the migrations; values as approved |
| Fixture selection disabled | Not reported | Was on; **turned off at 22:26 UTC** (decision #118); see the final-configuration check below |
| No unexpected balance, citizen, walking, lap or encounter changes | Not reported | **Pass**: no writes since 19:14 UTC (before the 22:05 import); TEST has no XP column |
| Gameplay through real RPCs (rollback-only, fixtures off in the transaction) | Not reported | **Pass**: 19 steps, 2 real trivia; correct and wrong answers resolved; no leak before resolution; simulated and non-payable; reveal after resolution; replay idempotent; second submission refused; walking blocked while open; nothing persisted |
| Duplicate import prevented | Not reported | **Pass**: the importer reports nothing new to import |
| Public exposure (repository, history, Pages) | Files removed from `Claude outputs/` | **Pass**: no private content in any public commit; `Claude outputs/` never tracked and now gitignored; local `main` equals public `HEAD` |
| Refresh, reconnect and cross-device | Not reported | Server side **Pass** (same open encounter returned; walking blocked); UI behaviour unchanged since the Phase 3C owner checks; to be re-confirmed in the owner playtest |

## 2026-11-25 — Phase 3D.2 content tooling (Claude, Session 20)
Private content workspace tests (`npm test` there; synthetic content only, no real encounters):
| Check | Result |
|---|---|
| Required fields, approved limits (50/280/60/200), choice counts, answer and tier rules, categories, difficulties, key formats | Pass |
| Sources: missing, non-https and weak domains; an unverified answer cannot be approved | Pass |
| Unsupported mechanics (errors) and time-sensitive wording (warnings) | Pass |
| Duplicates: identical wording, the same fact reworded, same answer | Pass |
| Unique keys across batches; published versions immutable | Pass |
| Approvals bound to content hashes; only approved, current content importable; duplicate imports skipped | Pass |
| Cumulative difficulty targets land exactly on 102/136/102 | Pass |
| Generated SQL applied twice to an offline copy of `…0047`/`…0051`/`…0052` (PGlite): deterministic, idempotent, md5 fingerprint matches, changed content refused, answer table denied to `authenticated` | Pass |
| CLI end to end (validate, review, apply-approvals, import-sql, record-publication, inventory) | Pass |
| **Total** | **10/10** |

Trivia batch 001 (25 drafts): validator 0 errors, 0 warnings; duplicates 0. Answers were checked against sources found by web search in this session. The validator confirms a source is recorded, not that an answer is correct. The game repository suite was not changed (no game code touched).

## 2026-11-25 — Phase 3C closure (owner + Claude, Session 19)
**Owner manual verification: 15/15 PASSED** (physical phone, desktop, cross-tab sync, account isolation, offline recovery, encounter resolution).

Read-only TEST verification:
| Check | Result |
|---|---|
| Encounters | 5 (trivia 3, moral 2), all resolved; 0 open; 0 cancelled |
| Simulated and non-payable | 5/5 `settlement = simulated_never_payable`; outcomes `simulated: true`, `payable: false` |
| Balances | Checksum identical to the pre-Phase-3B baseline (`077a5f0b…`) |
| Walk blocks | 5 total, 0 open, 0 orphaned, 0 status mismatches; no open encounter without its block |
| Migration history | `…0051 imap_encounter_engine`, `…0052 imap_trivia_answer_reveal`; resolve function md5 `0856670b…` (as applied); roll function original |
| Fixtures | 7 fixture definitions, 0 non-fixture; all 5 encounters are fixture content; fixtures enabled on TEST only (default off; fixture file outside migrations; production never touched) |
| Categories | Only trivia, moral and rare enabled |
| Quiet steps | 16: disabled categories (MoneyTree 5, financial 4, crime 2, social 2) and moral `pool_exhausted` 3 (2 fixtures on 7-day cooldown) |

## 2026-11-25 — Migration 0052 on TEST (Claude, Session 18)
| Check | Result |
|---|---|
| Review | Diff vs deployed 0051 function: only the added `correct_choice_key` field |
| Local `npm test` | **158/158** (new `tests/imap-encounter-reveal.test.cjs`: 6 checks) |
| Local real-PostgreSQL concurrency (0051 + 0052) | 8/8 (25 simultaneous resolves → one committed outcome, same on every device) |
| Headless UI | 58/58 (now asserts "Correct answer: Paris" after a wrong answer and none after a correct one) |
| Apply on TEST | Atomic; `imap_resolve_encounter` md5 `0856670b…` and all 20 `imap*` functions identical to a local build; ACL, SECURITY DEFINER and search_path unchanged; history `…0052` recorded; TEST repo copy md5 `722995f8…` |
| **Remote rollback-protected test** | **PASSED**: no key before resolution (step, get_encounter, walk state); invalid choice, cross-citizen, unauthenticated and anon reveal nothing; wrong answer → key `paris`, correct false, $0; replay identical; second request → already_resolved, same outcome and committed choice; later read identical; citizen B sees nothing; correct answer → key = answer, simulated only; moral → no key; balances unchanged |
| Post-test residue | 0 encounters, 0 quiet steps, 0 audit rows, 0 blocks; walking progress (18 steps), balances and roll function unchanged; fixtures still on |
| Concurrency on TEST | Not run remotely (one connection per call); covered by the local real-PostgreSQL test |

## 2026-11-25 — Phase 3C encounter interface (Claude, Session 17)
| Check | Result |
|---|---|
| Fixtures on TEST | Loaded (file md5 `58c619fe…`); 6 published and sealed, draft unpublished; trivia 1 correct each; fixtures on; categories fingerprint unchanged (`6df78d16…`); 0 non-fixture content |
| `npm test` | **152/152** (adds 16 controller tests and the 0052 proposal test) |
| `tests/manual/imap-encounters-concurrency.cjs` | 8/8 |
| Headless UI, real game page via the TEST launcher with an in-page fake backend following 0051 (390×844 and 1440×900) | **58/58**: quiet step (no panel); automatic presentation; Take a Step blocked; camera unchanged; no extra request; category, title, body and choices shown; no outcome text before resolution; missing artwork → fallback; Confirm disabled until selection; Return to phone keeps it open; reopen restores it (same id, same camera); refresh restores it; selection indicator; submitting state; 4 rapid confirms → 1 resolution; wrong trivia → "Not quite", no reward or penalty; Continue unlocks walking; network failure → recovery → same request replayed (1 resolution); TEST-simulation label; correct trivia; cross-tab resolution → outcome + note; final-step encounter then daily limit; account switch hides the other citizen's encounter; category artwork shown when provided; no non-iMap RPCs; no page errors |
| Building navigation regression | 6 buildings × 2 viewports: Return to iMap, camera and square unchanged, 0 steps; no errors |
| Proposed 0052 (local only) | Answer key revealed only after resolution, frozen (replays identical), absent for moral; grants and definer settings unchanged |
| Not tested here | Live TEST gameplay in a real browser (owner manual procedure); a physical phone; midnight in the UI (covered by database tests: blocks survive midnight and stay resolvable) |

## 2026-11-25 — Phase 3B on TEST (Claude, Session 15)
| Check | Result |
|---|---|
| Restore to the project | 11 files written; no conflicts (all bases unchanged); md5 identical to `phase3b-encounter-backend.zip` |
| Suite on the project's own files | `npm test` **135/135**; encounter concurrency **8/8**; walking concurrency **7/7** |
| TEST pre-checks | TEST confirmed; `…0051` free; `…0047` functions identical; no conflicts; 0 open blocks |
| Apply `…0051` | Success (atomic); 20 functions and 98 constraints fingerprint-identical to a local build |
| Security verification | RLS 8/8, 0 policies, no browser table privileges, exact browser RPC set, admin cancel service_role only, all `search_path=""` |
| History / repo | `20261130000051` recorded; TEST repo copy md5-identical |
| Security advisor | No new issues beyond the intended deny-all RLS and designed RPCs; 3 unrelated pre-existing TEST findings noted |
| Remote functional test (forced rollback, retried after owner approval) | **PASSED**: trigger + block + no hidden data; direct table access, hook, admin cancel and block updates denied to citizens; blocked step; replay returns the same encounter; invalid choice; resolve (correct, `payable: false`, walking unlocked); resolve replay; already_resolved; quiet step (disabled category); quiet step (cooldown); cross-citizen isolation; owner cancel audited as `service_role`; balances unchanged. In-transaction: 2 encounters, 2 quiet steps, 1 audit, then rolled back |
| Post-test residue (vs pre-test baseline) | 0 encounters, 0 quiet steps, 0 audit rows, 0 walk blocks (0 open), 0 definitions, fixtures off; walking progress checksum identical (18 steps, 1 lap); balances checksum identical; no XP table on TEST; `imap_encounter_roll` md5 `3ef632b6…` (original); history `20261130000051 imap_encounter_engine` (latest) |
| Residual data | 0 encounters, 0 definitions, 0 open blocks immediately after application |

## 2026-11-25 — Phase 3B encounter backend (Claude, Session 14; local only)
| Check | Result |
|---|---|
| `npm test` (full regression) | **135/135 pass**: walking, navigation, assets and all earlier tests unchanged |
| `tests/imap-encounters-database.test.cjs` (PGlite, 0047 + 0049 + 0051 + fixtures) | **25/25** (23 engine subtests + 0048/0049 compatibility test) |
| Security | RLS on all 8 tables, 0 policies, no anon/authenticated privileges; service_role SELECT only; browser functions exactly get/take step, get/resolve encounter; admin cancel service_role only; all `search_path=""`; answer keys/encounters unreachable by direct table access |
| Configuration | Weights 15/25/25/15/10/7/3, 50% trigger, cooldowns 30/7/7/3/30 fixed by CHECK (including NULL loophole); financial/crime/social/MoneyTree can't be enabled |
| Selection | 14 boundary rolls map to the right category; quiet steps for 4 disabled categories (logged, step still counts, no reroll); exhausted pool quiet; drafts and disallowed fixtures never selected |
| Statistics (real CSPRNG, n = 200,000; bound 5σ) | Trigger 50% and all 7 category shares within bounds; small-range uniformity |
| Walking integration | Exactly one roll per accepted step; none on replay, blocked or stale; retry returns the same encounter or `null`; failure after the encounter insert rolls back the whole step (no step, encounter or block) |
| Resolution | Correct/incorrect trivia, moral hidden outcomes, rare; invalid choice, foreign id, unauthenticated, unregistered, missing request id; replay; already_resolved; request id reused → refused; version bump + `walk_changed` on `imap-walk:<uid>` |
| Immutability | Assigned encounter keeps its version after v3 is published; v3-only choice rejected; graded with the assigned key; version/choice update/delete/seal and identity changes refused; unpublishable version refused |
| Cooldowns | 30-day trivia (also across a new version), 7-day moral (6 d blocked, 8 d eligible), per citizen |
| Final step / midnight | Step-80 encounter: blocked shown before daily_limit; survives midnight; resolvable; new day only after resolution |
| Owner cancel | Browser refused; service role: audited (actor, reason, role), idempotent, no reward, walking resumes |
| Retention | 400-day deletion of finished encounters and quiet logs; open kept; audit kept; 30-day step pruning leaves encounters valid and blocking |
| Money/XP | Balances unchanged; every row `simulated_never_payable`; `payable: false` |
| `tests/manual/imap-encounters-concurrency.cjs` (real PostgreSQL 17.12) | **8/8**: 25 simultaneous steps → 1 encounter; 25 blocked clicks → nothing; 25 simultaneous resolves → 1 outcome, version +1; same request ×10 → 1 + 9 replays (step and resolve); resolve vs 10 stale steps → no deadlock, no step; two citizens isolated; 0 deadlocks; balances unchanged |
| `tests/manual/imap-walking-concurrency.cjs` | 7/7 (unchanged) |
| TEST (read-only) | `…0051` free (latest `…0050`); `imap_take_step`, `imap_after_step`, `imap_walk_state_json`, `imap_get_walk_state` md5-identical to repo `…0047`; no `imap_encounter*` objects; pgcrypto in `extensions`; pg_cron available; 0 open blocks |
| Not done | Nothing applied to TEST; no browser/UI testing (Phase 3C) |

## 2026-11-25 — Phase 2E manual verification (developer)
**PASSED** on desktop and mobile.

## 2026-11-25 — Phase 2E building navigation (Claude, Session 12)
| Check | Result |
|---|---|
| `npm test` | **110/110 pass** (adds 7 navigation tests) |
| Real game page (launcher, `app.js` + iMap, simulated backend), 390×844 and 1440×900 | For each of Fakebook, Voting, Lucky 7, Local News, Store and MoneyTree: app opens, Return to iMap shows beside Home without overlapping it, no app control under it; Return → iMap open, button hidden, **camera identical, square identical, 0 steps**, 1 state re-read |
| Opened from the phone | No button |
| Home from a building app | Home screen; button gone; next phone open has no button |
| Account switch | Button hidden; Return does nothing |
| Page errors | None |
| Not tested | Physical phone and live TEST for 2E (developer check) |

## 2026-11-25 — Phase 2D manual gameplay verification (developer)
**PASSED** — all 12 checks, including a physical phone, persistence, cross-tab sync and navigation. The only finding (no way back to iMap from building apps) became Phase 2E.

## 2026-11-25 — Phase 2D final verification (Claude, Session 10)
| Check | Result |
|---|---|
| `npm test` | **103/103 pass** (adds 2 launcher tests) |
| Launcher (container) | Serves TEST config, no production ref in page or config; `.env`, `.git`, `supabase/`, `tools/`, traversal → 404; refuses a production config |
| Real game page via launcher, headless Chrome, 1440×900 and 390×844 | Loads with no page errors; TEST banner; sign-in screen; `TyrannyIMap` + `TyrannyIMapWalk` loaded; client points at TEST (network to Supabase not reachable from the container, so no sign-in) |
| Check 8, account switch (simulated server, real `imap.js`) | Found the previous citizen's square stayed visible while the next citizen loaded. Fixed (#65): avatar hidden, HUD "— / 80", then the new citizen's square |
| Check 9, request id reused by another citizen (TEST, real accounts) | PASS — B sending A's id with A's version → `stale`; with B's own version → B's own new step 1. A's state unchanged. The pending id is stored per auth user, so a browser never resends it under another account |
| Check 10, signed-out preview | PASS (simulated server) — 0 server calls |
| `…0049` vs production policies | Compatible (decision #64) |
| **Checks 1–7, 11, 12 in the real game signed in to TEST** | **Not run.** Claude in Chrome wasn't connected, the built-in browser can't reach a server on the Mac that isn't running, and the container can't reach Supabase. Steps in the handoff |
| Physical phone | **Not tested** |

## 2026-11-25 — Phase 2C walking frontend (Claude, Session 9, TEST `lbudrtbplhztjsazbito`)
| Check | Result |
|---|---|
| `npm test` (full regression, incl. 13 controller tests) | **101/101 pass** |
| `…0049` policy on TEST (exact stored rule) | Own topic visible; other citizen's topic, balance topic and anon: 0 rows |
| Headless UI (Chrome, 390×844, simulated server) | Live HUD/labels; 6 rapid clicks → 1 request; stale → resync; 80th step → "Daily walk complete · Resets in h:mm:ss"; signed out → preview, 0 server calls; no page errors |
| **Authenticated browser test** (built-in browser, real supabase-js + real controller, TEST accounts A/B) | |
| Load persistent state / restore square | PASS |
| 8 rapid steps | PASS — exactly 1 server step |
| Close + reopen (stop/start) | PASS — same square |
| Second session of A steps → first session | PASS — `walk_changed` received, synced in ~0.1 s |
| Stale request (other session moved first) | PASS — `stale`, no step, view refreshed, "Updated from another tab or device" |
| Lost response, then retry | PASS — unresolved, server took 1 step; retry `replayed`, still 1 |
| Daily limit (A set to 79 by SQL) | PASS — 80th `moved`, laps 2/2, can_step false, countdown 7.26 h to 00:00 UTC; client sends nothing more; server refuses with `daily_limit` |
| Reset (walk day moved back by SQL) | PASS — new day, 80 left, square 1; next step `moved` |
| Citizen B | PASS — sees only own state; table read denied; joining A's private channel → `CHANNEL_ERROR` |
| Refresh preservation | Covered by the controller test (pending id in sessionStorage) and server persistence; not re-run in the real game page |
| Entering a building | No walking call is made (UI code path); stays covered by stop/start check |
| Artwork, zoom, pan, manifest | `imap-assets` tests pass; map code unchanged apart from the walk wiring |

Found and fixed: a non-transient database error (seen when the reset was simulated without moving that day's step log) was being retried forever. Now shows "Walking unavailable" (decision #60). The SQL simulation was corrected by moving test account A's rows to the previous day.

Not tested: the full game page (`index.html`) signed in to TEST on a real phone. Claude in Chrome wasn't connected, and the built-in browser can't open local files.

## 2026-11-25 — Remote TEST verification (Claude, Session 8, Supabase MCP, project `lbudrtbplhztjsazbito`)
| Check | Result |
|---|---|
| Project identity | History = the 16 TEST versions; no casino, journal or XP tables (production has them) |
| Installed objects vs repo `…0047` | 6/6 function bodies and 31/31 constraints identical (md5) |
| Security | RLS on 5/5 tables, 0 policies, 0 anon/authenticated table grants; service_role SELECT + UPDATE(walking_enabled, updated_at); all functions `search_path=""`, owner postgres; only the 2 RPCs executable by authenticated; none by anon; no triggers |
| Cleanup job | `imap-walk-steps-cleanup`, `23 3 * * *`, active, 30-day DELETE (pg_cron 1.6.4) |
| 42883 error | From running `…0048` contents at 06:33 UTC (postgres logs); rolled back, no trigger created |
| **Walking test on TEST** (security grants, initial state, 80 sequential steps, laps at 40/80, step 81 refused, 2 lap records, midnight reset, block survives reset, replay, stale, delayed day, cross-citizen, pause, unauthenticated refused) | **PASS** (forced rollback) |
| After the test | 0 state / 0 steps / 0 laps / 0 blocks, walking_enabled = true, 0 stray `walk_changed` messages |
| Security advisor | iMap findings intentional (see decision #57); others pre-existing and unrelated |
| Migration history | `20261130000047 imap_walking_engine` recorded; `…0048` not applied, not recorded |


## 2026-11-24 — Migration split (Claude, Session 7)
| Check | Result |
|---|---|
| Full regression `node --test tests/*.test.cjs` (PGlite 0.6.0) | **88/88 pass** (50 pre-existing + 38 iMap) |
| `imap-walking-database.test.cjs`: 0047 only, **no activity journal present** | 18/18 subtests pass; confirms no `world_activity` and no trigger on lap completions |
| `imap-lap-activity.test.cjs` (0048) | Fails cleanly without the journal; exactly one trigger; re-apply refused; 80 steps → exactly 2 feed records (actor = subject = citizen), no steps, no other journal entries, balance unchanged; cleanup adds nothing |
| Concurrency, real PostgreSQL 17.12, engine only | 7/7 pass |
| `supabase/tests/imap_walking_test.sql` on engine-only PostgreSQL 17.12 | Passes; 0 rows left |
| Preflight on local PostgreSQL 17.12 (before / after 0047) | Correct verdicts; history with names parsed. pg_cron shows STOP locally only because the extension isn't installable here. |


## 2026-11-24 — Phase 2B TEST verification (Claude, Session 6)

| Check | Result |
|---|---|
| TEST repo / project | Found `…/tyranny rise to power - TEST`, linked to `lbudrtbplhztjsazbito` ("Store TEST", PG 17.12). Distinct from production `msbaewlbbipflcmvjkjf` (different organization). |
| **Full regression suite** `node --test tests/*.test.cjs` (PGlite 0.6.0, Node 22, mirror of the current repo) | **83/83 pass**: activity XP, leveling DB, leveling UI, live balance, moderator visibility (50 pre-existing) + iMap assets, clock, geometry, walking DB (33) |
| Migration file comparison, TEST vs production | 21 identical; 4 different content (`…0003`–`…0006`); 3 TEST-only reusing version numbers (`…0007`–`…0009`); production `…0010`–`…0046` absent |
| `…0047` on a TEST-shaped database (no journal / no pg_cron), PGlite | Fails with "function public.capture_world_activity() does not exist" or 'schema "cron" does not exist'; **0 objects left** (atomic) |
| `…0047` on a production-shaped database | Applies |
| Activity-feed compatibility | Uses the existing `capture_world_activity(category, label, fields, actor_field)` contract and trigger name; existing `world_activity_test.sql` (≥ 38 triggers) still satisfied |
| Cleanup mechanism | Real pg_cron job created by the migration; its DELETE executed in tests; lap records untouched |
| Read-only preflight `supabase/tests/imap_walking_preflight.sql` on local PostgreSQL 17.12 | TEST-shaped → NOT READY (pg_cron, journal missing); production-shaped → journal OK; after `…0047` → reports existing objects. Leaves 0 objects. (pg_cron shows missing locally because the extension can't be installed in the local server.) |
| **Not done** | Anything on the real TEST project: no remote access from this environment, and the prerequisites are missing. |


## 2026-11-24 — Phase 2B walking backend (Claude)

**Remote migration: NOT applied.** The only linked Supabase project (`msbaewlbbipflcmvjkjf`, "tyranny-rise-to-power") is the one the live game connects to, so it's treated as production. No TEST project was found. Nothing was run against any Supabase project.

### Database tests — `tests/imap-walking-database.test.cjs` (PGlite 0.6.0, in `npm test`): **18/18 pass**
Each run uses the real migration and the real `world_activity` journal from migration 43.

| # | Check | Result |
|---|---|---|
| 1 | Security review: RLS on all 5 tables, no policies, no anon/authenticated table privileges, `service_role` can't insert/delete/truncate; all 6 functions pin `search_path=""`; only `imap_get_walk_state` / `imap_take_step` executable by `authenticated`, nothing by `anon`; SECURITY DEFINER exactly where needed; no browser function takes a citizen id; cleanup job registered | Pass |
| 2 | Unauthorized database writes (anon, authenticated, service_role) on state, steps, laps, settings, blocks and helpers | Refused (42501) |
| 3 | Not signed in (28000), no citizen profile (P0002), missing request id / version / walk day (22023) | Pass |
| 4 | Initial walking state: square 1, 80 steps, version 0, today's UTC day; reading creates no row | Pass |
| 5 | Sequential movement: 1→2→3→4, version increments, realtime `walk_changed` only on that citizen's private topic | Pass |
| 6 | Duplicate requests: same click resent after success (lost response) → `replayed`, same step, no second move | Pass |
| 7 | Stale state rejection: second tab with older view → `stale` / `version_changed`, gets fresh state | Pass |
| 8 | Lap 1 at step 40 (40→1), lap 2 at step 80, step 81 refused (`daily_limit`); step numbers exactly 1–80 | Pass |
| 9 | Unique lap completion records (2; duplicate insert refused); owner activity feed has exactly the 2 laps and no steps | Pass |
| 10 | No money or XP (balance unchanged, no account activity) | Pass |
| 11 | Midnight UTC reset → square 1, 80 steps, first step is step 1 | Pass |
| 12 | Delayed requests across midnight: previous-day click refused (`day_changed`); request that started before midnight after another tab reset refused; retry of an already-processed click still replays | Pass |
| 13 | Unresolved walking block stops movement and survives the reset; only one open block; walking resumes after resolution | Pass |
| 14 | Cross-citizen access: B's actions don't change A; request ids are per citizen | Pass |
| 15 | Walking pause setting (service_role) → `disabled`, no step recorded; resume works | Pass |
| 16 | 30-day cleanup: old steps deleted, lap records byte-identical, no feed noise, cleaned-up request re-sent → refused (no step) | Pass |
| 17 | Constraints reject impossible data even from trusted code (wrong square, >80 steps, non-sequential step, 41 squares, 3 laps) | Pass |
| 18 | Deleting a citizen removes all their walking data | Pass |

### Concurrency — `tests/manual/imap-walking-concurrency.mjs` on a real **PostgreSQL 17.12** server: **7/7 pass, 3 consecutive runs**
| Check | Result |
|---|---|
| Brand-new citizen, 10 tabs take the first step at once | 1 moved, 9 stale |
| 25 tabs click at the same instant with the same view (requests held at the row lock, then released together) | 1 moved, 24 stale (`version_changed`), 1 step |
| The same click retried 12 times simultaneously | 1 moved, 11 replayed, all the same step |
| 8 tabs walk as fast as possible until the limit | Exactly 80 steps, numbered 1–80, squares sequential, 2 laps, only moved/stale/daily_limit results |
| Step 81 from 10 tabs at once | 10 × daily_limit |
| Two citizens walking simultaneously | Independent, no blocking |
| Deadlocks / errors | 0 |

### TEST-project script — `supabase/tests/imap_walking_test.sql`
Verified on local PostgreSQL 17.12: passes and leaves 0 rows (rolls back). **Not yet run on Supabase.**

### Not done in this phase
- Remote apply (no TEST project); realtime delivery on real Supabase; the full `npm test` suite on the developer's Mac.
- Frontend integration (Phase 2C).


## 2026-11-24 — Phase 2A walking engine proposal (Claude)

| Test | Result |
|---|---|
| Draft database test `docs/imap/proposals/imap-walking-database.test.cjs` against the draft migration, on PGlite 0.6.0 (throwaway in-memory PostgreSQL, Supabase-like roles and default grants, stubbed `auth.uid`, `realtime.send` and `cron.schedule`) | **15/15 pass** |
| Checks covered | Browser access denied to tables and helpers; auth and input errors; initial state; one square per step; realtime signal only to the owner; request-id replay; stale second tab; lap 1 at step 40, lap 2 at step 80, step 81 refused; lap rows with no reward; balance unchanged; midnight UTC reset to square 1; citizens independent; block stops movement across the reset; one open block max; admin pause; impossible data rejected by constraints; account deletion cascades |
| Not yet tested | True parallel transactions (PGlite is single-connection). Needs a disposable Supabase project. The frontend integration isn't built yet. |
| iMap frontend tests (`tests/imap-*.test.cjs`) | Unchanged, 24/24 (no frontend changes this session) |

During development, two draft-test failures were traced to the test's own "yesterday" simulation (it moved state but not that day's step history). The test was fixed; the migration was not changed.


## 2026-11-24 — Phase 1C asset integration architecture (Claude)

### Automated
| Test | Result |
|---|---|
| `node --check imap/imap.js` and `imap/imap-assets.js` | Pass |
| `node --test tests/imap-*.test.cjs` — 24 tests: geometry (7), clock (7), assets (10). Assets: shipped manifest valid and complete, all entries empty, default placement matches Phase 1 hotspots and labels, overrides, bad values ignored, billboard screens, unknown keys rejected, sprite picking by shape with rotation, validation messages, path resolution. | 24/24 pass |
| Existing suite (`npm test`) | Not run here (needs your `node_modules`). |

### Headless browser (Chrome, 390×844)
| Check | Result |
|---|---|
| Shipped manifest (no artwork): city renders with vector art, no asset activity, no errors | Pass |
| Test manifest with placeholder images: landmark image (Fakebook), night overlay, billboard artwork with screen refit, tree prop, asphalt texture, 12 ordinary sprites | All `loaded` |
| Deliberately missing landmark file (Store) | Falls back to vector art with a console warning. Only error is the expected "file not found". Pass |
| Ordinary sprites: chosen by shape, bottom-aligned, not stretched | Pass (visual check) |
| Independence after swapping art: 40 squares, 12 hotspots, tapping the swapped building opens its panel, preview steps move the avatar, `setLabel()` changes a label | Pass |
| `?imapAssets=off` forces vector art | Pass |

The placeholder test images were throwaway files and are not in the project.


## 2026-11-24 — Phase 1B visual refinement (Claude)

### Automated
| Test | Result |
|---|---|
| `node --check imap/imap.js` | Pass |
| `node --test tests/imap-geometry.test.cjs tests/imap-clock.test.cjs` — 14 tests. Geometry unchanged (40 squares, closed loop, 12 locations). Clock: 4-hour day, 10 s per game minute, same result on every device, server-offset support, daylight 6 AM–6 PM, smooth darkness 0–1, 12-hour format. | 14/14 pass |
| Existing suite (`npm test`) | Not run here (needs your `node_modules`). Phase 1B only changed `imap/`, `tests/` and `docs/`. |

### Headless browser (Chrome, 390×844, iMap with stand-in player data)
| Check | Result |
|---|---|
| Renders with no console errors | Pass |
| SVG elements | ~4,010 (Phase 1: ~1,500) |
| City build time | ~0.2–0.5 s |
| 60 animation frames of panning | ~1.05 s (≈57 fps in headless software rendering) |
| Day / dusk / night lighting previews | Pass (screenshots supplied to developer) |
| Auto mode follows the 4-hour game clock (HUD "Game time") | Pass |
| Preview steps, building taps, Coming Soon, drag and wheel zoom (Phase 1 checks re-run) | Pass |

### Not yet tested (developer to do)
- Real phones: pan and pinch smoothness with the heavier city (especially older Android phones), and how the night glow looks.
- Inside the real app while signed in.


## 2026-11-24 — Phase 1 (Claude)

### Automated
| Test | Result |
|---|---|
| `node --check app.js` and `node --check imap/imap.js` (syntax) | Pass |
| `node --test tests/imap-geometry.test.cjs` — 7 tests: 40 squares, unique positions, closed loop (40→1), no overlaps, all 12 locations, Stock Exchange locked, building→app mapping, blocks inside the loop | 7/7 pass |
| Existing suite (`npm test`) | **Not run.** It needs `node_modules` on the developer's machine. iMap doesn't change any code those tests cover. Run `npm test` locally to confirm. |

### Headless browser (Chrome, 390×844 phone viewport, iMap loaded with stubbed player data)
| Check | Result |
|---|---|
| iMap opens; city, path, labels, HUD render; no console errors | Pass |
| Day / dusk / night lighting switch | Pass |
| Take a Step ×5 moves avatar along the loop, including around the top-right corner | Pass |
| Tapping Store opens building panel; "Open Store" calls `openApp('store')` and closes iMap | Pass |
| Tapping Stock Exchange shows Coming Soon screen | Pass |
| Mouse drag pans without triggering a building tap | Pass |
| Mouse-wheel zoom | Pass |
| Bug found and fixed: opening a panel scrolled the whole overlay up (focus on off-screen button). Fixed with `preventScroll` and hiding closed panels. | Fixed, re-tested |

### Not yet tested (developer to do)
- Real phone: pinch-to-zoom, pan, panel taps (iOS Safari, Android Chrome).
- Inside the real app while signed in: iMap icon on home screen, real balance/level/XP/avatar in HUD, Return to Phone.
- Performance on an older phone.

## 2026-12-01 — Phase 4 MoneyTree encounter local verification

Scope: local repository and disposable PGlite databases only. No Supabase project was contacted and no migration was applied remotely.

| Check | Result |
|---|---|
| Complete `npm test -- --test-reporter=spec` final run | **179/179 passed**, 0 failed, 0 skipped/cancelled (102 top-level entries), after table-backed exclusive-question authorization and simulated-approval XP suppression. |
| Focused Phase 4 SQL/controller suite | **21/21 passed** before the final transaction-token refinement; then updated Phase 4 behavior suite passed **15/15**. Coverage includes exact association, atomic submission/unlock, retry, automatic rejection, moderation approval/rejection/payment guards, ordinary MoneyTree payment and XP regressions, simulated XP suppression, exclusives, replacement/cancellation, grants, ownership, search paths, RLS and unforgeable direct-exclusion assertion. |
| Function authorization audit | Passed locally: `postgres` ownership, fixed empty search path and expected SECURITY DEFINER status; anonymous execution denied; player submit/moderation authenticated-only; trusted question/recovery RPCs service-role-only. Database tables have RLS and no browser table privileges. |
| Exclusive prompt paths | Passed static/local checks: standard list, individual feed and dashboard filter them; ordinary SQL contribution insert is denied; assigned encounter submission remains server-authoritative. |
| Category and generic resolver | Passed PGlite: MoneyTree category remains disabled after 0053–0055; generic resolver cannot resolve it using old or mismatched contributions. |
| Browser preview | Actual encounter controller/view, in-memory RPC only. Desktop 1440×900 and mobile 390×844 checked; mobile has no horizontal overflow. Question, 25-word counter, server rejection/cooldown message, lost-response retry/replay, resolved no-payment state, immediate-unlock status, refresh reconciliation and Return to phone control inspected. Not an authenticated TEST account playtest. |
| Independent-session concurrency | **Not run.** PGlite calls share one backend. `tests/manual/imap-moneytree-concurrency.mjs` is prepared for later authorized TEST use with two separate RPC requests and a dedicated disposable account. |
| Migration sequence/dependencies | Local sequence 0053 → 0054 → 0055 applies in the PGlite migration suite. 0053 adds only nullable question-order compatibility fields/index if absent, accommodating the TEST repository's missing production `…0028`. TEST repository includes core MoneyTree/validation/moderation/reward files and iMap 0047/0049/0051/0052; remote applied history remains unverified. |
| TEST / production changes | None. No remote DB access, migration, deploy, push, OS dependency install or private content repository access. |

### TEST release gate (initial local-only preparation; superseded by the controlled deployment record below)
1. Owner runs the read-only migration preflight in the TEST dashboard and confirms project ref `lbudrtbplhztjsazbito`; no production endpoint.
2. Verify actual applied history and function/table signatures for 0051 prerequisites, citizens/auth, MoneyTree question/contribution schema, canonical submission validation (including 25-word minimum, duplicates and two-minute cooldown), moderator pipeline and reward ledger. Stop if any dependency is absent or diverged.
3. Obtain explicit deployment authorization, then apply only 0053, 0054, 0055 in order in the TEST project. Immediately verify the category remains disabled and RPC security settings.
4. Activate only for isolated TEST after the read-only checks; use a dedicated disposable account. Exercise normal MoneyTree and iMap cases, run the manual two-session race harness, then confirm the winning simulated contribution is rejected and no reward ledger or balance change occurred.
5. Disable MoneyTree category on any anomaly. Preserve encounter/contribution audit history; do not delete migration history or import production migrations to fix drift.
6. Any server wrapper for service-role-only exclusive-question creation/recovery must derive creator/operator attribution from verified server-side authorization, not trust caller-supplied identity fields.

## 2026-11-25 — Controlled Phase 4 TEST deployment and verification

Target was verified as TEST project `lbudrtbplhztjsazbito` before each database operation. The production project ref was not used. No unrestricted push, production operation, GitHub push, private content-repository access, or system dependency install occurred.

| Check | Result |
|---|---|
| Pre-deployment read-only preflight | **Pass with manual review item:** PostgreSQL 17.12; history through 0052; 0051 prerequisites and MoneyTree tables/functions/reward ledger present; category disabled; direct MoneyTree table access denied; 0053–0055 free; no later migration versions. |
| Live canonical submission validation | **Manually verified:** live `submit_moneytree_contribution` enforces required request id, exact-payload replay, duplicate normalized content prevention, at least 25 words for question answers, two-minute contribution cooldown, active question/type checks, and same-discussion contributor alternation. Validation function uses SECURITY DEFINER with fixed TEST baseline search path `public, pg_temp`; Phase 4 calls it unchanged. |
| Live moderation/reward baseline | **Verified:** moderator membership is checked; ordinary approvals add a $10 MoneyTree reward-ledger row and balance credit. TEST has no `capture_activity_xp`, XP rules or XP ledger, so no unrelated XP migration was installed. |
| Applied migration sequence | **Pass:** 0053 `imap_moneytree_phase4_integration`, 0054 `imap_moneytree_atomic_submission`, 0055 `imap_moneytree_questions_recovery`, each applied separately with explicit `--project-ref lbudrtbplhztjsazbito` and accurately recorded in `supabase_migrations.schema_migrations`. No broad production history imported. |
| Post-deployment preflight | **Pass:** complete 0053–0055 sequence, no unexpected later versions, category still disabled, four Phase 4 RPC owner/SECURITY DEFINER/empty-search-path checks pass; optional XP row is `N/A (XP subsystem absent)`. Validator body check remains labeled `REVIEW` by design, but was manually audited as above. |
| Final local regression after dashboard count fix | **179/179 passed**, 0 failures/cancellations/skips (102 top-level test entries); Phase 4 behavior suite **15/15 passed**. |
| Deployed Edge Functions | `get-moneytree-discussions` v1, `get-moneytree-feed` v1, `get-moneytree-dashboard` v2, all ACTIVE on TEST. Only these three functions were deployed. Dashboard history and pending-count/earnings both exclude exclusive questions. |
| Edge access boundary | OPTIONS from `http://localhost:8787`: **204**, matching allow-origin. Production Pages origin `https://vslscreations.github.io`: **403**, no allow-origin. Unauthenticated GET from local launcher: **401** for all three endpoints. |
| TEST rollback-only database integration | **PASS — 11 scenario groups:** block remains open for invalid input; generic resolver refused; direct canonical submission to exclusive question refused; foreign citizen receives not-found; unavailable question replacement preserves encounter and exclusive marker; short answer rejected with no contribution/unlock; valid answer exactly linked, resolves atomically and immediately unlocks with simulated money/XP 0; same request replays one contribution; simulated approval changes neither balance nor MoneyTree ledger; ordinary MoneyTree approval retains the $10 ledger/balance credit; simulated moderation rejection does not re-lock walking or pay. Uses real deployed RPC bodies and rolls back all data/config changes. Script: [imap_moneytree_phase4_rollback_behavior.sql](../../supabase/tests/imap_moneytree_phase4_rollback_behavior.sql). |
| Published iMap content/settings after deployment | **Unchanged:** approved library remains 340 trivia / 115 moral / 45 rare with the previously verified fingerprint `cd6a3dcfbe73fe724f8b731c61436127`; 7 existing fixtures retained and `allow_fixture_content=false`; weights/cooldowns and 50% trigger rate unchanged. Follow-up provisioning retained 15 ordinary and 15 exclusive TEST questions. The approved definition count is now 501 because the 0053 MoneyTree default definition is included; the published 500-entry content library is unchanged. |
| Local TEST build | `npm run dev:test` launched at `http://localhost:8787`; page title is TEST-marked and banner confirms `lbudrtbplhztjsazbito`. |
| **Independent-session concurrency** | **Passed in follow-up:** two independent authenticated PostgREST calls against a real assigned TEST MoneyTree encounter produced exactly one `resolved` and one `already_resolved`; replaying the winning request returned the same contribution. Concurrent `approved`/`rejected` moderator calls serialized to one success. The resulting simulated contribution was approved, remained unpaid, had no reward-ledger entry, and walking was unlocked. |
| TEST Auth provisioning access | **Resolved for TEST:** authenticated Supabase CLI `projects api-keys --reveal` supplied TEST keys directly to a Node process; values were not printed. Random passwords were rotated and used only in process memory. Two email-confirmed tagged disposable users/citizens were created through Auth Admin + `create-citizen`; moderator membership used the trusted service-role grant. No credentials were persisted or shared. |
| **Owner playtest readiness** | **Server-side gates passed; full-app UI remains unverified.** TEST retains 15 ordinary plus 15 exclusive questions, two disposable users and one moderator. The MoneyTree category is enabled with weight 1500 and null cooldown; all other categories/settings and fixtures are unchanged. |
| Final safety state | TEST-only read-only audit found 500 published library entries unchanged (340/115/45), 7 existing fixtures retained with fixture selection false, 15+15 active temporary questions, two confirmed tagged users, one moderator membership, no open encounter/block, and no reward ledger entry for the simulated contribution. No production operation occurred. |

### Remaining TEST action
- Authenticated full-app browser playtest is still pending. The app opened in the integrated browser with the TEST banner/title, but that browser could not reach the local one-use session bridge, and no password/token was sent through browser-tool arguments. Use an owner-controlled TEST session at `http://localhost:8787` to verify the encounter UI, validation feedback, refresh recovery, phone return, and ordinary MoneyTree surfaces. Do not use production Pages.
- The temporary test account passwords were deliberately random, memory-only, and discarded. Create a fresh owner-controlled TEST login or use a secure owner-managed credential reset; never recover or publish credentials from logs.

## 2026-11-26 — Phase 5B reward infrastructure (Claude)
### Automated (local)
- `node --test tests/imap-rewards-database.test.cjs` (PGlite; TEST-like schema + Copilot 0053–0055 unchanged + both Phase 5B migrations): **22 pass, 0 fail**. Covers:
  - Defaults and locks; browser/service grants; balance-guard forgery.
  - Payouts off (no pay, laps unpaid); encounters created before activation never paid; admin switch audit/replay.
  - Correct trivia pays once with replay/`already_resolved`; incorrect trivia; every moral tier; rare exceptional; level-up cash once.
  - Emergency stop → `withheld`; settlement immutability and forgery; fixture and unmapped content; disabled XP rule.
  - Laps $20 + 5 XP ×2 with daily limit and replay; insert-only ledger/tier map; MoneyTree encounter (no iMap bonus); citizen-deletion cascade; compatibility no-op.
  - Production-like lap audit variant.
- `node --test tests/imap-rewards.test.cjs`: **6 pass, 0 fail**.
- `node tests/manual/imap-rewards-concurrency.cjs` (embedded PostgreSQL 17, 12 parallel connections): **6/6** in each of 3 consecutive runs. Covers:
  - 12 parallel resolutions with different request IDs: one payment.
  - 12 parallel retries of the same request: one payment, identical outcomes.
  - Parallel lap-completing steps: one move, one lap payment.
  - Cross-citizen settlement + concurrent XP awards: no deadlock, no lost update, level-up once.
  - Emergency stop racing resolution: paid or withheld, never partial.
  - Ledger/XP reconciliation.
### TEST (lbudrtbplhztjsazbito), rollback-only
- One batch: compatibility migration + settlement migration + tier map loader + `supabase/tests/imap_phase5b_rollback_behavior.sql`, ending in a forced exception. Migrations applied cleanly over live TEST schema (including Copilot's deployed Phase 4).
- Tier map:
  - 814 rows; trivia tiers common 102 / moderate 136 / high 102.
  - 0 approved encounters or choices without tiers.
  - Library key/choice hashes matched.
  - Tier-map fingerprint `504157fc…` equals the private full SQL path.
- Payouts off: a real moral encounter stayed simulated, with no reward block, no balance change and no ledger rows.
- Payouts on: 6 real library encounters settled:
  - Results: trivia moderate $6/2 XP, moral high $15/3 XP, trivia incorrect $0, trivia common $3/1 XP, and two moral no-reward-tier.
  - In every case the outcome matched the ledger, balance and XP deltas were exact, there was one ledger row each, and replay and second submission did not pay.
- Lap: $20 + 5 XP, `reward_status` `paid`.
- Emergency stop: the next encounter was `simulated_never_payable`.
- Other citizens: balance delta 0, laps unchanged.
- Installed function fingerprint matched the local reference (`a6ccaa05…`).
- Post-check: no reward tables, the original settlement CHECK and the original balance guard; nothing persisted.
### Not yet tested
- Authenticated full-app browser display of real rewards (frontend wiring deferred until Phase 4 closes).
- Applied (committed) TEST deployment and owner playtest with payouts enabled.
## 2026-11-26 — Phase 5C financial settlement (Claude, local only)
- **`node --test tests/imap-financial-settlement-database.test.cjs`** (PGlite; Copilot's 0053–0055 and `20261201000002` unchanged, plus 5B and `20261201000010`; financial/crime enabled only in the disposable database): **18 pass, 0 fail**. Covers:
  - Locked configuration; `unresolved` rounding default; Petty Crime as the only class.
  - All 10,000 rolls mapping exactly to 4000/3000/2000/1000 (crime) and 1000/3000/2000/2000/2000 (investment).
  - Per-stake EV for $1–$100 per rounding option: exact cents 95.00% for all stakes; floor 70–95%; half-up 95–120%; half-even 93.33–100%.
  - Stake rule at 13 balances.
  - Effect-map guards.
  - Payouts off: crime, investment and moral-loss encounters stay simulated with no money moved.
  - Every moral tier at seven balances.
  - Every crime outcome at $0, $10, $100, $500, $1,000, $5,000, $10,000 and $100,000.
  - Rounding and cap thresholds (for example $1,234.56 → $24 / $61 / $100; $999.99 → $99; $4,999.99 → $99; $5,000 → $100).
  - Investments: withheld while rounding is unresolved; every outcome at $1,000, $35 (odd $3 stake → $4.50), $5 (minimum $1) and $100,000 (cap $100); below-minimum; decline.
  - One-open enforcement with full rollback; duplicate requests.
  - Emergency stop: withheld, no loss.
  - The negative-balance guard; browser and service access denied.
  - Summary net, and unchanged 5B gains, walking, stale and replay behavior.
- **`node --test tests/imap-rewards.test.cjs`:** 8/8, including Copilot's UI-wiring test.
- **`node tests/manual/imap-financial-concurrency.cjs`** (embedded PostgreSQL 17, separate connections): **6/6** in each of 2 runs. Covers:
  - Crime racing an overdraft-guarded purchase, serialized with no negative balance (8 rounds).
  - 12 parallel investment acceptances: one settlement.
  - 12 parallel retries of one crime request: one loss.
  - Emergency stop racing crime and investment: settled or withheld, never partial.
  - 100,000-draw CSPRNG chi-square (crime 1.87–3.07; investment 2.34–3.24; thresholds 16.27 / 18.47).
  - Ledger reconciliation.
- **`node tests/manual/imap-rewards-concurrency.cjs`** (5B, now with Copilot's bridge): 6/6 in each of 2 runs.
- **Combined regression, `node --test tests/*.test.cjs`** (23 files, current repository including Copilot's integration and Phase 5C): **227 tests, 227 pass, 0 fail, 0 cancelled, 0 skipped**.
- Not run: TEST database verification for 5C (no remote access in this assignment).

## 2026-11-26 — Phase 5C final rules and private content (Claude, local only)
Migration `20261201000011_imap_phase5c_final_settlement.sql` (forward-only; `…010` unchanged).
- **`tests/imap-financial-settlement-database.test.cjs`** (PGlite, rewritten for the final rules): **21 pass, 0 fail**. Covers:
  - Locked configuration (`randomized_dollar`, $10 minimum balance, config version 3).
  - Every stake $1–$100: exact expected return 95.00% under randomized rounding; coin drawn only for fractional returns.
  - Eligibility below, at and above $10 ($9.99 / $10 / $10.01 …); quote recorded at offer; quote vs confirmation when the balance rises or falls (never charges more than quoted; below $10 at settlement → no payment or loss).
  - Every outcome × coin; persisted rounding; retries return the stored outcome with no new draw.
  - Profit-XP thresholds ($1, $5, $6, $15, $16, $49, $50+); break-even, negative and declined → 0 XP; level-up cash in the same settlement.
  - Petty Crime at all balances; avoidance +1 XP; a losing outcome that rounds to $0 → no XP; $100 cap.
  - Moral loss tiers and limits; emergency stop (gains, losses, laps, XP forfeited); replay and duplicates; cross-session signals; content guards; simulated exclusion; unauthorized access; walking regression.
- **`tests/imap-rewards.test.cjs`:** 8/8.
- **`tests/manual/imap-financial-concurrency.cjs`** (embedded PostgreSQL 17): **8/8** in each of 3 runs. Adds investment racing a purchase (stake revalidated, never above the quote) and a 200,000-draw rounding check (coin χ² 3.92; mean gross/stake 0.9519). Distributions χ² 9.55 (crime) within thresholds.
- **Other real-PostgreSQL suites:** rewards 6/6, encounters 8/8, walking 7/7.
- **Combined regression `node --test tests/*.test.cjs`** (23 files): **230 tests, 230 pass, 0 fail, 0 cancelled**.
- **Private content (private repository, `scripts/verify_import_sql.cjs`, PGlite with every migration through `…011`):** 13/13 — new batches import on top of the 25 original files; all version-1 rows, choices and tiers byte-identical; second full run changes nothing; the original tier file refuses to re-run after version 2 publication; complete tier/effect mappings; 60 financial (one investment, ≥1 decline, no tiered cash); 40 crime (all Petty, 82 choices); 22 moral version 2 with 25 loss choices; no effects on trivia/rare; no duplicate titles among new content; categories still disabled; a tampered mapping is refused. Regenerating the SQL is byte-identical. Private tool tests 14/14. Original tier map unchanged (md5 3e803a17…).
- Not run: anything remote. No TEST import, no migration applied, payouts off.

## 2026-12-01 — Final Phase 5 settlement hardening (local only)
- Added local migration `20261201000012_imap_immutable_settlement_terms.sql`: payable encounters snapshot reward tiers, XP amounts, moral/crime limits and outcomes, investment odds/stake/rounding, and MoneyTree award terms at creation. Settlement consumes the snapshot while respecting current payout and XP pause switches, current balance safety, quote revalidation, and canonical MoneyTree moderation. Migration refuses to infer terms for open payable encounters or pending unsimulated payable MoneyTree contributions.
- Added local migration `20261201000013_imap_phase5_category_unlock.sql`: category constraint permits future financial/crime activation only; it does not enable categories, change weights/cooldowns, or permit social.
- Focused PGlite suite: **24/24**. Coverage includes post-creation configuration mutations, snapshot immutability and privacy, disabled XP behavior, category gate/weights, MoneyTree $10 + 5 XP approval and emergency stop.
- Real PostgreSQL 17.12 concurrency/RNG harness: **9/9**, including concurrent settlement and live investment configuration mutation; saved multiplier and XP remained authoritative.
- Maintained MoneyTree rollback SQL now checks that simulated moderator approval creates no balance/XP payment and ordinary approval remains exactly $10 + 5 XP.
- Full project regression `npm test`: **233/233**, 0 failures, cancellations, or skips.
- SHA-256: migration 12 `9afb9a4fd1780170b3b989b140d02db44babea888713fab56d5f80aef5d07732`; migration 13 `5c270c93c81d75d97cff5bd2eb35e10b9cb108b91324e14fbe8bff41194b7655`.
- TEST read-only precheck found no open payable encounters, no resolved payable encounters, and no pending unsimulated linked payable MoneyTree contributions. Payout and financial/crime/social flags remain off.
- Neither draft migration was applied remotely. No payout/category activation, content publication, production access, deployment, or push occurred.
