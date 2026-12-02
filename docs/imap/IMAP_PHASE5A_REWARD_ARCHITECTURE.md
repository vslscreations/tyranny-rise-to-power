# iMap Phase 5A — Financial and XP Reward Architecture (Approved)

**Status:** APPROVED by the owner on 2026-11-25 (decisions P5.1–P5.13, §2). The proposal that preceded this version (Conservative / Balanced / Generous comparison) is superseded. Payouts are implemented in Phase 5B but **disabled by default**. Nothing is live in production.
**Author:** Claude (analysis, calculations, document). Phase 4 (MoneyTree encounters) is Copilot's work and is referenced, not changed.
**Inputs:** `IMAP_MASTER_SPEC.md`, `IMAP_DECISION_LOG.md`, `IMAP_PHASE3A_ENCOUNTER_ARCHITECTURE.md`, `LEVELING.md`, migrations 0001–0055, tier metadata of the approved 500-encounter library (no content text).

---

## 1. Existing economy baseline (unchanged)

| Source | Amount | Notes |
|---|---|---|
| Starting balance | $0 | Civilian / Homeless / No Diploma |
| Careers | — | No salaries implemented |
| MoneyTree approved contribution | $10 + 5 XP | Moderation-gated, DB-locked amount |
| Clock-in | $25 + 1 XP per hourly claim | 5-minute window per hour |
| Other XP activities | 1 XP each | 12 activity rules |
| Level-up cash | $100 per newly reached level (Level 2+) | 100 XP per level → **1 XP is worth $1 of indirect cash** |
| Store | High School Diploma $1,000 + 20% tax = $1,200 | Other items locked/unpriced |
| Lucky 7 casino | $1–$500 wagers, negative expected value | Money sink |

Existing income benchmarks (XP counted at $1): casual ≈ $77/day, regular ≈ $169/day, dedicated ≈ $390/day.

## 2. Approved owner decisions

| # | Decision |
|---|---|
| P5.1 | Encounter cash tiers: **Common $3 · Moderate $6 · High $15 · Exceptional $50** (modified Conservative). |
| P5.2 | Progressive XP: **Common 1 · Moderate 2 · High 3 · Exceptional 5**. |
| P5.3 | Lap completion: **$20 + 5 XP per completed lap**, maximum two laps per day. |
| P5.4 | **No separate daily cash cap.** The existing 80-step daily walking limit stays the volume limit. |
| P5.5 | Incorrect trivia: **no reward, no penalty**. |
| P5.6 | Moral decisions may include financial gains, losses and neutral outcomes; consequences stay hidden until resolution. (Loss rules are not yet defined — §8.) |
| P5.7 | MoneyTree encounters use **only the canonical moderated $10 + 5 XP process**. No iMap bonus. |
| P5.8 | Optional investments: stake = 10% of available balance, capped at $100; expected **gross** return 95% of the stake; explicit consent, immediate settlement, one obligation at a time. (Outcome distribution not yet defined — §8.) |
| P5.9 | Crime may impose variable losses up to 10% of available balance; balances never go negative. (Distribution not yet defined — §8.) |
| P5.10 | Simulated encounters are permanently non-payable. No retroactive rewards, no conversion. |
| P5.11 | All proposed payment security safeguards approved. |
| P5.12 | Review real gameplay and economic data before changing amounts. No automatic move to a larger model. |
| P5.13 | Secure administrative reward configuration approved for Phase 10. |

## 3. Library inputs and play assumptions

Tier distributions measured from the approved library (500 encounters):
- **Trivia (340):** the correct answer pays its difficulty tier — easy → Common (102), medium → Moderate (136), hard → High (102). Wrong answers pay nothing.
- **Moral (115):** best-choice tiers C4 / M42 / H64 / E5; every choice is authored with its own tier (including "none").
- **Rare (45):** best-choice tiers M1 / H21 / E23.

Assumptions (reviewable, per P5.12):
- Trivia accuracy **typical** 80% easy / 60% medium / 40% hard; **perfect** 100%.
- Moral/rare **typical** choice = half random, half self-interested (outcomes are hidden); **perfect** = always the highest-tier choice. Perfect play is an upper bound, not expected behavior.
- Current paid categories: trivia, moral, rare. Per step: 50% trigger × weight → trivia 0.125, moral 0.125, rare 0.015 encounters.
- Profiles: casual 20 steps × 12 days/month; regular 40 steps (1 lap) × 20 days; dedicated 80 steps (2 laps) × 30 days.
- XP is shown separately and as indirect cash at $1 per XP (the $100 level-up reward per 100 XP).

## 4. Expected value per encounter (approved amounts)

| Category | Typical cash / XP | Perfect cash / XP |
|---|---|---|
| Trivia | $3.96 / 1.08 XP | $7.80 / 2.00 XP |
| Moral | $6.98 / 1.64 XP | $12.82 / 2.65 XP |
| Rare | $16.47 / 2.44 XP | $32.69 / 4.00 XP |
| Lap (per lap) | $20 / 5 XP | $20 / 5 XP |
| MoneyTree | $0 from iMap (canonical $10 + 5 XP only on approval, see §6) | — |

## 5. Daily and monthly projections

### 5.1 Expected earnings (typical play)

