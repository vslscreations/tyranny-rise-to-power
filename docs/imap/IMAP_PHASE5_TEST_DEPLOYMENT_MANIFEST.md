# iMap Phase 5 TEST Deployment Manifest

**Status: Phase 5 infrastructure, approved private content, final hardening, conditional gameplay activation, and the MoneyTree eligibility correction are verified on TEST. Owner gameplay acceptance remains.**

**Final TEST deployment addendum (2026-12-01):** migrations `20261201000012`, `20261201000013`, and `20261201000014` were applied individually and recorded after live rollback-only verification. Migration 14 adds audited restricted-category activation and payout request-replay hardening; SHA-256 `0294de83722533753681200e8ba12e6b0313c9ff6b3e62fecb0356169400759b`. Financial and Crime were enabled through the audited service-role RPC, then payouts through the separate audited payout RPC. Social and fixture selection remain off. Wallet, XP, ledgers, approved content, and walking state match baseline after the activation settlement test rolled back. Production was not accessed.

**Authenticated gameplay verification addendum (2026-12-02):** a rollback-only run through authenticated public walking/resolution and MoneyTree RPCs passed Trivia, Moral, Rare, Financial investment/decline, Crime, eligible MoneyTree moderation, wallet/XP/ledger reconciliation, and historical simulated nonpayability. No test writes persisted. A separate natural MoneyTree attempt exposed that the deployed question selector ignores citizen cooldown/last-contributor eligibility; the canonical submit RPC correctly rejects such submissions, leaving the encounter open. A forward eligibility-filter migration is required before owner acceptance. It was not created, applied, pushed, or deployed. Payouts remain on because this is a fail-closed eligibility rejection, not an incorrect payment; Production remains untouched.

**MoneyTree eligibility correction addendum (2026-12-02):** migration `20261201000015_imap_moneytree_question_eligibility.sql` was applied individually to TEST and recorded only after rollback-only verification. SHA-256: `563e925cbf12a2cc5f1876032b5d454c9ff97108dfc1125ef1786f13905cff9b`. The shared internal eligibility helper now filters initial assignments and trusted recovery using the canonical two-minute cooldown and same-discussion last-contributor rule. No eligible question still produces the existing quiet step without rerolling; submission-time validation and service-only audited recovery remain unchanged. Two authenticated natural-walk rollback samples each moderated one eligible MoneyTree contribution and passed the new cooldown/alternative assertions. All 38 protected table fingerprints match the pre-deployment snapshot. Owner gameplay acceptance remains; the older addendum above records the state before this correction.

This manifest records the verified TEST infrastructure and authorized private content publication. It contains no encounter text, answer data, hidden outcomes, reward amounts by choice, or private reward mappings. Private SQL files remain only in `tyranny-encounter-content`.

## Target and hard stops

- The only permitted target is Supabase project `lbudrtbplhztjsazbito` (Tyranny: Rise to Power – Store TEST).
- The main game repository's cached Supabase link points to **production** (`msbaewlbbipflcmvjkjf`). Every database CLI operation must include the explicit TEST project reference; the `db query` command also requires `--linked`, which must never be used without `--project-ref lbudrtbplhztjsazbito`. Verify the project metadata/name before remote work.
- Production project `msbaewlbbipflcmvjkjf` is out of scope. Do not connect to it.
- Do not use bulk `supabase db push`: local migration history includes unrelated pending entries. Apply one reviewed migration at a time and record only the matching version after successful verification.
- Keep production inaccessible. Every remote CLI command must include `--linked --project-ref lbudrtbplhztjsazbito`; never target production `msbaewlbbipflcmvjkjf`.
- Migrations `20261201000012`–`20261201000014` are applied and verified on TEST. Do not activate categories or payouts by direct table updates; use only the audited service-role RPCs.
- Current TEST state is payouts on; Financial and Crime on; Social off; fixture selection off. Owner gameplay acceptance is pending. Do not broaden activation or change weights/cooldowns as part of that playtest.
- The approved reward map and nine content batches remain fingerprint-verified on TEST. No production access, GitHub push, frontend deployment, or Claude integration occurred.

