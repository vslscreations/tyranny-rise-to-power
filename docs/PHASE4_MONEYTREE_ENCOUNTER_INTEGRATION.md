# Phase 4 — MoneyTree Encounter Integration Architecture

Status: design only, read-only review

This document is intentionally separate from the iMap spec files and does not edit existing gameplay or shared iMap documentation. It records the integration design for enabling the MoneyTree category inside the iMap encounter engine while preserving the server-authoritative rules already enforced by the MoneyTree and balance systems.

## 0. Project boundaries and preservation

This design remains read-only with respect to:
- existing gameplay code,
- live production or TEST databases,
- shared iMap documentation,
- private encounter content repositories,
- the GitHub Pages security patch and any existing uncommitted work.

The GitHub Pages security patch remains isolated for later integration and requires a committed iMap baseline before it can be treated as a reusable deployment artifact. The present repo state is not a clean baseline because the current iMap implementation exists in uncommitted working files rather than in a committed tree. That dependency is operational, not a gameplay rule.

## 1. Goal

Enable the `moneytree` category in the iMap encounter engine without weakening the existing MoneyTree moderation, cooldown, reward and validation gates.

The design must:
- preserve the current MoneyTree data model and moderation flow,
- prevent client-side bypasses and duplicate rewards,
- keep all gameplay state authoritative on the server,
- reuse the existing encounter pipeline for assignment, open-state blocking, consent, and replay safety,
- keep Phase 4 isolated from current gameplay mechanics until approved.

## 2. Existing contracts to reuse

The integration should lean on the existing rules already proven in the repo:

- `public.submit_moneytree_contribution(...)` enforces auth, duplicate request protection, discussion validity, contribution type constraints, parent constraints, content length, duplicate suppression, profession gates, eligibility, and submission idempotency.
- `public.moderate_moneytree_contribution(...)` authorizes only moderators, validates only pending items, and records rewards in `public.moneytree_reward_ledger` before adjusting `public.citizen_private.balance`.
- `public.moneytree_reward_ledger` is the canonical reward ledger and blocks duplicate crediting for the same contribution.
- `public.moneytree_contributions` carries `moderation_state`, `citizen_id`, `discussion_id`, `parent_contribution_id`, `submission_request_id`, and reward-related metadata.
- `public.moneytree_discussions` is the catalog of active discussion pools, with `discussion_type`, `profession_gate`, `is_active`, and `question_category`.
- `public.imap_encounters` already enforces one open encounter per citizen, walk-blocking while open, replay safety, and server-side assignment history.
- `public.imap_encounter_categories` already treats `moneytree` as a known category with a reserved weight of 1500 basis points and a `disabled_reason` note.

This means Phase 4 should not invent a second reward system. It should glue the encounter system to the MoneyTree systems already in production and TEST.

## 3. Core design principles

### 3.1 Server-authoritative only

No browser code should decide:
- whether a citizen is eligible,
- which MoneyTree discussion is valid,
- whether a challenge or reply is eligible,
- whether a reward should be paid,
- whether a reroll or bypass attempt is allowed.

All of those decisions remain in Postgres RPCs or database triggers.

### 3.2 Reuse existing MoneyTree semantics

A MoneyTree encounter should not be a new special-case content structure. Instead, it should be a server-generated encounter that wraps an already-valid MoneyTree discussion or contribution context.

This keeps:
- moderation rules,
- discussion gating,
- challenge rules,
- duplicate suppression,
- reward ledger checks,
- balance updates,
- cooldowns,
- admin moderation,
intact and unchanged.

### 3.3 One open encounter, one authoritative resolution

The existing `imap_walk_blocks` + `imap_encounters` model remains the arbiter. When a citizen has an open encounter, walking is blocked until the encounter resolves or is cancelled. The MoneyTree encounter must respect that contract exactly.

## 4. Proposed Phase 4 data shape

### 4.1 Category gate

The category row in `public.imap_encounter_categories` should be flipped to enabled only after a deliberate migration and functional verification.

The Phase 3 schema already reserves the `moneytree` category and indicates it is disabled until Phase 4:
- `weight_bp = 1500`
- `sort_order = 1`
- `enabled = false`
- `disabled_reason = 'MoneyTree integration is Phase 4.'`

The enabling migration should be a minimal, explicit change and should not rewrite earlier encounter rules.

### 4.2 MoneyTree encounter definition model

