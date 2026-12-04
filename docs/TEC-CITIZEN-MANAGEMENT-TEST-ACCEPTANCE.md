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
| 1 | migration `…025` (fixed before 025 was applied anywhere) | `CREATE FUNCTION imap_realtime_can_receive_city` already exists from `…0010` | The migration would abort in Production. Changed to `CREATE OR REPLACE`. |
| 2 | `tec_enforcement_assert_active` (pre-request hook) | Ran `SELECT … FOR UPDATE` in every request | PostgREST runs GET and read-only RPC requests as READ ONLY. Any citizen with an enforcement row got 405 / 25006 on every read and could not load the app (screenshot 01). The fix reads without a lock, and does the expired-suspension cleanup only in writable transactions. |
| 3 | `tec_attribute_financial_event` | `owner_adjust_citizen_balance` writes its ledger row inside an exception block, which gives it a different transaction id (xmin) | Every owner adjustment was recorded as `unclassified`. The fix also accepts the row from the same transaction that has the exact before and after balances. |
| 4 | `tec_security_scan_subject` (MoneyTree rule) | Clock-in rewards were not recognized as settlements | Every clock-in reward was flagged as a false positive. |
| 6 | `tec-enforcement-admin/index.ts` | Syntax error in the OPTIONS response (a missing `}`) | The function could not be bundled, so it had never been deployable. |
| 7 | `tec-enforcement-admin` + `tec_action_session_revoke_sessions_server` | `auth.admin.signOut(user_id)` was called, but that API requires the subject's own access token | Session revocation could never succeed. Every attempt failed, though safely, recorded as `execution_failed`. A new service-role-only RPC, `tec_action_session_revoke_sessions_server`, deletes the subject's Auth sessions, which also cancels their refresh tokens. It runs only for a started attempt of an owner-approved `revoke_sessions` proposal. |
| 5 | `admin/tec-citizen-management.js` `render()` | Security sub-views returned markup that was never painted | The Investigations, Approvals, flag detail, case detail, proposal detail and proposal form views did nothing when clicked. |

- **Where the fixes live:** the database fixes 2, 3, 4 and 7 are in the forward-only migration `20261203000030_tec_acceptance_corrections.sql` (see Migration integrity).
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

---

# Final release readiness (checkpoint after `225af36`)

## 1. Migration integrity
**Finding.** At `225af36`, four migrations that were already applied on TEST had been edited after they were applied: 00022, 00024, 00025 (the `tec_enforcement_assert_active` hunk) and 00027.
- **00027:** recorded as applied on TEST before the session-revocation function was added to it.
- **00025, `CREATE OR REPLACE` line:** made *before* 00025 was applied on TEST, as the session transcript confirms. So it matches what TEST applied, and it stays.

**Correction**

**Files**
- **Restored:** 00022, 00024, 00026, 00027, 00028 and 00029 are byte-identical to `0703f82`. This is the version applied on TEST, and a test now enforces it.
- **00025:** equals `0703f82` plus the pre-apply `CREATE OR REPLACE` line.
- **New forward-only migration:** `20261203000030_tec_acceptance_corrections.sql`. The ID is the next free one, and no branch uses it. It contains `CREATE OR REPLACE` for four functions:
  - `tec_attribute_financial_event`
  - `tec_security_scan_subject`
  - `tec_enforcement_assert_active`
  - `tec_action_session_revoke_sessions_server`, which is new, with explicit owner and grants
- No `DROP`, `TRUNCATE` or `ALTER TABLE`. The existing owner and grants are kept.

**TEST reconciliation:** 030 was applied through the Management API and recorded in `schema_migrations` with its full statement. TEST now has 114 history entries.
- **Ad hoc fixes:** the earlier fixes, applied to TEST outside migration history, were all on function bodies, and 030 now records them.
- **Nothing hidden:** the four edited-then-restored versions stay in history as originally applied.

**Equivalence**
- **Upgrade path on TEST:** "applied originals + 030". The `pg_get_functiondef` md5 of all five affected functions was identical before and after applying 030 on TEST.
- **Fresh path:** the same files in the same order. Each function body in 030 is byte-identical to the version tested live at `225af36`.
- **Limitation:** there is no local Supabase stack (auth, storage, realtime, pg_cron), so a full empty-database replay of the whole chain was not run.

