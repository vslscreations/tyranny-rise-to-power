# iMap TEST deployment and acceptance report

**Current integration handoff:** see [`../UNIFIED_TEST_DELIVERY_REPORT.md`](../UNIFIED_TEST_DELIVERY_REPORT.md) for the reconciled branch, later catalog/XP migrations, and current verification totals. This report remains the historical record for the iMap-specific rollout.

Status: **approved database rollout is complete on TEST; authenticated gameplay and full capacity acceptance remain pending.** No Production project or GitHub Pages deployment was accessed or performed.

## Target and preservation

Verified the exact Supabase project before remote changes: `lbudrtbplhztjsazbito`, **Tyranny: Rise to Power - Store TEST**, `ACTIVE_HEALTHY`, `us-west-2`, Postgres 17.12. The CLI session is restored. Every migration operation explicitly named this project. The integration checkout still has a cached Production ref; it was not used.

Preserved checkpoint `b7ffe8f`, existing TEST data, and the unrelated uncommitted billboard concepts. No reset, bulk migration push, historical migration repair, deletion, Production access, or Pages publishing occurred.

## TEST migrations

Live migration history confirms these selected rollout versions are applied:

- `20261202000039`–`20261202000042`: approved authorization/notification prerequisites, admin core and analytics, billboard image support.
- `20261202000050`–`20261202000059`: presence, social encounters, building chat/configuration, billboard destinations, audited citizen inspection, owner-controlled rules, and chat moderation.

Versions `43`–`49` were not part of the local iMap package; no unrelated missing historical versions were applied. Migration `00040` safety checks ran unchanged and passed after its authoritative prerequisite definitions were restored.

Preflight checks confirmed existing records satisfy the new constraints. Migration `00056` recorded a versioned snapshot that exactly matches live gameplay defaults; it did not change current rewards, XP, encounter weights, financial rules, or walking limits. No active presence sessions, ads, chat messages, reports, or external destinations were altered. The existing single moderator membership remains intact; no accounts or moderator memberships were created.

## Database and access verification

- Owner authorization, newsroom-moderator checks, citizen scoping, and notification RPCs were restored from the repository's approved historical definitions. The verified matrix grants owner access only to the registered owner; the existing moderator receives only moderator access; an ordinary citizen receives neither; unauthenticated callers are denied.
- iMap admin, chat, external destination, and notification tables have RLS enabled with direct table access revoked. Authenticated RPCs are used for approved reads and writes; anon execution is denied for protected functions. Security-definer functions inspected during rollout use an empty pinned `search_path`.
- Private Realtime presence/chat policies and the billboard Storage bucket/policies were verified. Social encounters remain disabled by configuration. External destinations remain empty until an owner configures them.
- Nine existing Edge Functions are active with JWT verification enabled: citizen creation/profile; MoneyTree dashboard, discussions, feed and moderation queue; and store quote/status. iMap flows use database RPCs, so no additional iMap Edge Function deployment was required. No function source was modified or redeployed.

## Regression and browser checks

Installed only the already-declared development dependencies without changing the package manifest or lockfile. `LC_ALL=C npm test` passed **412/412 tests**. The locale is required by this host for the temporary embedded Postgres concurrency test.

The guarded local app at `http://localhost:8791/` serves the TEST banner and exact TEST project ref. The current browser is at the signed-out Citizen Access screen. A 320-pixel-wide mobile viewport renders the sign-in UI without visible horizontal overflow. Gameplay navigation and mobile interaction after sign-in have not yet been verified.

## Authenticated acceptance still pending

No TEST gameplay session was available to this execution. The existing Keychain entry is present, but macOS requires an interactive Keychain approval to read its stored password; the native prompt is not exposed in this execution. No credential was printed, copied into chat, or used to create/recover an account. I requested that the owner sign in directly on the open TEST page using dedicated account A (not the owner account), without sharing its password. After that session is available, remaining checks include profile/wallet/XP hydration, walk limits, MoneyTree and encounter settlement/replay integrity, social and multiplayer behavior, building occupancy/chat/moderation, destinations, owner tools, day/night sync, NPC animation, and in-session mobile navigation. A separate moderator session is still needed for the moderation boundary checks.

## Capacity observations

The TEST database reports `max_connections = 60` (3 reserved), 8 current connections at inspection, approximately 21.2 MB database size, and no `pg_stat_statements` view. A bounded read-only management-CLI smoke completed 24/24 queries at 8-way parallelism (p50 14.7 s, p95 19.5 s, max 20.3 s). This measures the management query path and its process overhead, not app/API latency or sustained player concurrency.

No gameplay load ramp was attempted: the current project connection ceiling and lack of synthetic authenticated sessions make a 1,000-player claim unsupported. Capacity remains **unverified** and requires a dedicated synthetic load harness plus TEST resources sized for that exercise.

## Current state and next action

The implementation checkpoint remains `b7ffe8f`; this report is the only tracked local file updated in this continuation. The two untracked billboard concepts remain untouched. TEST rollout is complete, but closed-beta acceptance is not: sign in on the open local TEST game with dedicated account A and tell me when ready, then I can continue the player checks. Do not share the password. A separate moderator login will be needed afterward.