| Profile | Cash/day | XP/day | Level-up cash/day | **Total/day** | Cash/month | XP/month | Level cash/month | **Total/month** |
|---|---|---|---|---|---|---|---|---|
| Casual (20 steps, 12 days) | $32.28 | 7.5 | $7.54 | **$39.82** | $387 | 91 | $91 | **$478** |
| Regular (40 steps, 20 days) | $84.56 | 20.1 | $20.09 | **$104.65** | $1,691 | 402 | $402 | **$2,093** |
| Dedicated (80 steps, 30 days) | $169.11 | 40.2 | $40.18 | **$209.29** | $5,073 | 1,205 | $1,205 | **$6,279** |

### 5.2 Perfect-play expected earnings (upper bound for skilled play)

| Profile | Cash/day | XP/day | **Total/day** | **Total/month** |
|---|---|---|---|---|
| Casual | $61.35 | 12.8 | **$74.18** | **$890** |
| Regular | $142.70 | 30.7 | **$173.36** | **$3,467** |
| Dedicated | $285.40 | 61.3 | **$346.72** | **$10,402** |

### 5.3 Theoretical maximums (not expected)

- **Content-bounded monthly ceiling:** every step triggers an encounter, the best choice is always taken, and cooldowns cap how often each encounter repeats (trivia and rare once per 30 days, moral about 5 times). That gives 960 paid encounters ($11,493 + 2,385 XP) plus 60 laps ($1,200 + 300 XP). **Total: $12,693 cash + 2,685 XP ≈ $15,378/month including level-up cash.** This is impossible in practice because the server's 50% trigger rate limits encounters to about 40 a day.
- **Rule ceiling for one day:** 80 steps × Exceptional ($50 + 5 XP) + 2 laps = **$4,040 + 410 XP ($4,450)**. This would need every step to trigger an Exceptional outcome. Content cooldowns and the trigger rate make it unreachable. It is shown only as the absolute bound that holds without a daily cap (P5.4).

### 5.4 Effect on the economy

| Profile | Existing income | + iMap (typical) | Uplift | Days to $1,200 diploma: before → after |
|---|---|---|---|---|
| Casual | $77/day | +$39.82 | +52% | 15.6 → 10.3 |
| Regular | $169/day | +$104.65 | +62% | 7.1 → 4.4 |
| Dedicated | $390/day | +$209.29 | +54% | 3.1 → 2.0 |

Further effects:
- **MoneyTree:** if Phase 4 later pays iMap MoneyTree contributions through the canonical process, add about $18, $36 and $72 per day for the three profiles. That assumes an 80% approval rate and counts XP at $1.
- **XP:** iMap XP brings a dedicated player about one extra level every 2.5 days, worth $100 each time.

## 6. Category mechanics

| Category | Phase 5B status | Rule |
|---|---|---|
| Trivia | **Implemented** | The correct answer pays its difficulty tier. An incorrect answer pays $0 and 0 XP, with no penalty. |
| Moral | **Implemented (gains, neutral and losses)** | Pays the authored tier of the chosen option, or nothing for "none". Loss choices exist only in version-2 content (P5.14): tier amount capped at floor(10%). |
| Rare | **Implemented** | Pays the authored tier of the chosen option. |
| Lap completion | **Implemented** | $20 + 5 XP per lap, at most 2 per day (enforced by the walking engine). Laps completed while payouts were disabled are never paid. |
| MoneyTree | **No iMap reward** | Payment only through moderation ($10 + 5 XP). Copilot's Phase 4 (0054) currently marks iMap MoneyTree contributions as simulated, so they pay nothing even after approval. Reconciling that with P5.7 is a Phase 4 item (§8). |
| Financial | **Implemented (Phase 5C), category disabled** | P5.15/P5.16/P5.18: $10 minimum balance, 10% stake ($1–$100), quoted and revalidated, 95% expected return with randomized whole-dollar rounding, profit XP. |
| Crime | **Implemented (Phase 5C), category disabled** | P5.17 Petty Crime: 40/30/20/10, max $100 and 10%, +1 XP on avoidance only. |
| Social | Not applicable | Phase 7. |

## 7. Secure processing (approved P5.11; implemented in Phase 5B)

- **Server-authoritative:** the browser sends only the encounter ID, the request ID and the choice key. The tier comes from a server-only map of each sealed content version. The amount comes from a locked tier table and XP from the existing XP rules.
- **Atomic:** settlement runs inside the UPDATE that resolves the encounter. Resolution, ledger row, balance credit, XP award and any level-up cash commit together or not at all. Lap rewards run inside the step that completes the lap.
- **Idempotent:**
  - Retries with the same request ID return the stored outcome.
  - Other requests for the same encounter receive `already_resolved`.
  - The ledger allows one row per encounter and per lap.
  - The XP ledger is keyed by `imap-encounter:<id>` and `imap-lap:<day>:<n>`.
- **Simulated exclusion:**
  - Each encounter's settlement is fixed at creation and can never change.
  - Encounters created while payouts are off, every Phase 3 encounter and all fixture content stay `simulated_never_payable` permanently.
  - Simulated encounters never create ledger rows, XP or level-up cash.
- **Emergency stop:** one audited switch turns payouts off. New encounters become simulated, open payable encounters settle as `withheld` (never paid later) and laps stop paying.
- **Cross-session sync:** a `balance_changed` broadcast goes to the citizen's private channel and the existing `xp_changed` event fires. Both are delivered only if the transaction commits.

## 8. Formerly unresolved gameplay decisions

