# iMap closed-beta release checklist

Status: local implementation and artwork integrated; TEST rollout and authenticated acceptance remain gated. No Production access, migration apply, Edge Function deployment, Pages deployment or Git push occurred in this takeover.

## Reviewed delivery

- Artwork checkpoint: `539f464`, following the preserved `fe93d82` baseline. Subsequent visual/functionality checkpoint: see Git history and `IMAP_TAKEOVER_STATUS.md`.
- All 80 approved/candidate delivery files registered: 46 base assets, 30 emissive overlays, four NPC sheets. Approved image bytes pinned by `approved-artwork.json`; two billboard concept files remain inactive and excluded from Pages artifacts.
- Owner selected **B, building-mounted screens**. Tower screen `(660,695,80,54.444444…)`, Store screen `(888,869,64,43.555555…)`; internal content remains `144×98`. Stable building keys/destinations and walking coordinates remain unchanged.
- New external destination allowlist starts empty. No website is approved by this delivery. Owner adds a stable key, HTTPS URL, name and reason through the existing Control Center; clients revalidate live ad/target eligibility before offering an explicit external link.
- Room moderation is authorized by the existing newsroom moderator/owner gates. It soft-removes offending room messages or dismisses reports, with required reasons and immutable audit records. It adds no account permission changes.
- Existing owner rules/inspection, presence/social, room occupancy/chat and settlement/wallet/XP integrations were retained and reviewed. Social activation and economy values are preserved.

## TEST rollout guardrails

Target is exclusively `lbudrtbplhztjsazbito`. The integration checkout's cached Supabase link points to Production; never use an implicit linked target there. No Production command is part of this checklist.

1. Review `IMAP_TEST_ROLLOUT_MANIFEST.json`, the 17 exact SQL files and their checksums. `node tools/prepare-imap-test-rollout.mjs` creates a new offline delivery folder; it does not run SQL or the CLI. Existing output is never overwritten. Re-run migration history inspection using the explicit TEST ref immediately before rollout.
2. Remote read-only inspection found TEST at `20261201000016`. All 17 `20261202000000`–`20261202000059` files in the manifest are absent there. Older main/TEST migration histories differ. **Do not run bulk `db push`, blanket migration repair, or replay unrelated older migrations.**
3. Confirm TEST metadata/name and healthy state. Capture a TEST backup/recovery point and protected table fingerprints using the existing Phase 5 procedure: wallets, XP, economic ledgers/settlements, encounters, walking, private approved content, MoneyTree and audit records. Store hashes/counts, not hidden content or credentials, in evidence.
4. Verify Phase 5 immutable settlement helpers, notifications, owner and newsroom moderator helpers, `realtime.messages`, private `realtime.send`, Storage schemas and `pg_cron` are present. Require `pg_cron >=1.5` for second schedules; inspect current jobs. The corrected jobs use `10 seconds` and `30 seconds`, **not six-field cron expressions**. Migration 50 is still unreleased on TEST and was corrected locally; 58 idempotently refreshes the named jobs for already-staged installations.
5. Record current payouts/category/fixture flags and rule versions. Previous approved TEST baseline: payouts on, Financial/Crime on, Social off, fixture selection off. Verify rather than assuming. Preserve these states and the approved private content. Do not enable Social or change any reward, odds, cooldown, rate, weight or limit during infrastructure deployment.
6. With reviewed TEST authorization, apply one manifest migration per transaction in filename order, verify its objects/grants/results, then record only that exact version. Stop at the first discrepancy. Do not record success before verification. Recheck protected fingerprints after structural migration work; authorized new configuration/audit/presence tables are expected, unrelated wallet/XP/content changes are not.
7. Verify server-side permissions as ordinary A/B, newsroom moderator and owner: anonymous access denied where required; private Realtime channels cannot expose out-of-sector/unauthorized room messages; admin helper aliases and raw allowlist tables remain inaccessible. Run fresh security/performance Advisors against a captured baseline.
8. Verify cron jobs by their **executions**, not just job rows: bounded presence batches flush, old sessions expire, no scheduler errors. Check that an update arriving around drain is retained in the next batch; counts coalesce. Test RLS using real Supabase sockets, beyond the local database harness.
9. Frontend: use `npm run dev:test` on `http://localhost:8787`, with a dedicated TEST account. Confirm the red TEST banner and exact ref before sign-in. Port 8791 was used for signed-out artwork/fixture checks only; it is not an approved authenticated moderation-queue origin. Physical phone testing needs a deliberately approved TEST origin/HTTPS setup, not a Production config swap.
10. `npm run pages:build:test` prepares a TEST-only allowlisted artifact, validates the supplied sibling TEST config and rewrites the preconnect. It fails closed without a genuine TEST config. This is **preparation**, not permission to publish it. Public artifacts exclude SQL, docs, tooling, tests, credentials and deferred billboard concepts.