## Verified TEST baseline

Pre- and post-deployment verification results:

- Supabase project metadata confirmed `lbudrtbplhztjsazbito` as **Tyranny: Rise to Power - Store TEST** (`ACTIVE_HEALTHY`). Phase 4 prerequisites `20261130000047`, `20261130000051`, and migrations `20261130000053`–`20261130000055` were present before deployment. All nine Phase 5 migration versions below are recorded as applied.
- Before deployment, XP infrastructure was absent and the six TEST citizens had no XP rows. Migration `20261201000000` installed the scoped XP foundation; post-deployment it contains six zero-XP rows. No activity XP beyond the approved iMap/MoneyTree rules was added.
- The original approved iMap inventory remains **500** version-1 records: 340 trivia, 115 moral, and 45 rare. Its post-deployment content fingerprint matches the captured pre-deployment fingerprint. One canonical MoneyTree definition is separate from this inventory.
- Phase 5 payout, tier, settlement, financial, investment, crime, effect, immutable snapshot, and audited activation infrastructure is present. `payouts_enabled` is true; Financial and Crime are enabled; Social is disabled; fixture selection remains false. Approved reward/effect mappings are published. Weights/cooldowns are unchanged.
- All 19 XP and settlement tables have RLS enabled, zero policies, and no anon/authenticated table privileges across reads or writes. Relevant security-definer functions are owned by `postgres` with empty `search_path`; browser execution is limited to the intended user-scoped level, summary, and investment-quote RPCs. The payout administration and settlement helpers are not browser-callable.
- Historical TEST security Advisor after migrations 12/13: **22 warnings and 35 informational findings** at that scan. The fresh 2026-12-02 scan is recorded in the authenticated gameplay addendum above; the extra INFO is the expected deny-all audit-table finding. Catalog/grant review found no direct browser table access. Existing mutable-search-path, caller-scoped SECURITY DEFINER RPC, citizen-ID, and leaked-password findings were reviewed and are pre-existing.
- Fresh TEST performance Advisor: **6 warnings and 36 informational findings**. The six warnings concern pre-existing `citizens`, `store_purchases`, and `citizen_inventory` policies; Phase 5 foreign-key/index suggestions are informational follow-up, not security findings.
- Genuine PostgreSQL concurrency harness: **8/8 passed** on isolated PostgreSQL 17.12. This did not connect to either Supabase project.
- The private source verifier confirms the original `rewards/reward_tiers.sql` contains **814 mappings**. The private import verifier passes idempotent replay of the nine new batches and safe refusal of the original reward map after moral v2 publishes.

## Migration plan

The Phase 5 foundation/settlement chain contains **five** migrations, followed by final hardening migrations 12 and 13, audited activation migration 14, and the MoneyTree eligibility correction 15. No Phase 5 files numbered `20261201000003` through `20261201000009` exist in the game repository, and none is required by the verified dependency chain. Do not create a placeholder migration to satisfy a six-item checklist count.

All nine migrations were applied individually to TEST in exactly this order. Each local checksum matched the table below; schema, settings, access controls, and baseline fingerprints were verified before its exact version was recorded in migration history.