**All resolved by P5.14–P5.22 (owner, 2026-11-26).** See §10, the decision log (R15–R30) and the master spec. The original questions are kept for history.

1. **Moral penalty limits (P5.6).**
   - What is the maximum loss per moral outcome: a fixed amount, a % of balance, or tier-based?
   - Should losses be capped like crime (≤10%, never negative)?
   - Losses also require new content versions with loss outcomes, because the 500 approved versions are immutable.
2. **Investment outcome distribution (P5.8).**
   - The outcome distribution that achieves 95% expected gross return. For example: p(lose all), p(break even), p(gain ×k).
   - Minimum stake when the balance is under $10.
   - Whether partial losses are allowed.
   - Whether 95% applies to every outcome table or only on average.
3. **Crime loss distribution (P5.9).**
   - How losses are distributed between 0 and 10%: uniform, tiered or fixed bands.
   - Odds of success, attempt and avoidance.
   - The night/neighborhood multipliers, which must still stay ≤10%.
   - Whether crime can ever pay.
4. **Rounding.**
   - Rounding of percentage-based amounts (10% stakes, crime/moral losses): to the cent (recommended for traceability) or to the whole dollar.
   - Rounding direction (down for gains, down for losses).
   - Behavior at very small balances.
5. **XP for unsuccessful or financially negative outcomes.**
   - Whether a wrong trivia answer, an avoided or failed crime, a losing investment or a moral loss grants any XP. Phase 5B grants 0 XP for every no-reward outcome.
   - Whether negative outcomes could ever remove XP. Not recommended: XP never decreases today.
6. **iMap MoneyTree contributions (P5.7 vs Phase 4).**
   - Phase 4 currently suppresses payment for every iMap MoneyTree contribution.
   - Decide whether approved iMap contributions should pay the canonical $10 + 5 XP once payouts are enabled. Phase 5B marks such encounters `payable_v1` while payouts are on, so Phase 4 can use that signal.
7. **Withheld rewards.** Rewards withheld during an emergency stop are currently forfeited (never paid later). Confirm this or define a reconciliation policy.
8. **Payout activation.** Who activates payouts on TEST and production, and when.

## 9. Monitoring (P5.12)

Review weekly once payouts are live:
- iMap money minted per active citizen.
- Ledger totals by category and tier.
- Level-ups attributable to iMap XP.
- Diploma purchase timing.
- The share of trivia answered correctly.

Change amounts only through Phase 10 configuration with versioning (P5.13).

## Appendix — method

Python model: `EV = Σ P(tier) × amount`. Daily totals are steps × per-step encounter rate × EV, plus laps × lap reward. XP is converted at $1 because each 100 XP pays $100 at level-up. The ceiling enumerates every approved encounter's highest-paying outcome × the maximum uses its cooldown allows in 30 days, limited to 2,400 steps. All tier inputs come from approved-library metadata only.

---

## 10. Phase 5C decisions P5.14–P5.22 (approved 2026-11-26)

Approved by the owner on 2026-11-26, with the Petty Crime $100 amendment; final refinements approved the same day. **The owner's original numbering is restored below** (an earlier draft reconstructed it with stake and outcomes swapped). This section supersedes the "pending" items in §6 and §8.

| # | Decision |
|---|---|
| P5.14 | **Moral penalties.** Losses are Common $3, Moderate $6, High $15 and Exceptional $50. An actual loss never exceeds floor(10% of available balance) and never makes a balance negative. Losses apply only through **new, properly versioned content** published by the private workflow; the 500 approved versions are unchanged. |
| P5.15 | **Investment outcome distribution.** 10% ×2.00 · 30% ×1.50 · 20% ×1.00 · 20% ×0.50 · 20% ×0; expected return 95%. *Refinement:* profitable investments earn XP by net profit after rounding ($1–5: 1 · $6–15: 2 · $16–49: 3 · $50+: 5); break-even, negative and declined: 0. XP and level-up cash settle atomically. |
| P5.16 | **Minimum investment stake.** Stake = floor(10% of available balance), $1–$100, never more than 10%. *Refinement:* minimum available balance **$10**; below it the offer resolves with no payment or loss. Explicit consent; the quoted stake is revalidated at settlement and never exceeded. One open investment per citizen. |
| P5.17 | **Petty Crime (amended).** 40% avoided · 30% lose 2% · 20% lose 5% · 10% lose 10% of available balance; floor to whole dollars; capped at **$100** and floor(10%); never negative. *Refinement:* 1 XP for avoidance only; a losing outcome that rounds to $0 gives no XP. Modifiers deferred. |
| P5.18 | **Financial rounding.** Whole-dollar economy; percentage losses and stakes round down. *Refinement:* investment returns use unbiased, server-authoritative randomized rounding ($7.50 → $7 or $8, equal odds), drawn once at settlement, persisted, never re-drawn on retry. |
| P5.19 | **XP.** Negative outcomes award 0 XP. Existing XP is never deducted. |
| P5.20 | **MoneyTree.** Payable contributions receive the canonical $10 + 5 XP after moderator approval, with no iMap bonus. Copilot owns this integration and the encounter-screen wiring. |
| P5.21 | **Emergency stop.** Blocked outcomes are permanently forfeited, with no deferred or retroactive settlement. *Confirmed:* covers gains and losses, laps, investments, moral penalties, crime, associated XP, indirect level-up cash and payable iMap MoneyTree; ordinary MoneyTree is unaffected. |
| P5.22 | **Activation.** Only the owner authorizes payouts, with separate authorization for TEST and production. Payouts stay off by default. |

