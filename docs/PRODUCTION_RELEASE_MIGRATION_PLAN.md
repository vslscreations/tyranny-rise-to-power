# Production Release Candidate: Migration and Rollout Plan

Status: **preparation only**. Production schema/history were not inspected, and nothing was applied or deployed. The inventory below is the release-candidate delta relative to authoritative main checkpoint `09cb88b`; it is not a claim that every version is unapplied in Production.

Reference: [`/Users/jamman/Downloads/INTEGRATION_READINESS_REVIEW.md`](/Users/jamman/Downloads/INTEGRATION_READINESS_REVIEW.md).

## Release candidate source

- Base: `main` / `origin/main` at `09cb88b`.
- Feature merge: accepted unified TEST branch `integration/closed-beta-test` at `032cc0e`.
- The merge uses Git ancestry, not file copying. Main-only files remain present, including Stock Exchange (`stock-market.js`, icon, migration `20261201000017`, and its database tests). A focused integration migration `20261203000003` adds its app key to the iMap catalog; the Stock Exchange building remains locked and navigation stays disabled.
- Shared-file conflict resolutions follow the review: keep Stock Exchange cleanup in `openApp`/`returnHome`, iMap navigation and return behavior, Stock Exchange cache-busters, and iMap/admin styles and loader.
- The same FakeBook XP migration and accepted one-post/one-ledger behavior from `032cc0e` are carried forward; this release candidate does not create another post or award XP.

## Migration inventory and dependency order

This is the exact candidate delta relative to `09cb88b`, sorted by migration version. `20261201000017_stock_exchange.sql` is already part of authoritative main. The approved feature integration introduces the listed feature migrations plus the release-candidate-only catalog reconciliation `20261203000003`.

| Version | File |
|---|---|
| `20261130000047` | `20261130000047_imap_walking_engine.sql` |
| `20261130000048` | `20261130000048_imap_lap_activity.sql` |
| `20261130000049` | `20261130000049_imap_walk_realtime.sql` |
| `20261130000051` | `20261130000051_imap_encounter_engine.sql` |
| `20261130000052` | `20261130000052_imap_trivia_answer_reveal.sql` |
| `20261130000053` | `20261130000053_imap_moneytree_phase4_integration.sql` |
| `20261130000054` | `20261130000054_imap_moneytree_atomic_submission.sql` |
| `20261130000055` | `20261130000055_imap_moneytree_questions_recovery.sql` |
| `20261201000000` | `20261201000000_imap_phase5b_xp_compatibility.sql` |
| `20261201000001` | `20261201000001_imap_phase5b_reward_settlement.sql` |
| `20261201000002` | `20261201000002_imap_moneytree_payable_compatibility.sql` |
| `20261201000010` | `20261201000010_imap_phase5c_financial_settlement.sql` |
| `20261201000011` | `20261201000011_imap_phase5c_final_settlement.sql` |
| `20261201000012` | `20261201000012_imap_immutable_settlement_terms.sql` |
| `20261201000013` | `20261201000013_imap_phase5_category_unlock.sql` |
| `20261201000014` | `20261201000014_imap_audited_restricted_category_activation.sql` |
| `20261201000015` | `20261201000015_imap_moneytree_question_eligibility.sql` |
| `20261201000016` | `20261201000016_imap_moderator_app_access.sql` |
| `20261201000017` | `20261201000017_stock_exchange.sql` (authoritative main) |
| `20261202000000` | `20261202000000_imap_world_clock.sql` |
| `20261202000005` | `20261202000005_imap_catalog.sql` |
| `20261202000006` | `20261202000006_imap_townhall_display_name.sql` |
| `20261202000030` | `20261202000030_imap_billboards.sql` |
| `20261202000039` | `20261202000039_authoritative_access_notification_prerequisites.sql` |
| `20261202000040` | `20261202000040_imap_admin_core.sql` |
| `20261202000041` | `20261202000041_imap_admin_analytics.sql` |
| `20261202000042` | `20261202000042_imap_billboard_images.sql` |
| `20261202000050` | `20261202000050_imap_presence.sql` |
| `20261202000051` | `20261202000051_imap_social_encounters.sql` |
| `20261202000052` | `20261202000052_imap_buildings_chat.sql` |
| `20261202000053` | `20261202000053_imap_buildings_admin_config.sql` |
| `20261202000054` | `20261202000054_imap_billboard_destinations.sql` |
| `20261202000055` | `20261202000055_imap_admin_citizen_inspection.sql` |
| `20261202000056` | `20261202000056_imap_admin_game_rules.sql` |
| `20261202000057` | `20261202000057_imap_external_destinations.sql` |
| `20261202000058` | `20261202000058_imap_presence_batch_hardening.sql` |
| `20261202000059` | `20261202000059_imap_chat_moderation.sql` |
| `20261202000060` | `20261202000060_imap_nightclub_display_name.sql` |
| `20261202000061` | `20261202000061_basic_apartment_display_name.sql` |
| `20261203000000` | `20261203000000_citizen_reputation.sql` |
| `20261203000001` | `20261203000001_restore_owner_balance_self_check.sql` |
| `20261203000002` | `20261203000002_social_post_xp.sql` |
| `20261203000003` | `20261203000003_stock_market_imap_catalog.sql` (release integration; additive app-catalog row only) |

Apply only versions that a Production migration-history and schema comparison proves are needed. Preserve the version order above, especially `20261202000039` before `00040`, `20261201000017` before the later December 2 migrations, and `20261203000003` after its iMap catalog and Stock Exchange app dependencies. The omitted version gaps are intentional; do not replay them or restore unrelated TEST infrastructure.

## Production-overwrite and data risks to resolve before approval

