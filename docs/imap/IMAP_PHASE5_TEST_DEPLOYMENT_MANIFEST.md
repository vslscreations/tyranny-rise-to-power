# iMap Phase 5 TEST Deployment Manifest

**Status: Phase 5 infrastructure and approved private content are published and verified on TEST. Payouts and restricted categories remain disabled.**

**Local-only addendum (2026-12-01):** migrations `20261201000012` and `20261201000013` are drafted and locally verified, but are **not applied**. Migration 12 adds immutable creation-time settlement terms; migration 13 allows a future financial/crime enablement without enabling either category or changing its distribution. The deployment facts below describe the previously authorized five-migration TEST publication and do not imply these two drafts were deployed.

This manifest records the verified TEST infrastructure and authorized private content publication. It contains no encounter text, answer data, hidden outcomes, reward amounts by choice, or private reward mappings. Private SQL files remain only in `tyranny-encounter-content`.

## Target and hard stops

- The only permitted target is Supabase project `lbudrtbplhztjsazbito` (Tyranny: Rise to Power – Store TEST).
- The main game repository's cached Supabase link points to **production** (`msbaewlbbipflcmvjkjf`). Every database CLI operation must include the explicit TEST project reference; the `db query` command also requires `--linked`, which must never be used without `--project-ref lbudrtbplhztjsazbito`. Verify the project metadata/name before remote work.
- Production project `msbaewlbbipflcmvjkjf` is out of scope. Do not connect to it.
- Do not use bulk `supabase db push`: local migration history includes unrelated pending entries. Apply one reviewed migration at a time and record only the matching version after successful verification.
- Keep `imap_reward_settings.payouts_enabled = false`. Keep `financial`, `crime`, and `social` category rows disabled. No category unlock migration is part of this deployment.
- Migrations `20261201000012` and `20261201000013` remain local-only. Do not apply either without a separate owner authorization and the required TEST prechecks.
- The approved reward map and nine content batches were published to TEST under separate authorization and verified against their approved fingerprints. Payout activation and category enablement are not authorized by this manifest.
- No production access, GitHub push, frontend deployment, payout activation, or category enablement occurred.

## Verified TEST baseline

Pre- and post-deployment verification results:

- Supabase project metadata confirmed `lbudrtbplhztjsazbito` as **Tyranny: Rise to Power - Store TEST** (`ACTIVE_HEALTHY`). Phase 4 prerequisites `20261130000047`, `20261130000051`, and migrations `20261130000053`–`20261130000055` were present before deployment. All five Phase 5 versions below are now recorded as applied.
- Before deployment, XP infrastructure was absent and the six TEST citizens had no XP rows. Migration `20261201000000` installed the scoped XP foundation; post-deployment it contains six zero-XP rows. No activity XP beyond the approved iMap/MoneyTree rules was added.
- The original approved iMap inventory remains **500** version-1 records: 340 trivia, 115 moral, and 45 rare. Its post-deployment content fingerprint matches the captured pre-deployment fingerprint. One canonical MoneyTree definition is separate from this inventory.
- Phase 5 payout, tier, settlement, financial, investment, crime, and effect infrastructure is present. `payouts_enabled` is false; approved reward/effect mappings are published. Rollback-only checks leave reward ledgers, investments, and quotes unchanged. `financial`, `crime`, and `social` remain disabled; existing MoneyTree, trivia, moral, and rare flags and weights are unchanged.
- All 19 XP and settlement tables have RLS enabled, zero policies, and no anon/authenticated table privileges across reads or writes. Relevant security-definer functions are owned by `postgres` with empty `search_path`; browser execution is limited to the intended user-scoped level, summary, and investment-quote RPCs. The payout administration and settlement helpers are not browser-callable.
- Fresh TEST security Advisor: **22 warnings and 35 informational findings**, versus the historical 19/16 baseline. The three added warnings are the caller-scoped `get_my_level_progress`, `imap_get_reward_summary`, and `imap_get_investment_quote` SECURITY DEFINER RPC advisories; 19 added informational findings are RLS-enabled/no-policy notices for protected tables. Catalog/grant review found no direct browser table access. Existing mutable-search-path, citizen-ID, and leaked-password findings predate Phase 5.
- Fresh TEST performance Advisor: **6 warnings and 36 informational findings**. The six warnings concern pre-existing `citizens`, `store_purchases`, and `citizen_inventory` policies; Phase 5 foreign-key/index suggestions are informational follow-up, not security findings.
- Genuine PostgreSQL concurrency harness: **8/8 passed** on isolated PostgreSQL 17.12. This did not connect to either Supabase project.
- The private source verifier confirms the original `rewards/reward_tiers.sql` contains **814 mappings**. The private import verifier passes idempotent replay of the nine new batches and safe refusal of the original reward map after moral v2 publishes.