The existing `imap_encounter_definitions` table can remain the canonical source of encounter variants, but for Phase 4 the preferred approach is to treat MoneyTree content as a server-selected context instead of a user-facing standalone encounter object.

Recommended structure:
- `imap_encounter_definitions` for category `moneytree` may remain at `content_status='approved'` and `enabled=true` only for the server-managed MoneyTree presenter.
- `imap_encounter_versions` for `moneytree` should carry a sealed public prompt template, but not direct reward data or raw contribution text.
- `imap_encounter_choices` for `moneytree` should be limited to the UI actions the player can choose, such as `review`, `reply`, `challenge`, `skip`, and `dismiss`.
- `imap_encounters` stores the assigned `presentation` payload plus `choice_key` and the outcome after resolution.

The important rule is that the actual target discussion or contribution remains referenced by server IDs and never by a browser-supplied payload.

### 4.3 Canonical server payload

When a MoneyTree encounter is assigned, the server should produce a redacted presentation JSON such as:

```json
{
  "kind": "moneytree",
  "title": "MoneyTree opportunity",
  "summary": "A fresh citizen contribution needs review.",
  "discussion_id": "uuid",
  "discussion_title": "Local question",
  "contribution_id": "uuid",
  "contribution_type": "challenge",
  "source_citizen_name": "A. Citizen",
  "campaign_label": "citizen discussion",
  "actions": ["review", "challenge", "skip"]
}
```

Important: the payload should not include:
- raw contribution text,
- moderator-only flags,
- hidden rewards,
- duplicate-detection metadata,
- raw balance formulas,
- direct DB row IDs except the server-side references needed for resolution.

## 5. Assignment algorithm

### 5.1 Triggering

Assignment remains inside the existing `imap_after_step(...)` hook. The step transaction already decides whether a walk step produces an encounter or a quiet step.

The `moneytree` branch should be selected only when:
- the category roll lands on `moneytree`,
- `imap_encounter_settings.encounters_enabled = true`,
- the citizen has no currently open encounter,
- the citizen is eligible for MoneyTree participation under the current rules,
- the server finds a valid MoneyTree discussion or contribution candidate,
- and no active cooldown / duplicate / replay / silent shield is present.

### 5.2 Candidate selection

Selection should be server-side and DB-driven. A dedicated RPC can be used, for example:
- `imap_select_moneytree_encounter_for_citizen(p_citizen_id uuid)`

This function would:
1. verify the citizen exists and is active,
2. ensure no open `imap_encounters` row exists,
3. query active MoneyTree discussions that are eligible for this citizen,
4. query outstanding moderation-approved or pending contributions that are not rejected,
5. exclude items under cooldown,
6. exclude duplicate challenge chains or already-resolved items,
7. select a deterministic candidate using the same server logic used elsewhere,
8. insert the `imap_encounters` row and block walking,
9. return the public presentation payload.

This is preferable to pulling from client state because it keeps the selection policy and cooldown logic in one place.

### 5.3 Relation to moderation state

The encounter does not bypass moderation. It should only use content that is already valid under MoneyTree rules:
- active discussion,
- proper contribution type,
- not rejected,
- not hidden by a parent branch,
- not duplicated by previous content,
- not subject to a local citizen challenge ban or cooldown.

The returned encounter must not reveal a contribution that is still pending or hidden.

## 6. Resolution and reward handling

### 6.0 D4A and D4B: explicit approval rules

These are the owner-approved Phase 4 rules that the implementation must honor exactly:

- D4A: MoneyTree unlocks walking when a contribution passes the required automatic validation. The walking block unlocks immediately after the server accepts the contribution. If automatic validation fails, the encounter remains unresolved and walking stays blocked.
- D4A: payment remains governed by the existing moderation and reward pipeline. A later moderator rejection must not retroactively block walking or award payment.
- D4B: a server-authorized replacement of an assigned MoneyTree question is permitted only when the server has established that the assigned question is genuinely unavailable.
- D4B: replacement must preserve the existing encounter obligation, keep the replacement auditable, and never be player-controlled.
- D4B: if no eligible replacement exists, the existing authorized owner-cancellation path must be used instead of a player reroll.

The direct implication is that a MoneyTree encounter is not a separate reward event. It is a server-side gate to a valid MoneyTree submission; the result of moderation determines payment eligibility, while the encounter state and walking lock are governed by validation and server-side audit rules, not by client behavior.

### 6.1 Player actions

