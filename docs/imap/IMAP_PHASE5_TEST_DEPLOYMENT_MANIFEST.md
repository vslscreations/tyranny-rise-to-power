# iMap Phase 5 TEST Deployment Manifest

**Status: preflight only — no Phase 5 migration or content import has been applied.**

This is the verified, ordered runbook for a future, explicitly authorized TEST publication. It contains no encounter text, answer data, hidden outcomes, reward amounts by choice, or private reward mappings. The private SQL files remain only in `tyranny-encounter-content`.

## Target and hard stops

- The only permitted target is Supabase project `lbudrtbplhztjsazbito` (Tyranny: Rise to Power – Store TEST).
- The main game repository's cached Supabase link points to **production** (`msbaewlbbipflcmvjkjf`). Never use a linked-project command without also explicitly supplying and checking the TEST project reference. Before any remote action, verify the CLI's resolved project name/reference is TEST.
- Production project `msbaewlbbipflcmvjkjf` is out of scope. Do not connect to it.
- Do not use bulk `supabase db push`: local migration history includes unrelated pending entries. Apply one reviewed migration at a time and record only the matching version after successful verification.
- Keep `imap_reward_settings.payouts_enabled = false`. Keep `financial` and `crime` category rows disabled. No category unlock migration is part of this deployment.
- **Do not import either moral-v2 batch until Claude resolves and documents the 19 best-choice consistency flags and the owner accepts the result.**
- No production access, push, or deployment is authorized by this manifest.

## Verified TEST baseline

Read-only preflight results:

- TEST project identity was confirmed through Supabase project metadata. Migration history shows Phase 4 migrations `20261130000053`, `20261130000054`, and `20261130000055` applied; the Phase 4 encounter/walking prerequisites `20261130000047` and `20261130000051` are also applied.
- Leveling migrations `20261130000044`–`20261130000046` are absent on TEST, and the XP/level tables are absent. Migration `20261201000000` supplies the narrowly scoped XP compatibility required by Phase 5B. It is a no-op on a database where the leveling system already exists.
- Existing approved iMap inventory: 340 trivia, 115 moral, 45 rare; all 500 published version-1 records matched the private source's per-version fingerprints. One canonical MoneyTree definition is separate from this iMap inventory.
- Before Phase 5 installation, the iMap payout controls, reward tier tables, financial settings, and choice-effect mapping table are absent. `financial` and `crime` categories are disabled. Existing balance infrastructure is present; XP infrastructure is not.
- Existing inspected citizen and encounter tables have RLS enabled. The preflight also checked current grants/policies; re-check the relevant tables/functions after every schema step rather than assuming privileges.
- Supabase security advisor baseline: **19 warnings and 16 informational findings**. Compare post-deployment results to this baseline and investigate any new finding; do not treat unchanged warnings as automatically acceptable without review.
- The private source verifier confirms the original `rewards/reward_tiers.sql` contains **814 mappings**. The private import verifier passes idempotent replay of the nine new batches and safe refusal of the original reward map after moral v2 publishes.

## Migration plan

There are **five**, not six, required Phase 5 migrations. No Phase 5 files numbered `20261201000003` through `20261201000009` exist in the game repository, and none is required by the verified dependency chain. Do not create a placeholder migration to satisfy a six-item checklist count.

Apply and record these migrations in exactly this order:

| Order | Migration filename | SHA-256 |
|---:|---|---|
| 1 | `20261201000000_imap_phase5b_xp_compatibility.sql` | `4c7abfffdf6fba1abbd9267fcf76a99096c4ae1e65dc9b13e55913f508cbc633` |
| 2 | `20261201000001_imap_phase5b_reward_settlement.sql` | `f4842e38e110f3f1ce3b55da47e9953c41e4d3aeebd43d409ee61b5cae7a7182` |
| 3 | `20261201000002_imap_moneytree_payable_compatibility.sql` | `91428555cfeed2cf0cc2b99a2802b2ef44b85139b0362e96c39e12917b56b308` |
| 4 | `20261201000010_imap_phase5c_financial_settlement.sql` | `74f53d8d478611ff2da7b43800ba17d01ce28ff9e49fe6b9f1aa63e0c915c44a` |
| 5 | `20261201000011_imap_phase5c_final_settlement.sql` | `0eb48166879b97457f574fccc0fb99698a51370c787d48bba0186a97c08e64be` |

Dependencies: 00000 provides the missing XP/level foundation; 00001 requires Phase 4 encounters/walking and XP; 00002 bridges Phase 4 MoneyTree to immutable Phase 5B settlement; 00010 requires 00001 and remains compatible with 00002; 00011 finalizes 00010. Do not reorder them.

For each migration, before application compare its local SHA-256 to this table. Apply only that file to the explicit TEST target. Verify expected objects, grants/RLS, safe defaults, and the exact migration-history entry. Record it as applied only after the schema change is confirmed successful. If manually applied through the SQL editor, use `supabase migration repair --status applied <version> --project-ref lbudrtbplhztjsazbito --linked` only after confirming the corresponding transaction committed on TEST. Verify the repaired history row immediately. Never repair/record a failed or uncertain migration as applied.

## Private publication order (10 files)

All files below are private and must be read from `tyranny-encounter-content/generated/sql/test/`. Do not copy them into this repository, attach them to public artifacts, or print their contents.

