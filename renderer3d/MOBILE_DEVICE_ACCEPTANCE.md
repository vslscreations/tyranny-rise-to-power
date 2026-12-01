# iMap 3D: physical mobile device acceptance checklist

Renderer is frozen at patch 0009. Record results per device; a device passes when every **Required** row passes.

## Devices
| Device | OS / browser | Tester | Date | Result |
|---|---|---|---|---|
| iPhone 11 | iOS Safari (current) | | | |
| iPhone SE (2nd gen) | iOS Safari (current) | | | |
| Mid-range Android (e.g. Pixel 6a / Galaxy A54) | Chrome (current) | | | |
| Optional: older Android with WebGL2 | Chrome | | | |

## Setup
1. Mac and phone on the same Wi-Fi. In the integration worktree: `npm run dev:test:lan`. Open the printed LAN URL on the phone (red TEST banner must show).
2. Sign in with a dedicated TEST citizen account (never Production).
3. Battery above 50%, not in Low Power / Battery Saver mode, screen brightness normal, room temperature.
4. Diagnostics: Safari Web Inspector (Mac → Develop → device) or Chrome `chrome://inspect`; in the console run `TyrannyIMap.renderer()` for `mode`, `status`, `stats.fps`, `stats.dpr`, `stats.resizes`, `stats.shadowMapSize`, `stats.calls`, `stats.triangles`.

## Performance (Required)
| # | Check | Pass criterion |
|---|---|---|
| P1 | Home view, idle 60 s (after the first 10 s) | median fps ≥ 30 (record fps every 10 s) |
| P2 | Pan + zoom continuously 30 s | no visible stall > 250 ms; fps ≥ 25 |
| P3 | Walk 10 squares (server-confirmed) | each walk ≈ 4 s; fps ≥ 30 |
| P4 | 10 minutes continuous use | fps at 10 min ≥ 85% of fps at 1 min (thermal) |
| P5 | Adaptive resolution | `stats.resizes` ≤ 4 after 2 min; `dpr` stable afterwards |
| P6 | First open (cold) | time to first city frame ≤ 6 s on Wi-Fi |
| P7 | Close and reopen 10× | each reopen ≤ 0.5 s; no crash or reload |
| P8 | Memory | no tab reload / "page reloaded" during the session |
| P9 | Record: fps (P1), dpr, shadowMapSize, model, OS | — |

60 fps is desirable but not required.

## Function (Required)
| # | Check |
|---|---|
| F1 | 3D city opens by default (`mode: '3d'`); visuals match the approved city (landmarks, Club Tyranny, encampment, billboards, walking path) |
| F2 | Walking: steps confirmed by the server; avatar ends on the server square; lap completes at 40 → 1 |
| F3 | Reload restores the same square without replaying a walk |
| F4 | Landmark tap opens the correct sheet; destinations, occupancy and chat work |
| F5 | Second TEST account on another device appears as a citizen; disappears after leaving |
| F6 | Encounter appears above the city and settles as before (no answers/outcomes shown) |
| F7 | Billboards show authorised TEST content |
| F8 | Day/night follows the game clock |
| F9 | HUD zoom, recenter and Home buttons; pinch and drag |
| F10 | Background the browser 2 min and return: city resumes, no duplicate canvas |
| F11 | Sign out: city released; next account sees none of the previous account's state |
| F12 | Safe areas: no HUD overlap with notch / home indicator, portrait |
| F13 | `?imap2d` opens the 2D map; walking still works |

## Capacity (separate, controlled)
Not covered here: the 1,000-player objective requires a controlled multiplayer load test against TEST, agreed with Work.
