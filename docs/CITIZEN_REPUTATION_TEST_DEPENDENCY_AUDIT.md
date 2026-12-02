# Citizen Reputation Phase 1 — TEST dependency audit

**Historical snapshot:** the rollout status in this audit is superseded by [`UNIFIED_TEST_DELIVERY_REPORT.md`](UNIFIED_TEST_DELIVERY_REPORT.md). Social/profile/reputation versions remain applied; the report records later owner-helper, FakeBook, Club Tyranny and Basic Apartment changes.

Date: 2026-12-01
Target: Supabase TEST `lbudrtbplhztjsazbito` only
Worktree: `feature/citizen-reputation-phase-1` at accepted base `12a41b4`

## Social/profile dependency chain

The public social profile depends on the approved social foundation, not on a standalone profile RPC. The authoritative migration order is:

1. `20261109_social_media_phase_1_core_tables.sql` — creates posts, comments, reactions, follows and reports; their keys/checks/indexes/triggers; `social_current_citizen_id()`; RLS policies and least-privilege grants. It leaves citizen tables and their grants unchanged.
2. `20261110000000_social_media_feed_functions.sql` — authenticated latest, following and trending feed RPCs.
3. `20261111_social_media_create_post_function.sql` and `20261112_social_media_like_function.sql` — authenticated create/like operations.
4. `20261113_social_media_comment_functions.sql` and `20261114_social_media_post_management_functions.sql` — comment and post-management RPCs.
5. `20261115_social_media_citizen_profile_rpc.sql` — first authenticated profile implementation.
6. `20261130000023_social_media_handles.sql` — handle tables and protected lookup/registration RPCs; reserved-name/prohibited-term seed data; handle-aware feeds/comments/profile. This migration replaces the earlier profile RPC body.
7. `20261130000030_public_citizen_profile_details.sql` — final profile RPC shape, which returns approved public fields and selected profession/social class/education fields from `citizen_private`; it does not return wallet or XP.

The profile function uses `SECURITY DEFINER`, an empty `search_path`, requires `auth.uid()`, and maps that user to the citizen row before returning data. Execute permission is granted to `authenticated`, not `anon`. Private tables stay outside direct API grants. Social write ownership is derived from `auth.uid()` by triggers; RLS and table grants constrain each action.

Migration `20261130000037_avatar_backgrounds.sql` is not part of this restore. Previous read-only inspection found the avatar-background column and check constraint on TEST, but the migration also replaces the registration RPC. Its full live function definition must be compared before anyone marks that migration fully represented or replays it.

## Safety assessment

The social chain adds social tables, indexes, triggers, policies, grants and RPCs. It does not insert, update or delete citizen, authentication, wallet, XP or gameplay rows. The handle migration inserts only curated support values into its reserved/blocklist/prohibited-term tables. The profile migrations replace RPC definitions, not citizen records. The original profile `DROP FUNCTION` statements are function-only; on the observed TEST snapshot the profile function is absent. They are therefore function replacement steps in the approved historical chain, not citizen-data operations.

The original migrations were executed in order against an isolated PostgreSQL-compatible database seeded with representative citizen and private rows. All nine migrations completed. The resulting schema had all six expected social/handle tables, RLS on each table, 14 social policies, expected constraints/indexes/triggers, authenticated profile access, and no anonymous profile access. The test verified social inserts get the authenticated citizen ID, private balances are inaccessible through the profile API, handle registration works, and citizen/private row counts and wallet totals remain unchanged. PGlite required omitting only `CREATE EXTENSION pgcrypto` because that extension is unavailable in PGlite; Supabase TEST is PostgreSQL and the source migration retains the extension statement.

This local validation does not replace authenticated TEST acceptance.

## Local regression results

The social/profile chain test passed. On resume, the complete suite passed **429/429 checks** using local permission required by disposable embedded PostgreSQL databases. These tests did not write to TEST.

## TEST inventory and action

The original preflight found six citizens, the approved owner helper, and no social tables/profile RPC. After the nine social/profile migrations were restored, the Citizen Reputation migration was applied and recorded. On resume, the TEST migration ledger was checked read-only with an explicit project reference before any changes. The ledger confirms all ten relevant migrations are already applied:

`20261109`, `20261110000000`, `20261111`, `20261112`, `20261113`, `20261114`, `20261115`, `20261130000023`, `20261130000030`, and `20261203000000`.

No migration was reapplied during this resume. Live checks confirmed six citizens, six private rows, six XP rows, and six reputation accounts, with all scores at 50. The reputation event ledger is empty; both supported rule values are NULL. After authenticated owner verification below, the private admin audit ledger contains two retained TEST acceptance records. RLS is enabled on `citizen_reputation.accounts`, `rules`, `events`, and `admin_audit`, and direct table grants to `anon`, `authenticated`, and `service_role` are absent. The public classification RPC and owner administration RPCs have a pinned empty search path, execute access is granted to `authenticated` but not `anon`, and the profile RPC returns only its approved profile fields plus post data. The only reputation-related trigger found on live TEST is `initialize_citizen_reputation` for new citizen initialization; no News or MoneyTree reputation producer trigger is attached.

| Classification | Versions / items | Status |
| --- | --- | --- |
| Required for currently approved functionality | `20261109`, `20261110000000`, `20261111`–`20261115`, `20261130000023`, `20261130000030`, `20261203000000` | All ten applied and confirmed in the TEST ledger; do not replay. |
| Already represented by equivalent live schema | None confirmed in this comparison | A migration gap is not treated as equivalent based on similar columns or later migration IDs alone. |
| Not yet required for this rollout | `20261108`, `20261117`–`20261118`, `20261130000009`–`000022`, `000024`–`000029`, `000031`–`000033`, `000035`–`000036`, `000038`–`000046`, `000048` | These are outside the approved social/profile/reputation dependency chain. Do not replay in this rollout; assess only when their specific feature is being deployed. Some may have later live equivalents, not established by this focused comparison. |
| Requiring separate review | `20261130000008` protected-trigger ACL hardening; `20261130000034` permanent citizen deletion; `20261130000037` avatar background/registration replacement | The first is security-sensitive; the second is destructive; the third is only partially represented (avatar column/check observed, but registration/RPC parity is unverified). Do not mark applied or replay blindly. |
| Reviewed; deployment not requested | `20261202000060_imap_nightclub_display_name.sql` in `imap/3d-integration` at `ac2d2cf` | Safe, idempotent, transactional update of `imap_buildings.name` for stable key `nightclub`; depends on catalog migration `20261202000005`, which TEST has applied. TEST still reads `Nightclub`; migration `00060` is pending. It was not applied because the request was to review it. |
| Requiring separate review | Remote-only `20261130000050` | TEST ledger contains this version, but the local branch has no corresponding migration file. No attempt was made to infer its contents or alter its history. |

The TEST project identity was confirmed as `Tyranny: Rise to Power - Store TEST` (`lbudrtbplhztjsazbito`). The TEST migration ledger, rather than local file presence, was used as the source of truth. Production and GitHub Pages were not accessed.

## Remaining acceptance

Acceptance used transaction-scoped `authenticated` role simulations with existing TEST citizen identities; these are not signed-in browser sessions. An ordinary test citizen could read another citizen's public profile and `Neutral` classification. The public profile response omitted score/history/event fields, the private reputation schema was not usable, and direct private-table reads and owner RPC calls were denied with `42501`. An anonymous REST call was denied (`401`/`42501`); the private schema was not exposed (`404`/`PGRST205`). The registered owner could read rules, submit an unchanged NULL rule configuration, and inspect a citizen. Those two verification operations wrote two permanent admin audit records, which were retained. Final state: six citizens/accounts; scores still 50; rules NULL; zero reputation events; zero wallet and XP totals; and zero social posts/comments/reactions/follows.

Desktop/mobile presentation acceptance remains incomplete. The available signed-in browser showed the TEST banner and opened MyLife/FakeBook, but used a different local build; its feed was empty and search read-only, so it could not open a public profile. Exact Keychain lookups for the dedicated walking-account credentials had no usable values. No password was reset, no account was replaced, and no temporary content was created. New-citizen initialization is covered by the isolated PostgreSQL test and live initialization trigger; no live account was registered. Focused profile and database tests passed 13/13. The prior full suite result remains 429/429.

No social/profile/reputation migration is pending. Keep both reputation rules NULL and gameplay adjustments inactive. Production and GitHub Pages were not accessed.
