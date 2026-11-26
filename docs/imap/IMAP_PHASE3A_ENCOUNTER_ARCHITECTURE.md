# iMap Phase 3A — Random Encounter Engine Architecture

_Status: **APPROVED** (D1–D13 approved by the owner, 2026-11-25). **Phase 3B implemented locally** in `supabase/migrations/20261130000051_imap_encounter_engine.sql` (not applied anywhere remote). §18 records where the build differs from the proposal; §17 lists the final decisions._

Sources read: master spec, checklist, decision log, handoff, `IMAP_PHASE2A_WALKING_ARCHITECTURE.md`, migrations `…0047` (walking engine), `…0049` (walk realtime), MoneyTree (`20261119…`, `20261120…`, `20261125…`, `20261126…`, `…0022`, `…0026`–`…0029`), balances (`…0018`, `…0041`), XP (`…0044`–`…0046`), world activity (`…0043`), social (`…0023`, `…0025`), plus a read-only inspection of TEST.

---

## 1. Approved rules (recorded)

| Rule | Value |
|---|---|
| Trigger chance per **accepted** step (`moved` only; never `replayed`, `stale`, `blocked`, `daily_limit`, `disabled`) | 50% |
| Category weights, given a trigger | MoneyTree 15 · Trivia/pop culture 25 · Moral 25 · Financial 15 · Crime 10 · Social 7 · Rare 3 (= 100) |
| Nature | Independent probabilities, not daily quotas |
| Mandatory | One open encounter blocks walking until resolved. No skip, abandon, reroll or replace |
| Persistence | Across refreshes, sign-outs, sessions, devices and midnight UTC resets |
| Phone use | Allowed while an encounter is open (only walking is blocked) |
| Atomicity | Selection and the step commit in **one** transaction |
| Reuse | `imap_walk_blocks` is the blocking mechanism; idempotency, versions, realtime and daily limits are unchanged |

Category rules (approved): see §9 for how each is supported. Phase 3 performs **no money or XP transactions**. MoneyTree integration is Phase 4 and crime deductions are Phase 5. Social stays disabled until presence exists. No fake citizens, morality/reputation, collectibles or inventory.

---

## 2. Dependencies: what Phase 3 really needs (evidence: repo + TEST inspection)

| Dependency | Production (repo) | TEST | Needed by |
|---|---|---|---|
| `citizens`, `auth.uid()` | yes | yes | **3B** |
| Walking engine `…0047` (`imap_walk_state`, `imap_walk_steps`, `imap_walk_blocks`, `imap_after_step` hook) | pending (not applied) | **yes** | **3B** |
| Walk realtime `…0049` | pending | **yes** | **3B** (resync) |
| `citizen_private.balance` (numeric) | yes | yes | Phase 5 (crime cap), financial settlement |
| Balance ledger (`owner_balance_adjustments` `…0018`, credits `…0041`) | yes | **no** | Money settlement (later) |
| XP (`citizen_xp`, `citizen_xp_ledger`, `award_citizen_xp(citizen, activity_key, event_key)` `…0044`/`…0045`) | yes | **no** | XP rewards (later) |
| World activity feed `…0043` | yes | **no** | Optional "encounter resolved" feed entries (later; same split as `…0048`) |
| MoneyTree discussions/contributions/moderation/reward ledger | yes | tables + RPCs exist, **0 discussions**; history lacks `…0022`–`…0029` | **Phase 4** |
| Social profiles/handles/relationships/messages (`…0023`, `…0025`, `20261117…`) | yes | **no** | Social category (after presence) |
| Game clock on the server | no | no | Time-of-day eligibility (deferred; see §7) |

**Conclusion:** Phase 3B needs nothing that TEST lacks. Everything that TEST lacks belongs to deferred work (money, XP, feed, MoneyTree, social). No unrelated production migrations need importing.

**Migration numbering:** TEST already has `20261130000050` (TEST-only avatar column). The next main-repo migration must be **`…0051`** to avoid a version collision on TEST.

---

## 3. Proposed database schema (Phase 3B, one forward-only migration)

All tables: RLS enabled, **no policies, no grants to `anon`/`authenticated`** (same deny-all model as `…0047`). `service_role` gets SELECT and, for content tables only, write access (future admin dashboard). All writes by players go through SECURITY DEFINER RPCs with `search_path = ''`.

### 3.1 Settings and categories
```
imap_encounter_settings            -- singleton
  singleton boolean PK CHECK(singleton)
  encounters_enabled boolean NOT NULL DEFAULT true      -- master switch (owner)
  trigger_rate_bp int NOT NULL DEFAULT 5000 CHECK (0..10000)   -- 50.00%
  updated_at timestamptz

imap_encounter_categories
  key text PK CHECK (key IN ('moneytree','trivia','moral','financial','crime','social','rare'))
  weight_bp int NOT NULL CHECK (weight_bp >= 0)        -- 1500/2500/2500/1500/1000/700/300
  enabled boolean NOT NULL                              -- admin switch
  available boolean NOT NULL                            -- engine readiness (e.g. social=false until presence)
  display_name text, sort smallint, updated_at
```
Integrity: a statement-level constraint trigger rejects any change that leaves `sum(weight_bp) <> 10000`. Changing weights later is an admin action, never automatic.

