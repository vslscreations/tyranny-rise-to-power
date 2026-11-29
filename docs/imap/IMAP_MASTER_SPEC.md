> **Current takeover state:** all 80 delivered files are registered and byte-verified (46 approved base images, 30 approved lighting-only overlays, four NPC production candidates). Owner approved building-mounted billboard option B; the two old plaza concepts stay inactive. Local functionality is implemented; remote TEST rollout, authenticated acceptance and capacity verification remain pending. See [takeover status](IMAP_TAKEOVER_STATUS.md) and [closed-beta release checklist](IMAP_CLOSED_BETA_RELEASE_CHECKLIST.md). This entry supersedes historical pending-art/placement/external-destination statements below.

> **Note:** The original copy of this specification was cut off partway through Section 11. The developer supplied the missing approved requirements on 2026-11-24; they are recorded in **Section 12 — Approved requirements addendum** at the end of this file and take precedence where they overlap.

# Tyranny: Rise to Power
## iMap World Expansion | Master Development Specification

## 1. Project overview

Tyranny: Rise to Power is a multiplayer, text-based political and social simulation RPG where citizens begin with nothing and gradually build wealth, relationships, careers, social status, and political influence.

The game is designed around an interactive virtual smartphone containing applications that represent different aspects of life within Tyranny.

The existing game uses HTML, CSS, JavaScript, Supabase, and GitHub Pages.

The initial beta has been completed. We are now expanding the game beyond its virtual smartphone interface by introducing an interactive physical world called **iMap**.

The long-term objective is to make Tyranny feel as close to a living MMORPG society as possible while maintaining a manageable development scope and mobile-friendly performance.

iMap should eventually become one of the primary gameplay experiences within Tyranny.

## 2. Development instructions

The developer has limited traditional programming experience and uses AI-assisted development platforms.

Development may alternate between Claude, ChatGPT Work, Codex, and other AI tools depending on usage availability.

Therefore:

- Inspect the existing codebase before implementing changes.
- Verify the correct repository and Supabase environment.
- Preserve all existing functionality and uncommitted changes.
- Reuse existing systems whenever possible.
- Avoid unnecessary dependencies and architectural rewrites.
- Do not introduce unapproved gameplay mechanics.
- Do not deploy to production without explicit authorization.
- Never expose credentials or service-role keys.
- Implement one controlled phase at a time.
- Test each phase before advancing.
- Document completed work, outstanding issues, and implementation decisions.
- Do not repeatedly inspect the entire repository when previous documentation provides sufficient context.

Routine technical decisions can be made independently. Decisions that materially change gameplay, economic balance, or approved product behavior require developer approval.

## 3. Cross-platform development continuity

Create the following project documentation files:

- `docs/imap/IMAP_MASTER_SPEC.md`
- `docs/imap/IMAP_DEVELOPMENT_CHECKLIST.md`
- `docs/imap/IMAP_HANDOFF.md`
- `docs/imap/IMAP_DECISION_LOG.md`
- `docs/imap/IMAP_TEST_RESULTS.md`

The master specification contains the approved product design.

The development checklist tracks individual implementation phases and tasks.

The handoff document must contain:

- Current implementation phase.
- Last completed task.
- Exact next task.
- Files created or modified.
- Relevant database migrations.
- Existing technical architecture.
- Known bugs and blockers.
- Tests performed and their results.
- Outstanding decisions.
- Deployment status.
- Instructions for the next AI development platform.

Update these documents after every completed development session.

A new AI platform should be able to read these files and resume development without requiring the developer to explain the entire project again.

## 4. iMap visual design

iMap is a full-screen portrait interactive city map accessible from the existing virtual smartphone.

The city should resemble a realistic urban neighborhood viewed from an elevated, nearly top-down perspective with visible building facades and three-dimensional depth.

### Visual requirements

- Realistic, straight city blocks.
- Buildings aligned naturally with streets.
- No individually rotated or randomly tilted buildings.
- Streets, intersections, sidewalks and crosswalks.
- Ordinary residential and commercial buildings mixed with important landmarks.
- Trees, streetlights, parked vehicles and decorative urban details.
- Dense enough to feel like a real city.
- Reserved areas for future expansion.
- Detailed graphics without sacrificing mobile performance.
- Pinch-to-zoom and map panning.
- Desktop zoom and pan support for testing.

The supplied concept artwork is a visual reference, not a finished production asset.

