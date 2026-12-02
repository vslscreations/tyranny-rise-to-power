# iMap Phase 2A — Walking Engine Architecture (proposal)

_Status: **APPROVED (2026-11-24) and implemented in Phase 2B** as `supabase/migrations/20261130000047_imap_walking_engine.sql`. **Not applied to any Supabase project yet.**_
_Prepared 2026-11-24 by Claude after reviewing the iMap code and the existing Supabase migrations._

### Changes made at approval (Phase 2B)
The developer's approval added safeguards. These change the proposal below as follows:
- **`imap_take_step(p_request_id uuid, p_expected_version bigint, p_expected_walk_day date)`**: all three are **required**. If the walk day the browser saw isn't today's UTC day, the request is refused as `stale` with `stale_reason = 'day_changed'`. This stops delayed requests from a previous day from spending the new day's steps. The same applies when the citizen's row is already on a later day than the transaction's clock (a request that started before midnight and finished after another tab reset). Other stale requests get `stale_reason = 'version_changed'`.
- `version` is returned as a JSON number.
- **Lap completions are fully independent of step history:** they store copies of `step_id` and `request_id` (no foreign key), so the 30-day cleanup never edits or deletes them. Future reward records will reference the lap key `(citizen_id, walk_day, lap_number)`, never a step row.
- **Owner activity feed:** completed laps are recorded through the existing `capture_world_activity` trigger (area "iMap"); individual steps are not. `activity-center.js` got the "iMap" area label.
- **Replay vs cleanup:** replays are honoured while the step row exists (30 days). An older request can never move a citizen, because it would carry an old walk day.
- Draft files in `docs/imap/proposals/` are superseded.

Tests: `tests/imap-walking-database.test.cjs` (18 checks, PGlite, runs with `npm test`), `tests/manual/imap-walking-concurrency.cjs` (7 checks on a real PostgreSQL 17.12 server with up to 25 simultaneous connections), and `supabase/tests/imap_walking_test.sql` (for a TEST Supabase project; rolls back).

---

## 1. What this phase delivers

| Requirement | How |
|---|---|
| Persistent walking position | One `imap_walk_state` row per citizen in Supabase |
| Exactly 40 squares | `square_count` fixed at 40 by a database CHECK; geometry already has 40 |
| Sequential one-square movement | Server computes `next = (current % 40) + 1`; the browser never sends a square |
| 2 laps / 80 steps per day | Server refuses step 81 (`daily_limit`); `max_laps_per_day` fixed at 2 by CHECK |
| Midnight UTC reset to square 1 | Day is `now() AT TIME ZONE 'UTC'`; a new day resets to square 1, 0 steps, 0 laps |
| Restore after refresh / leaving iMap / other device | iMap asks the server for state every time it opens |
| Server-authoritative validation | All logic in one database function; browsers can't read or write the tables |
| Duplicate and concurrent protection | Row lock + request id + expected version + unique keys (see §5) |
| Future mandatory encounters | `imap_walk_blocks` table + `imap_after_step()` hook (§6) |
| Future lap rewards | `imap_lap_completions` table, one row per completed lap (§6) |
| **Not** included | No money, no XP, no encounters |

---

## 2. What I reviewed and reused

| Existing pattern (file) | Used for walking |
|---|---|
| Browser → citizen mapping via `auth.uid()` → `citizens.auth_user_id` (all RPCs) | Same. The browser never sends a citizen id. |
| `SECURITY DEFINER` RPCs with `search_path=''`, `REVOKE … FROM PUBLIC, anon`, `GRANT EXECUTE … TO authenticated` (`runtime_efficiency`, `activity_xp_and_level_rewards`) | Same for the two walking RPCs. Helpers are revoked from everyone. |
| Tables with RLS on and all browser privileges revoked (`moneytree_clock_in_claims`, `citizen_xp`) | Same for all five walking tables |
| Idempotency keys + unique constraints (`claim_moneytree_clock_in`, `purchase_store_item`, `citizen_xp_ledger`) | `request_id` per step, `UNIQUE (citizen_id, request_id)` |
| Row locks `FOR UPDATE`, documented lock order wallet → XP (`award_citizen_xp`) | Walking locks its own row first. Future rewards follow walk_state → citizen_private → citizen_xp. |
| Business outcomes returned as results, errors only for auth/input (`claim_moneytree_clock_in`) | Results: `moved / replayed / stale / blocked / daily_limit / disabled` |
| Private realtime channel `citizen-balance:<auth uid>` + `realtime.send` (`live_account_credits`, `finish_citizen_xp_event`) | New event `walk_changed` on the same channel, so the citizen's other tabs refresh. No new realtime policy needed. |
| XP is awarded automatically by triggers on specific tables (`capture_activity_xp`) | Walking tables have **no** XP trigger, so walking awards nothing. |
| PGlite database tests with role and grant checks (`tests/leveling-database.test.cjs`) | Same style for the walking tests |
| `pg_cron` jobs (`runtime_efficiency`) | Nightly cleanup of old step history |

