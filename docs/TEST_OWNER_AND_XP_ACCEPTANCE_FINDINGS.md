# TEST Owner and XP Acceptance Findings

**Historical checkpoint report:** catalog migration and FakeBook migration statuses below have been superseded by [`UNIFIED_TEST_DELIVERY_REPORT.md`](UNIFIED_TEST_DELIVERY_REPORT.md). That report records the approved Basic Apartment migration as applied, the deployed 1 XP FakeBook rule, and the outstanding need for a live dedicated-account post. Preserve the account-discrepancy note below.

Target: Supabase TEST project `lbudrtbplhztjsazbito` only.

## Owner UI gate

Read-only TEST checks found the existing `moneytree_owners` membership for the owner citizen and confirmed that `public.is_owner_for_authenticated_user(uuid)` returns true when evaluated with that owner's authenticated identity. The reputation RPCs and empty reputation rules are present. The Moderator UI nevertheless returned “Owner access required.” Its client gate calls `public.owner_balance_self_check()`, which is absent from the live TEST schema. The authoritative implementation is in `20261130000018_owner_balance_management.sql`; the forward-only repair restores that function and grants execution only to `authenticated`. It does not add members, change RLS, or broaden the owner predicate.

The approved helper was applied to TEST in a transaction and its migration version was recorded in `supabase_migrations.schema_migrations`. Its function ACL is verified: `authenticated` can execute it, while `anon` and `service_role` cannot. A read-only simulated JWT for the registered owner returns `is_owner=true`. After the owner signed in, the browser passed the owner gate once the missing helper was restored.

The live directory then revealed two more missing approved prerequisites: migrations `20261130000032_owner_citizen_lookup.sql` and `20261130000033_owner_citizen_directory.sql`. Their required columns were verified and both RPCs were absent. The exact approved read-only owner search and list functions were restored, with their original owner checks and authenticated-only grants, and both versions were recorded in migration history. The owner app now lists all six TEST citizens; the dedicated Walk Test A record was used for a read-only detail check.

Owner rule management was opened and loaded without saving changes. The owner inspected Walk Test A's reputation history using the reason `Controlled TEST acceptance: verify owner-only reputation history and audit logging for dedicated Walk Test A.` The UI returned Neutral and no adjustments; a read-only database check confirmed the audit row was recorded, the score remained 50, and the event ledger remained empty. The rules remain NULL; no reputation events have been activated.

## FakeBook XP

TEST has `public.social_posts` and the server-only `public.award_citizen_xp(uuid,text,text)` function, but has no `social_post` row in `xp_activity_rules` and no XP trigger on `social_posts`. TEST has migrations `20261201000000` and `20261201000001`; it does not have the original `20261130000044`–`46` leveling/reward migrations. The applied compatibility migration intentionally omitted the broader activity trigger bundle. The original `20261130000045_activity_xp_and_level_rewards.sql` is the authoritative source for the already-approved one-XP social-post amount and trigger behavior.

The scoped forward migration is applied to TEST and its version was recorded in `supabase_migrations.schema_migrations`. It restores only the `social_post` rule at 1 XP and a server-side insert trigger keyed by the post UUID. The live rule is enabled, the trigger exists once, and `moneytree_approved` remains 5 XP. The award trigger and award RPC are not executable by browser roles. The local PGlite test verifies one award per post ID, duplicate idempotency, deleted-post exclusion, disabled-rule behavior, no wallet change, and no browser-callable award function. No TEST post or XP award was generated for this deployment verification; authenticated live settlement remains unverified because the signed-in account did not pass owner authorization and the existing Jones account must not be touched again.

## Test account note

During an earlier profile acceptance attempt, the permanent handle `@walk_test_a` was assigned to the existing `Moneytree test Jones` citizen by mistake. The temporary post was removed. The live page now shows that citizen at $0 and Level 1 / 0 XP. Do not rename, delete, or otherwise modify that citizen or its handle. Preserve its existing account and audit history.

## Migration coordination

Live TEST history confirms:

| Version | State |
|---|---|
| `20261202000060` Club Tyranny display name | Applied |
| `20261202000061` Basic Apartment catalog display name | Not applied |
| `20261203000000` Citizen Reputation | Applied |

`20261130000031_asset_map_catalog_items.sql` is also absent from TEST. The live store catalog currently has no `basic_home` or `basic_vehicle` row, although the `real_estate` and `vehicles` categories exist. Applying `20261202000061` alone would update zero rows. After the apartment visuals are accepted, the safe dependency order is the approved placeholder migration `20261130000031` (visible, NULL price, not purchasable), followed by `20261202000061`. Confirm the live row values and migration history immediately before applying either migration; do not change any existing product or inventory record.

The existing local apartment UI harness reports 35/35 checks on desktop and mobile. Its previews use mocked Supabase, so they are for visual review and do not establish signed-in TEST acceptance. Production and GitHub Pages were not accessed.

## Verification and branch reconciliation

The complete regression suite on the corrective Citizen Reputation branch passed 431/431 checks. Focused owner/social XP migration tests passed 2/2. The working branch is a narrow correction based on the accepted Citizen Reputation checkpoint; the original reputation, iMap, and Basic Apartment branches remain preserved.

The Basic Apartment branch at `b4db1a0` already descends from the accepted iMap checkpoint `1d0b8e8`; a future combined branch should start from the Basic Apartment branch, then incorporate the accepted Citizen Reputation corrections without merging iMap a second time. Do not apply `20261130000031` or `20261202000061` until the apartment visual review is accepted. `20261202000060` is already applied to TEST.