Do not use a flattened screenshot containing fake statistics, incorrect square counts, permanent building labels, or fictional presidential information as the final interactive map.

Create appropriate production assets using available tools. A hybrid approach using raster artwork, SVG, HTML/CSS, and JavaScript is acceptable.

If image-generation capabilities are unavailable, use modular procedural or vector artwork as an initial foundation rather than blocking development.

The final city should prioritize visual quality while maintaining independently controllable interactive elements.

### Required visual layers

1. Base terrain, roads and sidewalks.
2. Building artwork and environmental scenery.
3. Walking path and interactive squares.
4. Building interaction hotspots.
5. Citizen avatars.
6. Dynamic billboard screens.
7. Day/night lighting.
8. HUD and interaction overlays.

All interactive layers must remain synchronized when zooming and panning.

## 5. City locations

The initial neighborhood must contain the following locations.

| Location | Purpose |
|---|---|
| Fakebook | Existing social media application |
| Lucky 7 | Existing casino application |
| Town Hall | Voting Booth, political activity and public chat |
| Store | Existing shopping and asset purchases |
| Local News | Existing news application |
| MoneyTree | Existing earnings and discussion application |
| Nightclub | Social gathering and public chat |
| Community Park | Public gathering and social interaction |
| Stock Exchange | Future stock market, locked initially |
| Apartment Building | Residential location, future functionality |
| Presidential Billboard | Dynamic display of the current president |
| Community Advertising Billboard | Administrator-controlled advertisements |

The Apartment Building replaces the previously proposed Parking Garage.

Include additional ordinary buildings that do not initially have gameplay functionality.

Do not introduce functional police stations, hospitals, courthouses, prisons, or player-owned businesses without approval. Decorative structures and reserved expansion space are acceptable.

### Building interaction

Citizens can directly select any functional building without physically walking to its location.

Selecting a building should eventually display:

- Building name.
- Current occupants.
- Available interactions.
- Associated application.
- Public chat, where applicable.

Citizens can still access their existing applications directly from the virtual smartphone.

Entering a building does not change the citizen's saved walking position.

**Building navigation (Phase 2E, implemented):** an app opened from an iMap building shows a **Return to iMap** button above the phone's floating Home button. Returning reopens iMap with the same camera (pan and zoom) and the server-confirmed walking position. It takes no step and triggers nothing. Home still goes to the phone and ends the building visit. Apps opened from the phone never show the button. Sign-out or another account also ends the visit. Applies to every functional building: Fakebook, Town Hall (Voting), Lucky 7, Local News, Store, MoneyTree.

The Stock Exchange must display a Coming Soon screen until the stock market is implemented.

Apartment Building functionality is not yet finalized.

## 6. iMap interface

The map should occupy the full available portrait screen.

The interface should include:

- Citizen profile.
- Citizen level and XP.
- Current available balance.
- Online citizen count.
- In-game time.
- Current crime rate.
- Completed daily laps.
- Remaining daily steps.
- Take a Step button.
- People in the Neighborhood option.
- Zoom controls where appropriate.
- Return to Phone button.

Do not introduce a permanent bottom navigation bar containing Home, Apps, Messages, Inventory, Settings, or other smartphone tabs.

The primary navigation is between the virtual smartphone and iMap.

Keep the HUD compact enough to maximize the visible city.

All displayed player statistics must use real game data once integrated. Do not display fabricated online players, balances, XP, crime rates, or presidential information as if they were live data.

## 7. Walking mechanics

Walking is a primary gameplay activity that combines exploration, employment, financial opportunities, social experiences, and random encounters.

### Approved rules

- Exactly 40 walking squares.
- One continuous closed walking path.
- All squares appear visually identical.
- Squares do not reveal encounter categories in advance.
- Citizens move one square per action.
- No dice rolls.
- No selectable movement distance.
- No stamina or energy system.
- No artificial gameplay cooldown between steps.
- Citizens may take another step immediately after resolving the previous step.
- Maximum of two complete laps per real-world day.
- Maximum of 80 steps per real-world day.
- Daily allowance resets at midnight UTC.
- Unused steps expire.
- Walking position resets to the starting square at the daily reset.
- Citizens can walk during career shifts.
- Citizens can leave iMap and return to their saved position during the same day.
- Citizens receive money and XP for completing each lap.
- Exact lap rewards have not been approved.

