# iMap Phase 3D — Encounter Content Plan (3D.1 architecture, 3D.2 approved decisions)

_Status: **APPROVED** (P1–P10 approved by the owner on 2026-11-25; 3D.2 set-up the same day, Session 20, Claude). Nothing has been imported or published. Approved rules (probabilities, weights, cooldowns, D1–D13) are unchanged. Approved values are in §10; where an earlier proposal in this document differs, §10 wins._

_**Public document.** This file is in the public game repository. It must never contain a real encounter's answer, hidden result or outcome. All examples below are synthetic._

_**Editorial review model (Phase 3D.2):** ChatGPT serves as the delegated editorial reviewer for unchanged encounters after this batch passes validation. The owner is not recorded as manually approving each encounter; instead, the owner will evaluate the content through in-game playtesting and experiential feedback. All 25 batch-001 encounters, including the revised and replacement ones, were approved this way before import. This keeps the private content repo review logic intact and avoids overstating owner review on individual questions._

Sources: master spec §9, `IMAP_PHASE3A_ENCOUNTER_ARCHITECTURE.md` (§17–§19), migrations `…0051` and `…0052`, the development fixtures, and a read-only look at TEST (including its quiet-step log).

---

## 1. Approved category allocation (P1–P3)

**Initial playable library: 500.** Written first, in batches, for the categories that work in Phase 3.

| Category | Initial target | Playable now? | Notes |
|---|---:|---|---|
| Trivia and pop culture | **340** | Yes | 30-day cooldown; full service at maximum activity (§5) |
| Moral dilemmas | **115** | Yes | 7-day cooldown |
| Rare encounters | **45** | Yes | 30-day cooldown; full service at maximum activity (§5) |

**Written later, each in its own phase (180):** MoneyTree 60 (Phase 4), financial 60, crime 40 (Phase 5), social 20 (Phase 7).
**Eventual total: 680.** No content is written for the unavailable categories yet. The database can't enable them in Phase 3 anyway.

## 2. Editorial standards (all categories)

1. **A living neighbourhood.** Every encounter happens on the street: a person, a place, a moment. No abstract quizzes or menus.
2. **Mobile-first brevity.**
   - Title ≤ 50 characters.
   - Scenario ≤ 280 characters (2–3 short sentences).
   - Choice labels ≤ 60 characters.
   - Result text ≤ 200 characters.
   - The database allows more (120/2000/200/1000); these are editorial limits.
3. **Entertaining and recognizable.** Prioritize culturally diverse, widely recognizable questions across hip-hop, R&B, basketball, football, movies, television, gaming, brands, internet culture and fun general knowledge. The city should feel alive and varied across generations and audiences.
4. **Tyranny's themes:** ambition, opportunity, temptation, loyalty, betrayal, corruption and personal advancement. The tone is sharp and wry, never preachy.
5. **No repetition.** No two encounters share the same premise, punchline or twist. Near-duplicates are rejected (§7).
6. **Meaningful decisions.** Every choice has a plausible reason to pick it. No obvious "right answer" outside trivia.
7. **Ethics is not the payout.** The most ethical choice must not automatically be the most profitable. Across each batch of moral dilemmas, the more self-interested choice pays more in at least about half of them.
8. **Hidden consequences.** Scenarios and labels never hint at outcomes or amounts. Results appear only after commitment (the server enforces this).
9. **No promised mechanics.** Never mention reputation, karma, morality scores, inventory, items, "remember this", future callbacks, followers, jail or anything else the game doesn't do. Results describe what happens now.
10. **Real citizens only.** No named fictional "citizens" who look like players. Shopkeepers, strangers and passers-by are fine as unnamed people.
11. **Safe and fair:**
    - No slurs or sexual content.
    - No real private individuals.
    - No real politicians or brands in a defamatory light.
    - No self-harm or medical advice.
    - Pop-culture references are factual and neutral.
