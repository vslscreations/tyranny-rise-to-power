# Progressive loading optimization

Branch `feature/progressive-loading`, from `999ecd5`. Not deployed.

## What profiling showed (2-core test machine, TEST, local server, pane visible)
| Work after iMap opens | Time |
|---|---|
| Procedural texture generation (facades, ground, roofs; canvas work) | ≈1.2 s |
| Texture sheet that packs those textures into one atlas | 0.3–0.7 s |
| Buildings + landmarks + ground geometry | 0.5–1.5 s |
| Street furniture, dressing, ambient NPCs (life) | ≈0.06 s total |
| First draw (texture upload, shadow map, shaders) | 0.45–1.0 s |

- **Decorative content is cheap.** Deferring street furniture, dressing and ambient NPCs could save at most about 0.06 s and would add pop-in, so it was not done.
- **Canvas work was the largest single cost:** generating the textures and packing them into the atlas. The existing idle-time pre-generation never finishes before the city opens, because the city opens about 0.1 s after the profile loads.
- **Authentication:** session, then citizen record and admin check in parallel, then `get-citizen-profile` with 2 RPCs. This took 0.7–1.6 s in total. The steps depend on each other: the profile needs the verified citizen. No change was made, and every check is intact.

## Change kept: persistent city atlas cache
- **First load:** after the city is on screen, the finished atlas is saved to IndexedDB in idle time. The colour sheet is stored as a lossless PNG and the two packed maps as raw bytes, with the tile sizes. Only static artwork is stored, never account or game data.
- **Later loads:** reading starts as soon as the iMap scripts have loaded during sign-in. Decoding runs off the main thread, takes about 0.8 s, and replaces about 1.5–1.7 s of main-thread work. The open waits up to 1.5 s for a read already in flight; a miss resolves at once.
- **Invalidation:** the cache key is a build-time hash of `textures.js`, `atlas.js`, `rng.js` and the three.js version. Any change to the artwork discards the cache.
- **Fallback:** any failure, a missing or mismatched record, or no IndexedDB uses the original generation path. After a context loss or memory release, the city regenerates as before.
- **Same output:** the pixels are identical and the orientation is preserved (the bitmap is decoded pre-flipped and `flipY` is set to false). All rendering settings are unchanged.

## Before and after (time from navigation)
| Metric | Baseline (`999ecd5`) | Atlas cache hit (returning player) | Cache miss (first load / new artwork) |
|---|---|---|---|
| City build (`buildMs`) | 1.65–3.55 s (median ≈2.5 s) | **0.55–0.89 s** (median 0.69 s) | 1.57–1.61 s (2 runs) |
| First city frame | 5.08 s (median, 5 runs) | **3.15 s** (median, 5 runs) | 3.45 / 3.91 s |
| Time to interactive (Walk enabled) | 5.16 s (median, 5 runs; 5.25 s re-measured today) | **3.24 s** (median, 5 runs; 2.32–3.95) | 3.80 / 4.27 s |
| Frame rate after load | 58–60 fps | 60 fps | 60 fps |
| JS heap | 22–75 MB | 23–67 MB | — |
| Download size | 2.9 MB / ~100 requests | unchanged (+1 KB of code) | unchanged |
| Local storage | — | ≈29 MB IndexedDB (11 MB PNG + 18 MB maps) | written once |

**Interpretation**
- The warm-load gain is clear: about 1.9 s less to interactive, 3.24 s vs 5.16 s, and well outside the run-to-run noise. The 3 s target is met on some warm runs but not on the median.
- **Cold result not established:** only 2 valid cache-miss runs were collected; the third ran with the page hidden and was excluded. Their 3.8–4.3 s is faster than baseline, but the miss path does the same work as before plus a snapshot, so this is more likely machine variance than a real gain.
- **Background construction:** there is no background construction to measure, because nothing was deferred.

## Tried and reverted
- Starting texture pre-generation at session restore, before the citizen check, gave no gain: interactive median ≈5.25 s over 4 runs. Reverted.
- From the earlier pass: building the hidden city during sign-in, and parallel shader compile. Neither was reintroduced.

## Not done / limits
- The first draw (0.5–1 s: GPU upload and the 4096 shadow map) and geometry construction are untouched. Shrinking the shadow map would change visuals.
- The ≈29 MB of IndexedDB is large for low-storage phones. The browser can evict it, and the only effect is a slower load. A future option is storing the maps compressed.
- Measured on one 2-core desktop machine with high variance (build time ranges ×2). Real-phone timings are not measured.
- Gameplay check this pass: only a screenshot after load (night lighting, landmarks, HUD, Race to $1M board, Tips, enabled Walk button). Walking, encounters, the tutorial and multiplayer were not re-exercised by hand. Their code is unchanged: only texture production changed, and gating still waits for authoritative walk state and the first frame.

## Verification
- Renderer check and tests 53/53 (bundle isolation still clean). Pages build and production preflight passed.
- Full suite: 510/511. The one failure, the atlas prewarm parity test, was caused by a browser-only `HTMLCanvasElement` check in the new code. It was fixed with an explicit flag, and that test now passes (2/2). The full suite was not re-run after this one-line fix.

## Final release pass
- **Top shadow:** the HUD gradient used to cover the whole top HUD, down to the bottom of the Race card (y≈211), and painted over the camera controls. It now covers only the stats rows (safe-area + 92 px). It fades smoothly from 0.94 → 0.82 → 0.4 → 0 and ends at y=124, above the Zoom In button (y=128). It is still click-through. No z-index changes.
- **Camera controls:** all four pass hit-tests at 320×568, 390×600, 375×667 and 375×812. Real clicks work: zoom in, zoom out, whole route and center.
- **Cache:** created and reused. A stale key is rejected and regenerated, then overwritten. There is a single record, so nothing accumulates. New tests cover no IndexedDB, open errors, a stale key and a quota failure.
- **Gameplay on TEST:** a walk consumed a server step, a trivia encounter resolved correctly ($6, +2 XP), the live leaderboard updated, the tutorial highlights resolved (peer step falls back to People as designed), and 8 peers rendered.
- **Tests:** full suite 513/513, renderer 53/53, Pages build and production preflight passed.
