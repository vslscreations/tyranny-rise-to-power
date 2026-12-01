# Citizen Reputation Phase 1 — TEST dependency audit

Date: 2026-11-30
Target: Supabase TEST `lbudrtbplhztjsazbito` only
Worktree: `feature/citizen-reputation-phase-1` at accepted base `c24487a`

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

This local validation does not replace the required live-schema preflight or authenticated TEST acceptance.

## Local regression results

The new social/profile chain test passed. The full suite ran 416 checks: 414 passed; two tests that initialize disposable PostgreSQL failed before setup because the inherited locale was invalid. Re-running those two tests with `LC_ALL=C LANG=C` and local PostgreSQL shared-memory permission passed all 15 nested assertions. Thus all 416 checks passed across the full run and the successful targeted rerun. No test connected to TEST.

## TEST inventory and action

The latest read-only TEST inspection found six citizens, the approved owner helper, no social posts/comments/reactions/follows/handles tables, and no public-profile RPC. The prior migration-history inspection found the social/profile versions above absent from TEST. It also found no need to replay unrelated historical migrations for this dependency chain.

| Classification | Versions / items | Status |
| --- | --- | --- |
| Required for currently approved functionality | `20261109`, `20261110000000`, `20261111`–`20261115`, `20261130000023`, `20261130000030` | Restore in dependency order after a fresh live preflight; none has been remotely applied by this task. |
| Already represented by equivalent live schema | Avatar-background column/check from `20261130000037` | Partial equivalence only. Do not mark the whole migration applied until its registration and avatar RPC definitions are compared. |
| Not yet required | Other missing historical migrations outside this social/profile prerequisite chain | Do not replay as part of reputation deployment. Reconcile separately against feature requirements. |
| Requiring separate review | Claude package migration `20261202000060` | Exact file was not present in this worktree or the visible integration branch, so its SQL/dependencies cannot yet be reviewed. Do not apply. The approved display label alone does not validate the migration. |

The Citizen Reputation migration `20261203000000_citizen_reputation.sql` remains pending. Its rules must remain unset/inactive; ordinary MoneyTree and Local News must not change reputation. Applying it and live-acceptance checks remain pending until TEST authorization works in this execution environment.

## Current blocker

The Supabase CLI at `/usr/local/bin/supabase` is present and targets were explicitly set to TEST for the attempted read-only migration-list call. The current execution session has no Supabase access token: there is no `SUPABASE_ACCESS_TOKEN`, no CLI access-token file under `/Users/jamman/.supabase`, and the CLI returns `Access token not provided`. No credential was printed or put in the repository. No remote changes were made.

After access is restored, first re-run the live identity/schema/history preflight, then apply only the versions in the required row in order; record only versions whose full behavior is present. Verify RLS, grants, registration and citizen/wallet/XP snapshots after each stage. Apply `20261203000000` only after those checks, then run signed-in desktop/mobile acceptance and the full regression suite. Do not access Production or deploy GitHub Pages.