### Implementation status (Phase 2C, 2026-11-25)
- Signed-in citizens walk on the server engine (`…0047`): position, steps and laps persist across refresh, closing iMap, entering buildings and other devices. The avatar moves only after the server confirms a step.
- When all 80 steps are used, Take a Step shows "Daily walk complete" with a countdown to midnight UTC. The day resets on its own.
- An unresolved walk block (future encounters) or paused walking stops movement. If walking can't be reached, iMap says so; it never falls back to preview.
- Signed-out visitors get a local preview that is never saved and never calls the server.
- After an account switch, the avatar stays hidden until the new citizen's own position has loaded.

A citizen's generic avatar should visibly move to the next square when taking a step.

Movement must be validated server-side when the gameplay backend is introduced.

Prevent rapid clicking, duplicate requests, multiple browser tabs, refreshing, or network retries from granting unauthorized movement or duplicate rewards.

## 8. Random encounter system

Approximately 50% of walking steps should trigger an encounter.

The remaining steps are uneventful.

Encounter selection should occur when the citizen takes a step, not be permanently revealed by the appearance of a square.

### Mandatory encounters

ALL triggered encounters must be resolved.

No encounter may be skipped.

This overrides any earlier design proposals that allowed skipping ordinary encounters.

- Trivia requires an answer.
- Moral decisions require a choice.
- MoneyTree assignments require a qualifying submission.
- Crime encounters require resolution.
- Financial encounters require a decision or acknowledgment.
- Social encounters require a response, which may include declining the interaction.

The Take a Step button must remain unavailable until the current encounter is resolved.

Closing the app, refreshing the page, signing out, changing devices, or waiting until the daily reset must not remove an unresolved encounter.

Persist the encounter and its original choices so citizens cannot repeatedly refresh to obtain a more favorable outcome.

### Encounter categories

- MoneyTree employment opportunities.
- Entertainment trivia.
- Moral decisions.
- Financial opportunities.
- Financial misfortune.
- Crime.
- Social encounters.
- Political encounters.
- Rare encounters.

Avoid making the experience feel like an academic examination.

Prioritize entertainment trivia, pop culture, moral dilemmas, financial choices, and situations that reflect the political and social themes of Tyranny.

### Example encounters

**Lost Wallet**

A citizen discovers a wallet containing money.

Possible decisions:

- Keep the money.
- Return the wallet.
- Turn it over to the authorities.

Each decision may have different financial and XP consequences.

**The Bribe**

A wealthy individual offers payment in exchange for overlooking questionable behavior.

Possible decisions:

- Accept the payment.
- Refuse the offer.
- Expose the attempted bribe.

**Street Trivia**

A street entertainer offers a financial reward for answering a pop culture or general trivia question correctly.

**The Struggling Citizen**

Someone asks for financial assistance. The player must decide whether to help.

**The Pickpocket**

The citizen becomes the victim of a fictional theft and loses a limited percentage of their available funds.

**The Community Interview**

A local organization requires the citizen to answer a MoneyTree discussion question before continuing their walk.

**The Anonymous Tip**

A stranger offers information about potential political corruption.

**The Overpayment**

A cashier accidentally gives the citizen too much change.

These examples establish the intended style. Exact outcomes and rewards are not approved.

### Encounter architecture

Build a reusable, data-driven encounter engine.

Each encounter should support:

- Unique identifier.
- Title.
- Description.
- Category.
- Selection weight.
- Available choices.
- Correct answer where applicable.
- Outcome descriptions.
- Financial rewards or losses.
- XP rewards.
- Individual cooldown.
- Time-of-day restrictions.
- Enabled or disabled status.
- Future eligibility requirements.

Do not hardcode the entire encounter library into the main application JavaScript.

The system should eventually allow administrators to create and modify encounters without changing source code.

Rare collectibles are deferred to a future update.

## 9. Encounter probability and distribution (APPROVED 2026-11-25)

Every successfully accepted walking step has a **50%** chance of triggering an encounter. Given a trigger:

| Category | Weight |
|---|---:|
| MoneyTree | 15% |
| Trivia and pop culture | 25% |
| Moral dilemmas | 25% |
| Financial opportunities | 15% |
| Crime | 10% |
| Social interactions | 7% |
| Rare encounters | 3% |

These are probabilities, not daily quotas. (The earlier proposal of 25/25/20/10/10/7/3 is superseded.)

