# iMap Phase 5B — Reward Infrastructure (Implementation Record)

**Status:** Phase 5B infrastructure plus the Phase 4 compatibility bridge are implemented locally. The new bridge and Phase 5B migrations were **not applied remotely**; payouts remain disabled by default. No production access, push, or deployment occurred during the reconciliation work.
**Authors:** Phase 5B infrastructure by Claude; local Phase 4/5B reconciliation and UI integration by Copilot. Applied Phase 4 migrations 0053–0055 remain unchanged.
**Economics:** owner decisions P5.1–P5.13, see `IMAP_PHASE5A_REWARD_ARCHITECTURE.md`.

## 1. Files

| File | Purpose |
|---|---|
| `supabase/migrations/20261201000000_imap_phase5b_xp_compatibility.sql` | TEST compatibility. It installs the XP core, `award_citizen_xp`, and level-up cash (bodies as in 0044/0045) plus the private balance realtime policy (0041). This happens **only when absent**, so production is a no-op. It does not install the 12 activity XP rules or their triggers (unrelated features). The level-up notification is sent only where the notification system exists. |
| `supabase/migrations/20261201000001_imap_phase5b_reward_settlement.sql` | Reward settlement (details in §2). |
| `supabase/migrations/20261201000002_imap_moneytree_payable_compatibility.sql` | New forward-only bridge: only `payable_v1` MoneyTree encounters with payouts still enabled can enter canonical moderated payment; an emergency stop permanently simulates pending linked contributions. No MoneyTree iMap ledger/bonus. |
| `supabase/tests/imap_phase5b_rollback_behavior.sql` | TEST behavioral check. It always ends in an exception, so the batch can never commit. |
| `imap/imap-rewards.js` | Pure browser and Node helpers that format the server's reward block, the daily summary and lap rewards. They never compute amounts. |
| `tests/imap-rewards-database.test.cjs` | PGlite behavioral tests (22). |
| `tests/imap-rewards.test.cjs` | Frontend helper tests (6). |
| `tests/helpers/imap-rewards-env.cjs` | Shared schema builder. Includes Copilot's 0053–0055 unchanged. |
| `tests/manual/imap-rewards-concurrency.cjs` | True multi-connection check on a real PostgreSQL 17 (6 scenarios). |
| Private repo: `scripts/build_reward_tiers.py`, `generated/sql/test/rewards/reward_tiers.sql` | Server-only tier map for the 500 approved encounters (814 rows). Kept private. |

Migration numbering uses the `20261201…` prefix so it sorts after Copilot's `202611300000xx` files. The compatibility migration is ordered after Phase 5B as `20261201000002`.

## 2. Design

- **Configuration (locked until Phase 10):**
  - `imap_reward_settings`: `payouts_enabled` (default **false**), `config_version` 1, lap cash $20.
  - `imap_reward_tiers`: the approved cash per tier, CHECK-locked.
  - XP amounts are rows in the existing `xp_activity_rules`: `imap_encounter_common` 1, `_moderate` 2, `_high` 3, `_exceptional` 5, and `imap_lap` 5.
- **Tier map — `imap_encounter_reward_tiers`:**
  - Insert-only and validated against the sealed version.
  - Trivia uses one row per version with choice key `*`, the tier paid for the correct answer, so the table never identifies which answer is correct.
  - Moral and rare use one row per choice.
  - The approved content tables were not touched.
- **Settlement fixed at creation:**
  - A BEFORE INSERT trigger on `imap_encounters` sets `payable_v1` only while payouts are enabled, the content is approved and the category is trivia, moral, rare or MoneyTree. Anything else gets `simulated_never_payable`.
  - Any value supplied by the inserting code is ignored.
  - Changing settlement later raises an error.
  - The settlement CHECK now allows exactly those two values. Existing rows keep `simulated_never_payable`.
- **Encounter settlement:**
  - A BEFORE UPDATE trigger fires when an encounter goes from `open` to `resolved` with settlement `payable_v1` and category trivia, moral or rare. Every resolving path is covered without replacing Phase 4's `imap_resolve_encounter`.
  - Steps, in the same transaction: lock the citizen, credit cash under the scoped `app.imap_reward_credit` flag, award XP through `award_citizen_xp`, insert the ledger row, and write `outcome.reward` plus `payable: true, simulated: false`.
  - The deferred XP trigger pays $100 per new level once (existing behavior).
  - Lock order (no cycles): walk state → encounter → citizen_private → citizen_xp, matching walking and the store/casino paths.