**Inventory**
- **Non-TEC migrations:** all 61 on the branch that are absent from `main` (`20261130000047` … `20261203000021`) are byte-identical to their copies on other branches. Nothing else was modified.
- **TEC migrations:** 00022–00030 exist only on this branch.
- **Correction:** an earlier note said `main` lacks `20261130000047`–`20261203000021`. That came from a stale local `main` ref (`09cb88b`). The real Production `main` (`origin/main` = `1beff10`) contains all of them. Only the 9 TEC migrations are new.
- **Production history unread:** I tried to read Production's applied history (read-only), but the session's permission policy blocked it. Production drift therefore must be checked by the owner (release step 2).

## 2. Session revocation security review (`tec_action_session_revoke_sessions_server` + `tec-enforcement-admin`)
| Concern | Finding |
|---|---|
| Owner approval | The function only acts on a `started` execution attempt. Attempts are created only by `tec_action_session_revoke_begin(_server)`, which requires: an owner actor, status `approved`/`execution_failed`, an approval snapshot equal to the current proposal, the exact version, and an unexpired proposal. |
| Proposal and subject binding | The target user is derived inside the database (attempt → proposal → subject citizen → `auth_user_id`). It is never supplied by the caller. Proposal ID, version, attempt ID and `action_type='revoke_sessions'` must all match. |
| Unauthorized execution | `EXECUTE` is granted to `service_role` only; PUBLIC, anon and authenticated are revoked. Inside the function, `auth.role()` must be `service_role` and the actor must be a current owner. Verified live: a citizen, an owner's own JWT, and the service role with a non-owner actor were all refused. **Residual risk:** the `service_role` key holder is fully trusted by design. They could name any owner as the actor, but they can already bypass all of RLS. |
| Replay | After `finish`, the attempt is no longer `started`, so the function raises `PT409`. The Edge Function returns the recorded `executed` receipt (`replayed: true`). Verified live. |
| Concurrent execution | `begin` locks the proposal row (`FOR UPDATE`) and returns the in-progress attempt instead of creating a second one. Two simultaneous deletes are idempotent. `finish` locks the attempt, and the first result wins. No race can widen the target. |
| Auth schema interaction | It runs as `postgres` with `search_path=''`, and the only change is `DELETE FROM auth.sessions WHERE user_id=…`. Refresh tokens and MFA claims cascade through GoTrue's own foreign keys. No Auth table is altered. This is the documented way to sign a user out everywhere. |
| Supabase Auth compatibility | Verified on TEST with Supabase Auth: 7 sessions were removed, refresh returned 400, and new sign-ins work normally afterwards. |
| Audit and receipts | `begin` writes `session_revocation_started`. `finish` writes `sessions_revoked` / `session_revocation_failed` with the result, including `sessions_revoked`. Execution attempts keep the outcome. The earlier failed attempt (signOut bug) is preserved as `execution_failed`. |
| Production | `tec-enforcement-admin` returns 404 unless `TEC_ENFORCEMENT_ENVIRONMENT=TEST` and the project ref matches. **Production session revocation stays disabled.** Do not set these secrets in Production until a separate review approves it. |