12. **Plain text only** (rendered as text). No HTML, markdown or emoji in gameplay fields.
13. **Easy-to-hard calibration.** Easy questions should be accessible without feeling childish; hard questions should reward real knowledge rather than obscure dates or arbitrary numbers.
14. **Plausible distractors and clean prose.** Avoid unnecessary hints that reveal the answer, avoid ambiguous wording, and vary opening lines, reactions and outcomes so the city does not sound repetitive.
15. **Operational realism.** Do not imply that unavailable buildings or system features are already functioning. If a mechanic is not present, do not promise or describe it as if it is active.
16. **Fact checking.** Independently verify answers with reliable sources before approval. The owner will conduct experiential review through playtesting instead of manual review of every question.

## 3. Category-specific guidelines

### Trivia and pop culture
- **Mix per 50 questions:**
  - 25% movies and TV
  - 20% music
  - 15% sports
  - 10% gaming and internet culture
  - 15% general and everyday knowledge
  - 15% geography, history and science "fun facts"
  - Not school-exam style: phrase as a street moment ("A busker challenges you…", "The bartender bets you a round…").
- **Accuracy:**
  - Exactly one unambiguous correct answer, independently verifiable from at least one reliable source recorded in the editorial notes (two for anything surprising).
  - No answers that change over time ("current", "latest", "most …", records, populations, rankings, living people's ages or roles).
  - No trick questions and no "all/none of the above".
- **Format:** exactly 4 options (approved in 3D.2; the database allows 2–8). The wrong options must be plausible and from the same category, never jokes.
- **Rewards:** per D11, a wrong answer resolves with no reward and no penalty. A correct answer carries the difficulty tier's simulated reward (§4.4).
- **Difficulty:** easy, medium or hard (editorial). Approved mix (P7): 30/40/30, i.e. 102 / 136 / 102 of 340, tracked cumulatively across batches.

### Moral dilemmas
- **Themes to rotate:** honesty, loyalty, greed, generosity, ambition, betrayal, self-interest and petty corruption (bribes, favours, looking the other way).
- **Choices:** 2–4, each a genuinely different stance. Include at least one self-interested option.
- **Outcomes:** each choice has its own hidden consequence: a simulated money gain or loss, or simulated XP. Outcomes may be uncertain in flavour text, but each choice has exactly one outcome (no server randomness in Phase 3).
- **Balance (P9):** the self-interested choice pays most in about 50% of dilemmas. Avoid predictable strategies: generosity can bring unexpected benefits, greed can backfire, and the ethical choice may pay nothing.

### Rare encounters
- Genuinely unusual and memorable: a strange stranger, a city legend, a once-in-a-lifetime spectacle, an absurd coincidence.
- Not "a normal encounter with a bigger reward". The surprise is the story.
- 2–4 choices. Outcomes can use higher tiers (up to Exceptional), but amounts are set in Phase 5 (§4.4).

### Planned only (not importable yet)
- **MoneyTree:**
  - Questions for the existing contribution pipeline: iMap-exclusive prompts that need a 25-word-plus answer, with an editorial note on what a qualifying answer looks like.
  - No answer key.
  - Needs the Phase 4 design (D4A/D4B).
- **Financial:**
  - Guaranteed offers and optional investments with an explicit accept or decline.
  - The risk profile is described editorially; outcomes need real settlement (D5).
- **Crime:**
  - Successful crime, attempted crime and avoidance scenarios.
  - The loss is expressed as a percentage of balance (at most 10%, never negative); time-of-day and neighbourhood hooks are noted editorially (D6, D7).
- **Social:**
  - Templates with a slot for a real nearby citizen (view profile, greet, follow, message, decline).
  - No fabricated people (D13).

## 4. Authoring format

### 4.1 Gameplay fields vs editorial metadata
| Field | Kind | Stored in the database as |
|---|---|---|
| `key` (stable identity, e.g. `trivia.everyday.example-question`) | gameplay | `imap_encounter_definitions.key` (regex `^[a-z0-9][a-z0-9_.-]{2,79}$`; permanent, never reused) |
| `category` | gameplay | `definitions.category` (permanent) |
| `version` | gameplay | `imap_encounter_versions.version` (each published version is immutable; edits = new version) |
| `kind` (`trivia` or `choice`) | gameplay | `versions.kind` |
| `title`, `scenario` | gameplay | `versions.title`, `versions.body` |
| `choices[].key`, `label`, `order` | gameplay | `imap_encounter_choices.choice_key`, `label`, `sort_order` |
| `choices[].correct` (trivia only) | gameplay, **server-only** | `choices.is_correct` |
| `choices[].result` | gameplay, **server-only until resolved** | `choices.result_text` |
| `choices[].reward_tier` (Common/Moderate/High/Exceptional/none) | gameplay, **server-only** | `choices.outcome`, generated from the tier; `{}` until Phase 5 sets amounts (simulated, never payable) |
| `selection_weight` (default 1) | gameplay | `definitions.selection_weight` |
| `subcategory`, `difficulty`, `fact`, `themes[]` | editorial | private content file only |
| `art_key` | editorial (deferred) | content file only until art keys are approved |
| `sources[]`, `verification`, `author`, `review` `{status, reviewer, date, notes}` | editorial | private content file only (approvals in `approvals/<batch>.json`) |

No new database columns are needed. Nothing editorial is read by the game, and the only technical candidate (`art_key`) is already deferred (decision #101).

### 4.2 Machine-readable authoring format (one file per batch, private repository)
All real content lives in the private content repository (§8, P5): `batches/<stage>/<batch-id>.json`. Synthetic example:
```json
{
  "batch": "trivia-000", "category": "trivia", "format": 1,
  "encounters": [{
    "key": "trivia.everyday.example-question", "category": "trivia", "version": 1, "kind": "trivia",
    "title": "Example Title", "scenario": "A vendor asks an example question.",
    "choices": [
      { "key": "alpha", "label": "Alpha", "correct": true,  "result": "Right.", "reward_tier": "common" },
      { "key": "bravo", "label": "Bravo", "correct": false, "result": "No.",    "reward_tier": "none" },
      { "key": "charlie", "label": "Charlie", "correct": false, "result": "No.", "reward_tier": "none" },
      { "key": "delta", "label": "Delta", "correct": false, "result": "No.",    "reward_tier": "none" }
    ],
    "editorial": {
      "subcategory": "everyday", "difficulty": "easy", "fact": "The single fact being tested.",
      "sources": [{ "url": "https://…", "title": "…", "accessed": "YYYY-MM-DD", "supports": "what the page says" }],
      "verification": { "status": "verified", "by": "…", "date": "…", "notes": "…" },
      "art_key": null, "author": "…", "review": { "status": "draft", "reviewer": null, "date": null, "notes": null }
    }
  }]
}
```
Each choice carries a **reward tier** name, not an amount (P4). Amounts are set in Phase 5. Until then the importer writes an empty outcome (`{}`), so imported encounters pay nothing even in simulation.

The private validator enforces:
- the approved limits (P8) and the database limits;
- trivia: exactly 4 choices and exactly one correct answer; other categories: 2–4 choices;
- wrong trivia answers have tier `none`;
- unique keys (across all batches and history) and valid choice keys;
- key prefix matching the category, and no planned-only categories;
- sources and verification status for every trivia question;
- duplicate and near-duplicate detection, including the same fact reworded;
- unsupported-mechanic and time-sensitive wording;
- approval status and immutability of published versions;
- cumulative difficulty and subject targets.

Automated source checks only prove that a source is recorded, not that an answer is correct.

### 4.3 Human-readable review format
For each batch a generated private review document (`reviews/<batch>.review.md`) shows every encounter with its choices, the marked correct answer, results, tier, source, verification notes, validation messages and approve / reject / revise boxes, plus a batch summary (difficulty, subject mix, answer positions, validation and duplicate results). Owner decisions are recorded in `approvals/<batch>.json`, each bound to the sha256 hash of the exact content reviewed. Any later edit voids the decision.

### 4.4 Rewards (P4)
Approved tiers: **Common, Moderate, High, Exceptional** (plus `none`). Amounts are deferred to Phase 5. Trivia uses Common for easy, Moderate for medium and High for hard questions; wrong answers are `none` and are never penalised (D11). Moral and rare encounters may use any tier.

## 5. Content availability and cooldowns

### 5.1 Demand per citizen per UTC day (maximum activity = 80 accepted steps)
Encounter draws per day = 80 × 50% × category weight:

| Category | Weight | Draws/day (max) | Cooldown | Draws within one cooldown window | Unique needed to never exhaust |
|---|---:|---:|---:|---:|---:|
| Trivia | 25% | **10.0** | 30 d | 300 | **300** (≈ 335 with 2σ headroom) |
| Moral | 25% | 10.0 | 7 d | 70 | 70 (≈ 85) |
| Rare | 3% | 1.2 | 30 d | 36 | **36** (≈ 48) |
| MoneyTree | 15% | 6.0 | MoneyTree rules | — | depends on Phase 4 rules |
| Financial | 15% | 6.0 | 7 d | 42 | 42 (≈ 55) |
| Crime | 10% | 4.0 | 3 d | 12 | 12 (≈ 19) |
| Social | 7% | 2.8 | 1 d per target | — | limited by real nearby citizens |

"Headroom" covers random variation. Over 30 days at maximum activity, trivia draws ≈ Binomial(2400, 0.125), with mean 300 and σ ≈ 16; rare draws have mean 36 and σ ≈ 6. Cooldowns are per citizen, so the library size doesn't depend on player count.

### 5.2 What the originally proposed library (trivia 200, rare 20) would give a maximum-activity citizen
| Category | Library | Can serve per day at steady state | Demand | Served | Quiet share |
|---|---:|---:|---:|---:|---:|
| Trivia | 200 | 200 ÷ 30 = 6.7 | 10.0 | 67% | **33%** of trivia draws |
| Moral | 100 | 100 ÷ 7 = 14.3 | 10.0 | 100% | 0% |
| Rare | 20 | 20 ÷ 30 = 0.67 | 1.2 | 56% | **44%** of rare draws |

- **Phase 3 effective encounter rate for that citizen:** (6.7 + 10 + 0.67) ÷ 80 ≈ **21.7% per step**, instead of the designed 26.5%.
- **Timing:** a fresh citizen sees no shortfall for about 20 days (trivia) and about 17 days (rare); the gap appears once cooldowns saturate.
- **Typical player:** a citizen walking 40 steps a day halves the demand: trivia needs 150 and rare 18, so the proposed library is sufficient.

### 5.3 Evidence from TEST
With only 2 moral fixtures, TEST already logged 3 `pool_exhausted` quiet steps for moral (16 quiet steps in total, the rest from disabled categories). Exhaustion behaves as designed: logged and quiet, never redistributed.

### 5.4 Novelty beyond cooldowns
A daily player meets every trivia question again about every 30 days, and memorised answers make trivia trivial. Even with 300+ questions, plan a steady trickle of new trivia (for example 25 a month) after launch. Recycling is invisible to the server but very visible to players.

### 5.5 Outcome (approved P1–P3, P10)
The original proposal (trivia 200, rare 20) left maximum-activity players short (table above). The approved library (**trivia 340, moral 115, rare 45**) covers the full demand in §5.1 with headroom: trivia 340 ≥ 335, rare 45 ≥ 36 (close to the 2σ figure of 48), moral 115 ≥ 85. Probabilities and cooldowns are unchanged. After launch, 25 new trivia questions a month (P10) handle novelty (§5.4).

## 6. Approval workflow (pipeline, private repository)
1. **Draft:** a batch of 25 trivia, or 15 moral or rare (P6; a smaller final batch is allowed) goes into `batches/drafts/`. The validator runs and the review document is generated. Everything starts as `draft`/`pending`.
2. **Review:** the owner approves, rejects or requests revision per encounter, with reviewer and date. A rejected key is never published or reused.
3. **Apply decisions:** encounters move to `approved/`, `rejected/` or `revisions/`. Approvals are bound to content hashes.
4. **Generate SQL (TEST first):** deterministic, idempotent SQL for approved encounters only, written to `generated/sql/test/`. The tool never connects to a database.
5. **Apply to TEST:** only through a separately approved procedure. The SQL verifies stored content by md5 and aborts if a published version differs. Publication is then recorded in `publication/history.json`.
6. **Verify on TEST:** counts, keys and no answer leaks in browser views.
7. **Production:** only with explicit approval, after the engine migrations reach production.

## 7. Quality assurance (automated, per batch, before review)
- **Schema validation** (§4.2): limits, choice counts, one correct trivia answer, outcome format and key format.
- **Duplicates:**
  - normalised-text equality and trigram/Jaccard similarity ≥ 0.6 against all existing and batch encounters (titles, scenarios and, for trivia, question plus answer pair);
  - the same correct answer for the same question type is flagged;
  - flagged items are listed in the review file for the owner to decide.
- **Trivia:** a source URL present for each; a time-sensitivity word scan ("current", "latest", "most", "record", "now", years after 2020); and an answer-in-question scan.
- **Moral balance report per batch:** the share of dilemmas where the self-interested choice pays the most, and the distribution of simulated outcomes.
- **Forbidden-mechanics scan:** reputation, karma, inventory, item, jail, remember, follower, level up and similar.
- **Length limits:** editorial limits as warnings, database limits as errors.
- **Leak test after import:** the browser-visible presentation for each imported encounter contains no `is_correct`, `result_text` or outcome.

## 8. Import and publication strategy (P5)
- **Source of truth:** the private content repository `tyranny-encounter-content` (batches, approvals, sources, generated SQL and publication history). The database holds only gameplay fields.
- **The public game repository holds no real content:** no answer keys, no hidden outcomes, no generated import SQL. Only fixtures (marked `fixture.`, excluded from production by `allow_fixture_content = false`) and synthetic test data live here.
- **Importer:** `tools/content.cjs import-sql` in the private repository. It accepts only explicitly approved content, is deterministic and idempotent, preserves published versions, skips already-published versions, never connects to a database and never applies SQL.
- See §11 for the 3D.2 security audit of the public deployment.

## 9. Deferred category dependencies
| Category | Needs before content can go live |
|---|---|
| MoneyTree | Phase 4: link to `submit_moneytree_contribution`; unlock on passing automatic validation (D4A); server-authorized replacement of an unavailable question (D4B); `awaiting_external` status; TEST MoneyTree discussions and function versions verified |
| Financial | Real settlement (balance ledger on TEST/production), explicit accept/decline flow, server-side risk outcome (D5) |
| Crime | Phase 5: 10% cap at resolution, never-negative balance, settlement, server game clock and neighbourhood modifiers (D6, D7) |
| Social | Phase 7: presence, target selection, privacy, consent, blocking (D13) |
| Encounter-specific artwork | Art requirements finalised, then an `art_key` field (decision #101) |
| Real rewards | Approved amounts, then a ledger; Phase 3 simulated outcomes are never paid (D3) |

## 10. Approved decisions (2026-11-25)
| # | Decision | Approved |
|---|---|---|
| **P1** | Library | Initial playable library 500: trivia 340, moral 115, rare 45 |
| **P2** | Deferred categories | MoneyTree 60, financial 60, crime 40, social 20, each written in its own phase (180); eventual total 680 |
| **P3** | Write unavailable categories now? | No |
| **P4** | Reward tiers | Common, Moderate, High, Exceptional; amounts deferred to Phase 5 |
| **P5** | Where content lives | Private content repository for all real content, answers, hidden outcomes, approvals and import SQL; public deployment audited (§11) |
| **P6** | Batch sizes | 25 trivia; 15 moral or rare; smaller final batches allowed |
| **P7** | Trivia mix | Easy 30% (102), medium 40% (136), hard 30% (102); subject mix as §3; cumulative tracking |
| **P8** | Length limits | Title 50, scenario 280, choice 60, result 200 |
| **P9** | Moral balance | Self-interested choice pays most in about 50% of dilemmas; no predictable strategy (generosity can pay, greed can backfire, ethics may pay nothing) |
| **P10** | Post-launch trivia | 25 new questions a month |

## 11. Phase 3D.2 status (2026-11-25)

**Private content workspace:** built and tested (validator, review generator, approvals, SQL generator, publication history, inventory; 10/10 tool tests on synthetic content, including applying generated SQL to an offline copy of the encounter schema). It is a local Git repository without a remote. A private GitHub repository could not be created because this session has no authenticated GitHub access. It is delivered to the owner as an archive (see the handoff).

**Trivia batch 001:** 25 questions drafted (easy 8, medium 10, hard 7; 4 choices each), every answer checked against a source found during this session. Validation: 0 errors, 0 warnings, 0 duplicates. All 25 are **draft**, awaiting owner review. Nothing approved, imported or published.

**Security audit of the public deployment (no sensitive values reproduced here):**

| Finding | Status |
|---|---|
| The game repository is public, and GitHub Pages serves its root | Confirmed |
| `supabase/migrations/*.sql` and `test-bootstrap/*.sql` are downloadable from the Pages site | Confirmed. Server logic is public, so security must never rely on obscurity |
| `supabase/.temp/` (Supabase CLI link metadata: project reference and pooler host, no password) is tracked in the public repository. Pages does not serve dot-paths, but the files are visible on GitHub | Confirmed. Low risk: the project URL is already public in `supabase-config.js` |
| Secrets in the tracked files or the full Git history (JWTs, secret or service-role keys, private keys, passwords in URLs) | None found. `.env` was never committed and is gitignored |
| Real encounter answers or import SQL in the public repository | None. All iMap work is local and unpushed |
| Local untracked items that would become public on the next push: the `Claude outputs/` folder (not gitignored; includes a phase archive), development fixtures with trivial fixture answers, tests and docs | Potential. Recommend adding `Claude outputs/` to `.gitignore` before the next push; owner decision |
| Pages build configuration through the GitHub API | Not verifiable from this session (blocked) |

**Update (Session 21, after Copilot's handover):** all 25 batch-001 questions were approved by delegated review and imported into TEST. Claude independently verified the import (decision #117; test results 2026-11-25 Session 21). The `.gitignore` recommendation above is done. Open item: fixture content is still enabled on TEST (decision #118).

**Next step:** the owner playtests the 25 questions in the local TEST build. Moral and rare batches, Phase 3E and Phase 4 are not started.

## 12. Phase 3D.3 status (2026-11-25)

**Library complete and on TEST.** The playable library from P1 is finished: trivia 340 (102/136/102 by difficulty, subject mix within the P7 targets, correct-answer positions evenly spread), moral 115 and rare 45. All encounters were approved by Claude under the owner's delegated workflow, with each approval bound to its content hash. The owner and ChatGPT did not review the new encounters individually.

**Quality:** every trivia answer is checked against a recorded source. Moral dilemmas meet P9: the self-interested choice pays most in 50% of them, and the best choice is never predictable from its position. Only existing mechanics are used (simulated money and XP via reward tiers; amounts remain null until Phase 5). No deferred categories were written.

**Publication:** all 500 are live on TEST and match the approved files exactly. Fixtures are excluded, and settings, weights and cooldowns are unchanged. Rollback-only gameplay tests passed (see the test results, 2026-11-25 Session 22). Production has not been touched.

**Next step:** owner playtest of the full library in the local TEST build.
