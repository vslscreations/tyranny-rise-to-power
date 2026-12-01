# Citizen Reputation Phase 1 — TEST dependency audit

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

No migration was reapplied during this resume. Live read-only checks confirmed six citizens, six private rows, six XP rows, and six reputation accounts, with all scores at 50. The reputation events and audit ledgers are empty; both supported rule values are NULL. RLS is enabled on `citizen_reputation.accounts`, `rules`, `events`, and `admin_audit`, and direct table grants to `anon`, `authenticated`, and `service_role` are absent. The public classification RPC and owner administration RPCs have a pinned empty search path, execute access is granted to `authenticated` but not `anon`, and the profile RPC returns only its approved profile fields plus post data. The only reputation-related trigger found on live TEST is `initialize_citizen_reputation` for new citizen initialization; no News or MoneyTree reputation producer trigger is attached.

| Classification | Versions / items | Status |
| --- | --- | --- |
| Required for currently approved functionality | `20261109`, `20261110000000`, `20261111`–`20261115`, `20261130000023`, `20261130000030`, `20261203000000` | All ten applied and confirmed in the TEST ledger; do not replay. |
| Already represented by equivalent live schema | None confirmed in this comparison | A migration gap is not treated as equivalent based on similar columns or later migration IDs alone. |
| Not yet required for this rollout | `20261108`, `20261117`–`20261118`, `20261130000009`–`000022`, `000024`–`000029`, `000031`–`000033`, `000035`–`000036`, `000038`–`000046`, `000048` | These are outside the approved social/profile/reputation dependency chain. Do not replay in this rollout; assess only when their specific feature is being deployed. Some may have later live equivalents, not established by this focused comparison. |
| Requiring separate review | `20261130000008` protected-trigger ACL hardening; `20261130000034` permanent citizen deletion; `20261130000037` avatar background/registration replacement | The first is security-sensitive; the second is destructive; the third is only partially represented (avatar column/check observed, but registration/RPC parity is unverified). Do not mark applied or replay blindly. |
| Requiring separate review | Claude migration `20261202000060` | Not present in this branch or current integration checkout, so the exact SQL cannot be independently reviewed here. User reports its compatibility review is complete and local install is separate; no action taken in this rollout. |
| Requiring separate review | Remote-only `20261130000050` | TEST ledger contains this version, but the local branch has no corresponding migration file. No attempt was made to infer its contents or alter its history. |

The TEST project identity was confirmed as `Tyranny: Rise to Power - Store TEST` (`lbudrtbplhztjsazbito`). The TEST migration ledger, rather than local file presence, was used as the source of truth. Production and GitHub Pages were not accessed.

## Remaining acceptance

The live database state and grants were checked. A rollback-only CLI query did not simulate a PostgREST JWT and is not counted as signed-in API acceptance. An existing signed-in browser session showed the TEST banner and opened MyLife/FakeBook, but its feed was empty and citizen search did not respond; no public-profile or owner reputation screen could be reached. Dedicated TEST credentials were not changed or recreated. Authenticated desktop/mobile profile acceptance and actual owner-vs-citizen API authorization remain unverified.

No social/profile/reputation migration is pending. Keep both reputation rules NULL and gameplay adjustments inactive. Production and GitHub Pages were not accessed.