### 3.2 Content: definitions, immutable versions, choices
```
imap_encounter_definitions
  id uuid PK, key text UNIQUE (stable slug), category text FK → categories
  enabled boolean, weight int NOT NULL DEFAULT 1 CHECK (>0)   -- relative weight inside its category
  cooldown_days smallint NOT NULL CHECK (0..3650)
  published_version int NULL                            -- version used for NEW assignments
  eligibility jsonb NOT NULL DEFAULT '{}'               -- future: time_of_day, min_level, neighborhood …
  created_at, updated_at, created_by uuid NULL

imap_encounter_versions                                 -- IMMUTABLE once inserted (trigger blocks UPDATE/DELETE)
  definition_id uuid FK, version int, PK (definition_id, version)
  kind text CHECK (kind IN ('single_choice','trivia','offer','moneytree_question'))
  title text, body text (length limits), media_key text NULL (asset manifest key)
  public_meta jsonb   -- safe-to-show presentation extras only
  content_hash text   -- md5 of the canonical content, for audit
  created_at, created_by

imap_encounter_choices                                  -- immutable with its version
  definition_id, version, choice_key text, PK (definition_id, version, choice_key), FK → versions
  label text, sort smallint
  is_correct boolean NULL            -- trivia answer key (server-only)
  requires_spend boolean NOT NULL DEFAULT false   -- financial: explicit acceptance required
  outcome jsonb NOT NULL             -- server-only consequence spec (see §3.4)
  result_text text                   -- shown only after commit
```
Edits never touch a published version: the admin path inserts version N+1 and moves `published_version`. Assigned encounters keep pointing at their version, so an edit cannot change them (requirement 4).

### 3.3 Per-citizen instances and history
```
imap_encounters
  id uuid PK
  citizen_id uuid FK citizens ON DELETE CASCADE
  definition_id uuid, version int, FK → versions (RESTRICT: versions in use can't be deleted)
  category text
  step_id bigint NULL FK imap_walk_steps ON DELETE SET NULL   -- steps are pruned after 30 days
  walk_day date NOT NULL, step_number smallint NOT NULL        -- kept after pruning
  status text CHECK (status IN ('open','awaiting_external','resolved','voided'))
  presentation jsonb NOT NULL     -- frozen public snapshot (title, body, choices in shuffled order, NO answers/outcomes)
  rolls jsonb NOT NULL            -- audit: trigger roll, category roll, item roll, eligible counts
  assigned_at timestamptz
  resolve_request_id uuid NULL, UNIQUE (citizen_id, resolve_request_id)
  choice_key text NULL
  outcome jsonb NULL              -- frozen result shown to the citizen
  settlement_status text CHECK (IN ('none','simulated','pending','settled','failed')) DEFAULT 'none'
  resolved_at timestamptz NULL, voided_reason text NULL
  CHECK ((status IN ('resolved','voided')) = (resolved_at IS NOT NULL))
INDEX (citizen_id, definition_id, assigned_at DESC)   -- cooldown lookups
UNIQUE (step_id) WHERE step_id IS NOT NULL            -- one encounter per step, ever
```
`imap_walk_blocks.reference_id` gains a FK to `imap_encounters(id)`. Its existing partial unique index already guarantees **one open block per citizen**.

```
imap_encounter_quiet_steps        -- audit when a trigger could not be served (see §6.3)
  step_id bigint PK, citizen_id, category text, reason text, created_at
```

### 3.4 Outcome spec (server-only JSON, validated by a CHECK function)
```
{ "money": {"mode":"none"|"fixed"|"range"|"percent_balance", ...},
  "xp": {"amount": int} | null,
  "risk": {"success_bp": int, "success": {...}, "failure": {...}} | null,
  "crime": {"loss_bp_of_balance": int (≤1000), "avoidable": bool} | null }
```
In Phase 3 `money`/`xp` are **recorded as intended effects only**; `settlement_status` is `simulated` (or `none`). There is no ledger write (see Decision D3).

---

## 4. RPC contracts (browser, `authenticated` only; identity from `auth.uid()`)

| RPC | Purpose | Returns |
|---|---|---|
| `imap_take_step(request_id, expected_version, expected_walk_day)` (**replaced**) | Unchanged contract. On `moved`, `encounter` = public presentation or `null`. On **`replayed`**, now returns the encounter created by that original step (today it returns `null`). | jsonb |
| `imap_get_walk_state()` | Unchanged; `block` already exposes `{id, kind, reference_id}` | jsonb |
| `imap_get_encounter()` | The citizen's open (or awaiting) encounter: `presentation`, `status`, `assigned_at`; plus the last resolved one (for a "result" view after refresh) | jsonb / null |
| `imap_resolve_encounter(p_encounter_id uuid, p_request_id uuid, p_choice_key text, p_accept boolean DEFAULT NULL)` | Commit a choice. `p_accept` is required (true/false) for `requires_spend` offers. | `{result, encounter, state}` |