- **Lap rewards:**
  - An AFTER INSERT trigger on `imap_lap_completions` runs inside `imap_take_step`.
  - It pays $20 + 5 XP, writes a ledger row and sets `reward_status = 'paid'`.
  - With payouts off it does nothing, and the lap stays `not_configured` forever.
- **Ledger — `imap_reward_ledger`:**
  - Insert-only: updates are refused, and deletes happen only through citizen deletion (cascade).
  - Unique per encounter and per citizen/day/lap.
  - Statuses: `paid`, `no_reward` (`incorrect`, `no_reward_tier`), `withheld` (`payouts_disabled`, `tier_unmapped`).
  - Unpaid rows must be $0 and 0 XP.
  - There is no foreign key to encounters, so the ledger outlives the 400-day encounter retention.
- **Balance guard:** `prevent_protected_citizen_changes` is the 0045 body plus one flag, `app.imap_reward_credit`. It still requires `current_user = 'postgres'`, so a browser that forges the flag is refused (tested).
- **RPCs:**
  - `imap_get_reward_summary()`: authenticated, read-only. Returns the caller's own day totals and last 10 rows.
  - `imap_admin_set_payouts(enabled, actor, reason, request_id)`: `service_role` only. Audited in `imap_reward_admin_audit` and idempotent per request ID.
  - Every other function and table is denied to browser roles.
- **Synchronization:** `balance_changed` goes to `citizen-balance:<user>`, which `live-balance.js` already listens to, and the existing deferred `xp_changed` fires too. Both are delivered only on commit.

### Phase 4 MoneyTree compatibility (`20261201000002`)
- iMap MoneyTree remains excluded from `imap_reward_ledger`. Submission checks the immutable encounter settlement and locks the audited payout setting; only a `payable_v1` encounter submitted while payouts remain enabled is marked canonically payable.
- The automatic validator, exact encounter binding, request idempotency, and atomic walking unlock stay in the same transaction. The encounter result reports pending moderator review; approval is not presented as an immediate reward.
- Canonical moderation pays the existing `$10` and existing `moneytree_approved` XP rule (5 XP). Rejection pays neither. Ordinary MoneyTree contributions retain their existing canonical payment/XP path even when iMap payouts are off.
- The migration pins the activity amount to 5 while preserving an existing disabled/pause flag. If the normal MoneyTree activity-XP trigger is absent on a compatibility TEST schema, it installs a narrow fallback; production's existing trigger is reused, not duplicated.
- Moderation and the emergency-stop trigger lock the payout setting before contribution rows. On an audited transition to payouts-off, pending linked iMap MoneyTree contributions are permanently marked simulated; later re-enabling does not restore eligibility. Contributions submitted while off are also permanently simulated. The encounter's immutable settlement is never rewritten.
- Canonical cash emits `balance_changed`; the existing XP ledger trigger emits `xp_changed`. Local PGlite coverage checks both signals and the client listener tests remain part of the full suite.

## 3. Simulated-activity isolation

- **Phase 3 encounters and fixtures:** remain `simulated_never_payable`. Settlement raises if it is called on them.
- **Simulated resolutions:** create no ledger row, no XP ledger row and no level-up cash. Verified in PGlite, on real PostgreSQL and on TEST.
- **iMap MoneyTree contributions:** handled by canonical MoneyTree moderation only. `simulated_never_payable` encounters, and payable submissions made while the payout switch is off or later emergency-stopped, remain permanently ineligible for canonical cash and XP. There is no iMap bonus or MoneyTree entry in the iMap reward ledger.
- **Activity XP triggers:** the Phase 5B compatibility migration installs no unrelated activity triggers. The MoneyTree bridge installs only its canonical approval trigger if the existing one is absent; the existing production trigger does not observe iMap encounter rewards.
- **XP for the reward keys:** only the settlement functions award XP for the iMap reward keys, and `award_citizen_xp` is not executable by browser roles.

## 4. Frontend integration

`index.html` loads `imap/imap-rewards.js` before `imap/imap-encounter.js`. The encounter view renders the helper's server-authored status only when `isRealReward()` accepts the outcome. MoneyTree uses a separate pending-moderation message, explicitly states the canonical `$10 + 5 XP` and no iMap bonus, and does not claim payment before moderator approval.