| Order | Migration filename | SHA-256 |
|---:|---|---|
| 1 | `20261201000000_imap_phase5b_xp_compatibility.sql` | `4c7abfffdf6fba1abbd9267fcf76a99096c4ae1e65dc9b13e55913f508cbc633` |
| 2 | `20261201000001_imap_phase5b_reward_settlement.sql` | `f4842e38e110f3f1ce3b55da47e9953c41e4d3aeebd43d409ee61b5cae7a7182` |
| 3 | `20261201000002_imap_moneytree_payable_compatibility.sql` | `91428555cfeed2cf0cc2b99a2802b2ef44b85139b0362e96c39e12917b56b308` |
| 4 | `20261201000010_imap_phase5c_financial_settlement.sql` | `74f53d8d478611ff2da7b43800ba17d01ce28ff9e49fe6b9f1aa63e0c915c44a` |
| 5 | `20261201000011_imap_phase5c_final_settlement.sql` | `0eb48166879b97457f574fccc0fb99698a51370c787d48bba0186a97c08e64be` |
| 6 | `20261201000012_imap_immutable_settlement_terms.sql` | `9afb9a4fd1780170b3b989b140d02db44babea888713fab56d5f80aef5d07732` |
| 7 | `20261201000013_imap_phase5_category_unlock.sql` | `5c270c93c81d75d97cff5bd2eb35e10b9cb108b91324e14fbe8bff41194b7655` |
| 8 | `20261201000014_imap_audited_restricted_category_activation.sql` | `0294de83722533753681200e8ba12e6b0313c9ff6b3e62fecb0356169400759b` |
| 9 | `20261201000015_imap_moneytree_question_eligibility.sql` | `563e925cbf12a2cc5f1876032b5d454c9ff97108dfc1125ef1786f13905cff9b` |

Final hardening migration status:

| Migration filename | SHA-256 | Status |
|---|---|---|
| `20261201000012_imap_immutable_settlement_terms.sql` | `9afb9a4fd1780170b3b989b140d02db44babea888713fab56d5f80aef5d07732` | Applied and verified on TEST |
| `20261201000013_imap_phase5_category_unlock.sql` | `5c270c93c81d75d97cff5bd2eb35e10b9cb108b91324e14fbe8bff41194b7655` | Applied and verified on TEST |
| `20261201000014_imap_audited_restricted_category_activation.sql` | `0294de83722533753681200e8ba12e6b0313c9ff6b3e62fecb0356169400759b` | Applied, rollback-verified, and recorded on TEST |
| `20261201000015_imap_moneytree_question_eligibility.sql` | `563e925cbf12a2cc5f1876032b5d454c9ff97108dfc1125ef1786f13905cff9b` | Applied, rollback-verified, and recorded on TEST |

Dependencies: 00000 provides the XP/level foundation; 00001 requires Phase 4 encounters/walking and XP; 00002 bridges Phase 4 MoneyTree to immutable Phase 5B settlement; 00010 requires 00001 and remains compatible with 00002; 00011 finalizes 00010; 00012 snapshots existing settlement economics; 00013 widens only the financial/crime category CHECK gate; 00014 adds the audited activation controls. Do not reorder them.

No bulk `supabase db push` was used. Each file was applied with the explicit TEST project reference, verified after commit, then recorded with `supabase migration repair --status applied <version> --project-ref lbudrtbplhztjsazbito`; history was checked after every repair. Do not repair or record a failed or uncertain migration as applied.

## Private publication order (10 files)

All ten files below were applied individually to TEST and verified. Do not copy them into this repository, attach them to public artifacts, or print their contents.

1. `rewards/reward_tiers.sql` — original 814 mappings; **must run before either moral-v2 batch**.
2. `financial-001-3bb7f066db2c.sql`
3. `financial-002-fb16dd5929f4.sql`
4. `financial-003-43f3329ba315.sql`
5. `financial-004-d712a002a623.sql`
6. `crime-001-1f8eb1a61f64.sql`
7. `crime-002-e245e6cd691f.sql`
8. `crime-003-57f4f06167ad.sql`
9. `moral-v2-001-b178bca23eb6.sql`
10. `moral-v2-002-fc1524d2718f.sql`

The first nine batch files are transactional and use identity/content/mapping fingerprint checks. Identical replay of a new batch is idempotent; mismatches must stop publication. The original reward import is different: after either moral-v2 batch publishes, its guard safely refuses because the published moral version no longer matches the original version. Do not bypass that guard, do not rerun the original mapping after moral v2, and do not treat refusal as permission to edit the file.

### Private import recovery