1. **`20261202000039_authoritative_access_notification_prerequisites`** is a TEST-gap restoration, not a general Production migration. Its preflight raises if its owner registry, owner predicate, moderator predicate or notification objects already exist, then uses ordinary `CREATE` statements. It does not use `CREATE OR REPLACE`, seed an owner/moderator, or weaken browser permissions. On a Production database with the already-working counterparts, do not run it. Compare function bodies, grants and policies with the approved sources; retain Production's working definitions if they already satisfy the contract. A preflight failure is a stop signal, not an invitation to bypass it.
2. **`20261203000001_restore_owner_balance_self_check`** is also a TEST repair. It explicitly raises if `owner_balance_self_check()` exists, then creates it with authenticated-only execution. Do not apply it to Production when the owner gate already exists. Compare the live function, `moneytree_owners` authorization and grants first; never replace a working Production function just to make migration history look uniform.
3. Numerous candidate migrations contain `CREATE OR REPLACE FUNCTION` for iMap walking, reward settlement, question eligibility, admin, billboard and presence functions. Those statements replace the same-signature function body if that name/signature already exists. In particular review `20261130000047`, `20261130000051`–`00055`, `20261201000000`–`00002`, `20261201000010`–`00016`, `20261202000040`–`00042`, and `20261202000050`–`00059` against Production definitions, owners, grants and dependent triggers before applying. `20261202000041` also replaces the iMap admin identity helper; later admin migrations intentionally refine shared helper functions. This ordered chain must be reviewed as a unit.
4. `20261202000006`, `20261202000060`, and `20261202000061` update public catalog display names. Confirm the expected matching rows and resulting values, and verify stable internal keys, descriptions, prices, purchase gates and ownership are unchanged.
5. `20261203000000` introduces private reputation schema/functions and initialization. Keep both gameplay rule values NULL and verify no public score/history exposure. `20261203000002` enables only the approved one-XP FakeBook post reward; retain the MoneyTree 5 XP rule.
6. `20261201000017_stock_exchange.sql` creates the stock tables and RPCs and updates citizen wallets only when a user trades. The migration seeds fictional companies and config; verify absent/existing tables and idempotency in the live Production history before applying. Do not run trades as migration verification.
7. Edge Function changes affect six functions: `create-citizen`, `get-citizen-profile`, `get-moneytree-dashboard`, `get-moneytree-discussions`, `get-moneytree-feed`, and `get-moneytree-moderation-queue`. Diff their Production origin allowlists first; preserve the actual Production/GitHub Pages origin and JWT checks.
8. `20261203000003_stock_market_imap_catalog.sql` is a narrow integration repair: inserts `stockmarket` / `Stock Exchange` as an open app row with `destination_allowed = false`; it does not attach the existing locked `stocks` building, enable navigation, or change Stock Exchange purchase/trading behavior. It is safe only after its base `imap_apps` catalog exists and still requires ordinary migration-history/schema verification.

## Release procedure (requires separate Production authorization)

1. Capture a verified Production project identity, current migration history, schema/function/policy/grant snapshots, protected balance/XP/reputation summaries, and a recoverable database backup. This work has not done those steps.
2. Compare all 43 inventory versions with the live migration ledger. For versions recorded applied, verify schema equivalence; for missing versions, inspect dependencies and function definitions. Stop on any unexplained drift or non-equivalent function. Specifically review `00039`, `00001`, every replacement listed above, and Production Edge Function origins.
3. Validate the approved migration sequence against an isolated Production-schema clone. Apply each required migration in its own controlled transaction in version order, verify expected objects/data/security after each, and stop on a mismatch. Do not blanket replay history or change existing payout, encounter, reward, reputation or store rules as incidental setup.
4. Deploy only the reviewed Edge Functions with Production JWT and CORS protections intact. Run `npm run build:renderer3d`, `npm run check:renderer3d`, `npm run test:renderer3d`, the regression suite, and the Production-configured static artifact/preflight. This candidate was not deployed.
5. After explicit deployment approval, deploy the reviewed Pages artifact last and perform signed-in smoke checks for existing apps, iMap, Basic Apartment, reputation classification and Stock Exchange without generating reward activity unnecessarily.
6. Roll back the frontend to the previously approved main build if needed. Before any `CREATE OR REPLACE` migration, save the exact prior function definition/owner/grants. Database rollback should use reviewed forward-fix migrations or the verified backup; do not drop new data or reverse wallet/XP/reputation ledgers blindly.

No Production access, migration application, Edge Function deployment or GitHub Pages deployment was performed in preparing this plan.

## Release-candidate verification

Release candidate branch `release/closed-beta-candidate-09cb88b` is based on main `09cb88b` and accepted unified TEST checkpoint `032cc0e`. The Git merge retains main's Stock Exchange and does not re-run the accepted FakeBook XP reward test.

- Combined regression suite: **458/458 passed**.
- Renderer browser suite: **53/53 passed**. The checked bundle remains `0a91eb59c2519fdd`; measured home rendering was 75 day / 76 night draw calls and the browser reported 60.3 fps at its test viewport.
- Basic Apartment desktop/mobile browser UI harness: **35/35 passed**.
- Pages artifact tests: **8/8 passed**; the guarded TEST static artifact preflight passed with 672 files. This is a local artifact check only; nothing was published.
- The iMap catalog drift test verifies the Stock Exchange app row while keeping the `stocks` building locked and all destinations disabled. Stock Exchange database tests are included in the combined suite.

These checks do not establish Production schema equivalence, authenticated Production behavior, or 1,000-player capacity. Those require separate Production authorization and controlled follow-up. Production, Edge Functions, and GitHub Pages were not accessed or changed.