`imap_resolve_encounter` results: `resolved` · `replayed` (same request id) · `already_resolved` (another device won; returns the final outcome) · `invalid_choice` · `not_found` · `awaiting_external` (MoneyTree, Phase 4) · `disabled`.
Errors use the same codes as `…0047` (`28000`, `P0002`, `22023`), so the existing frontend error classification still applies.

Internal (not granted): `imap_select_encounter(citizen, step)`, `imap_encounter_presentation(encounter)`, `imap_apply_outcome(encounter, choice)` (Phase 3: compute + freeze; later phases: settle), `imap_encounter_rng()` (one place to swap for deterministic tests).

Admin (future dashboard, service role / owner-gated RPCs): create definition, add version, publish, enable/disable definition or category, change weights (sum must stay 10000), void an encounter (audited; see §8).

---

## 5. Lifecycle and state transitions
```
           step accepted & roll < 50%            choice committed
 (none) ─────────────────────────────▶ open ─────────────────────────▶ resolved
                                         │  MoneyTree submit (Ph.4)        ▲
                                         └──────────▶ awaiting_external ───┘ (contribution approved)
                                         │                   │ rejected → back to open (same question)
                                         └── admin void (audited, rare) ──▶ voided
```
* The walk block opens with the encounter (same transaction) and is closed (`resolved_at`) in the same transaction that sets `resolved`/`voided`.
* `awaiting_external` keeps the block open (approved: walking unlocks only after an accepted contribution).
* There is no transition back from `resolved`.

---

## 6. Selection algorithm (inside `imap_after_step`, called by `imap_take_step` in its transaction)

The walk-state row is already locked `FOR UPDATE`, so a citizen's steps and selection are serialized.

1. If `encounters_enabled = false` → return `null` (no roll recorded).
2. `r1 = rng()`; if `r1 ≥ trigger_rate_bp / 10000` → return `null`.
3. Category by cumulative `weight_bp` over **all seven categories in their approved weights** (disabled or unavailable ones are included, so nothing is redistributed).
4. If the category is `enabled = false` or `available = false` → **quiet step** (§6.3).
5. Candidate definitions: category matches, `enabled`, `published_version IS NOT NULL`, eligibility passes, and **not on cooldown** for this citizen: no `imap_encounters` row for (citizen, definition) with `assigned_at > now() - cooldown_days`. MoneyTree adds its own availability check in Phase 4.
6. No candidates → **quiet step** (reason `pool_exhausted`).
7. Pick a candidate by `weight` (uniform by default) with `r3`. Freeze the presentation: choices in a per-instance shuffled order, no `is_correct`, no `outcome`, no `result_text`.
8. Insert `imap_encounters` (status `open`, `rolls` audit) and `imap_walk_blocks` (`kind='encounter'`, `reference_id`, `step_id`). Return the presentation.

### 6.1 Randomness
Use `extensions.gen_random_bytes` (pgcrypto, present on Supabase) to make uniform integers, wrapped in `imap_encounter_rng()`. Citizens can't influence or re-run a roll: the step is already committed, and a replay returns the stored result.

### 6.2 Expected rates
Each category's chance per step = 0.5 × weight: MoneyTree 7.5%, Trivia 12.5%, Moral 12.5%, Financial 7.5%, Crime 5%, Social 3.5%, Rare 1.5%.

### 6.3 Safe fallback when a category can't serve (proposed — **[Decision D1]**)
**Quiet step:** the step stands, no encounter is created and no block is set. A row in `imap_encounter_quiet_steps` records (category, reason). Probabilities are never redistributed and no substitute encounter is invented. The effective trigger rate is lower while categories are unavailable, and the owner can see that in the audit.
* While Social is disabled: 3.5% of steps are quiet instead of social.
* If MoneyTree (Phase 4), Crime (Phase 5) and Social are all unavailable during Phase 3: **effective rate = 50% × 68% = 34%**. This is visible and deliberate, not silent. Alternatives for the developer: (a) accept quiet steps (recommended), or (b) explicitly approve a temporary weight table for Phase 3. Automatic redistribution is not offered.

---

## 7. Resolution algorithm (`imap_resolve_encounter`)
1. Auth → citizen. Lock order is **always** `imap_walk_state` (FOR UPDATE, row created if missing) → `imap_encounters` row (FOR UPDATE) → `imap_walk_blocks` row. `imap_take_step` uses the same order, so there are no deadlocks.
2. If `resolve_request_id = p_request_id` already exists for this citizen → `replayed` with the frozen outcome.
3. Encounter not the citizen's → `not_found` (never reveals other citizens' data).
4. Status `resolved`/`voided` → `already_resolved` + frozen outcome.
5. Validate `p_choice_key` against the pinned version's choices. `requires_spend` → `p_accept` must be explicit; declining an optional investment is itself a valid resolution (approved).
6. Compute the outcome **server-side from the pinned version**: trivia correctness from `is_correct`; risk rolls with `rng()`; crime loss = `least(spec, floor(balance × 10%))` and never below zero (Phase 5 settles it). Freeze `outcome`; set `settlement_status` (`none`/`simulated` in Phase 3).
7. Set `status='resolved'`, `resolved_at`, `resolve_request_id`, `choice_key`. Close the block. **Bump `imap_walk_state.version`**: the existing `…0049` trigger broadcasts `walk_changed`, every tab and device refreshes, and any step queued with the old version gets `stale`.
8. Return `{result:'resolved', encounter:{…outcome}, state}`.