The front-end can offer a small set of player actions:
- `review`
- `reply`
- `challenge`
- `dismiss`

Only the server decides which action is valid for the current encounter state. The browser should never authoritatively construct a reward event.

### 6.2 `review` path

A `review` action should open the existing MoneyTree discussion surface that the citizen already uses. It should not award direct reward or mutate any encounter state. It should simply mark the encounter as `resolved` with a neutral result and return to the world map.

This keeps the encounter as a discovery hook rather than a second reward channel.

### 6.3 `challenge` path

A challenge must flow through `public.submit_moneytree_contribution(...)` with the same validation path used elsewhere.

The server should verify:
- the citizen is authenticated,
- the target contribution is eligible,
- the parent relationship is valid,
- the citizen is not challenging themselves,
- the contribution is not within a rejected branch,
- `submission_request_id` is unique,
- challenge length and content rules are upheld,
- and the challenge is inserted with `moderation_state = 'pending'` as the normal MoneyTree flow.

No direct contest reward is granted from the encounter outcome itself.

### 6.4 Automatic validation and moderation split

The approved split is intentional and must be preserved in the implementation:

- successful automatic validation unlocks walking immediately
- moderation still determines final payment eligibility
- automatic validation failure leaves the encounter in the unresolved state and keeps the walking lock in place
- a later moderator rejection does not retroactively block walking or award a reward
- a rejected contribution is not treated as a successful completion for the encounter
- the same encounter may continue to exist as a valid challenge or review assignment until the underlying MoneyTree state is resolved by the normal moderation flow

This prevents the false pattern where a rejected or invalid contribution becomes a hidden reward trigger or later changes the walking state.

### 6.5 Payment rules

The encounter must never pay MoneyTree rewards or XP directly from the iMap encounter resolution. This is crucial because existing MoneyTree rewards are governed by moderation and ledger rules.

All real payouts remain in the normal MoneyTree moderation path:
- contribution moderation,
- reward ledger insertion,
- `citizen_private.balance` update,
- owner or activity feed notifications.

The iMap encounter should only gate attention to MoneyTree content, not create a parallel payout stream.

## 7. Anti-abuse controls

### 7.1 No client-side validation bypass

The browser can only submit a choice key. Any server-side validation will parse the open encounter ID, confirm the citizen owns it, confirm it is still open, and then apply the action logic.

The server should reject:
- stale `choice_key`s,
- unknown action types,
- attempts to resolve an encounter after the open window has closed,
- multiple resolution attempts with the same `resolve_request_id`,
- attempts to replay a resolved encounter,
- any money or XP payload generated on the client.

### 7.2 Duplicate reward prevention

The reward must remain uniquely keyed to the underlying MoneyTree contribution or discussion. No encounter-side reward table should be created unless it is strictly a pointer to the canonical MoneyTree ledger.

The invariant should be:

`if reward already recorded in moneytree_reward_ledger for contribution_key, do not credit again`

### 7.3 Reroll prevention

The `imap_walk_blocks` + `imap_encounters` design already blocks rerolls while open. The MoneyTree integration must not add any path that allows:
- replacing the encounter on refresh,
- keeping the same step and reusing another candidate,
- changing the choice after a resolve request,
- reassigning a rejected or inactive candidate.

### 7.4 Concurrency and interrupted requests

The assignment and resolve RPCs should be transactional and idempotent:
- wrap assignment in the same step transaction as the walk update,
- use `FOR UPDATE` on the citizen row and any open encounter row,
- use unique request IDs for each resolve submission,
- ensure `resolve_request_id` is unique per `citizen_id` and `encounter_id`.

## 8. Migration sequence

A safe migration sequence for Phase 4 would be:

1. Add the MoneyTree-enabled category flag in the encounter settings migration.
2. Keep the `moneytree` category disabled in `imap_encounter_categories` until the full validation and TEST gate is passed.
3. Add a dedicated MoneyTree encounter selection RPC that only selects active, eligible contributions or questions.
4. Add a server-only MoneyTree encounter resolution RPC that validates the current encounter ownership and the submission path.
5. Add or update indexes for candidate selection and cooldown checks.
6. Add automated SQL tests proving:
   - citizens cannot bypass assignment rules,
   - duplicate requests are rejected,
   - rewards are only credited by MoneyTree Ledger logic,
   - open encounters block walking,
   - rejected content never becomes an encounter candidate,
   - the category remains disabled until the explicit migration is applied,
   - successful validation unlocks walking immediately,
   - automatic validation failures do not unlock or pay,
   - later moderator rejection does not retroactively pay or re-block.