`live-balance.js` listens for canonical `balance_changed` and deferred `xp_changed` events; no client-side reward computation or optimistic credit was added.

## 5. Activation (owner-only, after deployment approval)

1. After explicit owner approval, apply `20261201000000`, `20261201000001`, then `20261201000002` to TEST.
2. Load the private tier map (`reward_tiers.sql`) and confirm 814 rows: 340 trivia and 474 choice rows.
3. Run `supabase/tests/imap_phase5b_rollback_behavior.sql`. It must end with `PHASE5B_ROLLBACK_RESULT` and roll back.
4. Turn payouts on:
   ```sql
   SELECT public.imap_admin_set_payouts(true, '<owner>', '<reason>', gen_random_uuid());
   ```
5. Emergency stop: run the same call with `false`.

## 6. Known limitations

- Losses (moral, crime, investments) are not implemented. The rules are pending (Phase 5A §8).
- Rewards withheld during an emergency stop are forfeited (policy to confirm).
- The tier map is reference data: new or revised content versions must add their tier rows before they can pay. Until then they settle as `withheld` / `tier_unmapped`.
- An authenticated full-app browser check of the integrated reward display has not been run. No migrations or payout setting were changed remotely as part of this reconciliation.

## Phase 5C extension (Claude, 2026-11-26)

`supabase/migrations/20261201000010_imap_phase5c_financial_settlement.sql` (forward-only, after Copilot's `20261201000002`):

- **Locked rules:**
  - `imap_financial_settings`: 10% / $1 / $100 stake, 10% loss cap, and `investment_return_rounding` defaulting to `unresolved`.
  - `imap_moral_loss_tiers`, `imap_investment_outcomes`.
  - `imap_crime_classes` (Petty: $100, 10%) and `imap_crime_outcomes`.
- **`imap_encounter_choice_effects`:** insert-only and category-bound (`moral_loss` → moral, needs a tier row; `investment` / `decline` → financial; `crime` + class → crime). Choices without a row keep 5B behavior.
- **`imap_investments`:** one open obligation per citizen (unique index); moves open → settled only, inside the resolving transaction.
- **Ledger:**
  - New columns: `debit`, `balance_before`, `detail`.
  - Statuses: `paid` · `charged` · `settled` · `no_reward` · `withheld` · `declined`.
  - CHECK constraints: losses and investments carry 0 XP.
- **Settlement (replaces 5B's function, gains unchanged):**
  - Locks the wallet, then reads the balance at settlement.
  - Losses = least(rule amount, floor(%), $100 for crime, floor(10%), floor(balance)).
  - Rolls use the existing `imap_encounter_roll` CSPRNG, then the deterministic pickers.
  - Debits go through a guarded helper that refuses negative balances.
  - Withheld during an emergency stop: no gain and no loss.
- **RPCs:**
  - `imap_get_investment_quote(encounter_id)`: authenticated, own open financial encounter only, shows the stake for consent.
  - `imap_get_reward_summary`: now reports losses and net.
- **Not changed:** categories (financial and crime stay disabled), weights, approved content, MoneyTree.

### Final rules (`20261201000011_imap_phase5c_final_settlement.sql`, 2026-11-26)
- `investment_return_rounding = 'randomized_dollar'` (CHECK-locked); `investment_min_balance = 10`; config version 3.
- `imap_investment_quotes` (insert-only): the stake is quoted when a financial encounter is created and stored in its presentation (`investment.eligible`, `stake`, `minimum_balance`). Settlement charges `least(quoted, current)`; no quote or below $10 → `no_reward` / `below_minimum`.
- `imap_investments` gains `quoted_stake`, `gross_exact`, `rounding_coin`; gross returns are whole dollars. The coin (`imap_encounter_roll`) is drawn only for fractional returns, once, and persisted.
- XP rules `imap_investment_profit_small/medium/large/major` (1/2/3/5) via `imap_investment_profit_xp_key`, and `imap_crime_avoided` (1). Ledger status `avoided`; `settled` rows may carry XP only when cash > debit.
- Crime outcome `no_loss` renamed `avoided`; a losing outcome that rounds to $0 → `no_reward` / `no_loss`, no XP.
- Emergency stop: `withheld`, nothing moves, no XP, no level-up.
