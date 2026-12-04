# TEC Citizen Management Phase 5: Security and Integration Review

Review checkpoint: Phase 4 `3feb375`, extended with forward-only corrections through migration 00028. Branch: `feature/tec-citizen-management`. No Production connection or mutation was used.

## Migration inventory and corrections

| Version | Migration | Purpose |
|---|---|---|
| 00022 | `20261203000022_tec_citizen_management_financial_activity.sql` | Wallet change capture, opening snapshots, reconciliation and initial owner investigation functions |
| 00023 | `20261203000023_tec_citizen_management_workstation.sql` | Directory, profile, finance, transaction, activity, transfers and history workstation RPCs |
| 00024 | `20261203000024_tec_security_intelligence.sql` | Delegated security scopes, bounded scans, flags, cases and audit |
| 00025 | `20261203000025_tec_enforcement_approvals.sql` | Proposals, owner approval/execution, enforcement state, suspension pre-request, outflow restriction, TEST Edge revocation |
| 00026 | `20261203000026_tec_enforcement_private_realtime_status.sql` | Stops clients querying another user's suspension state through a Realtime predicate helper |
| 00027 | `20261203000027_tec_test_session_revoke_server_receipt.sql` | Makes Auth Admin execution receipts service-role-only; prevents browser JWTs from forging successful revocation records |
| 00028 | `20261203000028_tec_financial_restriction_serialization.sql` | Locks per-citizen enforcement state so concurrent outflow and restriction execution serialize |

Migrations 00022–00025 remain unchanged. Local PGlite fixtures applied 00022 through 00028 in order. A two-session embedded-Postgres test also verified the outflow/restriction lock ordering. Remote migration history and schema compatibility are unverified because TEST access is unavailable.

## Security findings and controls

- Owner checks use the existing registered owner relationship. Political positions and normal citizen auth do not grant TEC owner permissions. Delegation mutations remain owner-only and audited.
- Investigation tables have RLS enabled and direct table access revoked. Owner workstation RPCs check the registered owner server-side. Security delegate RPCs require exact active scopes; proposal list/detail are restricted to the proposing delegate. Owner-only decision/execution procedures call the authoritative owner check.
- Proposal approval snapshots cover the subject, action, parameters, evidence, rationale, consequences, duration, expiry and version. Review and execution lock the proposal row and reject stale versions. Successful execution is uniquely recorded per proposal version; retries return replay status.
- Evidence references are append-only through case history; flags are review signals and cannot automatically punish. Input bounds and fixed enum values constrain SQL entry points. Dynamic SQL is only used to invoke the pre-existing database pre-request hook captured at migration time; user-provided names are not interpolated.
- Migration 00026 closes a suspension-state disclosure to arbitrary authenticated callers. Migration 00027 prevents an owner browser JWT from falsely attesting Auth Admin success. Migration 00028 closes a concurrent wallet/restriction race by locking a per-citizen row before checking restriction state.
- Suspension is checked by PostgREST `db_pre_request`, authenticated Edge Function paths, and Realtime RLS predicates. Temporary suspension expiry restores the saved account status; indefinite suspension needs approved restoration. TEST Edge revocation revokes refresh sessions only; existing access tokens may remain valid until expiry.
- The Edge Function for session revocation rejects non-TEST configuration and verifies the actual owner JWT, TEST project host, and approved proposal version before calling Auth Admin. Its receipt RPCs accept only `service_role` calls and a verified owner identity.

### PostgREST hook preservation

Migration 00025 records the existing database/`authenticator` `pgrst.db_pre_request` setting, wraps it, calls the captured hook first, then calls the suspension check, and notifies PostgREST to reload. This was exercised structurally and in PGlite, but the actual TEST database setting is unknown. Before TEST apply, inspect the current role/database setting and PostgREST configuration. Confirm the captured hook is the intended hook, survives wrapper execution, and remains functional after config reload. Do not apply if the remote hook cannot be identified or preserved.

## Financial integrity review