- Before publication, the authorized checkpoint and all ten source files/approval fingerprints were verified. A post-publication private history checkpoint is recorded locally; nothing was pushed.
- Each SQL file is its own transaction. If a batch fails and the transaction rolls back, inspect the error and existing target state before retrying that same file. If commit status is uncertain, query the TEST database for the affected batch's stored fingerprints and publication state before taking action.
- For a new batch, replay only when stored content/mappings match its approved fingerprint. A mismatch is a hard stop; do not delete, overwrite, or force-publish rows.
- Both moral-v2 batches were last. The signed-value consistency check reports zero best-choice mismatches across all 22 moral-v2 encounters, and the original 500 version-1 best-choice results are unchanged. All nine batch records were added to the **private** publication history only after remote fingerprints and counts passed. Never rerun `reward_tiers.sql` after moral v2.

## Expected publication inventory

Excluding the canonical MoneyTree definition:

- **600 definitions**: 340 trivia + 115 moral + 45 rare + 60 financial + 40 Petty Crime.
- **622 version rows**: the original 500 iMap versions, 100 new financial/crime version rows, and 22 moral version-2 rows.
- Exactly **22 moral definitions** publish version 2; all original approved versions remain immutable.
- Published choice totals: **124 financial**, **82 Petty Crime**, and **65 moral version-2** choices; **25** of the moral-v2 choices are loss-bearing.

The canonical MoneyTree definition is counted separately and is not part of the 600/622 totals. TEST inventory and all 622 approved version fingerprints were recomputed after publication with zero mismatches.

## Deployment and verification sequence

1. **Completed:** owner authorization, TEST project identity, checkpoints, checksums, dependency history, and pre-deployment baseline were verified.
2. **Completed:** migrations 00000, 00001, 00002, 00010, and 00011 were applied one at a time, verified, and recorded on TEST.
3. **Completed:** post-deployment checks confirm the original 500 records, balances, XP values, walking state, encounter state, weights, and approved settings match baseline.
4. **Completed:** rollback-only infrastructure checks passed and left no audit, ledger, investment, quote, mapping, setting, balance, XP, or walking residue.
5. **Completed:** fresh security/performance Advisors were retrieved and classified against their baselines; the local genuine PostgreSQL concurrency harness passed 8/8.
6. **Completed:** the original reward map and nine private batches were applied individually in the listed order. All 622 version fingerprints matched; inventory, reward/effect mappings, fixture state, RLS/grants, and disabled settings were verified.
7. **Completed:** rollback-only live TEST checks covered published trivia, moral, financial, crime, MoneyTree, replay, isolation, quote/settlement, lap, immutable snapshots, source-config mutation, privacy, and emergency-stop behavior. Before/after fingerprints for balances, XP, walking, encounters, ledgers, quotes, MoneyTree and audit state matched. Private publication history records 622 TEST versions and zero production versions.
8. **Completed:** migrations 00012 and 00013 were applied individually, behavior-verified, and recorded in TEST history. The last scan after migration 14 showed Security 22 WARN / 36 INFO and Performance 6 WARN / 36 INFO; no new warning was attributable to migration 14. A fresh dashboard scan after activation was unavailable through the installed CLI.
9. **Completed:** migration 00014 was applied individually, live rollback-verified, and recorded in TEST history. Financial (audit 5) and Crime (audit 6) were enabled through the audited category RPC; payouts were then enabled independently (audit 19). Social and fixture selection remain off.
10. **Completed:** final configuration, audit rows, content fingerprint, wallets, XP, ledgers, payable-work counts, and historical simulated encounters were verified. Rollback-only payable trivia and emergency-stop checks passed locally and live on TEST with no residue.
11. **Completed:** the guarded local TEST frontend returned the correct TEST banner/config; production refs were absent, protected paths returned 404, and the service worker unregisters. No frontend or GitHub Pages deployment, GitHub push, or production access occurred.
12. **Completed:** migration 00015 was applied individually after the 250/250 local suite, focused regressions, true PostgreSQL cooldown race, and TEST preflight. Authenticated rollback-only natural walks verified cooldown no-assignment, last-contributor alternative selection, eligible MoneyTree submission, moderation credit exactly once, and historical simulated nonpayability. Exact hashes for all 38 protected iMap/MoneyTree/economic/wallet/XP tables matched before and after. The migration is recorded in TEST history.

