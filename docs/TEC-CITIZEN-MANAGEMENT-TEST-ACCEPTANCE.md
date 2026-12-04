# Citizen Management: Final TEST Acceptance and Release Preparation

- **Branch:** `feature/tec-citizen-management`, starting from checkpoint `0703f82`.
- **Environment:** TEST only (`lbudrtbplhztjsazbito`), tested on 2026-12-04.
- **Release status:** not released. Nothing was deployed to Production, merged into `main`, or published to Pages. Production scheduled scanning was not enabled.

## Verdict
- **Accepted on TEST**, after **7 defects were corrected** on this branch.
- **Edge Functions were deployed to TEST** after the CLI was given TEST access. Session revocation and Edge suspension were verified live.

## Defects found and corrected
| # | Where | Defect | Effect before the fix |
|---|---|---|---|
| 1 | migration `…025` | `CREATE FUNCTION imap_realtime_can_receive_city` already exists from `…0010` | The migration would abort in Production. Changed to `CREATE OR REPLACE`. |
| 2 | migration `…025`, `tec_enforcement_assert_active` (pre-request hook) | Ran `SELECT … FOR UPDATE` in every request | PostgREST runs GET and read-only RPC requests as READ ONLY. Any citizen with an enforcement row got 405 / 25006 on every read and could not load the app (screenshot 01). The fix reads without a lock, and does the expired-suspension cleanup only in writable transactions. |
| 3 | migration `…022`, owner-adjustment attribution | `owner_adjust_citizen_balance` writes its ledger row inside an exception block, which gives it a different transaction id (xmin) | Every owner adjustment was recorded as `unclassified`. The fix also accepts the row from the same transaction that has the exact before and after balances. |
| 4 | migration `…024`, scanner (MoneyTree rule) | Clock-in rewards were not recognized as settlements | Every clock-in reward was flagged as a false positive. |
| 6 | `tec-enforcement-admin/index.ts` | Syntax error in the OPTIONS response (a missing `}`) | The function could not be bundled, so it had never been deployable. |
| 7 | `tec-enforcement-admin` + migration `…027` | `auth.admin.signOut(user_id)` was called, but that API requires the subject's own access token | Session revocation could never succeed. Every attempt failed, though safely, recorded as `execution_failed`. A new service-role-only RPC, `tec_action_session_revoke_sessions_server`, deletes the subject's Auth sessions, which also cancels their refresh tokens. It runs only for a started attempt of an owner-approved `revoke_sessions` proposal. |
| 5 | `admin/tec-citizen-management.js` `render()` | Security sub-views returned markup that was never painted | The Investigations, Approvals, flag detail, case detail, proposal detail and proposal form views did nothing when clicked. |

- **Fixes 1–4** were applied to TEST and re-verified live.
- **Fix 5** was verified in the browser.
- **Tests:** regression tests are in `tests/tec-acceptance-regressions.test.cjs`. Focused TEC tests passed 22/22. The full suite passed 536/536.

## TEST migrations
- **Drift:** TEST was missing about 46 migrations. I applied the minimal prerequisite chain, then 00022–00029, each in its own transaction and recorded in migration history (113 entries).
- **Order applied:** 20261117, 20261118, 20261130000019, 20, 21, 24, 25, 38, 39, 42, 43, 20261201000017, 20261203000003, 20261203000021, then 20261203000022 → 29.
- **Disclosure:** during the first dry run, migrations `20261130000009`–`17` (Lucky 7) and the clock-in migrations were committed for real. Their files contain their own `BEGIN`/`COMMIT`, which defeated the rollback wrapper. All of them succeeded and are recorded in history. No data was lost.
- **Pre-request hook:** `authenticator pgrst.db_pre_request = public.tec_enforcement_pre_request`. There was no previous hook.
- **Backup:** `~/Documents/Codex/tyranny-test-backup-20261204/test-before-tec.dump`. It was taken after the accidental Lucky 7 and clock-in commits.

## Acceptance results
**Database checks**
- 74 of 75 rolled-back checks passed. The remaining check depends on attribution that only runs at commit time, so it can't pass inside a rolled-back test. It was re-verified with committed data.

**Financial**
- Each test below was committed, and each was captured with its source ledger:
  - owner individual adjustment (+$100)
  - bulk adjustment (+$10)
  - stock buy and sell
  - Lucky 7 slots
  - MoneyTree clock-in
- Reconciliation: both test citizens `reconciled`, with a $0 discrepancy.
- **Not tested live:**
  - Store purchase: the only item, the diploma, needs 50 contributions.
  - Gifts.
  - iMap encounter rewards.
- **Historical event 40:** a +$100 adjustment made before fix 3 remains `unclassified` and is flagged. It was deliberately not reclassified. Wallet capture alone is not treated as proof of settlement.

**Security**
- Nationwide scan created 2 flags. A rescan created 0 duplicates.
- One false positive (clock-in) was dismissed with a reason, and the rule was fixed.
- Flags never changed balances or access.
- Scheduled scan: enabled on TEST as `tec-security-incremental` (every 15 minutes), confirmed, then disabled. No TEC cron job remains.