**Mandatory rules (approved):** a triggered encounter must be resolved before the next step. Citizens may use their phone and other apps meanwhile. Unresolved encounters persist across refreshes, sign-outs, sessions, devices and daily resets. No skipping, abandoning, rerolling or replacing. Selection happens in the same database transaction as the step, reusing the walk-block mechanism. All existing walking rules (idempotency, versions, realtime, daily limits) stay.

**Category rules (approved):**
- **MoneyTree:** existing eligible questions and exclusive iMap questions, through the existing contribution validation, moderation and payment pipeline. Walking unlocks only after a qualifying contribution is accepted. Integration is Phase 4.
- **Trivia:** one attempt; a wrong answer resolves with no reward or penalty; a correct one may earn future money/XP. Questions become eligible again after 30 days. Answers never reach the browser before submission.
- **Moral dilemmas:** multiple choices with different consequences, hidden until committed. Unethical choices may pay more. No morality/reputation system.
- **Financial:** guaranteed opportunities and optional risky investments. Spending requires explicit acceptance; declining resolves the encounter. Outcomes are decided server-side. No real transactions in Phase 3.
- **Crime:** successful crimes, attempts and chances to avoid loss. Loss is at most 10% of available balance, never an unauthorized negative balance. Time-of-day and neighborhood modifiers come later. Deductions are Phase 5.
- **Social:** real citizens only (profile, greet, follow, message, decline). Disabled until multiplayer presence exists. No fake citizens.
- **Rare:** uncommon scenarios with unique outcomes. No collectibles, inventory or other unapproved mechanics.

**Final decisions D1–D13 (approved 2026-11-25):**
- Quiet step when a category can't serve, with no redistribution.
- Cooldowns from assignment: trivia 30 days, moral 7, financial 7, crime 3, rare 30; MoneyTree by its own rules; social one day per target. No category-wide cooldowns.
- Phase 3 outcomes are simulated and never payable.
- MoneyTree unlocks walking once a contribution passes automatic validation, with audited server-only question replacement if a question is unavailable (Phase 4).
- Financial stays off until settlement exists; crime until Phase 5; social until Phase 7.
- Time of day comes from the server game clock.
- Owner-only audited cancellation.
- 400-day retention.
- A 500-encounter library, AI-drafted and owner-approved.
- Trivia has no time limit and one attempt.
- Every accepted step can trigger, including step 80.

During Phase 3 only trivia, moral and rare were enabled: an effective **26.5%** encounter rate per accepted step. For the controlled Phase 4 TEST playtest (project `lbudrtbplhztjsazbito` only), MoneyTree is now enabled after the disposable question pool and independent-request safeguards passed; its approved 15% weight remains unchanged. The production project was not accessed or changed. The authenticated full-app browser playtest is still pending.

The database lock on rate, weights, cooldowns and enabled categories is a **temporary Phase 3 security measure**. Phase 10 admin tools will let the owner adjust them securely without a migration each time.

**Encounter interface (Phase 3C, implemented):**
- An accepted step that triggers an encounter shows a panel over the map: category, title, scenario, optional artwork, the server's choices, a selection indicator, Confirm and Return to phone.
- There is no skip or dismiss. Walking stays blocked until the encounter is resolved. Citizens can leave for their phone; the same encounter returns after refresh, reopening iMap, sign-in or on another device.
- After resolution: the server's verdict and result. Simulated amounts are labelled as TEST simulations that are never paid. Then Continue walking or Return to phone.
- After a wrong trivia answer, the correct answer appears only once the encounter is permanently resolved (migration 0052, TEST).
- Encounter artwork: category-level images with a built-in fallback. Encounter-specific artwork is deferred until the content library and art requirements are final.

Architecture and as-built notes: `docs/imap/IMAP_PHASE3A_ENCOUNTER_ARCHITECTURE.md`.

**Encounter content (Phase 3D):** the initial playable library is 500 (trivia 340, moral 115, rare 45), AI-drafted and owner-approved per encounter. MoneyTree 60, financial 60, crime 40 and social 20 follow in their own phases, for an eventual 680. Reward tiers are Common, Moderate, High and Exceptional; amounts come in Phase 5. Trivia difficulty is 30/40/30, and 25 new trivia questions are added each month after launch. All real content, answer keys, hidden outcomes, approvals and import SQL live in the private `tyranny-encounter-content` repository, never in this public repository. Plan and approved decisions P1–P10: `docs/imap/IMAP_PHASE3D_CONTENT_PLAN.md`.

