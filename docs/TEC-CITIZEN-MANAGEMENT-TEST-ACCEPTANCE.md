# Citizen Management: Final TEST Acceptance and Release Preparation

- **Branch:** `feature/tec-citizen-management`, starting from checkpoint `0703f82`.
- **Environment:** TEST only (`lbudrtbplhztjsazbito`), tested on 2026-12-04.
- **Release status:** not released. Nothing was deployed to Production, merged into `main`, or published to Pages. Production scheduled scanning was not enabled.

## Verdict
The database layer and the workstation were accepted on TEST after **5 defects were corrected**, all on this branch. **Edge Functions were not deployed to TEST.** The CLI account returns 403 for the TEST project. Because of that, Edge session revocation and Edge suspension checks are still outstanding. They need someone with TEST project access.

## Defects found and corrected
| # | Where | Defect | Effect before the fix |
|---|---|---|---|
| 1 | migration `…025` | `CREATE FUNCTION imap_realtime_can_receive_city` already exists from `…0010` | The migration would abort in Production. Changed to `CREATE OR REPLACE`. |
| 2 | migration `…025`, `tec_enforcement_assert_active` (pre-request hook) | Ran `SELECT … FOR UPDATE` in every request | PostgREST runs GET and read-only RPC requests as READ ONLY. Any citizen with an enforcement row got 405 / 25006 on every read and could not load the app (screenshot 01). The fix reads without a lock, and does the expired-suspension cleanup only in writable transactions. |
| 3 | migration `…022`, owner-adjustment attribution | `owner_adjust_citizen_balance` writes its ledger row inside an exception block, which gives it a different transaction id (xmin) | Every owner adjustment was recorded as `unclassified`. The fix also accepts the row from the same transaction that has the exact before and after balances. |
| 4 | migration `…024`, scanner (MoneyTree rule) | Clock-in rewards were not recognized as settlements | Every clock-in reward was flagged as a false positive. |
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

## TEST cleanup (done)
- **Balances restored** with labeled owner adjustments: "TEC ACCEPTANCE (synthetic) cleanup…".
  - Test A: $38 → $15
  - Test B: $10 → $0
  - Both are attributed `source_ledger`.
- **Temporary grants removed:**
  - The temporary owner grant on iMap Walk Test A was revoked. The only owner is now the original.
  - No active delegations.
- **No active restrictions:** Test A's restriction lapsed at 21:04 UTC.
- **Audit kept:** all audit, proposal, flag and scan records are preserved. Synthetic activity is labeled "TEC ACCEPTANCE (synthetic)".

## Release preparation (for Production, after your approval)
1. **Backup:** take a Production backup immediately before.
2. **Check drift:** compare `schema_migrations` with the repository. Apply any missing prerequisites from the list above, in order, before 00022–00029.
3. **Pre-request hook:** confirm no other `pgrst.db_pre_request` hook exists. The chain table `tec_pre_request_hook_chain` preserves an existing one.
4. **Apply migrations 00022–00029** with the corrected files from this branch. The opening-balance cutover snapshot is taken at apply time.
5. **Deploy the updated Edge Functions.**
   - **Do not** set `TEC_ENFORCEMENT_ENVIRONMENT` or `TEC_ENFORCEMENT_TEST_PROJECT_REF` in Production.
6. **Leave scheduled scanning disabled.** Run scans manually first, review the false-positive rate, then decide.
7. **Rollback:** restore from the backup. The migrations add tables and functions; reverting means removing the hook setting and redeploying the previous Edge Functions.
8. **Known limitations:**
   - Financial coverage starts at the cutover snapshot, and earlier history is shown as incomplete.
   - Session revocation ends refresh tokens, but access tokens already issued stay valid until they expire (about 1 hour).
   - TEC employee integration is limited to the owner, delegates and moderator scopes as implemented.

## Still needs you
- **Deploy Edge Functions to TEST:** grant the CLI account TEST access, or deploy them yourself. Then verify session revocation and Edge suspension there.
- **Optional:** live tests of Store purchases, gifts and encounter rewards.
- **Review and approve the release.**
