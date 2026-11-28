# iMap Phase 6 — World Clock Core: Implementation Record

Author: Claude, 2026-11-27. Branch `imap/phase6-world-clock`, based on commit `4754609` ("Resolve Phase 5 moral-v2 validator gate"). **Local only**: not applied to any database, not pushed, not merged.

## What it does (approved mechanics only)
- One game day = 4 real hours → 6 game days per real day; 1 real minute = 6 game minutes (#13).
- Daylight 06:00–18:00; 1-game-hour fade centred on 06:00 and 18:00, identical to the existing renderer (#14).
- One shared clock derived from **server** UTC; the device clock is no longer trusted once synced (D7 #85).
- Walking allowance still resets at midnight UTC; `imap_walk_today()` and every walking function are unchanged (#15, verified by test).
- No changes to walking limits, rewards, encounter probabilities, crime, encounter or settlement tables.

## Files
| File | Change |
|---|---|
| `supabase/migrations/20261202000000_imap_world_clock.sql` | **New.** `imap_world_clock_settings` (singleton, CHECK-locked, deny-all RLS), `imap_game_time(timestamptz)` (internal, STABLE, no browser rights), `imap_get_world_clock()` (authenticated RPC, SECURITY DEFINER, `search_path = ''`, no writes). |
| `imap/imap-world-clock.js` | **New.** Server time sync module (`window.TyrannyWorldClock`). |
| `index.html` | **One line:** `<script defer src="./imap/imap-world-clock.js">` after `imap/imap.js`. |
| `tests/imap-world-clock-database.test.cjs` | **New.** 7 database subtests (PGlite). |
| `tests/imap-world-clock-client.test.cjs` | **New.** 9 client tests (fake clocks and timers). |
| `docs/imap/IMAP_PHASE6_CLOCK_IMPLEMENTATION.md` | **New.** This record. |

`imap/imap.js` is **not modified**: the module uses the existing `TyrannyIMap.setServerTimeOffset(ms)` hook, which already re-renders time and lighting.

## Migration
- Version `20261202000000` (first Phase 6 slot from the architecture; unused; `20261201000003–09` remain reserved for Copilot).
- Depends on nothing beyond Supabase's `auth.uid()`; may be applied after `20261201000011`. Forward-only, one transaction.
- `imap_get_world_clock()` returns `server_now_ms` (from `clock_timestamp()`), the clock constants, `config_version`, `game_minute`, `phase` (`night`/`sunrise`/`day`/`sunset`), `is_daylight`. It does **not** return a game-day number (owner decision D2 unresolved).
- Grants: `imap_get_world_clock` → `authenticated` only; `imap_game_time` and the settings table → no browser access.
- No scheduled job, Realtime signal or table write. The clock is a pure function of time.

## Client behaviour
- First sync: up to 3 samples, keeps the lowest round trip, anchors at the round-trip midpoint (latency compensated).
- The anchor uses `performance.now()`; a 5 s local drift check re-derives the offset when the device clock changes (no request).
- Resync: start, page visible again, `pageshow`, `online`, Supabase `SIGNED_IN`, and every 15 minutes while visible. Single-flight; at most one request per 10 s unless forced; round trips over 10 s rejected.
- Failure: last good time keeps advancing; retries after 5 s, 15 s, 60 s, then every 15 min (or on visible/online/sign-in). Before the first sync the renderer uses the device clock (previous behaviour).
- Timers: one resync timeout and one drift interval; `stop()` removes all timers and listeners.
- Config boundary: if the server's constants ever differ from the renderer's `CLOCK`, `configMismatch()` reports it (Phase 10 must then make the renderer read server constants).

## Tests (local)
- New: `imap-world-clock-database` (7 subtests: duration, six-per-day, rollover/pre-epoch, 13 boundary minutes, 5,000-timestamp server/renderer agreement, session time zones, RPC authorization/no-writes/locked config, walking independence) and `imap-world-clock-client` (9 tests: latency, wrong and changed device clock, 15-min resync, single-flight, visibility/online/hidden, disconnect + backoff + recovery, never-synced fallback, cleanup, slow round trips, device time zones).
- Re-run with them: `imap-clock` and `imap-walking-database` (unchanged files). **43/43 passed.** The full combined regression and real-PostgreSQL concurrency suites were not re-run (no shared objects changed; per assignment).

## Remaining integration (Copilot)
1. Apply the patch in a worktree, run `npm test`, then merge into the active branch after Phase 5.
2. TEST deployment (owner authorization): apply `20261202000000` individually; verify grants with the privilege audit; smoke-test `imap_get_world_clock()` as an authenticated user.
3. Manual check on two devices with different clock settings: identical iMap time.
4. Later (not in this core): crime time multipliers (after Phase 5 encounter selection is final), `imap-world` config signal and editable clock values (Phase 10), "City day" display if D2 approves.

## Handoff note for Copilot: encounter settlement terms (do not ignore)
Settlement currently reads **live** configuration when an encounter resolves: `imap_reward_tiers` (20261201000001, `imap_reward_settle_encounter`), XP rule amounts, `imap_moral_loss_tiers`, `imap_investment_outcomes` and `imap_crime_outcomes` (20261201000011). Open encounters persist indefinitely, so any change to those values — by a future dashboard **or** an ordinary migration — changes the outcome of encounters already in progress. Required before any economy value changes on TEST/production and before production payouts: store the settlement terms on `imap_encounters` at creation (e.g. `settlement_terms jsonb`: tier cash/XP, loss amounts, outcome tables, `config_version`) and settle only from them. See `IMAP_PHASE11_RELEASE_ARCHITECTURE.md` §12 finding F1. This Phase 6 work does not touch settlement.