Nothing existing is modified: no changes to `citizens`, `citizen_private`, XP, MoneyTree, Store or existing functions.

---

## 3. Data model (5 new tables)

| Table | Purpose | Key rules |
|---|---|---|
| `imap_walk_settings` | Single settings row. `walking_enabled` lets an admin pause walking. | `square_count = 40` and `max_laps_per_day = 2` enforced by CHECK (approved values). |
| `imap_walk_state` | One row per citizen: `walk_day`, `current_square`, `steps_today`, `laps_today`, `version`, `last_step_at`. Created on the first step. | CHECK keeps position consistent with steps: `square = steps % 40 + 1`, `laps = steps / 40`. An impossible position can't be stored, even by trusted code. |
| `imap_walk_steps` | Append-only history: one row per successful step (`request_id`, `walk_day`, `step_number`, `from_square`, `to_square`, `lap_completed`). | `UNIQUE(citizen, request_id)`, `UNIQUE(citizen, walk_day, step_number)`, `to = from % 40 + 1`. Kept 30 days (cron). |
| `imap_lap_completions` | One row per completed lap (max 2 per day): hook for lap rewards. | `PRIMARY KEY(citizen, walk_day, lap_number)`, so a lap can never be recorded or paid twice. `reward_status = 'not_configured'` for now. Kept permanently; copies `step_id` / `request_id` (no FK), so cleanup never touches it. Recorded in the owner activity feed. |
| `imap_walk_blocks` | Unresolved items that stop walking (future mandatory encounters). | Only one open block per citizen (unique partial index). Phase 2A never creates blocks. |

All tables `ON DELETE CASCADE` from `citizens`, so owner account deletion keeps working.

Storage: at most 80 step rows per active citizen per day; 30-day retention keeps this small.

---

## 4. RPCs (the only way the browser talks to walking)

### `imap_get_walk_state()` → JSON (read-only)
```json
{ "walk_day": "2026-11-25", "current_square": 17, "steps_today": 16, "steps_remaining": 64,
  "laps_today": 0, "max_steps": 80, "max_laps": 2, "square_count": 40, "version": "16",
  "can_step": true, "reason": null, "block": null,
  "next_reset_at": "2026-11-26T00:00:00Z", "server_now": "…" }
```
`reason` is `null`, `daily_limit`, `blocked` or `disabled`. The daily reset is applied when reading, so after midnight the citizen sees square 1 immediately, without a write.

### `imap_take_step(p_request_id uuid, p_expected_version bigint, p_expected_walk_day date)` → JSON
```json
{ "result": "moved",
  "step": { "id": "123", "step_number": 17, "from_square": 17, "to_square": 18, "lap_completed": null },
  "state": { …same as above… },
  "encounter": null }
```
| `result` | Meaning | Browser action |
|---|---|---|
| `moved` | One step taken | Animate from → to, update HUD |
| `replayed` | This click was already processed (retry, double-send) | Show the recorded result; no second move |
| `stale` | Another tab/device moved first (`stale_reason: version_changed`), or the click belongs to a previous UTC day (`day_changed`) | Resync to `state` without moving |
| `blocked` | An unresolved encounter must be resolved first | (Phase 3) open the encounter |
| `daily_limit` | 80 steps used | Show "Come back after midnight UTC" with a countdown to `next_reset_at` |
| `disabled` | Admin paused walking | Show notice |

Errors (exceptions) only for: not signed in (`28000`), missing request id (`22023`), no citizen profile (`P0002`).

---

## 5. Duplicate and concurrency protection (layered)

1. **Browser:** the button is disabled while a request is in flight (stops rapid clicking).
2. **Request id:** each click gets a new UUID. It's saved in `sessionStorage` until answered, so a network retry or refresh mid-request re-sends the *same* id and gets `replayed`, never a second step.
3. **Row lock:** every step for a citizen locks their `imap_walk_state` row (`FOR UPDATE`), so steps from any number of tabs and devices are processed strictly one at a time.
4. **Expected version:** the browser sends the `version` it last saw. If another tab moved in between, the server answers `stale` instead of moving, so one click never moves the citizen based on an outdated screen.
5. **Unique keys:** `(citizen, request_id)` and `(citizen, walk_day, step_number)` make a duplicate step impossible even if code had a bug.
6. **Consistency CHECK:** the stored square must match the step count.

There's no cooldown between steps (approved rule).

---

