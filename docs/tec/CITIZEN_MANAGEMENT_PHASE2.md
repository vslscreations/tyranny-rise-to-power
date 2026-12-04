# TEC Citizen Management — Phase 2

## Scope

This phase adds an owner-only, read-only Citizen Management workstation under the moderator workspace. The interface is a reusable module (`admin/tec-citizen-management.js`) whose only data dependency is an RPC adapter. It does not use in-game political roles, expose raw database access to employees, or introduce enforcement actions.

## Investigation contracts

All contracts are server-side `SECURITY DEFINER` functions with a separate owner authorization check. Each sensitive read writes an investigation access audit record. Inputs are bounded and results are paginated.

| Contract | Purpose | Bound |
| --- | --- | --- |
| `tec_directory_list(query, sort, direction, status, reconciliation, limit, offset)` | Search, filter, sort, and page citizen summaries | 100 rows; offset ≤ 10,000 |
| `tec_profile_overview(citizen_id)` | Account, financial, progression, inventory, and position summary | One citizen |
| `tec_financial_breakdown(citizen_id, from, to)` | Ledger totals by application, gross casino activity, stock proceeds | 90-day range |
| `tec_financial_transaction_search(citizen_id, query, application, from, to, limit, offset)` | Search financial events | 100 rows; 90-day range |
| `tec_inspect_financial_transaction(event_id)` | Inspect one ledger event and available source receipt | One event |
| `tec_activity_search(citizen_id, from, to, application, type, limit, offset)` | Filtered chronological activity | 100 rows; 90-day range |
| `tec_related_transfer_summary(citizen_id, limit, offset)` | Gift totals by related citizen | 100 citizens |
| `tec_related_transfers(citizen_id, limit, offset)` | Individual gift transactions | 100 rows |
| `tec_administrative_history(citizen_id, limit, offset)` | Existing moderation, adjustment, restriction, and access records | 100 rows |

The UI calls these contracts through an injected `rpc(name, args)` adapter. Future employee capabilities should be a separately authorized adapter with explicit delegated permissions; current owner access is not inferred from a president, moderator, or other in-game role.

## Moderator App integration

The existing Moderator App now exposes **Citizen Management workstation** to the registered owner and callers with an active security delegation that includes `read_flags` or `submit_actions`. Ordinary MoneyTree moderators retain their existing moderation tools and do not receive the workstation entry. The security-delegate route hides unrelated moderator controls. Every Citizen Management data and action request remains independently scope-checked by its server contract; a navigation capability is not data authorization.

The workstation client is lazy-loaded only after the authorized user opens it. Owner profile administration history now includes Phase 4 enforcement audit records through the existing `tec_administrative_history` contract. Security scanning supports an individual citizen ID or the next bounded nationwide batch; nationwide completion requires repeated owner-initiated batches.

The integration migration is `20261203000029_tec_moderator_app_citizen_management.sql`. It is a new forward migration and has only been applied in isolated local test fixtures. TEST migration history could not be checked because TEST access was unavailable; verify its version is unapplied before applying it to TEST. Do not rename or alter any migration shown as already applied by the target database.

## Financial coverage and limitations

The financial ledger has a verified opening snapshot at the Phase 1 cutover and records post-cutover wallet changes. Reconciliation shows the opening balance only when a verified snapshot exists; activity before the coverage start is not presented as complete history. Existing source receipts are attributed where reliable. The workstation separates casino wager, payout, and net result, and reports stock sale proceeds without claiming realized profit because available sale records do not establish reliable cost basis. Store refunds and authentication/device telemetry are outside scope. Related transfers currently cover iMap gifts; repository source review found no other citizen-to-citizen cash transfer pathway.

Historical admin and moderation visibility depends on source records and schemas currently available. Missing values render as unavailable. Investigation access itself is audited and appears in relevant administrative history.

## Tests

Focused PGlite migration and contract tests live in `tests/tec-citizen-management.test.cjs`; client formatting and boundary tests live in `tests/tec-citizen-management-client.test.cjs`. Tests use synthetic citizen records and do not connect to TEST or Production.
