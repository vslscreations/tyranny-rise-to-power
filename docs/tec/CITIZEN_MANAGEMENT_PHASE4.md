# TEC Citizen Management Phase 4: Administrative Enforcement

Phase 4 adds a proposal, owner approval, and execution workflow to the Security Intelligence workstation. Investigation employees may draft and submit recommendations only when their existing owner delegation includes the `submit_actions` scope. The registered owner alone may approve, reject, return, and execute a proposal. Execution is bound to the approved proposal version and exact action snapshot; retries after an execution are idempotent. Administrative changes record actor, rationale, previous/resulting state, evidence references, decision, and execution attempt.

Supported actions are official warning, temporary restriction on new citizen-initiated outflows, temporary or indefinite account suspension, removal of a financial restriction, restoration of an account, balance correction through the existing owner adjustment RPC, and global refresh-session revocation. Owner identities cannot be targeted. A financial restriction still permits incoming credits and settlements already authorized before the restriction. Suspension rejects PostgREST requests at the configured `db_pre_request` hook and blocks authenticated Edge Function requests. A pending iMap encounter is retained and can resume after the account is restored; it is not settled while suspended.

Session revocation is deliberately TEST-only. The `tec-enforcement-admin` Edge Function requires `TEC_ENFORCEMENT_ENVIRONMENT=TEST`, a local Supabase URL or the exact `TEC_ENFORCEMENT_TEST_PROJECT_REF`, an authenticated owner, and a proposal approved for the exact version. It uses Auth Admin global sign-out to revoke refresh sessions. Already-issued access tokens may remain usable until expiry; suspended accounts remain protected by the database request gate. Never configure this function against Production.

## Database and deployment requirements

- Apply `20261203000025_tec_enforcement_approvals.sql` after Phase 3 migration `20261203000024_tec_security_intelligence.sql` in an isolated TEST environment.
- This migration installs a PostgREST `db_pre_request` hook for the `authenticator` role. It captures and calls the hook configured at migration time before checking suspension, then sends a PostgREST config reload notification. Review the target's current hook/configuration and migration history before applying; preserve existing hook behavior.
- Deploy the updated authenticated Edge Functions so their service-role read paths check the citizen's suspension state. The shared check does not bypass database authorization.
- Deploy `tec-enforcement-admin` to TEST only, with TEST-scoped Auth Admin credentials and `TEC_ENFORCEMENT_ENVIRONMENT=TEST`. Set `TEC_ENFORCEMENT_TEST_PROJECT_REF` for hosted TEST. Do not set these variables in Production.
- Confirm the client's allowed CORS origins match the TEST app origin.

## Verification and known limits

`tests/tec-citizen-management.test.cjs` exercises Phase 1–4 database behavior with isolated PGlite fixtures, including proposal version binding, owner/delegate boundaries, execution replay, outflow blocking with incoming-credit allowance, warnings, suspension expiry, audit records, and refresh-session execution bookkeeping. It does not emulate an actual hosted Auth Admin API or PostgREST request hook. The TEST database migration history and Auth Admin behavior still require live TEST acceptance. Do not treat PGlite success as confirmation that an external project's hook was applied or that a live session was revoked.

The `account_status` value is restored to the state captured before suspension. Temporary suspensions auto-restore when a request reaches the active-account gate after expiry. Indefinite suspensions require an approved restore action. Notifications are emitted through the existing in-game notification mechanism. No automated detection, political-role authority, or new enforcement action outside this owner approval flow is added.