1. `rewards/reward_tiers.sql` — original 814 mappings; **must run before either moral-v2 batch**.
2. `crime-001-1f8eb1a61f64.sql`
3. `crime-002-e245e6cd691f.sql`
4. `crime-003-57f4f06167ad.sql`
5. `financial-001-3bb7f066db2c.sql`
6. `financial-002-fb16dd5929f4.sql`
7. `financial-003-43f3329ba315.sql`
8. `financial-004-d712a002a623.sql`
9. `moral-v2-001-b178bca23eb6.sql`
10. `moral-v2-002-fc1524d2718f.sql`

The first nine batch files are transactional and use identity/content/mapping fingerprint checks. Identical replay of a new batch is idempotent; mismatches must stop publication. The original reward import is different: after either moral-v2 batch publishes, its guard safely refuses because the published moral version no longer matches the original version. Do not bypass that guard, do not rerun the original mapping after moral v2, and do not treat refusal as permission to edit the file.

### Private import recovery

- Before starting, make a local private-repository checkpoint and verify all ten source files and their approval/fingerprint records. Do not push that repository as part of this runbook.
- Each SQL file is its own transaction. If a batch fails and the transaction rolls back, inspect the error and existing target state before retrying that same file. If commit status is uncertain, query the TEST database for the affected batch's stored fingerprints and publication state before taking action.
- For a new batch, replay only when stored content/mappings match its approved fingerprint. A mismatch is a hard stop; do not delete, overwrite, or force-publish rows.
- Keep both moral-v2 batches last. The signed-value consistency check reports zero best-choice mismatches across all 22 moral-v2 encounters, and the original 500 version-1 best-choice results are unchanged. Require explicit owner authorization before publication. If interruption occurs before moral v2, resume with the first unverified new batch after comparing stored fingerprints. If moral v2 has already committed, never rerun `reward_tiers.sql`; verify both revision batches and resume only from fingerprint-matched new-batch state.
- Record each publication in the **private** publication history only after verifying that its SQL transaction committed and its counts/fingerprints match. Do not record a failed or uncertain import.

## Expected publication inventory

Excluding the canonical MoneyTree definition:

- **600 definitions**: 340 trivia + 115 moral + 45 rare + 60 financial + 40 Petty Crime.
- **622 version rows**: the original 500 iMap versions, 100 new financial/crime version rows, and 22 moral version-2 rows.
- Exactly **22 moral definitions** publish version 2; all original approved versions remain immutable.
- Published choice totals: **124 financial**, **82 Petty Crime**, and **65 moral version-2** choices; **25** of the moral-v2 choices are loss-bearing.

The canonical MoneyTree definition is counted separately and is not part of the 600/622 totals. Recompute inventory and per-version fingerprints from TEST after publication; do not infer completion from file names or migration history alone.

## Deployment and verification sequence

1. Confirm operator authorization, current repository checkpoint hashes, migration checksums, target project name/reference, and clean target identity. Use the explicit TEST reference in every Supabase CLI operation. Stop if target resolution is ambiguous or shows production.
2. Capture a read-only baseline: migration history, project identity, category flags, payout setting if present, inventory/fingerprints, balance/XP schema, policies/grants, and security advisor results.
3. Apply and record migrations 00000, 00001, 00002, 00010, 00011 individually in the order above. After each, inspect the exact history row and expected schema/defaults/RLS/grants before continuing. Confirm payout setting remains false after 00001 and financial settings retain the approved locked configuration after 00010/00011.
4. Run `rewards/reward_tiers.sql` once, then crime 001–003, financial 001–004, and moral-v2 001–002 in the order above. After every file, verify its fingerprint, published count/version, mappings/effects by aggregate counts, and that no earlier published version changed. Check migration/import logs contain no private content.
5. Run the pre-reviewed rollback-only settlement verification against TEST. Any temporary test payout switch or synthetic test rows must exist only inside the same explicit transaction that ends in `ROLLBACK`. Do not enable a category persistently or create real-user encounters. Compare before/after balances, XP, level rewards, settlement ledgers, content, category flags, payout settings, and migration history; all must be unchanged after rollback. If a safe transaction-only test cannot be guaranteed, skip it and stop for owner review rather than testing persistently.
6. Recompute live content fingerprints and confirm the exact expected inventory above plus immutable original versions. Compare security-advisor output to the 19-warning/16-info baseline and investigate new findings. Confirm RLS/grants for all new settings, mapping, quote, investment, ledger, and helper objects.
7. Confirm and record in the private publication history only verified commits. Final postflight must show payouts off, financial/crime disabled, no unexpected rows/settings, and no content or balance/XP mutation from rollback tests.

## Future category unlock

The Phase 3 category CHECK/lock does not currently permit financial or crime. A separate, reviewed forward migration that widens that lock is required before either category can be enabled. Do not implement, apply, or enable that migration during this deployment preparation. Payout activation and category enablement require separate explicit owner authorization.

## Resolved gate and remaining authorization

The moral-v2 best-choice consistency gate is resolved: the corrected signed-value validator reports **zero mismatches across all 22 moral-v2 encounters**, and the original **500 version-1 best-choice results are unchanged**. Positive rewards and neutral choices retain their existing ranking behavior; moral-loss reward tiers rank as negative financial values.

This is a validator result, not deployment approval. The Phase 5 TEST deployment remains unperformed and requires separate explicit owner authorization. No migration, content import, payout activation, or category enablement is authorized by this status. Production remains out of scope.