**Major Crime (future, not approved for implementation).** Major Crime is a separate future classification. It could cover larger losses, property and vehicle theft, business robberies, organized crime, crimes targeting wealthier citizens, and links to criminal careers, police and justice. No Major Crime content, wealth thresholds, probabilities or higher limits exist.

The settlement is class-driven (`imap_crime_classes` and `imap_crime_outcomes`). A future class therefore needs only approved rows, its own limits and a migration that widens the locks, not a rewrite.

## 11. Investment expected return for every stake ($1–$100)

> **Resolved 2026-11-26:** the owner chose unbiased randomized whole-dollar rounding (P5.18) and a $10 minimum balance (P5.16). Randomized rounding gives exactly 95.00% for every stake, like exact cents, while keeping a whole-dollar economy. Migration `20261201000011` sets it; the analysis below is kept for history.

The approved multipliers give a whole-dollar gross for even stakes, but the ×1.50 and ×0.50 outcomes produce **$0.50 fractions for the 50 odd stakes**. Balances are stored in cents, so the fraction can be paid exactly. The owner has not yet decided whether to pay it exactly or round it.

| Rounding option | Expected gross ÷ stake (min – max over $1–$100) | Mean over stakes | Stakes not at 95% |
|---|---|---|---|
| **Exact cents** (pay $4.50) | 95.00% – 95.00% | 95.00% | 0 |
| Floor to dollar | 70.00% – 95.00% | 94.27% | 50 |
| Half-up to dollar | 95.00% – 120.00% | 95.73% | 50 |
| Half-even to dollar | 93.33% – 100.00% | 95.04% | 50 |

**Recommendation: exact cents.** It is the only option that delivers the approved 95% for every stake. Half-up rounding would give a $1 stake a 120% expected return, which players could exploit.

Implementation status: `imap_financial_settings.investment_return_rounding` defaults to `unresolved`. While it is unresolved, an accepted investment settles as `withheld` / `rounding_unresolved` and no money moves. All four options are implemented and tested, so the decision is a one-line setting change.

A second point needs confirmation, the **$1 minimum below a $10 balance**. With $1.00–$9.99, floor(10%) is $0, so the approved $1 minimum stakes more than 10% (for example 20% of $5). This is implemented as written. The alternative is to make balances under $10 ineligible.

<details><summary>Per-stake table, all 100 stakes (expected gross return and % of stake)</summary>

