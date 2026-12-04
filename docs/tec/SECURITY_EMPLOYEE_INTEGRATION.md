# TEC Security Employee Integration Contract

This contract describes the current server API for a future TEC security employee. It is a restricted tool facade, not a database connection. An employee host must expose only named RPCs below, validate input types, pass the employee's authenticated JWT, return bounded JSON, and never forward arbitrary SQL, table names, service credentials, or unrestricted Supabase clients to a model.

## Identity and permissions

- Authority comes from the registered owner identity in `moneytree_owners`, never an in-game office or political role.
- The owner grants/revokes security delegations through the owner-only `tec_security_delegate` and `tec_security_revoke_delegate` RPCs. Delegation scopes expire and are audited.
- Available security scopes are `read_flags`, `read_evidence`, `scan`, `draft_cases`, `append_findings`, and `submit_actions`.
- A delegate can see only proposals they created. Only the registered owner can review, approve, reject, return, execute, or run the TEST Auth Admin revocation workflow.
- Security employee scopes do not grant the Citizen Management directory, full citizen profile, financial breakdown, transaction search/inspection, related-transfer, or administrative-history RPCs. Those remain owner-only. A later department-specific grant must add a narrow audited API contract; do not broaden `tec_security_delegations` or reuse it for MoneyTree, News, political office, or Presidential Office permissions.
- The in-game President receives no TEC owner authority. A future player-facing Presidential Office must use separate APIs, tables, and authorization checks.

## Tool operations

All calls are authenticated `supabase.rpc(name, args)` calls. IDs below are UUIDs unless marked otherwise. Successful calls return JSON. Database errors carry SQLSTATE values; the host should map `42501` to authorization denial, `22023` to invalid input, `PT409` to a stale/conflicting state requiring refresh, and `P0002` to unavailable record. Never replace a failed query with broader service-role access.

| Tool | Scope | Input | Output / bounds |
|---|---|---|---|
| `tec_security_dashboard` | `read_flags` | `p_citizen?`, `p_severity?`, `p_rule?`, `p_status`, `p_from?`, `p_to?`, `p_limit`, `p_offset` | `items`, `total`, status `counts`, last completed scan, `actor_kind`; page 1–100, offset 0–10,000 |
| `tec_security_scan` | `scan` | `p_citizen?`, `p_limit` | scan ID/status/counts; `p_limit` 1–500; a null citizen advances the incremental cursor; scheduled scan is separate and not automatically enabled |
| `tec_security_scan_history` | `read_flags` | `p_limit`, `p_offset` | Bounded run history; page 1–100, offset 0–10,000 |
| `tec_security_flag_inspect` | `read_flags` | `p_flag` | Flag, subject, explanation, evidence summary, status and history |
| `tec_security_flag_evidence` | `read_evidence` | `p_flag` | Bounded evidence references and matching source records; not proof of misconduct |
| `tec_security_flag_review` | `read_flags` | `p_flag`, `p_status`, `p_reason` | Review state and reason; delegates may set `in_review` or `awaiting_owner_review`; only owner may resolve/dismiss |
| `tec_security_case_search` | `read_flags` | `p_status`, `p_citizen?`, `p_limit`, `p_offset` | Case summaries/history metadata; page 1–100, offset 0–10,000 |
| `tec_security_case_create` | `draft_cases` | `p_citizen`, `p_flag?`, `p_related[]`, `p_evidence_refs[]`, `p_reason` | New case ID/status; at most 50 related IDs, 100 evidence refs, reason 5–2,000 chars |
| `tec_security_case_detail` | `read_evidence` | `p_case` | Subject, findings, recommendation, linked flags and immutable history |
| `tec_security_case_append` | `append_findings` | `p_case`, `p_event_type`, `p_content`, `p_evidence_refs[]`, `p_new_status?` | New status/time; content 1–5,000 chars, at most 100 refs; delegate status changes limited to investigation/owner review |
| `tec_action_proposal_create` | `submit_actions` | `p_investigation?`, `p_citizen`, `p_action`, `p_parameters`, `p_evidence_refs[]`, `p_justification`, `p_duration_seconds?`, `p_consequences`, `p_expires_at` | Draft ID and version; proposal limits: evidence ≤100, justification 10–3,000 chars, consequences 10–2,000 chars |
| `tec_action_proposal_update` | `submit_actions` | `p_proposal`, `p_action`, `p_parameters`, `p_evidence_refs[]`, `p_justification`, `p_duration_seconds?`, `p_consequences`, `p_expires_at` | Revised draft and incremented version; subject/investigation link stays fixed; only draft/returned proposals; owner or original proposer |
| `tec_action_proposal_submit` | `submit_actions` | `p_proposal` | Awaiting owner review; only draft/returned proposals |
| `tec_action_proposal_search` | `submit_actions` | `p_status`, `p_limit`, `p_offset` | Owner queue or delegate's own proposals; page 1–100, offset 0–100,000 |
| `tec_action_proposal_detail` | `submit_actions` | `p_proposal` | Proposal snapshot, decisions, execution attempts, warnings and current enforcement state; delegate sees own proposals only |
| `tec_action_proposal_review` | Owner only | `p_proposal`, `p_version`, `p_decision`, `p_reason` | Approved/rejected/returned decision; exact version required and reason 5–2,000 chars |
| `tec_action_proposal_execute` | Owner only | `p_proposal`, `p_version` | Atomic action status/attempt/state; exact approved snapshot/version required; replay returns the original executed state |

Action types are `official_warning`, `financial_restriction`, `account_suspension`, `remove_financial_restriction`, `restore_account`, `balance_adjustment`, and `revoke_sessions`. Financial restrictions require `scope: "new_outflows"`; suspension requires `{mode:"temporary"}` with a positive duration or `{mode:"indefinite"}` with no duration. Balance corrections carry a nonzero amount and a separate written reason; execution calls the existing owner balance-adjustment RPC. Proposal expiry is mandatory. Execution consequences must be shown to the owner and confirmed before calling the execution API.

`revoke_sessions` is TEST-only. The browser invokes `tec-enforcement-admin` with `{proposal_id, version}`; the Edge Function verifies the owner session and TEST project, calls Auth Admin global sign-out, then writes a receipt through service-role-only database RPCs. Already-issued access tokens can survive until expiration. Do not expose the service-role receipt RPCs to clients or configure this function for Production.

## Audit and evidence handling

Investigation reads, scans, flag changes, case writes, proposal writes, owner decisions, action attempts, and enforcement state transitions are audited. Preserve source IDs and server timestamps. Treat flags as leads; confirm against underlying ledgers and context before recommending action. Never infer missing evidence, historical earnings, intent, or identity. Financial capture observes balance mutations but is not independent proof that a transaction was authorized.

Use idempotent retries only with the same proposal/version. On `PT409`, fetch current detail and ask the owner to review the new version. On a failed execution, inspect the recorded attempt before retrying. Do not retry an ambiguous external Auth Admin result with a new proposal.

## Known limits

Delegated employees currently cannot perform general citizen search or retrieve financial profiles and transactions; only owner workstation APIs provide those records. Historical financial coverage starts at the recorded cutover/opening snapshot, and earlier history may be unavailable. Stock sales expose proceeds but do not claim realized profit without cost basis. Casino payouts are gross amounts; net results come from settlement records. No private-message, device, or authentication telemetry is available through investigation tools. These limitations should be surfaced to the employee rather than filled with assumptions.