## Migration plan

There are **five**, not six, required Phase 5 migrations. No Phase 5 files numbered `20261201000003` through `20261201000009` exist in the game repository, and none is required by the verified dependency chain. Do not create a placeholder migration to satisfy a six-item checklist count.

All five migrations were applied individually to TEST in exactly this order. Each local checksum matched the table below; schema, settings, access controls, and unchanged baseline fingerprints were verified before its exact version was recorded in migration history.

| Order | Migration filename | SHA-256 |
|---:|---|---|
| 1 | `20261201000000_imap_phase5b_xp_compatibility.sql` | `4c7abfffdf6fba1abbd9267fcf76a99096c4ae1e65dc9b13e55913f508cbc633` |
| 2 | `20261201000001_imap_phase5b_reward_settlement.sql` | `f4842e38e110f3f1ce3b55da47e9953c41e4d3aeebd43d409ee61b5cae7a7182` |
| 3 | `20261201000002_imap_moneytree_payable_compatibility.sql` | `91428555cfeed2cf0cc2b99a2802b2ef44b85139b0362e96c39e12917b56b308` |
| 4 | `20261201000010_imap_phase5c_financial_settlement.sql` | `74f53d8d478611ff2da7b43800ba17d01ce28ff9e49fe6b9f1aa63e0c915c44a` |
| 5 | `20261201000011_imap_phase5c_final_settlement.sql` | `0eb48166879b97457f574fccc0fb99698a51370c787d48bba0186a97c08e64be` |

Local drafts, excluded from the applied migration plan:

| Migration filename | SHA-256 | Status |
|---|---|---|
| `20261201000012_imap_immutable_settlement_terms.sql` | `9afb9a4fd1780170b3b989b140d02db44babea888713fab56d5f80aef5d07732` | Not applied |
| `20261201000013_imap_phase5_category_unlock.sql` | `5c270c93c81d75d97cff5bd2eb35e10b9cb108b91324e14fbe8bff41194b7655` | Not applied |

Dependencies: 00000 provides the missing XP/level foundation; 00001 requires Phase 4 encounters/walking and XP; 00002 bridges Phase 4 MoneyTree to immutable Phase 5B settlement; 00010 requires 00001 and remains compatible with 00002; 00011 finalizes 00010. Do not reorder them.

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
3. **Completed:** post-deployment checks confirm the original 500 records, balances, XP values, walking state, encounter state, weights, and category flags match baseline; payouts remain off and the approved locked settings are present.
4. **Completed:** rollback-only infrastructure checks passed and left no audit, ledger, investment, quote, mapping, setting, balance, XP, or walking residue.
5. **Completed:** fresh security/performance Advisors were retrieved and classified against their baselines; the local genuine PostgreSQL concurrency harness passed 8/8.
6. **Completed:** the original reward map and nine private batches were applied individually in the listed order. All 622 version fingerprints matched; inventory, reward/effect mappings, fixture state, RLS/grants, and disabled settings were verified.
7. **Completed:** rollback-only live TEST checks covered published trivia, moral, financial, crime, MoneyTree, replay, isolation, quote/settlement, lap and emergency-stop behavior. Before/after hashes for protected financial, XP, walking, settlement, audit and content state matched. Private publication history now records 622 TEST versions and zero production versions.
8. Payout activation, financial/crime category unlock, frontend deployment, GitHub push, and production access remain out of scope and require separate authorization.

## Future category unlock

The Phase 3 category CHECK/lock does not currently permit financial or crime. A separate, reviewed forward migration that widens that lock is required before either category can be enabled. Do not implement, apply, or enable that migration during this deployment preparation. Payout activation and category enablement require separate explicit owner authorization.

## Resolved gate and remaining authorization

The moral-v2 best-choice consistency gate is resolved: the corrected signed-value validator reports **zero mismatches across all 22 moral-v2 encounters**, and the original **500 version-1 best-choice results are unchanged**. Positive rewards and neutral choices retain their existing ranking behavior; moral-loss reward tiers rank as negative financial values.

The validator gate, authorized TEST deployment, private content publication, and live rollback verification are complete. Payouts and restricted categories remain off. Production remains out of scope.
