# iMap TEST deployment and acceptance report

Status: **partial TEST rollout; closed-beta acceptance blocked by missing authorization prerequisites and authenticated sessions.** No Production project was accessed or changed; GitHub Pages was not published.

## Target and migration review

Supabase project `lbudrtbplhztjsazbito` is **Tyranny: Rise to Power - Store TEST**, `ACTIVE_HEALTHY`, Postgres17.12. The only other visible project was unrelated and inactive. The integration checkout's cached Supabase ref points to Production and was never used implicitly. Every remote CLI operation specified `--linked --project-ref lbudrtbplhztjsazbito`.

Live history was re-read immediately before changes: TEST ended at `20261201000016`; all17 reviewed `202612020000xx` entries were pending. No repair-all, bulk push, reset, deletion or reapplication was used. The checked package was `final-4890b6e`; hashes are in `IMAP_TEST_ROLLOUT_MANIFEST.json`.

Applied and individually recorded only after SQL success:

| Migration | Result |
|---|---|
| `20261202000000` world clock | Applied |
| `20261202000005` shared catalog | Applied |
| `20261202000006` Tower display name | Applied |
| `20261202000030` billboard foundation | Applied |
| `20261202000050` presence engine | Applied |
| `20261202000058` bounded presence fanout and supported cron intervals | Applied |

The other11 migrations remain pending. `20261202000040` failed inside its transaction because TEST lacks `public.is_owner_for_authenticated_user(uuid)`. It rolled back and was not recorded. Read-only checks confirm `public.moneytree_owners`, `public.is_owner_for_authenticated_user(uuid)`, `public.is_newsroom_moderator_for_authenticated_user()`, and `public.emit_game_notification(...)` are absent. Migrations `20261130000018`/`19` that establish the owner registry/check are absent from TEST history. Importing the full voting/poll migration only to obtain the owner helper would expand this iMap rollout and could change unrelated TEST features; inventing or seeding another owner/moderator model is unsafe. Owner admin, social notification, room moderation and their dependent migrations are paused until the approved TEST baseline prerequisite is resolved.

## Verified deployed pieces

- Presence tables have RLS enabled. Authenticated execution is granted for join, heartbeat, leave and snapshot. Flush/sweep RPCs cannot be executed by `anon`, `authenticated` or `service_role`.
- Private Realtime policy `imap_presence_receive_live_city` is present alongside existing wallet/walk policies.
- Cron jobs exist as `imap-presence-flush` every `10 seconds` and `imap-presence-expiry` every `30 seconds`; `pg_cron` is1.6.4. Job rows are verified; sustained execution/backlog monitoring remains.
- `pgcrypto`1.3 is installed; `pg_net` is absent and not required by this applied subset.
- Read-only Edge Function inventory showed eight active functions: `create-citizen`v3, `get-citizen-profile`v3, `get-moneytree-dashboard`v2, `get-moneytree-discussions`v1, `get-moneytree-feed`v1, `get-moneytree-moderation-queue`v3, `store-checkout-quote`v3 and `store-checkout-status`v2. No Edge source changed and no function deployment was warranted. Source/CORS parity still needs acceptance.

## Frontend and acceptance

The guarded integration app is at `http://localhost:8791/` with TEST banner/ref and is at citizen sign-in. I did not enter or recover credentials and did not use the owner's account for reward tests. Authenticated results are **not run**: profile/wallet/XP, walking, MoneyTree settlement, financial/crime, multiplayer, occupancy/chat, social, moderation, destinations, owner tools, cross-device clock, NPC motion or in-session mobile navigation.

Prior local milestone evidence remains:408/408 regression tests; actual signed-out renderer;80 image hashes/dimensions;20 ordinary variants; local UI fixtures; synthetic1,000-member display. These do not establish remote gameplay acceptance or real connection capacity. No1,000-session load test was performed.

## Resume procedure

1. Preserve the applied entries/schema. Do not roll back accepted TEST data or mark migration40 applied.
2. Reconcile TEST's missing owner registry/check and moderator/notification baseline with its approved setup. Apply only approved, necessary prerequisites after reviewing their effects and retained data. Do not import all of voting/poll migration19 as a shortcut.
3. Recheck project identity and history, then continue at migration40 in dependency order. Record each version only after SQL and verification. Validate grants, policies, cron and objects by branch.
4. Use dedicated A/B TEST citizens and the existing moderator in isolated contexts. Exclude the owner from reward tests. Keep Social disabled unless its prior activation gate is satisfied.
5. Complete authenticated gameplay, real phone checks and a separately authorized measured load ramp. Capacity is unverified.
6. Production requires separate explicit authorization, backup, reviewed migration strategy and rollback rehearsal. None was performed.

Evidence is in `/private/tmp/imap-test-*` and `/private/tmp/imap-apply-*`; no passwords or service-role credentials are in the report.

## Follow-up authorization recovery (2026-11-29)

The requested source reconciliation found the exact approved definitions in historical migrations `20261130000018` (private owner registry), `20261130000019` (owner authorization), `20261130000021` (newsroom moderator authorization), `20261130000035` (notification persistence and RPCs), and `20261201000016` (moderator app access). Existing `public.moneytree_moderators` contains one membership; `public.can_access_moderator_app()` already exists and is authenticated-only. The iMap security path reuses those structures. No TEST owner membership or additional moderator membership was added.

Prepared, but **not applied**, `20261202000039_authoritative_access_notification_prerequisites.sql`. It restores only the existing private registry, the owner and newsroom-mod checks, and notification tables/read/emit helpers required by iMap dependencies. It imports no polls, newsroom/social schemas or notification triggers, grants no broad access, and creates no account or membership. Its version sorts immediately before migration `20261202000040`; apply it explicitly before 00040 and record it only after database verification. Do not use `db push --include-all` because other historical TEST migrations are intentionally unreconciled.

Current-session remote access is unavailable: the Supabase dashboard redirects to Organizations with “You do not have access to this project” for the approved TEST ref, and `supabase migration list --linked --project-ref lbudrtbplhztjsazbito` reports that no CLI access token is present. A Keychain lookup for the stated service label returned no matching generic-password item. No credentials were entered, no recovery or account changes were attempted, and no remote state changed after checkpoint `0f29c0b`. The migration history and authenticated acceptance therefore remain unverified in this follow-up.

Focused PGlite checks pass for owner/moderator/ordinary/unauthenticated boundaries, private-table access, notification recipient isolation, and read marking. The guarded local TEST-server check passes when loopback networking is available. The complete regression suite reported 406 passing and one environment failure (`imap-category-admin-concurrency.test.cjs`: embedded Postgres locale/shared-memory startup). That test then passed independently with a valid locale and the required local shared-memory permission (all five concurrency scenarios passed). No application assertion failed in the final focused runs.