| Stake | Exact cents | Floor to $ | Half-up to $ | Half-even to $ |
|---|---|---|---|---|
| $1 | $0.95 (95.00%) | $0.70 (70.00%) | $1.20 (120.00%) | $1.00 (100.00%) |
| $2 | $1.90 (95.00%) | $1.90 (95.00%) | $1.90 (95.00%) | $1.90 (95.00%) |
| $3 | $2.85 (95.00%) | $2.60 (86.67%) | $3.10 (103.33%) | $2.80 (93.33%) |
| $4 | $3.80 (95.00%) | $3.80 (95.00%) | $3.80 (95.00%) | $3.80 (95.00%) |
| $5 | $4.75 (95.00%) | $4.50 (90.00%) | $5.00 (100.00%) | $4.80 (96.00%) |
| $6 | $5.70 (95.00%) | $5.70 (95.00%) | $5.70 (95.00%) | $5.70 (95.00%) |
| $7 | $6.65 (95.00%) | $6.40 (91.43%) | $6.90 (98.57%) | $6.60 (94.29%) |
| $8 | $7.60 (95.00%) | $7.60 (95.00%) | $7.60 (95.00%) | $7.60 (95.00%) |
| $9 | $8.55 (95.00%) | $8.30 (92.22%) | $8.80 (97.78%) | $8.60 (95.56%) |
| $10 | $9.50 (95.00%) | $9.50 (95.00%) | $9.50 (95.00%) | $9.50 (95.00%) |
| $11 | $10.45 (95.00%) | $10.20 (92.73%) | $10.70 (97.27%) | $10.40 (94.55%) |
| $12 | $11.40 (95.00%) | $11.40 (95.00%) | $11.40 (95.00%) | $11.40 (95.00%) |
| $13 | $12.35 (95.00%) | $12.10 (93.08%) | $12.60 (96.92%) | $12.40 (95.38%) |
| $14 | $13.30 (95.00%) | $13.30 (95.00%) | $13.30 (95.00%) | $13.30 (95.00%) |
| $15 | $14.25 (95.00%) | $14.00 (93.33%) | $14.50 (96.67%) | $14.20 (94.67%) |
| $16 | $15.20 (95.00%) | $15.20 (95.00%) | $15.20 (95.00%) | $15.20 (95.00%) |
| $17 | $16.15 (95.00%) | $15.90 (93.53%) | $16.40 (96.47%) | $16.20 (95.29%) |
| $18 | $17.10 (95.00%) | $17.10 (95.00%) | $17.10 (95.00%) | $17.10 (95.00%) |
| $19 | $18.05 (95.00%) | $17.80 (93.68%) | $18.30 (96.32%) | $18.00 (94.74%) |
| $20 | $19.00 (95.00%) | $19.00 (95.00%) | $19.00 (95.00%) | $19.00 (95.00%) |
| $21 | $19.95 (95.00%) | $19.70 (93.81%) | $20.20 (96.19%) | $20.00 (95.24%) |
| $22 | $20.90 (95.00%) | $20.90 (95.00%) | $20.90 (95.00%) | $20.90 (95.00%) |
| $23 | $21.85 (95.00%) | $21.60 (93.91%) | $22.10 (96.09%) | $21.80 (94.78%) |
| $24 | $22.80 (95.00%) | $22.80 (95.00%) | $22.80 (95.00%) | $22.80 (95.00%) |
| $25 | $23.75 (95.00%) | $23.50 (94.00%) | $24.00 (96.00%) | $23.80 (95.20%) |
| $26 | $24.70 (95.00%) | $24.70 (95.00%) | $24.70 (95.00%) | $24.70 (95.00%) |
| $27 | $25.65 (95.00%) | $25.40 (94.07%) | $25.90 (95.93%) | $25.60 (94.81%) |
| $28 | $26.60 (95.00%) | $26.60 (95.00%) | $26.60 (95.00%) | $26.60 (95.00%) |
| $29 | $27.55 (95.00%) | $27.30 (94.14%) | $27.80 (95.86%) | $27.60 (95.17%) |
| $30 | $28.50 (95.00%) | $28.50 (95.00%) | $28.50 (95.00%) | $28.50 (95.00%) |
| $31 | $29.45 (95.00%) | $29.20 (94.19%) | $29.70 (95.81%) | $29.40 (94.84%) |
| $32 | $30.40 (95.00%) | $30.40 (95.00%) | $30.40 (95.00%) | $30.40 (95.00%) |
| $33 | $31.35 (95.00%) | $31.10 (94.24%) | $31.60 (95.76%) | $31.40 (95.15%) |
| $34 | $32.30 (95.00%) | $32.30 (95.00%) | $32.30 (95.00%) | $32.30 (95.00%) |
| $35 | $33.25 (95.00%) | $33.00 (94.29%) | $33.50 (95.71%) | $33.20 (94.86%) |
| $36 | $34.20 (95.00%) | $34.20 (95.00%) | $34.20 (95.00%) | $34.20 (95.00%) |
| $37 | $35.15 (95.00%) | $34.90 (94.32%) | $35.40 (95.68%) | $35.20 (95.14%) |
| $38 | $36.10 (95.00%) | $36.10 (95.00%) | $36.10 (95.00%) | $36.10 (95.00%) |
| $39 | $37.05 (95.00%) | $36.80 (94.36%) | $37.30 (95.64%) | $37.00 (94.87%) |
| $40 | $38.00 (95.00%) | $38.00 (95.00%) | $38.00 (95.00%) | $38.00 (95.00%) |
| $41 | $38.95 (95.00%) | $38.70 (94.39%) | $39.20 (95.61%) | $39.00 (95.12%) |
| $42 | $39.90 (95.00%) | $39.90 (95.00%) | $39.90 (95.00%) | $39.90 (95.00%) |
| $43 | $40.85 (95.00%) | $40.60 (94.42%) | $41.10 (95.58%) | $40.80 (94.88%) |
| $44 | $41.80 (95.00%) | $41.80 (95.00%) | $41.80 (95.00%) | $41.80 (95.00%) |
| $45 | $42.75 (95.00%) | $42.50 (94.44%) | $43.00 (95.56%) | $42.80 (95.11%) |
| $46 | $43.70 (95.00%) | $43.70 (95.00%) | $43.70 (95.00%) | $43.70 (95.00%) |
| $47 | $44.65 (95.00%) | $44.40 (94.47%) | $44.90 (95.53%) | $44.60 (94.89%) |
| $48 | $45.60 (95.00%) | $45.60 (95.00%) | $45.60 (95.00%) | $45.60 (95.00%) |
| $49 | $46.55 (95.00%) | $46.30 (94.49%) | $46.80 (95.51%) | $46.60 (95.10%) |
| $50 | $47.50 (95.00%) | $47.50 (95.00%) | $47.50 (95.00%) | $47.50 (95.00%) |
| $51 | $48.45 (95.00%) | $48.20 (94.51%) | $48.70 (95.49%) | $48.40 (94.90%) |
| $52 | $49.40 (95.00%) | $49.40 (95.00%) | $49.40 (95.00%) | $49.40 (95.00%) |
| $53 | $50.35 (95.00%) | $50.10 (94.53%) | $50.60 (95.47%) | $50.40 (95.09%) |
| $54 | $51.30 (95.00%) | $51.30 (95.00%) | $51.30 (95.00%) | $51.30 (95.00%) |
| $55 | $52.25 (95.00%) | $52.00 (94.55%) | $52.50 (95.45%) | $52.20 (94.91%) |
| $56 | $53.20 (95.00%) | $53.20 (95.00%) | $53.20 (95.00%) | $53.20 (95.00%) |
| $57 | $54.15 (95.00%) | $53.90 (94.56%) | $54.40 (95.44%) | $54.20 (95.09%) |
| $58 | $55.10 (95.00%) | $55.10 (95.00%) | $55.10 (95.00%) | $55.10 (95.00%) |
| $59 | $56.05 (95.00%) | $55.80 (94.58%) | $56.30 (95.42%) | $56.00 (94.92%) |
| $60 | $57.00 (95.00%) | $57.00 (95.00%) | $57.00 (95.00%) | $57.00 (95.00%) |
| $61 | $57.95 (95.00%) | $57.70 (94.59%) | $58.20 (95.41%) | $58.00 (95.08%) |
| $62 | $58.90 (95.00%) | $58.90 (95.00%) | $58.90 (95.00%) | $58.90 (95.00%) |
| $63 | $59.85 (95.00%) | $59.60 (94.60%) | $60.10 (95.40%) | $59.80 (94.92%) |
| $64 | $60.80 (95.00%) | $60.80 (95.00%) | $60.80 (95.00%) | $60.80 (95.00%) |
| $65 | $61.75 (95.00%) | $61.50 (94.62%) | $62.00 (95.38%) | $61.80 (95.08%) |
| $66 | $62.70 (95.00%) | $62.70 (95.00%) | $62.70 (95.00%) | $62.70 (95.00%) |
| $67 | $63.65 (95.00%) | $63.40 (94.63%) | $63.90 (95.37%) | $63.60 (94.93%) |
| $68 | $64.60 (95.00%) | $64.60 (95.00%) | $64.60 (95.00%) | $64.60 (95.00%) |
| $69 | $65.55 (95.00%) | $65.30 (94.64%) | $65.80 (95.36%) | $65.60 (95.07%) |
| $70 | $66.50 (95.00%) | $66.50 (95.00%) | $66.50 (95.00%) | $66.50 (95.00%) |
| $71 | $67.45 (95.00%) | $67.20 (94.65%) | $67.70 (95.35%) | $67.40 (94.93%) |
| $72 | $68.40 (95.00%) | $68.40 (95.00%) | $68.40 (95.00%) | $68.40 (95.00%) |
| $73 | $69.35 (95.00%) | $69.10 (94.66%) | $69.60 (95.34%) | $69.40 (95.07%) |
| $74 | $70.30 (95.00%) | $70.30 (95.00%) | $70.30 (95.00%) | $70.30 (95.00%) |
| $75 | $71.25 (95.00%) | $71.00 (94.67%) | $71.50 (95.33%) | $71.20 (94.93%) |
| $76 | $72.20 (95.00%) | $72.20 (95.00%) | $72.20 (95.00%) | $72.20 (95.00%) |
| $77 | $73.15 (95.00%) | $72.90 (94.68%) | $73.40 (95.32%) | $73.20 (95.06%) |
| $78 | $74.10 (95.00%) | $74.10 (95.00%) | $74.10 (95.00%) | $74.10 (95.00%) |
| $79 | $75.05 (95.00%) | $74.80 (94.68%) | $75.30 (95.32%) | $75.00 (94.94%) |
| $80 | $76.00 (95.00%) | $76.00 (95.00%) | $76.00 (95.00%) | $76.00 (95.00%) |
| $81 | $76.95 (95.00%) | $76.70 (94.69%) | $77.20 (95.31%) | $77.00 (95.06%) |
| $82 | $77.90 (95.00%) | $77.90 (95.00%) | $77.90 (95.00%) | $77.90 (95.00%) |
| $83 | $78.85 (95.00%) | $78.60 (94.70%) | $79.10 (95.30%) | $78.80 (94.94%) |
| $84 | $79.80 (95.00%) | $79.80 (95.00%) | $79.80 (95.00%) | $79.80 (95.00%) |
| $85 | $80.75 (95.00%) | $80.50 (94.71%) | $81.00 (95.29%) | $80.80 (95.06%) |
| $86 | $81.70 (95.00%) | $81.70 (95.00%) | $81.70 (95.00%) | $81.70 (95.00%) |
| $87 | $82.65 (95.00%) | $82.40 (94.71%) | $82.90 (95.29%) | $82.60 (94.94%) |
| $88 | $83.60 (95.00%) | $83.60 (95.00%) | $83.60 (95.00%) | $83.60 (95.00%) |
| $89 | $84.55 (95.00%) | $84.30 (94.72%) | $84.80 (95.28%) | $84.60 (95.06%) |
| $90 | $85.50 (95.00%) | $85.50 (95.00%) | $85.50 (95.00%) | $85.50 (95.00%) |
| $91 | $86.45 (95.00%) | $86.20 (94.73%) | $86.70 (95.27%) | $86.40 (94.95%) |
| $92 | $87.40 (95.00%) | $87.40 (95.00%) | $87.40 (95.00%) | $87.40 (95.00%) |
| $93 | $88.35 (95.00%) | $88.10 (94.73%) | $88.60 (95.27%) | $88.40 (95.05%) |
| $94 | $89.30 (95.00%) | $89.30 (95.00%) | $89.30 (95.00%) | $89.30 (95.00%) |
| $95 | $90.25 (95.00%) | $90.00 (94.74%) | $90.50 (95.26%) | $90.20 (94.95%) |
| $96 | $91.20 (95.00%) | $91.20 (95.00%) | $91.20 (95.00%) | $91.20 (95.00%) |
| $97 | $92.15 (95.00%) | $91.90 (94.74%) | $92.40 (95.26%) | $92.20 (95.05%) |
| $98 | $93.10 (95.00%) | $93.10 (95.00%) | $93.10 (95.00%) | $93.10 (95.00%) |
| $99 | $94.05 (95.00%) | $93.80 (94.75%) | $94.30 (95.25%) | $94.00 (94.95%) |
| $100 | $95.00 (95.00%) | $95.00 (95.00%) | $95.00 (95.00%) | $95.00 (95.00%) |

