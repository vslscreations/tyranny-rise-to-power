# iMap Phase 5A — Financial and XP Reward Architecture (Proposal)

**Status:** PROPOSAL — not approved. No amounts in this document are live. No payouts, migrations, gameplay code or database settings were changed. Production was not accessed.
**Author:** Claude (analysis + document). Phase 4 (MoneyTree encounter integration) is Copilot's assignment and was read only.
**Date:** 2026-11-25
**Inputs:** `IMAP_MASTER_SPEC.md`, `IMAP_DECISION_LOG.md`, `IMAP_PHASE3A_ENCOUNTER_ARCHITECTURE.md`, `docs/PHASE4_MONEYTREE_ENCOUNTER_INTEGRATION.md` (read only), `LEVELING.md`, migrations 0001–0055 (read only), TEST project `lbudrtbplhztjsazbito` (read-only queries), the approved 500-encounter library (tier distributions only; no content).

> Previously discussed illustrative amounts were **not** treated as approved. Every figure below is a fresh recommendation derived from the calculations in §3–§5.

---

## 1. Existing economy baseline

| Source | Amount | Notes |
|---|---|---|
| Starting balance | $0 | Civilian / Homeless / No Diploma |
| Careers | — | No salaries implemented |
| MoneyTree approved contribution | **$10 + 5 XP** | DB-locked `amount = 10.00`, unique `contribution_key`, moderation-gated |
| Clock-in | **$25 + 1 XP** per hourly claim | 5-minute window each hour; theoretical max 24/day |
| Other XP activities | 1 XP each | 12 activity rules |
| Level-up cash | **$100 per new level** (Level 2+) | 100 XP/level, linear → **1 XP ≈ $1** |
| Store | High School Diploma $1,000 (+20% tax = **$1,200**) | Laptop $1,500 locked; others unpriced/locked |
| Casino (Lucky 7) | $1–$500 wagers | Negative EV → money sink |

**Benchmark daily income (existing systems only, XP converted at $1):**

| Profile | Clock-ins | MoneyTree | Other XP | $/day | $/month (active days) | Days to diploma |
|---|---|---|---|---|---|---|
| Casual | 2 | 1 | 10 | $77 | $924 (12) | 15.6 |
| Regular | 4 | 3 | 20 | $169 | $3,380 (20) | 7.1 |
| Dedicated | 10 | 6 | 40 | $390 | $11,700 (30) | 3.1 |

Key observation: **money sinks are thin** (one priced store item, tax, casino). Any new faucet raises inflation risk until more sinks are priced.

## 2. iMap structure used in the model

- 80 steps/day max, 2 laps/day max (40 squares), reset 00:00 UTC.
- Trigger rate 50%. Weights: MoneyTree 15, trivia 25, moral 25, financial 15, crime 10, social 7, rare 3.
- Currently enabled (Phase 3): trivia, moral, rare → 26.5% effective encounter rate.
- Per 80 steps: ~10 trivia, ~10 moral, ~1.2 rare (+ ~6 MoneyTree, ~6 financial, ~4 crime, ~2.8 social when enabled).

**Library tier distributions (approved 500, measured):**
- Trivia (340): correct-answer tier = difficulty — easy→Common (102), medium→Moderate (136), hard→High (102); wrong = none.
- Moral (115): best-choice tiers C4 / M42 / H64 / E5. Random-choice expectation per encounter: none 34.6%, C 21.7%, M 22.5%, H 19.7%, E 1.5%.
- Rare (45): best-choice tiers M1 / H21 / E23. Random-choice expectation: none 28.2%, C 15.3%, M 16.9%, H 22.7%, E 17.1%.

**Behavioural assumptions:** trivia correctness 80% easy / 60% medium / 40% hard; "typical" moral/rare choice = 50% random + 50% self-interested; "ceiling" = always the best-tier choice (outcomes are hidden, so this is an upper bound, not expected play). Player profiles: casual 20 steps × 12 days/month, regular 40 steps (1 lap) × 20 days, dedicated 80 steps (2 laps) × 30 days.

## 3. Reward models compared

| Tier | Conservative | **Balanced** | Generous |
|---|---|---|---|
| Common | $3 / 1 XP | $5 / 1 XP | $10 / 1 XP |
| Moderate | $6 / 1 XP | $10 / 1 XP | $20 / 2 XP |
| High | $12 / 1 XP | $25 / 2 XP | $45 / 3 XP |
| Exceptional | $30 / 2 XP | $60 / 3 XP | $100 / 5 XP |
| Lap completion | $15 / 2 XP | $25 / 3 XP | $50 / 5 XP |
| Crime loss cap (per event) | $25 | $50 | $75 |

**Expected value per encounter (typical play, $ / XP):**