The Phase 1 trigger records every opening wallet row and every later balance delta transactionally. A deferred matcher joins a same-transaction source settlement row where available; otherwise attribution remains unclassified. Opening snapshots are excluded from cash inflow/outflow totals. Gift rows pair sent/received values and balances. Gambling is represented by gross wagers, gross payouts and recorded net change. Stock sale proceeds are not presented as realized profits without reliable cost basis. Reconciliation compares current balance with the cutover opening snapshot plus later captured events; history before coverage start is explicitly incomplete.

Wallet capture measures what changed; it does not prove that the writer was authorized. Security scans compare authoritative wallet values with available ledgers and generate review flags, not punishment. Investigation must verify the matched source row, authorization path and audit context. No existing gameplay prices, rewards, fees, or economic rules were changed.

Outflow guard review covered the wallet mutators and their source settlement records: Store, casino, stock exchange, iMap financial settlement, iMap gifts, MoneyTree/level rewards, owner corrections, and bulk adjustment. Authenticated outflows are blocked at the wallet row. Incoming credits continue. The only explicit pre-restriction pending outflow exception found is an iMap encounter assigned before the restriction; it remains pending through suspension and resumes after restoration. Other outgoing interactions settle atomically when initiated; no additional pending outflow mechanism was identified in the repository. If TEST inventory reveals another asynchronous citizen settlement, it needs an explicit policy and transaction-level exception before release.

## Current workstation and employee access boundaries

The owner workstation supports the directory/profile/finance/activity/transfer/history and security investigation views. A security delegate is intentionally not granted owner directory/profile/finance APIs. The employee integration contract documents the current allowed security RPC list, scope checks, schemas, bounds, audit requirements, error handling, and this limitation in `SECURITY_EMPLOYEE_INTEGRATION.md`. Do not provide an AI model with database or service-role access. Future MoneyTree/News departments and a player-facing Presidential Office need separate authorization namespaces and data contracts.

The Phase 4 UI lacked a revision editor after the owner returned a proposal. The workstation now opens the original fields for a draft/returned proposal, increments its version through the update RPC, and resubmits it; owner approval still must bind to the revised version.

## Local verification and performance

- PGlite focused suite applied migrations 00022–00028 and passed 7 database tests, including owner/delegate authorization, stale and modified proposal rejection, replay protection, incoming credits, suspension/expiry, suspension-state privacy, and service-role-only session receipt.
- Two-session embedded-Postgres race test passed: an outflow waits while an approved restriction locks its citizen state; once the restriction commits, the outflow is rejected and the wallet remains unchanged.
- Client/source checks passed for owner confirmation, revision flow, TEST-only revocation, suspension gates and locking migration.
- Existing 1,000-citizen PGlite fixture measured wallet capture at 222–386 ms, directory query at 43–65 ms, financial breakdown plus transaction page at 4 ms, and incremental security scan at 0.98–1.47 s across focused runs. The final full regression result is recorded in the completion checkpoint.
- The Pages artifact was built and preflighted without publishing. Renderer suite passed 53/53 in the prior accepted checkpoint; no renderer source changed during Phase 5.
- Final `npm test` after migrations 00026–00028: **528 passed, 0 failed, 0 cancelled**. It included the 1,000-citizen database fixture and the two-session enforcement race test.
- The separate renderer harness was rerun after the full suite and passed initialization, walking, and camera checks, then stopped making progress before the later test groups. That rerun was interrupted. The previous Phase 4 renderer run passed 53/53, and renderer source is unchanged; treat a fresh Phase 5 renderer rerun as pending.

### Remaining acceptance requirements

TEST access remains unavailable (previously confirmed “No TEST access”). The exact requirement is an authorized TEST Supabase project connection plus a dedicated owner identity, delegated security employee identity, and ordinary citizen identity; do not provide or paste credentials in chat. Before any live TEST application, inspect migration history and the current `db_pre_request` hook, apply migrations 00022–00028 in order, deploy updated authenticated Edge Functions and the TEST-only `tec-enforcement-admin`, then validate direct RPC, REST, Edge, Realtime, session, and concurrency cases. Restore TEST account state and revoke temporary test delegations afterward.

No authorized HTTP preview was available for screenshots. The Phase 5 source brief ends mid-sentence after the performance heading (“Review…”); this report covers all requirements present in the supplied attachment.