</details>

## 12. Losses at different balances (the $100 Petty Crime cap)

| Balance | Stake | Crime loss by outcome (0% / 2% / 5% / 10%) | Expected crime loss | As % of balance | Uncapped 2.6% | Moral loss C/M/H/E |
|---|---|---|---|---|---|---|
| $0 | $0 | $0 / $0 / $0 / $0 | $0.00 | 0% | $0.00 | $0 / $0 / $0 / $0 |
| $10 | $1 | $0 / $0 / $0 / $1 | $0.10 | 1.0% | $0.26 | $1 / $1 / $1 / $1 |
| $100 | $10 | $0 / $2 / $5 / $10 | $2.60 | 2.6% | $2.60 | $3 / $6 / $10 / $10 |
| $500 | $50 | $0 / $10 / $25 / $50 | $13.00 | 2.6% | $13.00 | $3 / $6 / $15 / $50 |
| $1,000 | $100 | $0 / $20 / $50 / $100 | $26.00 | 2.6% | $26.00 | $3 / $6 / $15 / $50 |
| $5,000 | $100 | $0 / $100 / $100 / $100 | $60.00 | 1.2% | $130.00 | $3 / $6 / $15 / $50 |
| $10,000 | $100 | $0 / $100 / $100 / $100 | $60.00 | 0.6% | $260.00 | $3 / $6 / $15 / $50 |
| $100,000 | $100 | $0 / $100 / $100 / $100 | $60.00 | 0.06% | $2,600.00 | $3 / $6 / $15 / $50 |