## 10. MoneyTree integration

Walking must also function as a legitimate way to work and earn money.

Some encounters require citizens to complete MoneyTree assignments before continuing their walk.

Questions should come from a combination of:

- Existing eligible MoneyTree discussions.
- Exclusive iMap questions integrated into MoneyTree.

A qualifying answer should automatically become a legitimate MoneyTree contribution.

Reuse the existing MoneyTree validation, submission, moderation, reward, and account-balance systems.

Existing requirements must not be bypassed, including applicable:

- Minimum word counts.
- Originality requirements.
- Submission cooldowns.
- Consecutive contribution restrictions.
- Moderation requirements.
- Duplicate reward prevention.
- Economy-dependent payment rules.

Inspect the actual existing MoneyTree implementation before integrating.

Do not create a separate payment mechanism that allows citizens to receive duplicate rewards for the same contribution.

Mandatory MoneyTree encounters must always provide an eligible way to complete the assignment.

If no eligible question exists, or the existing MoneyTree system temporarily prevents submission, provide a safe recovery or retry mechanism without granting unearned rewards.

The exact recovery behavior should be reviewed before implementation.

## 11. Crime system

The city has a fluctuating crime rate.

The crime rate affects the likelihood of crime-related walking encounters.

Crime becomes more likely during nighttime.

Administrators must eventually be able to adjust:

- Baseline crime rate.
- Nighttime crime multiplier.
- Crime encounter probabilities.
- Individual crime encounters.
- Financial consequences.

### Approved financial restriction

A single crime encounter cannot deduct more than 10% of the citizen's available balance.

Citizens cannot skip crime encounters.

Crime must never create unauthorized negative

_[The original text ended here. Section 11 continues in the addendum below.]_

## 12. Approved requirements addendum (supplied by developer, 2026-11-24)

These requirements come from the part of the master specification that was missing from the first copy. They are approved.

### World clock and lighting
- One complete in-game day lasts **four real-world hours**.
- The world clock must eventually be **synchronized across all citizens**.
- Daylight hours of **6 AM to 6 PM** are the proposed defaults.
- Crime becomes more likely at night.
- iMap uses this accelerated game clock, **not** the device clock.

### Walking
- The daily walking allowance resets **independently at midnight UTC** (not on the game clock).
- Citizens can walk during career shifts.
- Completing a lap awards money and XP, but the amounts are **not finalized**. Do not implement lap rewards until amounts are approved.
- Preview walking (not saved, no rewards) is kept for visual testing until Phase 2.

### Encounters
- 50% of accepted steps trigger encounters (approved 2026-11-25; distribution in §9).
- All encounters are mandatory and cannot be skipped.
- Unresolved encounters persist across refreshes, app closures and daily resets.
- All encounter squares must remain mysterious.
- Individual encounters have configurable cooldowns.
- MoneyTree encounters require qualifying submissions using existing or exclusive iMap questions.

### Crime
- A crime encounter cannot deduct more than 10% of available balance.
- Crime cannot create unauthorized negative balances.

### Citizens on the map
- Only genuinely active citizens appear on the map.
- Offline avatars disappear.
- All map avatars use the same generic design.
- Building occupancy reflects actual active citizens.
- Building chat history persists.

### Billboards and locked features
- The Presidential Billboard displays actual presidential information.
- The Community Advertising Billboard is independently controlled by administrators.
- Billboard advertisements may target an available internal catalog destination or an owner-approved external HTTPS destination. External support must use stable allowlisted destination keys; arbitrary advertiser-supplied URLs are not permitted. Internal destinations are implemented; external allowlist management remains pending.
- Current billboard blocks remain at `(620,849)` and `(620,1347)`, each `160 × 193` world units. Relocation is not approved: changing these slots affects city layout, labels, hotspots and live-screen placement. Preserve current geometry until separately approved.
- Driving remains locked.
- Stock Exchange remains locked.
- Multiplayer minigame challenges and rare collectibles are deferred.