| Category | Conservative | Balanced | Generous |
|---|---|---|---|
| Trivia | 3.60 / 0.60 | 6.60 / 0.72 | 12.60 / 1.08 |
| Moral | 5.91 / 0.80 | 11.25 / 1.06 | 20.95 / 1.64 |
| Rare | 11.35 / 1.07 | 22.34 / 1.53 | 39.08 / 2.44 |
| Financial (guaranteed + optional) | 1.70 / 0.80 | 3.50 / 0.80 | 8.00 / 1.10 |
| Crime (at $1,000 balance) | −8.20 / 0.60 | −17.00 / 0.60 | −14.00 / 0.90 |
| MoneyTree | 0 (existing $10 + 5 XP pipeline only) | same | same |

**Daily / monthly iMap earnings (cash + XP at $1), current categories (trivia/moral/rare + laps):**

| Profile | Conservative | **Balanced** | Generous |
|---|---|---|---|
| Casual | $31/day · $372/mo | $56/day · $675/mo | $103/day · $1,238/mo |
| Regular | $79/day · $1,580/mo | $141/day · $2,810/mo | $261/day · $5,225/mo |
| Dedicated | $158/day · $4,741/mo | $281/day · $8,429/mo | $523/day · $15,676/mo |
| Ceiling (perfect play, 2 laps) | $216/day | $403/day | $736/day |

**With all paid categories enabled (adds financial + crime):**

| Profile | Conservative | Balanced | Generous |
|---|---|---|---|
| Casual | $27/day | $46/day | $104/day |
| Regular | $71/day | $121/day | $262/day |
| Dedicated | $143/day · $4,279/mo | $241/day · $7,235/mo | $525/day · $15,742/mo |
| Ceiling | $201/day | $363/day | $738/day |

**Impact on total income vs existing baseline:**

| Profile | Conservative | Balanced | Generous |
|---|---|---|---|
| Casual | +40% (diploma in 11.1 days) | +73% (9.0) | +134% (6.7) |
| Regular | +47% (4.8) | +83% (3.9) | +154% (2.8) |
| Dedicated | +41% (2.2) | +72% (1.8) | +134% (1.3) |

XP impact: iMap adds ~10–26 XP/day (conservative/balanced) → a dedicated player gains roughly +1 level every 4–5 days from iMap alone. XP is a small share of value; cash dominates.

## 4. Category mechanics

**Trivia.** Correct answer pays its difficulty tier; wrong pays nothing (no penalty). 30-day per-question cooldown; 340 questions vs ~300 needed per 30 days at max play — adequate but tight; content expansion recommended before raising trivia rewards.

**Moral decisions.** Each choice carries its authored tier; reward is paid for the chosen option. No "wrong" choice is penalised in cash (consequences stay narrative/reputation). Best-choice EV is ~1.8× typical — acceptable because outcomes are hidden.

**Rare encounters.** Highest per-encounter EV (Exceptional-heavy). ~1.2/day at max play. 30-day cooldown over 45 items (~36 needed/month) — adequate.

**Walking lap completion.** Fixed reward per completed lap, max 2/day, keyed on `(citizen, walk_day, lap_number)`; existing `imap_lap_completions.reward_status` (`not_configured`→`pending`→`paid`) is the natural carrier.

**MoneyTree encounters.** **No iMap bonus.** Payment only through the existing moderation + `moneytree_reward_ledger` path ($10 + 5 XP), as Phase 4 specifies. Avoids double payment and preserves moderation as the anti-spam gate.

**Financial opportunities.**
- *Guaranteed opportunities:* Common or Moderate tier cash, no stake.
- *Optional investments:* explicit acceptance required; stake = min(10% of balance, $100 cap); server-rolled outcome with EV 0.95× stake (small sink); max one open investment per citizen; settled instantly in the same transaction (no deferred maturity in v1).
- Remains disabled until Phase 5 settlement is live.

**Crime consequences.**
- Outcomes: successful crime (Moderate tier gain), avoided (0), loss.
- Loss = min(5% of available balance, per-event cap), never driving balance negative; spec ceiling of 10% preserved as the hard limit for later night multiplier.
- Net-negative by design (a money sink scaled to wealth). At low balances losses are trivial ($4 at $200), protecting new players.
- Night multiplier deferred; if added, it must still respect the 10% ceiling and the cap.

**Social.** No cash; reserved for later (reputation/relationships).

## 5. Inflation and progression risks

1. **Thin sinks.** Only the diploma is priced. Balanced iMap nearly doubles income (+72–83%); generous more than doubles it. Without new sinks, prices lose meaning within weeks.
2. **Compounding with level-up cash.** Every 100 XP prints $100; iMap XP feeds this. Keep tier XP low (≤3).
3. **Automation/grinding.** 80-step cap and cooldowns bound volume; daily cash cap adds a hard backstop.
4. **Content exhaustion.** Trivia cooldown margin is thin at max play; repetition could let players memorise answers.
5. **Wealth gap.** Dedicated players earn ~5× casual; crime as a % of balance softens this.
6. **Phase 3 history.** All existing encounters are `simulated_never_payable` and must never be paid retroactively.