## 6. Hooks for later phases

**Mandatory encounters (Phase 3)**
- The step function already refuses to move while an `imap_walk_blocks` row is unresolved. This survives refreshes, closing the app, signing out, other devices and the daily reset (tested).
- `imap_after_step(step_id)` is called inside the same transaction as each step. Phase 2A: it does nothing. Phase 3 replaces it to decide (~50%) whether an encounter triggers. If one does, it stores the encounter with its original choices and inserts a block, all atomically with the step. The step response already has an `encounter` field for the browser.
- Encounter squares stay mysterious: nothing is decided or stored per square.

**Lap rewards (after amounts are approved)**
- `imap_lap_completions` gets exactly one row per lap. Its primary key guarantees a lap can't be paid twice.
- Planned payment path: in the step transaction, after the lap row, credit money using the existing balance-guard pattern (a new `app.imap_lap_reward_credit` flag in `prevent_protected_citizen_changes`), and award XP through the existing `award_citizen_xp(citizen, 'imap_lap', '<walk_day>:<lap>')` with a new `xp_activity_rules` row. Its built-in duplicate check is a second guard.
- Lock order stays walk_state → citizen_private → citizen_xp, matching the existing wallet-before-XP rule.

**Admin controls (later):** `imap_walk_settings.walking_enabled` already exists. More settings (for example encounter rate) can be added as columns.

---

## 7. Frontend integration points

| File | Change (after approval) |
|---|---|
| `imap/imap.js` | **On open:** call `imap_get_walk_state`, place the avatar on `current_square` without animation, fill the HUD (laps `x / 2`, steps left `y / 80`), enable or disable Take a Step from `can_step` / `reason`. **Take a Step:** disable the button, create or reuse the pending request id, call `imap_take_step(id, version)`, then handle the result codes above; animate only on `moved` (and on `replayed` if the avatar isn't already there). Show a countdown to `next_reset_at` at the daily limit. Refetch state when the tab becomes visible again, on `walk_changed`, and at `next_reset_at`. Keep preview walking only when no Supabase session exists (local testing). Remove the "Preview · not saved" label when live. |
| `live-balance.js` | One added listener: on broadcast event `walk_changed`, call `window.TyrannyIMap?.onWalkChanged?.()`. It reuses the existing private channel. |
| `app.js` | **No change.** iMap reads the Supabase client through the existing `getAuthClient()`. |
| `imap/imap-assets.js`, artwork, map, hotspots | **No change.** Walking only moves the avatar group. |

Entering buildings doesn't touch walking state (already true).

---

## 8. Tests

Already passing (draft): `docs/imap/proposals/imap-walking-database.test.cjs`, 15 checks:
- Browsers can't read or write tables or call helpers.
- Authentication and input errors.
- First state is square 1 with 80 steps, and reading creates no row.
- One step moves exactly one square, with a realtime signal only to that citizen.
- A retry with the same request id is `replayed` (no second move).
- A second tab with an outdated version gets `stale`.
- Lap 1 completes at step 40 and lap 2 at step 80; step 81 is refused.
- Lap rows are created with no reward.
- Balance is unchanged (no money or XP).
- The midnight UTC reset returns the citizen to square 1 with 80 fresh steps.
- Citizens are independent.
- A block stops movement even across the daily reset; only one open block is allowed; walking resumes after resolution.
- Admin pause.
- Database constraints reject impossible data.
- Account deletion cascades.

Still to do after approval:
- Move the test into `tests/` so `npm test` runs it.
- Run it on your Mac.
- Test **real concurrent transactions** (two simultaneous connections) in a disposable Supabase project. PGlite runs one connection, so the row lock is designed for this but not yet exercised under true parallel load.
- Add frontend tests for result handling.

---

## 9. Rollout steps after approval
1. Move the draft SQL to `supabase/migrations/20261130000047_imap_walking_engine.sql` and the test to `tests/`.
2. Run `npm test` locally.
3. Apply to a **disposable / staging** Supabase project first (as was done for MoneyTree), and run a two-tab concurrency check.
4. Implement the frontend integration (§7) and test on desktop and phone against staging.
5. Production migration and deployment only with your explicit approval.

---

## 10. Decisions for the developer
1. **Approve this architecture** (tables, RPC names, result codes).
2. **Step history retention:** 30 days proposed. Lap completions are kept permanently.
3. **Stale handling:** when another tab moved first, refuse and resync (proposed), or just take the step anyway?
4. **Local preview mode:** keep preview walking when not signed in (useful for artwork checks), or remove it entirely once live?
5. **Owner activity feed:** record lap completions in `world_activity` (owner dashboard)? Proposed: yes for laps only, not individual steps. It's not in the draft yet.