### Administration
- Future moderation controls must support: encounter creation, probabilities, rewards, crime rates, walking settings, chat moderation and advertisements.
- **D19 owner game-rule controls:** versioned proposal/apply for encounter frequency, category weights/availability/cooldowns, night crime share, cash and XP rewards, moral losses, investment eligibility/stakes/outcomes, Petty Crime loss limits/outcomes, and daily walking allowance. Every proposal/apply is owner-only, reasoned, idempotent and audited. Open encounters retain their settlement snapshots; walking-limit changes take effect the next UTC day and remain capped at four 40-square laps.
- **D22 citizen inspection:** owner-only, read-only inspection by public citizen ID for a selected 1–90 UTC-day range. The audit records scope and reason, not the inspected activity details. No citizen state may be changed through this view.

### Development rules confirmed in the Phase 1 review
- Preserve the existing map architecture, walking geometry, interaction hotspots, navigation, zoom and pan.
- Do not implement new backend gameplay during visual refinement.
- Do not flatten interactive elements into a background image; squares, hotspots, avatars and billboard screens stay independently controllable.
- Do not deploy or begin Phase 2 without approval.

### Rewards (Phase 5, approved 2026-11-25)
- Encounter tiers: Common $3 + 1 XP, Moderate $6 + 2 XP, High $15 + 3 XP, Exceptional $50 + 5 XP. Lap completion $20 + 5 XP (max 2/day). No daily cash cap; the 80-step limit applies.
- Incorrect trivia: no reward, no penalty. MoneyTree: canonical moderated $10 + 5 XP only.
- Moral outcomes may gain, lose or be neutral (loss rules pending). Investments: 10% of balance capped at $100, 95% expected gross return, explicit consent (distribution pending). Crime losses ≤10% of available balance, never negative (distribution pending).
- Simulated encounters are never payable. All rewards are server-authoritative, atomic and idempotent, with an audited emergency stop; payouts start disabled. Details: `IMAP_PHASE5A_REWARD_ARCHITECTURE.md`, `IMAP_PHASE5B_REWARD_IMPLEMENTATION.md`.
- Phase 5B MoneyTree compatibility is local-only in forward migration `20261201000002`: only immutable `payable_v1` encounters submitted while payouts are enabled can enter canonical moderated MoneyTree payment. Emergency-stopped pending contributions remain permanently unpaid; MoneyTree never receives a separate iMap reward. The three Phase 5B/reconciliation migrations have not been applied remotely, and payouts remain off.

### Losses, investments and Petty Crime (Phase 5C, final approval 2026-11-26; P5.14–P5.22)
- **P5.14 Moral losses:** Common $3, Moderate $6, High $15, Exceptional $50; never more than floor(10% of available balance) and never negative. Only newly versioned content may carry losses; original versions stay immutable. 22 of 115 moral encounters (19%) have an approved version 2 with loss choices.
- **P5.15 Investment outcomes:** 10% ×2 · 30% ×1.5 · 20% ×1 · 20% ×0.5 · 20% ×0 (95% expected return). Profit XP by net profit after rounding: $1–5 → 1, $6–15 → 2, $16–49 → 3, $50+ → 5; break-even, negative and declined → 0.
- **P5.16 Stake and eligibility:** minimum available balance $10; stake = floor(10%), $1–$100, never more than 10%. Explicit consent; the quoted stake is revalidated at settlement and never exceeded. Below $10 the offer resolves with no payment or loss.
- **P5.17 Petty Crime:** 40% avoided (+1 XP) · 30% lose 2% · 20% lose 5% · 10% lose 10%; floor to whole dollars; max $100 and 10% of balance; never negative. A loss that rounds to $0 gives no XP. Major Crime is future-only.
- **P5.18 Rounding:** whole-dollar economy. Losses and stakes round down. Investment returns use unbiased randomized rounding drawn once at settlement and stored; retries never re-draw; the client has no influence.
- **P5.19 XP:** negative outcomes give 0 XP; XP is never deducted.
- **P5.20 MoneyTree:** canonical $10 + 5 XP after approval (Copilot).
- **P5.21 Emergency stop:** blocks and permanently forfeits gains and losses (encounters, laps, investments, moral penalties, crime, related XP and level-up cash, payable iMap MoneyTree). Ordinary MoneyTree unaffected.
- **P5.22 Activation:** owner only, separately for TEST and production. Payouts off by default.
- **Content:** 60 financial and 40 Petty Crime encounters approved (Claude under owner delegation). Content supplies only a tier or an effect; amounts, odds, caps and XP are server-locked.
- **Categories:** financial and crime stay disabled until the owner enables them after TEST verification.