No production data or live DB should be mutated during this design step.

### 8.1 TEST dependencies and migration readiness

The TEST project still lacks the MoneyTree and validation dependencies needed for Phase 4 to be realistically exercised without drift from live production.

The minimum forward-only sequence should be:
1. verify the current MoneyTree question list and ordering are present in TEST,
2. verify the relevant MoneyTree contribution validation functions are present,
3. verify the submission and moderation RPCs used by the encounter path are installed,
4. verify the reward ledger and payment guard paths are available, and
5. only then enable a TEST-only `moneytree` encounter category in a dedicated migration, not by blindly copying production history.

This must stay forward-only. It must not synchronize production migrations into TEST by version repair or broad migration import. The goal is to preserve the valid logic already approved, not to create a second incompatible copy of the MoneyTree system.

## 9. Testing plan

### 9.0 Required implementation tests

The implementation must cover the following mandatory scenarios before the category is enabled:
- valid MoneyTree contribution unlocks walking immediately
- invalid MoneyTree contribution leaves the encounter unresolved and walking blocked
- later moderator rejection does not retroactively unlock or pay
- automatic moderation approval still routes through the existing reward ledger
- duplicate MoneyTree contribution attempts are rejected
- duplicate rewards are rejected even if the encounter is replayed
- unavailable question replacement is audited and never client-controlled
- a request with no eligible replacement uses the owner cancellation path
- cross-citizen attempts cannot resolve or replace another citizen's encounter
- interrupted requests and retries preserve idempotency
- concurrent sessions do not reassign or reroll the same encounter
- simulated TEST outcomes cannot generate real MoneyTree payout side effects

### 9.1 SQL tests

Use the same pattern as the current MoneyTree and iMap tests:
- candidate generation is blocked when no active discussion exists,
- a citizen cannot select a challenge for their own contribution,
- a rejected branch cannot become a valid encounter,
- a duplicate `submission_request_id` returns the same result and no new reward,
- an encounter stays open until resolved, even across page refresh,
- an unresolved encounter prevents movement,
- a citizen cannot resolve another citizen's encounter,
- the reward ledger remains the single source of truth.

### 9.2 Browser tests

The front-end should verify only that:
- the MoneyTree encounter is displayed as a small offer card,
- an accepted review or challenge action triggers a valid server request,
- the app returns to the map on resolution,
- no award amount is visible before server resolution,
- retries use the existing request-id idempotency path.

The browser should never assert actual reward values from a client-side calculation.

### 9.3 Negative tests

The following should fail fast in server tests:
- client-supplied reward payloads,
- attempt to resolve a closed encounter,
- challenge against a rejected parent branch,
- duplicate challenge with the same submission request,
- action selection outside the valid set,
- injecting a different discussion_id than the one embedded in the open encounter,
- direct salary or balance mutation via the encounter RPC.

## 10. Acceptance criteria

Phase 4 is ready only when all of the following are true:

- the `moneytree` category is explicitly enabled in the migration and has test coverage,
- the category stays disabled until the migration is approved,
- only active, non-rejected, valid MoneyTree candidates are selected,
- no direct client-side reward calculation is allowed,
- duplicate challenge and reward requests are rejected,
- the open encounter blocks walking until the server resolves it,
- successful automatic validation unlocks walking immediately,
- automatic validation failures leave the encounter unresolved and the walking lock in place,
- a later moderator rejection does not retroactively block walking or pay a reward,
- server-authorized unavailable-question replacements are audited and never player-controlled,
- existing MoneyTree moderation and reward ledger remain the only payment path,
- the design is isolated from any existing iMap or production gameplay logic changes.

## 11. Summary

The cleanest Phase 4 design is not a separate MoneyTree mini-system. It is an encounter wrapper around the existing MoneyTree discussion and moderation pipeline. The iMap system becomes the discovery layer; MoneyTree remains the authoritative content, validation, sanctioning and rewards system.

D4A and D4B are the decisive rules: successful automatic validation unlocks walking immediately, later moderator outcomes decide payment eligibility, and unavailable questions can be replaced only by server-authorized audit-safe recovery. That preserves the game’s current server-authoritative rules, keeps the MoneyTree category consistent with the mission of iMap encounters, and avoids creating a second, bypassable reward economy.