**Previously issued access tokens: which layer rejects them** (verified on TEST after revocation, with the subject *not* suspended)
| Pathway | Result | Rejected by |
|---|---|---|
| Refresh token | 400 | Supabase Auth (the session is deleted) |
| `GET /auth/v1/user` | 403 | Supabase Auth (the token's session no longer exists) |
| Edge Functions that call `auth.getUser()` (e.g. `get-citizen-profile`) | 401 | Supabase Auth, through the Edge Function |
| PostgREST tables and RPC | **200, still accepted** | Nothing. PostgREST checks only the JWT signature and expiry. |
| Realtime | not tested | Realtime also checks only signature and expiry, so expect it to be accepted until expiry |

So revocation alone does **not** cut off direct database API access until the access token expires; the lifetime is set in Auth settings, and Supabase's default is 1 hour. Combine revocation with a **suspension**: Tyranny's pre-request guard (`tec_enforcement_assert_active`) then rejects every PostgREST request immediately (verified: 403), and the Edge guard rejects Edge calls (verified: 403).

## 3. Remaining live TEST checks (done)
Correctly formatted requests (allowed origin, correct method and body) were sent by the subject during temporary suspensions:
| Function | Before | Suspended | After restoration |
|---|---|---|---|
| `get-moneytree-dashboard` (GET) | 200 | 403 "Account access is suspended." | 200 |
| `store-checkout-quote` (POST, real catalog product) | 409 "Product is unavailable for purchase." (business rule: 50 contributions) | 403 "Account access is suspended." | 409, the same business response |
| `get-citizen-profile`, `lucky7-history`, PostgREST | 200 | 403 | 200 |

- **Guard reached:** both functions return the suspension 403 from `activeAccountError`, which runs after input validation. That proves the requests reached the guard.
- **Normal processing after restoration:** the store request then reaches the normal catalog rules. There is no purchasable product for the test citizen, so no store sale was made.

**Owner workstation in an authenticated browser**
- **Setup:** signed in as Test A with a temporary TEST owner grant (TEST owner credentials were not available), at 375–390 px mobile width.
- **Verified:**
  - navigation: Moderator App → workstation → directory → profile → back, and the Security / Investigations / Approvals tabs
  - financial records: balance, opening and expected balance, difference, per-app breakdown, activity timeline, related transfers, administrative history
  - flag detail with evidence, the investigation list, the approvals list, and proposal detail
  - **enforcement through the UI on Test B:** create and submit a financial restriction (90 s), owner approval, then **execute** after the confirmation dialog, which names the action, subject, consequence and version. The proposal reached `executed` with an execution receipt.
- **Not verified in the browser:**
  - a desktop-width layout (the pane is about 396 px wide)
  - an investigation case created through the UI
  - return-for-revision through the UI (covered by database checks)

## 4. Final verification
| Check | Result |
|---|---|
| Full regression suite | **538/538** |
| Focused TEC tests (including migration-integrity and acceptance regressions) | 24/24 |
| Edge Functions build | all 12 bundle (esbuild). New test `tests/edge-functions-bundle.test.cjs`: 1/1 |
| Migration consistency | restored files match the applied versions (enforced by a test); 030 equivalence shown above |
| Pages artifact build | built, 680 files. `admin/tec-citizen-management.js` included; no TEST project reference in the artifact |
| Production preflight | passed |
| Renderer | bundle up to date; renderer tests 53/53 |

**TEST state after cleanup**
- Temporary owner grant on Test A removed; the original owner is the only owner.
- No active delegations, and no TEC cron job.
- Test B's 90 s restriction and Phase Four Test Player's suspensions have all expired, and the account status is `active`.
- Phase Four Test Player's sessions were revoked (twice), so that account must sign in again.
- All audit records are kept and labeled "TEC ACCEPTANCE (synthetic)".
- The local TEST key file was deleted.

## 5. Production release procedure (for owner approval; nothing has been run)
1. **Freeze and back up.** Take a fresh Production backup (`supabase db dump` for schema and data, plus a dashboard PITR or backup point).
   - **Verify the restore** by loading the dump into a scratch project or TEST clone and comparing these row counts with Production: `citizens`, `citizen_private` sum(balance), XP totals, `store_inventory`, stock positions, `auth.users`.
2. **Inventory.** Run `supabase migration list --linked` against Production and compare with the repository.
   - Production must already have, or receive first in timestamp order, every migration up to `20261203000021`.
   - Any Production-only version (applied outside the repository) must be explained before continuing. **Do not edit any applied migration.**
3. **Hook check.** Run `SELECT rolconfig FROM pg_roles WHERE rolname='authenticator'`.
   - If a `pgrst.db_pre_request` hook already exists, 00025 records it in `tec_pre_request_hook_chain` and calls it.
   - Confirm the name before applying.
4. **Apply in order:** `20261203000022` → `…023` → `…024` → `…025` → `…026` → `…027` → `…028` → `…029` → `…030`. Use `supabase db push` or one transaction per file, recording each in history.
   - 00022 takes the **financial cutover snapshot**: an opening balance per citizen, copied from current balances.
   - **No balance, XP, asset or account row is modified.** Coverage begins at that timestamp.
5. **Reload PostgREST** (`NOTIFY pgrst, 'reload config'`, `NOTIFY pgrst, 'reload schema'`). Then immediately run a GET as a normal citizen to confirm reads work under the hook (200, not 405).
6. **Edge Functions.** Deploy the 11 changed functions:
   - `create-citizen`, `get-citizen-profile`
   - `get-moneytree-dashboard`, `get-moneytree-discussions`, `get-moneytree-feed`, `get-moneytree-moderation-queue`
   - `lucky7-history`, `lucky7-play`
   - `store-checkout-quote`, `store-checkout-status`
   - `web-push` (changed on this branch; deploy only if Production already runs it, with its existing secrets)
   - **`tec-enforcement-admin`:** deploy it (it stays inert) or leave it out. **Do not set `TEC_ENFORCEMENT_*` secrets.**
7. **Frontend.** Publish the Pages artifact only after merge approval: the workstation is in the Moderator App.
8. **Scanning.** Leave scheduled scanning disabled (no `tec-security-incremental` cron) until explicitly authorized. Manual scans only.
9. **Post-deployment acceptance**
   - **Citizen:** normal citizen sign-in, iMap walk, Lucky 7, stock trade, MoneyTree, store quote all return 200.
   - **Reconciliation:** `tec_directory_list` shows `reconciled` for spot-checked citizens. Balances, XP and assets are unchanged against the pre-release counts.
   - **Owner:** owner opens the workstation, then directory, profile and finances.
   - **Proposal flow:** one warning-only proposal create → reject, to exercise the flow without effect.
   - **Hook:** the pre-request hook is set, and GET requests work.
   - **Revocation:** `tec-enforcement-admin` returns 404 in Production (revocation disabled).
10. **Rollback**
    - **App-level:**
      - remove the hook: `ALTER ROLE authenticator RESET pgrst.db_pre_request` (or restore the chained hook) and reload PostgREST
      - redeploy the previous Edge Function versions
      - do not publish or revert Pages
    - The new TEC tables are additive and can stay. They don't affect gameplay once the hook is removed.
    - **Full:** restore the step 1 backup (this loses writes made after the backup, so it is the last resort).

**Known limitations**
- Financial history before the cutover is shown as incomplete, never reconstructed.
- Pre-fix owner adjustments on TEST stay `unclassified` by design.
- Revoked access tokens remain valid for PostgREST and Realtime until they expire; combine revocation with suspension.
- Production revocation is disabled.
- Store purchases, gifts and iMap encounter rewards were not settled live on TEST.

## Release candidate (TEC only)
- **Branch:** `release/tec-citizen-management`. It is cut from the latest Production `main` (`origin/main` = `1beff10`) plus the 10 TEC commits, cherry-picked cleanly. Its tree is identical to the verified checkpoint `9dba2c3`. It has not been pushed or merged.
- **Diff vs `main`:** 49 files, all Citizen Management, Security Intelligence, enforcement and approvals, or Moderator App integration:
  - `admin/tec-citizen-management.js`, plus TEC sections of `app.js` and `scipt.css` (workstation entry, delegate visibility, lazy loader)
  - `_shared/enforcement.ts`, and a suspension guard in 11 Edge Functions plus `web-push`
  - `tec-enforcement-admin`, which is inert in Production
  - migrations `20261203000022`–`30`
  - preflight support for lazy-loaded admin modules
  - TEC tests and docs
  - no gameplay, balance, XP or asset code
- **Non-TEC dependencies:** TEC migrations reference objects created by 9 non-TEC migrations. **All 9 are already on Production `main`.** None is added by this release.
  - `20261130000047` (walk), `…0051` (encounters), `…0053` (MoneyTree integration)
  - `20261201000001` (reward ledger), `20261201000017` (stock exchange)
  - `20261202000005` (catalog), `20261202000050` (presence)
  - `20261203000016` (bulk adjustments), `20261203000020` (social gifts)
  - Also required: `20261203000010` (`imap_realtime_can_receive_city`, replaced by 00025).
  - **Whether these are applied to the Production database must be confirmed** by `supabase migration list --linked` when Production access is restored.
- **Verification on the release candidate:**
  - full suite 539/539
  - Edge Functions all bundle
  - Pages build passes (680 files; workstation included; no TEST references)
  - production preflight passes
- **Deployment gate (not started):**
  1. restore authorized Production CLI access
  2. verify Production migration history
  3. create and validate a fresh backup
  4. follow release procedure steps 3–10 above
- **Kept disabled:** scheduled scanning and Production session revocation.