- Below $1,000, Petty Crime costs the approved 2.6% of balance per encounter on average.
- The $100 cap starts to bind at balances of $1,000 for the 10% outcome, $2,000 for 5% and $5,000 for 2%.
- From $5,000 upward every losing outcome costs exactly $100, so the expected loss is fixed at **$60 per crime encounter**. That is 1.2% at $5,000, 0.6% at $10,000 and 0.06% at $100,000, so the cap strongly protects wealthy citizens.
- At $10 or less, rounding down removes almost all loss.

## 13. Recalculated projections (all paid categories, typical play)

Assumptions:
- The current category weights, with financial (0.075 per step) and crime (0.05 per step) enabled.
- Players accept half of investment offers.
- MoneyTree pays the canonical $10 + 5 XP at an 80% approval rate.
- XP counts at $1, through level-up cash.
- Positive iMap income is unchanged from §5 ($39.82, $104.65 and $209.29 per day).
- Moral losses currently add **$0**, because no approved content version has loss choices yet. Each loss-bearing moral choice will cost at most its tier and at most floor(10%) of the balance.

| Balance | Casual net/day | Regular net/day | Dedicated net/day | Dedicated crime cost/day |
|---|---|---|---|---|
| $0 | $57.82 | $140.65 | $281.29 | $0.00 |
| $10 | $57.69 | $140.37 | $280.74 | $0.40 |
| $100 | $54.85 | $134.70 | $269.39 | $10.40 |
| $500 | $42.95 | $110.90 | $221.79 | $52.00 |
| $1,000 | $28.07 | $81.15 | $162.29 | $104.00 |
| $5,000 | −$5.93 | $13.15 | $26.29 | $240.00 |
| $10,000 | −$5.93 | $13.15 | $26.29 | $240.00 |
| $100,000 | −$5.93 | $13.15 | $26.29 | $240.00 |

- Crime makes iMap earnings fall as a citizen gets richer. For a **casual** player, iMap alone turns slightly negative above about **$4,050**.
- Regular and dedicated players stay net positive at every balance, at about $13 and $26 per day above $5,000.
- With other income ($77, $169 and $390 per day), no profile becomes net negative overall.
- **Theoretical maximums (not expected):**
  - Single encounter: the worst losses are $100 for crime, $100 for an investment (the whole stake) and $50 for a moral choice.
  - One day under the rules alone: 80 crime encounters at $100 each is $8,000. This is unreachable because the 50% trigger rate and the 10% crime weight give about 4 crime encounters per dedicated day.
  - Content limit: 40 planned crime encounters with a 3-day cooldown allow about 13 per day, a $1,300 ceiling.
  - No crime or financial content exists today, so current eligibility is zero. Both categories stay **disabled**.
- Investments drain about 5% of each accepted stake, $5 per $100 stake.

## 14. Remaining open items (no rules invented)

> **All five items below were resolved on 2026-11-26** (P5.16–P5.18, P5.21 and Phase 5C content). Current figures are in §15.

1. **Investment gross-return rounding** for odd stakes (§11). Recommended: exact cents.
2. **$1 minimum below a $10 balance** (§11). Currently implemented as written.
3. **XP for positive investment returns and for crime no-loss outcomes.** No approved XP exists, so both award 0.
4. **Content.** Financial (planned 60) and crime (planned 40) encounters and loss-bearing moral versions need the private approval and publication workflow. That includes the `imap_encounter_choice_effects` mapping that marks which choices invest, decline, lose or trigger crime.
5. **Emergency stop and losses.** During a stop, open payable encounters settle with no gain **and no loss**. This is applied as the natural reading of "no settlement while stopped"; please confirm.

## 15. Phase 5C projections (final approved mechanics, actual inventory, 2026-11-26)

