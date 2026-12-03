# Loading optimization and interface polish

Branch `feature/loading-optimization`, from Production `b128d4c`. Not deployed.

## Measured load sequence (returning signed-in session, TEST, local server, Chrome, 375 px)
| Phase | Typical time from navigation |
|---|---|
| Session restored (`getSession`) | 0.2–0.6 s |
| Citizen record + admin check (2 requests in parallel) | +0.5 s |
| `get-citizen-profile` Edge Function plus 2 RPCs | +0.5–0.8 s (≈0.8 s in Production earlier) |
| iMap scripts (12 files, cached) | +0.1 s |
| **3D city build** (`buildMs`) | **1.8–2.7 s** |
| **First draw** (40 shader programs, shadow map, uploads) | **≈1 s** |
| Walk state → interactive | +0.03–0.1 s |

**Main bottleneck:** about 3 s of renderer CPU work after iMap opens. The build phases are atlas 0.3–0.4 s, buildings 0.3 s, encampment and furniture 0.2 s, landmarks 0.17 s, and about 0.7 s for textures, life and dressing.

**Secondary issue:** the existing idle preload (atlas and texture prewarm) never ran before the first open. It waits 2.5 s after sign-in, but iMap opens immediately.

## Changes
1. **Sign-in overlap:** when the citizen record is found, the iMap scripts start downloading and the existing gated texture/atlas prewarm starts in idle slices while the profile request is still in flight. It is skipped on data saver, 2G, low memory and forced 2D.
2. **Timing marks:** `performance.mark` points `tyr:session`, `profile`, `imap-scripts`, `imap-open`, `imap-built`, `first-frame` and `interactive`. They have no UI effect and can be used for real measurement on devices.
3. **Loading screen:** "TYRANNY: / RISE TO POWER" in gold serif capitals between thin gold rules, with "LOADING..." and the existing spinner and real progress bar. It is set as two text-only lines with no `innerHTML`. Error, Retry and Home messages are unchanged.
4. **Race to $1M:** the ↗ emoji is replaced by a 9 px SVG chevron in a gold ring. Tapping still opens the board. The card is unchanged: 152×84 at 320 px and 188×84 at 390 px, with the top five and the citizen's own rank.
5. **Stock Exchange:** a vector bar-chart-with-rising-trend glyph, matching the phone's existing `stock-market.svg` tile. It is used in the iMap popup and on the 3D landmark pin. No emoji remain.

**Tried and rejected (measured, not kept):**
- Building the hidden 3D city during sign-in: the profile request only takes ~0.6 s, and the synchronous 2.6 s build delayed its handling, so first frame was 4.6 s vs 4.3 s.
- Parallel shader precompile (`KHR_parallel_shader_compile` is available): no gain.

The renderer performance configuration is unchanged.

## Before and after (median of 5 alternating runs each, same session and cache, pane visible)
| Metric | Baseline | Optimized | Change |
|---|---|---|---|
| Profile ready | 1.31 s | 1.40 s | noise |
| Time to first city frame | 5.08 s | 5.11 s | ≈0% |
| Time to interactive (Walk button enabled) | 5.16 s | 5.20 s | ≈0% |
| Warm iMap reopen | — | 23 ms | already instant (cached build) |
| Requests / transferred | 97–100 / 2.9 MB | 97–100 / 2.9 MB | unchanged |
| Frame rate (375 px emulation) | 46–60 fps | 58–60 fps | unchanged |
| JS heap | 22–75 MB | 34–75 MB | unchanged (GC-dependent) |

**Interpretation:** on this machine, with the scripts served locally from cache, there is **no measurable improvement**: the run-to-run variation (±0.7 s) is larger than any change. The sign-in overlap can only help when the scripts actually come over the network (a cold launch on a real connection: about 1 MB of iMap scripts now starts about 0.5–0.8 s earlier). That case **could not be measured here**: there is no network throttling or cold-cache control in this browser.

## Remaining limitations
- About 3 s of renderer CPU time (build and first draw) dominates. Reducing it meaningfully would mean restructuring the city build: incremental or deferred construction of furniture and life, cached geometry, or a worker. That risks the approved visuals and multiplayer behaviour and was not done in this pass. It is the right next step if loading must get substantially faster.
- Cold-launch, real-phone frame rate and memory were not measured; device testing is needed.

## Verification
- Widths 320, 375 and 390: no overflow; card, popup and pin render correctly. Screenshots are in `docs/loading-polish/`.
- iMap opens, the walk state loads and the Walk button enables, 3D renders at 60 fps, Tips show, the live leaderboard updates, the night scene draws, and the Stock Exchange popup opens.
- Renderer check and isolation 53/53, focused client tests pass (chevron and timing-mark assertions updated, icon test added), Pages build and production preflight passed.
- Full suite: 511/511 passed.