## Owner gameplay acceptance

- TEST activation is complete; only the owner-controlled gameplay check remains. Use the guarded local TEST build and a dedicated TEST account.
- Confirm natural MoneyTree assignment is eligible for the citizen, submit an answer through the player flow, and have a moderator approve it; verify exactly $10 + 5 XP once, immediate encounter completion/unlock, and identical replay after refresh. Ineligible cooldown/last-contributor selection was verified by rollback-only TEST RPC checks; do not add a player-controlled skip or reroll.
- Verify a financial decline and an explicitly consented investment; confirm the displayed quote matches the committed result.
- Resolve a Petty Crime encounter; verify balance and XP refresh and that hidden rolls/outcomes are never exposed before resolution.
- Exercise the emergency stop during an open payable encounter; it must withhold gains and losses with zero wallet/XP change and must not pay retroactively after re-enable.
- Confirm retries/refreshes return the same committed result and no unexpected settlement or balance/XP delta occurs. Stop on any privacy leak or unexplained change.
- Keep Social and fixture selection disabled; do not change weights/cooldowns. Production remains out of scope.

## Resolved gate and remaining authorization

The moral-v2 best-choice consistency gate is resolved: the corrected signed-value validator reports **zero mismatches across all 22 moral-v2 encounters**, and the original **500 version-1 best-choice results are unchanged**. Positive rewards and neutral choices retain their existing ranking behavior; moral-loss reward tiers rank as negative financial values.

The validator gate, authorized TEST deployment, private content publication, final hardening, audited activation, and live rollback verification are complete. Owner gameplay acceptance remains pending. Production remains out of scope.

## Guarded frontend acceptance

- Start with `npm run dev:test`; confirm the title/banner show `lbudrtbplhztjsazbito`. The launcher validates the sibling TEST config, refuses production refs, blocks repository/tooling paths, and replaces the service worker with an unregistering version.
- Use a dedicated TEST account only. Before resolution, inspect that the client shows only the server presentation and current investment quote; no hidden answer, outcome text, settlement terms, roll, or probability is available. After resolution, the UI must display only the committed server outcome and reward.
- Confirm retry/refresh uses the same request ID and reconciles to the server result. Confirm no client-side odds calculation, probability boost, fixture, or outcome override.
- Keep this as a local TEST preview. Do not deploy the frontend; authenticate only with an owner-controlled TEST account. Financial/Crime playtesting is now enabled on TEST and awaits the owner acceptance checks above.

## Claude package integration preparation

- Current checkpoint is `1b9a30c3e61e3e6ae0fb61c3f849a03ed76f64bd`. Phase 6 declares base `47546092b7276643626c124c3fdda8bd6eed0442`; Phase 9, shared catalog, and Phase 10 scripts declare `d57966c0a52c215cadf5a81f8b887ec445bf282e`. These are ancestors, but their scripts create branches/worktrees at those old commits. Do not run them as an integration action.
- Read-only `git apply --check` passes for Phase 6, Phase 9, and shared catalog against the current checkpoint. No branch or worktree was created. Integrate in migration order: Phase 6 `20261202000000`, shared catalog `20261202000005`, Phase 9 `20261202000030`, Phase 10 admin `20261202000040`, and analytics `20261202000041`. Phase 10 admin stacks on Phase 9; analytics needs admin plus shared catalog.
- Phase 6's handoff still calls settlement snapshots unresolved; revise it because migrations 12/13 now close that gap. Phase 10 admin controls billboards only and does not provide payout/category activation. The optional real-PostgreSQL checks document `embedded-postgres`/`pg` installs without lockfile changes; pin these before depending on those manual tests.
- Rebase/replay each reviewed patch on the current checkpoint, run focused suites and full `npm test`, and repeat TEST migration-order/advisor checks before any later remote deployment. These packages were not applied, deployed, or pushed in this task.