Midnight: resolution never checks the walk day. An encounter from step 80 (or 23:59 UTC) can be resolved after midnight. The block is checked **before** the lazy reset in `imap_take_step`, so the new day starts only once the encounter is resolved. Walk-state `reason` already orders `blocked` before `daily_limit`.

---

## 8. Security, RLS and retention
* All encounter tables are deny-all (RLS on, no policies, no browser grants). The browser only ever receives `presentation` (pre-answer) and `outcome` (post-answer) built by whitelisting functions. Answer keys, hidden consequences, other choices' results, weights, cooldowns and rolls never leave the server.
* Versions and choices are immutable (trigger). Instances are append-then-resolve; only RPCs change them.
* `imap_encounter_categories` weights: owner-only, with the sum fixed by constraint.
* Admin void is the only way out of an encounter other than resolving it (e.g. broken content or a deleted dependency). It needs owner auth plus a reason, is recorded, and **never rerolls**. **[Decision D8]**
* Retention: instances, quiet steps and versions are kept (they're the audit trail for future rewards). The 30-day step pruning only nulls `step_id`, because `walk_day` and `step_number` are copied onto the instance. **[Decision D9]** proposes keeping resolved encounters ≥ 400 days.
* Content text is plain text (rendered with escaping); no HTML from the database.

## 9. Category support
| Category | How it's served | Phase 3 status |
|---|---|---|
| MoneyTree | `kind='moneytree_question'`; a version pins **either** an existing MoneyTree discussion id **or** an iMap-exclusive question. Submit goes through the **existing** `submit_moneytree_contribution` (validation, 25-word minimum, 2-minute cooldown, idempotency) with a link to the encounter, so status becomes `awaiting_external`. A hook in the existing `moderate_moneytree_contribution` resolves the encounter on `approved` (payment through the existing reward pipeline). `rejected` → back to `open` with the **same** question. | **unavailable** until Phase 4 (quiet) |
| Trivia | `kind='trivia'`, one `is_correct` choice; one attempt (any committed choice resolves). Wrong answer → no reward or penalty. Cooldown 30 days per question (approved). | enabled |
| Moral | `single_choice`, 2–4 choices; outcome and result text hidden until commit; outcomes may favour the unethical choice financially. No morality score is stored. | enabled (outcomes recorded, not paid) |
| Financial | `offer`: guaranteed (no spend) or optional investment (`requires_spend`, explicit accept; declining resolves). Risk uses a server roll at commit time. | enabled with **simulated** money, or disabled — **[Decision D3/D5]** |
| Crime | Choices model success, attempt and avoidance; loss ≤ 10% of balance at resolution, never negative. Future `crime_rate` modifiers are hooks in `eligibility`/`outcome`. | **disabled** (quiet) until Phase 5 — **[Decision D6]** |
| Social | Needs real active citizens (presence). Choices: view profile, greet, follow, message, decline, using the existing social RPCs. | **unavailable** (quiet) |
| Rare | Ordinary definitions in category `rare` with unique text and outcomes; no new mechanics. | enabled (content needed) |

## 10. Concurrency and idempotency
* Steps: unchanged (`request_id` unique per citizen, version + walk day checks, row lock). A step's encounter is **unique per `step_id`**, and a replayed step returns it.
* Resolve: `(citizen_id, resolve_request_id)` unique, so a replayed resolve returns the same outcome. A different request id after resolution gets `already_resolved`.
* Two devices: the row lock serializes them; the loser gets `already_resolved` with the winner's outcome.
* Step vs resolve race: both lock the walk-state row first. A step during an open block returns `blocked`, and a step queued before a resolution returns `stale` (version bumped).
* Frontend: reuse the walk controller pattern. The pending resolve is stored per auth user in sessionStorage (`tyranny_imap_pending_resolve:<uid>`) and resent with the same request id after errors, refresh or reopen.

## 11. Realtime
Reuse `imap-walk:<uid>` (`…0049`): encounter creation already bumps the walk version (the step), and resolution bumps it too (§7.7). Clients re-read `imap_get_walk_state` + `imap_get_encounter`. No new channel, policy or payload: the broadcast still carries only `{version, walk_day}`.

## 12. Failure and recovery
| Scenario | Behaviour |
|---|---|
| Step response lost | Replay returns the same step **and the same encounter** |
| Resolve response lost | Same request id → `replayed` with the frozen outcome |
| Refresh / sign-out / other device | `imap_get_walk_state.block` + `imap_get_encounter` restore the modal |
| Definition edited or disabled after assignment | Pinned version; still resolvable |
| Category disabled / pool exhausted / dependency missing | Quiet step (audited); never a fake substitute |
| Weights misconfigured | Prevented by constraint; if settings are unreadable, `imap_after_step` raises an error and the whole step rolls back (no movement without selection). The client shows the existing "Walking unavailable" state. |
| Midnight during an open encounter | Resolvable; reset happens on the next step |
| MoneyTree rejected / cooldown / question removed (Phase 4) | Rejected → resubmit the same question. Cooldown → the UI shows the existing 2-minute wait. Discussion removed → status stays open and only an audited admin void (no reroll) can clear it — **[Decision D4]** |
| Moderation backlog (Phase 4) | Walking stays blocked until approval (approved rule). Risk: long waits — **[Decision D4]** |
| Settlement dependency down (later phases) | Resolution commits with `settlement_status='pending'`; an idempotent settler retries (event key = encounter id), so walking never stays blocked on payment |
| Citizen deleted | Cascades remove instances and blocks |

## 13. Cooldowns (APPROVED, D2)
| Category | Per-encounter cooldown, from assignment |
|---|---|
| Trivia | 30 days |
| Moral | 7 days |
| Financial | 7 days |
| Crime | 3 days |
| Rare | 30 days |
| MoneyTree | Existing MoneyTree eligibility rules |
| Social | One day per target citizen |

There are no category-wide cooldowns. Cooldowns attach to the stable definition id, so editing or publishing a new version never bypasses them.

## 14. TEST compatibility
* Phase 3B runs entirely on TEST as it stands (`…0047`, `…0049`, citizens). Migration number `…0051`.
* Seed only enabled categories' starter content (trivia, moral, rare; financial if D3/D5 allow). MoneyTree, crime and social rows exist with `available=false` (or `enabled=false`).
* MoneyTree on TEST (Phase 4) needs discussions and questions and the `…0022`–`…0029` function versions verified first (TEST history lacks them).
* XP, world activity and the balance ledgers are not needed until rewards are approved.

## 15. Implementation sequence (after approval)
1. **3B-1 migration `…0051_imap_encounter_engine.sql`:** settings, categories (approved weights), definitions, versions, choices, instances, quiet steps, immutability and weight-sum triggers. Replace `imap_after_step` (selection) and `imap_take_step` (replay returns the encounter). Add `imap_get_encounter`, `imap_resolve_encounter`, the FK on `imap_walk_blocks.reference_id`, and grants.
2. **3B-2 content migration or seed script** (TEST only until approved): starter library, versioned.
3. **3B-3 tests** (PGlite, embedded PostgreSQL concurrency, TEST forced-rollback), then apply to TEST and reconcile history.
4. **3C frontend:** encounter modal in iMap (replaces "Encounter pending"), resume on load, idempotent resolve, result view, realtime and focus resync.
5. **Phase 4:** MoneyTree link. **Phase 5:** crime settlement. **Rewards phase:** money/XP settlement once amounts are approved (`award_citizen_xp` with event key `imap_encounter:<id>`; a balance ledger entry with the same key).

## 16. Testing plan
**Database (PGlite + real PostgreSQL 17):**
* Deterministic RNG override: trigger/no-trigger boundaries (0.4999 vs 0.5); each category boundary; weights sum constraint.
* Statistical (100k simulated rolls): rates within ±0.5 pp of §6.2.
* Atomicity: forced error in selection → step rolled back (no movement, no block).
* Only `moved` triggers; `replayed` returns the original encounter and never re-rolls; `stale`/`blocked`/`daily_limit`/`disabled` never roll.
* One open encounter: step while open → `blocked`; partial unique index holds under 50 concurrent steps.
* Resolve: valid, invalid choice, foreign encounter (`not_found`), replay, two devices concurrently (one `resolved`, one `already_resolved`), resolve vs step race (no deadlock, correct `stale`).
* Hidden data: every RPC's JSON is checked against an allow-list. No `is_correct`, `outcome` or `result_text` before resolution, and no other choices' outcomes after.
* Versioning: edit after assignment → instance unchanged; versions immutable; in-use version can't be deleted.
* Cooldowns: per-definition window, 30-day trivia re-eligibility, exhausted pool → quiet step with audit.
* Disabled or unavailable categories → quiet, no redistribution (distribution test with social off).
* Midnight: open encounter from step 80 at 23:59 → resolvable at 00:01; next step resets the day.
* Financial `requires_spend` needs explicit accept; decline resolves.
* Crime cap function: ≤10% of balance, never negative (unit-tested even though settlement is Phase 5).
* Security: RLS deny-all, no browser grants, definer `search_path=''`, only intended RPCs executable; anon refused.
* Realtime: resolution bumps the version → `walk_changed` on the citizen's topic only.
* Retention: step pruning keeps instances (step_id nulled).

**Frontend (Node + headless):** resume after refresh, resolve replay, two-tab resolution, error states, no answer leak in DOM before submit, mobile layout.
**TEST (forced rollback) and manual:** desktop + phone.

## 17. Final decisions (APPROVED by the owner, 2026-11-25)
| # | Decision |
|---|---|
| D1 | **Quiet step** when the selected category is disabled, unavailable or has no eligible content. The reason is logged. Never redistribute, and never reroll into another category. |
| D2 | Cooldowns as in §13. No category-wide cooldowns; new versions don't bypass them. |
| D3 | Phase 3 money/XP outcomes are **simulated**, explicitly labelled, and **permanently ineligible** for payment, retroactive or otherwise. |
| D4A | MoneyTree: walking unlocks once a contribution passes the required **automatic validation**. Payment stays in the existing moderation/reward pipeline. Automatically rejected submissions don't unlock walking; a later moderator rejection neither re-blocks walking nor pays. (Phase 4) |
| D4B | Server-authorized replacement of an assigned MoneyTree question **only** when it is genuinely unavailable: audited, never citizen-controlled. A narrow exception to no-replacement. (Phase 4) |
| D5 | Financial encounters stay disabled until real in-game settlement exists. |
| D6 | Crime stays disabled until Phase 5 (10% maximum loss, never-negative balance). |
| D7 | Time-of-day eligibility uses a server-authoritative 4-hour game clock, built in its later phase. Client time is never trusted. |
| D8 | Owner-only cancellation of broken or unresolvable encounters: reason required, audit record, unlocks walking with no reward and no replacement. No browser-controlled cancellation. |
| D9 | Resolved encounters and quiet-step logs are kept 400 days. Unresolved encounters and required financial ledger records are never auto-deleted. The 30-day step retention is unchanged. |
| D10 | Library target: 500 encounters, AI-drafted and owner-approved before publication. Not generated in Phase 3B. |
| D11 | Trivia: no time limit, one attempt, a wrong answer resolves with no reward or penalty, correct answers are server-only until resolution, and the 30-day cooldown starts at assignment. |
| D12 | Every accepted step can trigger, including lap-completing steps and step 80. An unresolved encounter survives midnight UTC and stays resolvable. |
| D13 | Social stays disabled until Phase 7 (targets, privacy, consent and blocking decided then). Never fake citizens. |

**Phase 3 effective rate:** only trivia, moral and rare are enabled, so the effective rate is 50% × (25 + 25 + 3)% = **26.5%** per accepted step, given enough content. Weights are not changed to compensate.

## 18. Phase 3B as built (2026-11-25) — differences from the proposal
* **Migration** `20261130000051_imap_encounter_engine.sql` (number `…0050` is TEST-only).
* **Tables:** `imap_encounter_settings`, `imap_encounter_categories`, `imap_encounter_definitions`, `imap_encounter_versions`, `imap_encounter_choices`, `imap_encounters`, `imap_encounter_quiet_steps`, `imap_encounter_admin_audit`. There is also a new FK `imap_walk_blocks.reference_id → imap_encounters(id)`.
* **Approved values are fixed by CHECK constraints:** trigger rate 5000 bp; each category's order, weight and cooldown; and only trivia, moral and rare may be enabled in Phase 3. The weights must total 10000 (deferred constraint trigger). Changing any of these needs a reviewed migration; nothing can change them at runtime.
* **Statuses** are `open | resolved | cancelled`. `awaiting_external` (MoneyTree) is added in Phase 4.
* **Content:** `content_status` is `fixture | draft | approved | retired`. Fixture keys must start with `fixture.`, and fixture status can never change in either direction. Fixtures are selectable only while `imap_encounter_settings.allow_fixture_content = true` (default false). Versions and choices are immutable once published. A version is publishable only with 2–8 choices, and trivia needs exactly one correct answer.
* **Outcomes:** only `simulated_money` / `simulated_xp` are allowed. Every encounter row has `settlement = 'simulated_never_payable'`, fixed by CHECK (D3). No balance, XP, ledger, inventory, morality or reputation code exists.
* **Hidden data:** the browser sees title, body and choice labels (shuffled per encounter) before resolution. Afterwards it sees the chosen `result_text`, `correct` (trivia only, a boolean) and the simulated amounts. The correct trivia option is **not** revealed after a wrong answer, and other choices' outcomes are never revealed.
* **Quiet steps** are not exposed to the browser (the step result is `encounter: null`). A retry returns the same `null`, with no new roll.
* **RNG:** `imap_encounter_roll(n)` uses pgcrypto `extensions.gen_random_bytes` with rejection sampling.
* **Owner cancellation:** `imap_admin_cancel_encounter(encounter, actor, reason, request_id)` is executable by **service_role only** (SQL editor / trusted backend), audited and idempotent. A browser owner dashboard needs `public.moneytree_owners` (production `…0018`), which TEST lacks, so that wrapper is deferred.
* **Retention:** cron job `imap-encounters-retention` (03:41 UTC daily) deletes finished encounters and quiet logs older than 400 days. Open encounters are never deleted; the admin audit is kept permanently.


### Clarifications (owner, 2026-11-25)
* **Temporary Phase 3 lock.** The CHECK constraints that fix the trigger rate, category weights, cooldowns and enabled categories are a **temporary Phase 3 security measure**. Phase 10 (admin) must let the owner adjust these securely without a migration for every routine change. Planned approach: owner-gated RPCs (the `moneytree_owners`-style check), validation (weights total 10000; ranges), versioned and audited setting changes, and changes applying only to new assignments. The fixed CHECKs are replaced by those rules in that phase.
* **Trivia answer reveal (recommendation, not yet implemented).** Reveal the correct trivia answer only after the encounter is permanently resolved. The current behaviour is unchanged (only `correct: true/false` and the chosen option's text are shown). The presentation is finalized in Phase 3C.

### TEST application status (2026-11-25, Session 15)
* Pre-checks passed: project markers confirm TEST (`…0050` TEST-only migration present, production-only tables absent); history latest `…0050`; `…0051` free; `…0048` not applied; `…0047` functions md5-identical; no encounter objects; 0 open blocks; pgcrypto in `extensions`.
* **`…0051` applied** (exact file, md5 `7ce245c73af31bc93d67e84a407393ce`, one atomic `execute_sql`). Verified **fingerprint-identical** to a local build of the same file: 20 `imap*` functions (body, config, security definer) and 98 `imap*` constraints. Category fingerprint identical; settings `(enabled, 5000, fixtures off)`.
* Verified: 8 tables with RLS and 0 policies; no anon/authenticated table privileges; service_role SELECT only; authenticated can execute exactly `imap_get_walk_state`, `imap_take_step`, `imap_get_encounter` and `imap_resolve_encounter`; anon nothing; `imap_admin_cancel_encounter` service_role only; all `search_path=""`; cron `imap-encounters-retention` active; 0 encounters/definitions/open blocks.
* **History recorded:** `20261130000051 imap_encounter_engine` (provenance note + md5).
* **Security advisor:** iMap findings are the expected ones (RLS on with no policy; the 4 designed definer RPCs callable by authenticated). Pre-existing, unrelated TEST findings (not changed): `generate_citizen_id()` executable by anon/authenticated as SECURITY DEFINER, 8 store trigger functions with a mutable search_path, leaked-password protection off.
* TEST repo copy written and verified (md5 identical).
* **Pending:** the rollback-protected remote functional test. The Supabase tool asked for interactive confirmation and timed out unanswered, so it did not run (no data written). Fixtures were not loaded.

### TEST application procedure (approved by owner 2026-11-25)
1. **Read-only pre-checks** (Supabase MCP, TEST `lbudrtbplhztjsazbito` only):
   - The project ref is TEST.
   - `supabase_migrations.schema_migrations` contains no `20261130000051` (the latest should be `…0050`).
   - `md5(prosrc)` of `imap_take_step` = `dea4898d7e19b7b9b90ea5abb6a30121`, `imap_after_step` = `1b4de5c0415880e13aa063090c8c3244` and `imap_walk_state_json` = `79132a811e9fa2eae7ca8d135b558fd6` (identical to repo `…0047`; verified 2026-11-25).
   - No `public.imap_encounter%` objects exist; `extensions.gen_random_bytes` exists; pg_cron is available.
   - There are 0 open walk blocks.
2. **Apply** the exact contents of `supabase/migrations/20261130000051_imap_encounter_engine.sql` with `execute_sql`. The file has its own `BEGIN/COMMIT`, so any error rolls everything back. In the same call, insert history row `('20261130000051', 'imap_encounter_engine', ARRAY['<provenance note + file md5>'])` into `supabase_migrations.schema_migrations`. This is the same method used for `…0049` and is equivalent to `migration repair --status applied`. Never use `db push`.
3. **Verify (read-only):**
   - 8 new tables, all RLS on with 0 policies and no anon/authenticated grants.
   - Browser-executable functions are exactly `imap_get_walk_state`, `imap_take_step`, `imap_get_encounter` and `imap_resolve_encounter`; `imap_admin_cancel_encounter` is executable by service_role only.
   - Every function has `search_path=""`.
   - The categories hold the approved values, and the `imap-encounters-retention` cron job is active.
   - The function bodies match a local build of `…0051` (md5).
   - Run the Supabase security advisor.
4. **Remote functional test, forced rollback:** a single `DO` block that ends with `RAISE EXCEPTION 'IMAP_ENCOUNTER_TEST_PASSED'`. It overrides `imap_encounter_roll` inside the transaction and exercises the key checks: trigger, block, hidden data, resolve, replay, quiet step, cooldown and cancel. Afterwards confirm 0 encounters, 0 quiet steps, 0 open blocks and an unchanged `imap_encounter_roll`.
5. **Optional, separately approved:** load `supabase/fixtures/imap_encounter_dev_fixtures.sql` on TEST, which also sets `allow_fixture_content = true`. It is not recorded in migration history.
6. Copy the `…0051` file into the TEST repo's `supabase/migrations/`.
7. Production: nothing. `…0047`, `…0048`, `…0049` and `…0051` go to production together, only with explicit approval.

## 19. Phase 3C — encounter interface (2026-11-25)
* **Module** `imap/imap-encounter.js` (controller, view and artwork resolver), styles `imap/imap-encounter.css`, artwork manifest `imap/imap-encounter-assets.js`. `imap.js` only glues them in (about 50 lines): it presents the encounter returned by an accepted step, reconciles with the walk block on every walking-state change, stops on close, and restarts on open, sign-in or account switch. `app.js` is unchanged.
* **Controller states:** `hidden → open → submitting → outcome → hidden` (Continue walking), plus `error` (connection or unavailable). Before confirming, the chosen key and a new request id are saved as `tyranny_imap_pending_resolve:<auth uid>` in sessionStorage. The same request is resent after a network error (2 s doubling to 30 s), a refresh or a reopen, so the server replays it rather than resolving twice. The pending request is cleared on any definitive answer.
* **Cross-device:** a walking-state change (realtime `walk_changed`, focus, reconnect) calls `syncBlock(block)`. A new block loads the encounter; a vanished block shows the committed outcome with "resolved on another device". `already_resolved` from the server is handled the same way.
* **No skip or dismiss:** the panel has no close control. Return to phone closes iMap (the encounter stays open on the server) and Take a Step stays blocked.
* **Data-driven:** category label and glyph come from `category`, and everything else from the server object. No per-scenario code. Text is set with `textContent` only.
* **Outcome screen:** verdict (trivia correct / not quite; otherwise "Decision made"), the chosen option and the server's result text. Simulated amounts are labelled "TEST simulation … Not real money or XP. Simulated outcomes are never paid." A cancelled encounter shows "cancelled by an administrator. No reward."
* **Trivia reveal:** the interface shows "Correct answer: …" after a wrong answer when the server includes `outcome.correct_choice_key`. Provided by migration **`20261130000052_imap_trivia_answer_reveal.sql`** (approved, applied to TEST 2026-11-25), which replaces only `imap_resolve_encounter`, adding the key (trivia only) to the outcome frozen at permanent resolution. Signature, grants, locking, idempotency and isolation are unchanged.
* **Artwork:** `items[art_key]` → `categories[category]` → built-in fallback (category gradient + glyph). A missing or broken file falls back silently. **Encounter-specific artwork keys are deferred** (owner, 2026-11-25) until the content library and artwork requirements are final; category-level artwork is sufficient for now.
* **Error isolation:** if the encounter API cannot be reached and walking is not blocked, the panel stays hidden (walking is unaffected) and retries quietly. If walking is blocked, it shows the recovery state.
* **Development fixtures loaded on TEST** (2026-11-25): 6 published (3 trivia, 2 moral, 1 rare) plus 1 unpublished draft; `allow_fixture_content = true`; category settings unchanged (fingerprint identical).

### 0052 on TEST (2026-11-25)
* Pre-checks: TEST confirmed; `…0052` free (latest `…0051`); the deployed `imap_resolve_encounter` was the exact 0051 body (md5 `37cb2eae…`); 0 encounters existed.
* The migration differs from the deployed function only by the added `correct_choice_key` field (reviewed by diff).
* Applied atomically. The new body md5 `0856670b…` and all 20 `imap*` functions are fingerprint-identical to a local build. ACL `{postgres, authenticated}`, SECURITY DEFINER and `search_path=""` are unchanged. History: `20261130000052 imap_trivia_answer_reveal`. TEST repo copy is md5-identical.

### Manual TEST verification (Phase 3C, final)
1. Start the TEST build: `npm run dev:test` (Mac) or `npm run dev:test:lan` (phone). The red TEST DATABASE bar must be visible.
2. Sign in as `imap-walk-test-a@example.test`, open iMap and take steps. About 1 in 4 steps shows an encounter (26.5%). There are only 6 fixtures and each goes on cooldown once assigned (trivia 30 days, moral 7, rare 30), so after those six most triggers become quiet steps; that is expected.
3. When an encounter appears, check:
   - Take a Step reads "Encounter pending" and the map doesn't move.
   - Confirm stays disabled until a choice is picked.
   - Return to phone, open another app, then reopen iMap: the same encounter is shown, with the same map view.
   - Reload the page: it is shown again.
4. Resolve it:
   - **Trivia, wrong answer:** "Not quite", "Correct answer: …" (shown only now), and "No reward and no penalty".
   - **Trivia, right answer:** "Correct!" plus a TEST simulation amount.
   - **Moral or rare:** the hidden result appears only after confirming.
   - Every amount must read "TEST simulation … never paid". Tap Continue walking: walking resumes.
5. **Two tabs:** with an encounter open in both, resolve it in one. The other shows the same outcome with "resolved on another device".
6. **Account switch:** sign out, sign in as `imap-walk-test-b@example.test` and open iMap. B never sees A's encounter or answers.
7. **Network:** with an encounter open, set DevTools → Network → Offline, confirm a choice, then go back online. It recovers by itself with the same result.
8. **Layouts:** check phone and desktop sizes; nothing overlaps or is cut off (the panel scrolls on short screens).
9. **Afterwards (Claude can do this read-only):** every `imap_encounters` row is `simulated_never_payable`, and balances and XP are unchanged.