**Mitigations:** launch conservative; daily iMap cash cap; price additional store items before raising rewards; admin-adjustable amounts; monitor money supply weekly (total minted vs total sunk).

## 6. Secure, server-authoritative processing

- **Server decides everything.** Client sends only `encounter_id` + choice key. Tier, amount and XP are looked up server-side from config at resolution time; the client never sees or submits amounts.
- **Same-transaction settlement.** Resolution, ledger insert, balance update and XP award happen in one SECURITY DEFINER transaction; failure rolls back everything.
- **Dedicated ledger** (proposed `imap_reward_ledger`): unique `(encounter_id)` for encounter rewards; unique `(citizen_id, walk_day, lap_number)` for lap rewards; columns for tier, amount, xp, config version, created_at. Insert-only; no updates/deletes by any role except owner tools.
- **Duplicate prevention:** unique constraints + `ON CONFLICT DO NOTHING` returning the original result (idempotent replay, mirroring `award_citizen_xp`'s `(citizen_id, activity_key, event_key)` pattern). XP uses `award_citizen_xp` with `activity_key='imap_<category>'`, `event_key=encounter_id`.
- **Balance guard:** reuse the existing setting-flag pattern (as `app.moneytree_reward_credit`) so only the reward function can move balances.
- **Losses:** crime/investment debits computed from locked (`FOR UPDATE`) balance, clamped at ≥ $0.
- **Daily cap:** sum of today's ledger rows per citizen checked inside the transaction; overflow paid as $0 with `capped=true` recorded.
- **Kill switch:** a single config flag disables all iMap payouts without disabling gameplay.
- **Audit:** every row carries `config_version` so retuning never rewrites history.

## 7. Permanent exclusion of simulated encounters

- Existing rows keep `settlement = 'simulated_never_payable'`; the reward function refuses any encounter with that value (hard `RAISE`, tested).
- New payable encounters get a new settlement value (e.g. `payable_v1`) assigned **at encounter creation**, never by update. A trigger forbids changing settlement once set.
- `imap_reward_ledger` has a FK to the encounter plus a check that the encounter's settlement is payable (enforced in the function and by trigger).
- Only encounters created after the payout feature flag is enabled are payable; no backfill, ever.

## 8. Future administrative configuration (Phase 10)

- Replace CHECK-locked constants with versioned config tables: `imap_reward_tiers (tier, cash, xp)`, `imap_lap_rewards`, `imap_category_settings (weight, cooldown, enabled, payable)`, `imap_economy_limits (daily_cash_cap, crime_pct, crime_cap, investment_cap, investment_ev)`.
- Each change creates a new `config_version`; owner-only RPCs; change log with actor and reason; bounds validation (e.g. Exceptional ≤ $500, daily cap ≤ $2,000) so a typo cannot inflate the economy.

## 9. Recommendation

**Launch on the Conservative model with a $250/day iMap cash cap**, then move to Balanced once additional money sinks (Laptop and education items priced, other store goods) are live and a month of money-supply data is reviewed. Conservative adds ~40–47% to existing income — meaningful, without devaluing the diploma (regular player: 7.1 → 4.8 days). Balanced is the target steady state (+72–83%). Generous is not recommended.

## 10. Decisions requiring owner approval

| # | Decision | Recommended |
|---|---|---|
| D5-1 | Reward model at launch | Conservative ($3/$6/$12/$30) |
| D5-2 | Tier XP | 1/1/1/2 (conservative) |
| D5-3 | Lap reward | $15 + 2 XP per lap, max 2/day |
| D5-4 | Daily iMap cash cap | $250 |
| D5-5 | Trivia wrong answer | $0, no penalty |
| D5-6 | Moral choices | Pay authored tier of chosen option; no cash penalties |
| D5-7 | MoneyTree encounters | No iMap bonus; existing $10 + 5 XP pipeline only |
| D5-8 | Financial investments | Opt-in; stake min(10% balance, $100); EV 0.95; one open; instant settlement |
| D5-9 | Crime losses | min(5% balance, $25 cap), never negative; 10% hard ceiling; night multiplier deferred |
| D5-10 | Simulated encounters | Permanently non-payable; no backfill; settlement immutable |
| D5-11 | Settlement design | Same-transaction, server-authoritative, unique ledger, idempotent replay, kill switch |
| D5-12 | Upgrade path | Move to Balanced after sinks are priced + 30 days of money-supply data |
| D5-13 | Admin config | Versioned config tables with bounds in Phase 10 |

## Appendix — method

Calculations: Python model (`EV = Σ P(tier) × amount`; daily = steps × 0.5 × category weight × EV + laps × lap reward; XP converted at $1 via level-up cash). Distributions measured from the approved library's tier metadata only. Model script retained in the working session; reproducible on request.