**Enforcement and authorization**
- Proposals were tested through each step: create, submit, owner approve, execute, and returned-then-resubmitted (rolled-back checks).
- Moderators and delegates were refused anything outside their scope. Citizens were refused all access.
- Direct table access is denied.

**Concurrency**
- A trade submitted while a restriction was executing waited for the lock and was then rejected. The balance was unchanged.
- After the restriction expired, trades were allowed again.

**Workstation (browser, 390×844)**
- Moderator App entry, and the Security dashboard as the owner's landing view.
- Directory: search, filters and sorting, with reconciliation status per citizen.
- Profile tabs: Overview, Finances (opening balance, expected balance, difference, per-app breakdown, coverage note), Activity (14 events, app filters), Related transactions, Administrative history (17 records, including investigation-access audit).
- Flag detail with evidence, Investigations list, Approvals list, and proposal detail (decision and execution history).
- Screenshots are in `docs/tec-acceptance-screenshots/`.
- A real desktop width could not be checked: the preview pane is about 396 px wide.

## Edge Functions on TEST
- **Project ref check:** confirmed as TEST (`lbudrtbplhztjsazbito`) before deploying, and passed explicitly on every command. The CLI's default linked project is Production and was not used.
- **Deployed:** 11 functions to TEST:
  - `tec-enforcement-admin`, `create-citizen`, `get-citizen-profile`
  - `get-moneytree-dashboard`, `get-moneytree-discussions`, `get-moneytree-feed`, `get-moneytree-moderation-queue`
  - `lucky7-history`, `lucky7-play`
  - `store-checkout-quote`, `store-checkout-status`
- **Not deployed:** `web-push` was never on TEST, and deploying it would let the existing cron start sending pushes.
- **Secrets set on TEST only:** `TEC_ENFORCEMENT_ENVIRONMENT=TEST` and `TEC_ENFORCEMENT_TEST_PROJECT_REF`.

**Session revocation** (subject: Phase Four Test Player)
- Running revocation directly through the RPC is refused; it can only run through the Edge Function.
- These callers are refused:
  - a citizen calling the Edge Function
  - the service role without an owner actor
  - an owner JWT calling the server RPC
- A request with no allowed origin is refused.
- After the fix, retrying the failed proposal revoked 7 sessions:
  - the player's refresh token was refused (400)
  - the player's existing access token was also refused (401)
  - replaying the same request returned `executed` and `replayed` (idempotent)

**Edge suspension** (two temporary suspensions: 60 s and 45 s)
- During the suspension, these returned 403 "Account access is suspended":
  - `get-citizen-profile`
  - `lucky7-history`
  - direct REST reads
- After expiry, access returned and the account status was restored to `active`.
- `get-moneytree-dashboard` and `store-checkout-quote` were not directly confirmed: my probe requests were rejected for method and body format first. They use the same shared enforcement guard.

## TEST cleanup (done)
- **Balances restored** with labeled owner adjustments: "TEC ACCEPTANCE (synthetic) cleanup…".
  - Test A: $38 → $15
  - Test B: $10 → $0
  - Both are attributed `source_ledger`.
- **Temporary grants removed:**
  - The temporary owner grant on iMap Walk Test A was revoked. The only owner is now the original.
  - No active delegations.
- **No active restrictions:** Test A's restriction lapsed at 21:04 UTC.
- **Phase Four Test Player:** active and not suspended. Its sessions were revoked by the test, so it must sign in again.
- **Local credentials removed:** the TEST key file and the `~/.pgpass` entry were deleted after testing.
- **Audit kept:** all audit, proposal, flag and scan records are preserved. Synthetic activity is labeled "TEC ACCEPTANCE (synthetic)".

## Release preparation (for Production, after your approval)
1. **Backup:** take a Production backup immediately before.
2. **Check drift:** compare `schema_migrations` with the repository. Apply any missing prerequisites from the list above, in order, before 00022–00029.
3. **Pre-request hook:** confirm no other `pgrst.db_pre_request` hook exists. The chain table `tec_pre_request_hook_chain` preserves an existing one.
4. **Apply migrations 00022–00029** with the corrected files from this branch. The opening-balance cutover snapshot is taken at apply time.
5. **Deploy the updated Edge Functions.** `tec-enforcement-admin` returns 404 in Production by design, unless the TEST secrets are present.
   - **Do not** set `TEC_ENFORCEMENT_ENVIRONMENT` or `TEC_ENFORCEMENT_TEST_PROJECT_REF` in Production.
6. **Leave scheduled scanning disabled.** Run scans manually first, review the false-positive rate, then decide.
7. **Rollback:** restore from the backup. The migrations add tables and functions; reverting means removing the hook setting and redeploying the previous Edge Functions.
8. **Known limitations:**
   - Financial coverage starts at the cutover snapshot, and earlier history is shown as incomplete.
   - Session revocation ends refresh tokens, but access tokens already issued stay valid until they expire (about 1 hour).
   - TEC employee integration is limited to the owner, delegates and moderator scopes as implemented.

## Still needs you
- **Optional:** live tests of Store purchases, gifts and encounter rewards.
- **Review and approve the release.**