Method: Monte Carlo (300 player-months per row) of the server rules — 50% trigger, category weights, per-encounter cooldowns (trivia 30 d, moral 7 d, financial 7 d, crime 3 d, rare 30 d), the actual approved pools (trivia 340 · moral 115, of which 22 carry losses · rare 45 · financial 60 · crime 40), moral losses, investments with randomized rounding and profit XP, Petty Crime with the $100 cap and avoidance XP, laps, and level-up cash ($100 per 100 XP). Typical play: trivia accuracy 80/60/40% by difficulty; moral and rare choices half random, half self-interested; accepts half of investment offers. Balance evolves through the month. iMap only (other game income excluded). MoneyTree reported separately. **Mechanics were not adjusted.** Script: private workspace `p5c_final_proj.py`.

Profiles: casual 20 steps × 12 days, regular 40 × 20, dedicated 80 × 30.

| Profile | Start balance | Encounter + lap cash | Level-up cash | Moral losses | Investment net | Crime losses | **Expected net / month** | 5th pct | 95th pct |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| casual | $0 | 404 | 96 | −23 | -10 | −58 | **366** | 234 | 551 |
| casual | $10 | 392 | 94 | −23 | -8 | −58 | **352** | 216 | 519 |
| casual | $200 | 435 | 97 | −26 | -17 | −109 | **301** | 141 | 500 |
| casual | $1,000 | 578 | 105 | −30 | -50 | −316 | **73** | -300 | 493 |
| casual | $5,000 | 590 | 108 | −30 | -49 | −711 | **-317** | -882 | 225 |
| casual | $50,000 | 591 | 107 | −30 | -42 | −736 | **-340** | -923 | 207 |
| regular | $0 | 2,044 | 433 | −98 | -122 | −676 | **1,130** | 747 | 1,599 |
| regular | $10 | 2,060 | 433 | −95 | -96 | −655 | **1,164** | 760 | 1,697 |
| regular | $200 | 2,115 | 436 | −99 | -115 | −766 | **1,031** | 597 | 1,597 |
| regular | $1,000 | 2,307 | 450 | −104 | -183 | −1,228 | **527** | 8 | 1,139 |
| regular | $5,000 | 2,326 | 453 | −106 | -182 | −2,336 | **-579** | -1,472 | 371 |
| regular | $50,000 | 2,318 | 452 | −105 | -176 | −2,419 | **-662** | -1,666 | 356 |
| dedicated | $0 | 6,717 | 1,338 | −311 | -375 | −3,452 | **1,959** | 1,213 | 2,839 |
| dedicated | $10 | 6,697 | 1,334 | −307 | -382 | −3,419 | **1,969** | 1,227 | 2,808 |
| dedicated | $200 | 6,768 | 1,341 | −310 | -405 | −3,615 | **1,767** | 1,014 | 2,650 |
| dedicated | $1,000 | 7,002 | 1,359 | −311 | -457 | −4,247 | **1,110** | 335 | 2,228 |
| dedicated | $5,000 | 7,025 | 1,363 | −313 | -445 | −6,644 | **-1,274** | -2,564 | -51 |
| dedicated | $50,000 | 7,021 | 1,362 | −313 | -435 | −7,235 | **-1,866** | -3,746 | -160 |

**Moral losses (actual content):** 25 loss choices in 22 encounters (tiers: {'common': 12, 'moderate': 8, 'high': 4, 'exceptional': 1}). A typical player loses money on about 11.6% of moral encounters (Common 4.43% · Moderate 4.21% · High 2.28% · Exceptional 0.65%), about $1 per moral encounter on average.

**Investments:** expected return 95% for every stake, so the cost is 5% of the stake per accepted offer (≈ $5 at $1,000+). Profit XP averages 0.5 XP per accepted offer at a $10 stake and 2 XP at $100.

**Petty Crime:** expected loss per crime encounter = 0.3·floor(2%) + 0.2·floor(5%) + 0.1·floor(10%), capped at $100 → ≈ 2.6% of balance at small balances, ≈ $26 at $1,000, $60 at $5,000 and above. Avoidance gives +1 XP 40% of the time.

**Unusually favorable** (best choices, no investing, start $1,000): casual ≈ $477, regular ≈ $1,800, dedicated ≈ $4,137 per month. The 95th-percentile column shows lucky typical play.

**Absolute limits:** per encounter — moral loss ≤ $50 and ≤ floor(10%); investment loss ≤ stake ($100 max); crime loss ≤ $100 and ≤ 10%; balances never go negative. Pools and cooldowns limit crime to ≤ 13.3 and financial to ≤ 8.6 encounters per day; a dedicated player sees about 4 crime and 6 financial encounters a day. Positive rule ceiling (every step Exceptional, impossible with content cooldowns): $4,450/day.

**MoneyTree (separate, payable iMap contributions at 80% approval):** casual ≈ $216, regular ≈ $720, dedicated ≈ $2,160 per month in cash plus XP.

**Observation for the owner (no change made):** the table excludes MoneyTree. Without it, iMap takes money from players above roughly $1,000 (casual) to $3,000 (dedicated), mainly through Petty Crime ($60 expected per crime encounter at $5,000+). Including payable MoneyTree contributions, the monthly net at $5,000 is about −$101 (casual), +$141 (regular) and +$886 (dedicated); at $50,000 about −$124, +$58 and +$294. This agrees with §13 once moral losses, investments and balance growth are included. Review with real data (P5.13) before adjusting.