Supabase documents second schedules in [Automatic embeddings](https://supabase.com/docs/guides/ai/automatic-embeddings). The deployment still must verify the installed TEST extension/version.

## Edge Functions

No Edge Function source was changed in this takeover; no new function deployment is introduced. Read-only TEST metadata showed ACTIVE: `get-citizen-profile` v3, `create-citizen` v3, `get-moneytree-dashboard` v2, `get-moneytree-discussions` v1, `get-moneytree-feed` v1, `get-moneytree-moderation-queue` v3, `store-checkout-status` v2, `store-checkout-quote` v3. Metadata/bundle hashes alone do not prove source equality. Before acceptance, compare required deployed functions with the approved baseline, verify JWT handling and exact TEST CORS origins, and confirm MoneyTree/profile/store integration. Deploy only a demonstrated missing/version-mismatched function with separate reviewed authorization; do not redeploy everything.

## Authenticated acceptance matrix

All rows below require real TEST citizens/sessions. Local fixtures are not substitutes.

| Area | Acceptance evidence required |
|---|---|
| Initial open and return | Existing citizen identity/level/XP/wallet, no demo state, no full iMap download before first open; map return from each destination works. |
| A/B presence | Separate devices see sector movement, global count, disconnect/expiry, reconnect, multiple tabs and hidden-tab cleanup; no impersonation or unauthorized channel reads. |
| Rooms | Enter/leave ordering and occupancy across A/B, enabled/disabled rooms, oldest/history/live merge, no stale room state after rapid navigation. |
| Chat moderation | Ordinary report, moderator queue, remove/dismiss with reason, live removal on B, replay once, audit record; ordinary citizen cannot review/remove. |
| Social | Preserve disabled baseline. Before any later explicit activation, test eligibility, cooldown, self-target rejection, greet notification exactly once, fresh target, no hidden-data leak and correct committed settlement. |
| Billboards | Both mounted screen and host label taps, certified president or genuine vacancy, rotating live ads, images/day-night alignment; internal app/room navigation and return. Test expired/revoked external destinations, explicit website prompt, stale ad IDs and owner-only approvals. No invented election record. |
| Owner rules | Reasoned proposal/confirm, optimistic version conflict, immutable terms for already-open encounters, audit inspection; nonowner RPCs denied. |
| Citizen inspection | Owner reason/request ID, 90-day bounds, retention/unavailable disclosure, no room-message body/private content leak, audit entry. |
| Rewards | Natural approved Trivia/Moral/Rare/Financial/Crime/MoneyTree flows, quoted investment consent, correct settlement once across retry/reconnect/concurrency; historical simulated encounters never pay. Emergency stop with no retroactive payment. |
| Wallet and XP | Approved MoneyTree payout and XP once; existing level rewards/thresholds unchanged. Home and map update promptly after committed credits/XP and after reopening, with no added polling. |
| Day/night | Two devices agree on server time despite skew; closed/signed-out maps make no clock/billboard polls; overlays stay emissive and square numbers remain visible. |
| Mobile | Real iPhone/Safari/PWA and Android/Chrome: cold/warm open, pinch/pan, tap targets, sheet/keyboard, low-memory resume, animation/reduced-motion and night readability. |

Do not perform destructive account operations or change the game's economic settings as an acceptance shortcut. Use dedicated TEST accounts and restore only authorized test state.

## Capacity gate: target 1,000 concurrent citizens

Local checks verify 1,000 queued position records in five bounded batches under 64 KB each, max 200 entries/batch, latest-update retention, and 10-second count coalescing. The browser fixture verifies 1,000 members render as at most six markers per square (240 markers plus 40 overflow badges), and count-only updates keep existing marker nodes. These are **not 1,000 authenticated WebSocket connections** or a remote capacity result.

Before claiming support, verify actual project connection/message/channel quotas and compute resources, then conduct a controlled ramp (10/50/100/250/500/1,000 real authorized TEST sessions), with separate opt-in load authorization. Record p50/p95 open/join/step/chat/snapshot latency, error/reconnect rate, outbox oldest age, cron duration, DB CPU/locks, egress and Realtime messages/sec. Include sustained movement, hot-sector fanout, rooms and mobile frame times. Stop on errors, growing backlog or reward anomalies. Agree on numerical beta acceptance thresholds before this run. Current Supabase [Realtime limits](https://supabase.com/docs/guides/realtime/limits) vary by plan/configuration; no plan or quota was assumed here.

## Rollback and final release gate

- A frontend rollback selects the previous scoped checkpoint/artifact; keep all approved art. Disable new TEST exposure first if acceptance fails. Stop advertising external destinations by owner-audited disable, not deleting evidence.
- Do not reverse database migrations by dropping live tables or deleting citizen/economic records. Use a reviewed forward fix or restore a TEST backup with explicit owner authorization. Preserve immutable ledgers/audits.
- Closed-beta readiness requires passing real authenticated matrix, Advisors, physical mobile checks and a capacity result appropriate to the intended cohort. The 1,000-player target remains unverified.
- Production migration review, Production credentials/access, Pages publication, DNS/hosting changes and any Production activation each remain outside this delivery and require explicit owner authorization.
