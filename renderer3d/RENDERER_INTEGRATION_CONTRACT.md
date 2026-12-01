# iMap 3D renderer — integration contract (v0.6, final for handoff)

**Status:** integration-ready renderer, **not integrated**. The game, its database and its
deployment were not modified, pushed or merged.

**Reconciled against:** the phase6-11 worktree, branch `imap/integration-phase6-11` @ `a0736c3`
(read-only), including that worktree's uncommitted edits to `imap.js`, `imap.css` and
`imap-assets.js`. Modules read:
- `imap.js`: `GEO`, `CLOCK`, `TyrannyIMap`, `openLocation`, `visiblePresenceSectors`;
- `imap-walk.js`, `imap-presence.js`, `imap-buildings.js`, `imap-world-clock.js`;
- `imap-billboards.js`, `imap-catalog.js`, `imap-rewards.js`, `imap-return.js`;
- `imap-encounter.js`, API surface only.

## 0. Rule

The existing iMap modules and the database are authoritative. The renderer is a presentation layer:

- it never calls the network or Supabase;
- it opens no realtime channels and holds no credentials;
- it computes no steps, limits, rewards, balances, XP, occupancy or encounter results.

Inputs flow into it, and only two things flow out: **taps**, and **which presence sectors are on
screen**.

`integration/imap-3d-glue.example.js` shows the complete wiring as code. It is an example only and
has not been applied to the game.

## 1. Deliverable and loading

| File | Purpose |
|---|---|
| `dist/imap-city-renderer.js` | **Production bundle.** Defines `window.TyrannyCityRenderer`. Contains no demo HUD, balances, citizens, ads, step controls or debug hooks; the build fails if any demo string is found. |
| `dist/index.html`, `dist/imap-city-demo.js` | Standalone demo and QA page only. Never ship this. |

- **Bundle size:** about 0.74 MB minified, about 0.2 MB gzipped (three.js r0.187 included).
- **Loading:** load lazily with the other iMap modules (`TyrannyIMapLoader.load`).

```js
const R = window.TyrannyCityRenderer;
R.isSupported()            // → { ok, reason?, maxTexture? }   reason: no-webgl2 | max-texture-size | context-lost | error
R.create(options)          // → renderer (one per page; a second call returns the same instance)
R.createBillboardAdapter({ renderer, billboards: window.TyrannyBillboards, imageBase })
```

## 2. Compatibility fallback (owner decision 4)

- **Detection.** `isSupported()` requires WebGL2 and a maximum texture size of at least 4096. If
  it fails, keep the existing 2D renderer. No 3D code runs.
- **Runtime fallback.** A failed build, or a context that cannot be recovered after two attempts,
  emits `fallback(reason)` and removes the canvas. The host then shows the 2D map. Gameplay state
  is untouched, because it never lived in the renderer.

## 3. Renderer API

### `create(options)`

| Option | Meaning |
|---|---|
| `container` | The element to render into. Required. |
| `startSquare` | The authoritative current square. |
| `darkness` | Day/night value, 0–1. |
| `safeArea {top,bottom,side}` | Space reserved for the existing HUD (used for the home framing). |
| `landmarkNames` | Visible label names. |
| `controls` | Built-in zoom, home and recenter buttons. |
| `labels` | Show landmark pins and the "You" label. |
| `releaseOnClose` | Free resources on close (default: on for devices with ≤ 2 GB memory). |
| `releaseAfterHiddenMs` | Free resources after being hidden while closed this long (default 5 min). |
| `fpsCap` | Optional frame-rate cap. |
| `on` | Event callbacks (below). |

### Events (`on: {…}`)

| Event | Fires when |
|---|---|
| `landmarkTap(key, 'scene' \| 'label')` | A landmark is tapped. |
| `backgroundTap()` | Empty ground is tapped. |
| `walkComplete(square)` | A walk animation finishes. Cosmetic. |
| `visibleSectors(list)` | The set of on-screen sectors changes. |
| `status(state, detail)` | The lifecycle state changes. |
| `fallback(reason)` | 3D is unavailable; show the 2D map. |

`state` is one of: `idle`, `building`, `running`, `suspended`, `released`, `context-lost`,
`recovering`, `fallback`, `destroyed`.

### Methods

| Group | Methods |
|---|---|
| Lifecycle | `open()`, `close()`, `release(reason)`, `handleMemoryPressure()`, `destroy()`, `isOpen()`, `state()` |
| Inputs | `setPlayerSquare(n, {animate})`, `setPresence(members)`, `setDarkness(d, {immediate})`, `resetInputs()`, `setLandmarkName(key, text)`, `setYouText(t)`, `setSafeArea(a)` |
| Billboards | `billboardCanvas(key)`, `billboardUpdated(key)`, `onBuilt(fn)` |
| Camera | `home()`, `zoomBy(f)`, `recenter()`, `visibleSectors()` |
| Read-only | `squares()`, `landmarks()`, `stats()`, `playerSquare()` |

The renderer caches every input. After a rebuild (context loss, release, reopen) it re-applies
them automatically.

## 4. Walking position and movement confirmation

- **Squares.** 40 squares, `next = n % 40 + 1`, corners 4, 16, 24 and 36. The 3D loop is the 2D loop
  rotated 180°, so square 1 sits by the encampment (approved). The server stores only the square
  number, so nothing migrates.
- **Movement is drawn only after the server confirms it.** Call `setPlayerSquare(after)` from
  `imap-walk`'s `onMove(before, after)`. Never call it from the button.

`setPlayerSquare` returns one of:

| Return | Meaning |
|---|---|
| `walking` | Animating one square forward. |
| `snapped` | Jumped there without animation. |
| `unchanged` | Already on that square. |
| `invalid` | Not a valid square (outside 1–40). |
| `cached` | Stored for later; no 3D view is built yet. |

- **Resync.** On every `onChange`, call `setPlayerSquare(view.state.current_square, {animate:false})`.
  - Replays, refreshes and the midnight reset snap, so they never show an invented step.
  - Jumps of more than one square always snap.
  - If a newer confirmation arrives mid-walk, the old step finishes instantly and the new one
    animates.
- **The step button stays in `imap.js`.** It is enabled only by `walk.view().canStep`, `pending`,
  `unresolved` and `countdownMs`. The renderer has no step button and no step counter.
- **Preview walking** (signed out) keeps using `state.previewSquare`. Draw it the same way.

## 5. Avatar positioning

- The avatar stands at `SQUARES[n]`, facing the next square.
- The walk animation lasts 1.8–4.5 s and is cosmetic.
- An x-ray cutaway keeps the avatar visible behind buildings. It is drawing only.

## 6. Multiplayer presence (owner decision 2)

- **Input.** `imap-presence` `view().members` (`{presence_id, square, sector, version}`), passed
  unchanged to `setPresence`.
- **Drawing.**
  - At most 6 citizens per square and 300 in total, the same limits as `imap.js`.
  - Each citizen's slot and tint come from `presence_id`, so citizens never swap places between
    snapshots.
  - One instanced draw for any number of people.
  - No names are shown.
- **Camera-based visibility.** The renderer emits `visibleSectors(list)` using the same rule as
  `imap.js` `visiblePresenceSectors()`: `floor((square − 1) / 5)` for each square inside the
  viewport. The host passes it to `presence.setVisibleSectors()`.
  - This only optimises which sectors are subscribed.
  - It cannot widen what a citizen may see: membership, TTL, sectors 0–7 and authorization are
    still enforced by `imap-presence` and the server.
  - Camera movement has no effect on encounters, walking, or anything else in gameplay.
- **No presence.** With no data (signed out, presence unavailable), nobody is drawn. The demo
  citizens exist only in the demo bundle.

## 7. Landmark interactions

- **Keys.** The renderer uses the `GEO.LOCATIONS` keys exactly: townhall, fakebook, localnews,
  store, moneytree, lucky7, stocks, park, nightclub, apartments, presboard, commboard.
- **Taps.** `landmarkTap(key)` goes to the existing `openLocation(key)`. That function keeps
  soon/locked messaging, `imap-catalog` `canNavigate`, `openApp` and `imap-return`. The renderer
  has no sheets and no placeholder destinations.
- **Club Tyranny (owner decision 1).**
  - The 3D label and signage read "Club Tyranny". The key stays `nightclub`, and so does its
    destination.
  - **Pending game change, not done here:** set `LOCATIONS.nightclub.name` to `'Club Tyranny'` in
    `imap.js`, and the matching name in the server catalog if it carries display names, so the
    building sheet, the 2D fallback and the 3D label all agree. Until then the glue passes
    `landmarkNames.nightclub = 'Club Tyranny'`.

## 8. Building occupancy and chat

- Unchanged. `imap-buildings` (occupants, chat, reports, moderation) stays the DOM sheet that
  `openLocation` opens.
- The renderer draws nothing for occupancy and has no chat code.
- **Optional later:** occupancy badges on labels, via `setLandmarkName(key, text)` or a host badge
  next to it. These would be fed by `buildings.view().occupantCount`.

## 9. Encounters

- `imap-encounter` and `imap-rewards` keep their overlay UI.
- The renderer never sees encounter content, answers, outcomes or rewards.
- During an encounter the host may leave the city running, or call `close()` and reopen after.
  Reopening is instant from the session cache.

## 10. Billboard content (Stage 2)

`createBillboardAdapter` connects the existing `window.TyrannyBillboards` to the 3D screens.
**`imap-billboards.js` needs no modification.**

- **Content source.** The module's normal `start(container)` runs against a hidden stand-in that
  has the same `#imPresContent` / `#imAdContent` groups and the same placeholder nodes as
  `imap.js`.
  - The module fetches (`imap_get_billboards`), validates, caches, rotates and does etag refreshes
    exactly as today.
  - Whenever it redraws, the adapter reads `TyrannyBillboards.view()` and repaints the 3D canvases.
  - There is no second data path.
- **Placeholders.** These are the existing states:
  - presidential: "THE PRESIDENT" / "Awaiting official election results";
  - community: "COMMUNITY BILLBOARD" / "Your ad here soon".
  The v0.5 sample ads are gone from production.
- **Text.** Drawn with `fillText` only, never parsed as markup. Line wrapping uses the module's
  exported `wrap`.
- **Images.** Only the module-validated `ads/<uuid>.(webp|png|jpg)` paths. They resolve against the
  same storage base with the same https and path checks, and load with `crossOrigin="anonymous"`.
  If an image fails, the ad shows as text.
- **Day/night image choice** follows the module's own night flag.
- **Interaction.** Tapping the community board calls `adapter.tap('commboard')`, which calls
  `TyrannyBillboards.activate(adId)` only when the current ad has a destination. The module's rules
  all stay in force:
  - navigation is off by default;
  - destinations come from the server catalog and owner decision D16;
  - external destinations show the existing prompt.
  Otherwise the tap falls through to `openLocation('commboard')`. The presidential board always
  falls through.
- **Lifecycle.** Call `adapter.start()` / `adapter.stop()` where `imap.js` currently calls
  `TyrannyBillboards.start(root)` / `stop()`. After any renderer rebuild the adapter repaints
  automatically.

## 11. Day/night synchronisation

- **Source:** `CLOCK` in `imap.js`, with the server offset from `imap-world-clock` via
  `setServerTimeOffset`.
- **Wiring:** once a second, call
  `setDarkness(CLOCK.darkness(CLOCK.gameTime(Date.now(), offset).minutes))`.
- The renderer eases toward that value; `{immediate:true}` snaps.
- The night switch is one uniform plus lights, so the cost is the same day or night.
- There is no Day/Night toggle in production.

## 12. Wallet and XP

- Unchanged: the existing HUD is fed by `live-balance.js` (`balance_changed` / `xp_changed`) and
  `imap_get_reward_summary`.
- The renderer displays no money, XP, profile, online count, crime level or laps. Those were demo
  HUD elements and exist only in the demo bundle.

## 13. Camera and renderer lifecycle (owner decision 3)

**Camera:**
- orthographic, azimuth 22°, elevation 50°;
- pan and zoom only;
- the home view fits the whole loop inside `safeArea`;
- zoom-out is clamped to home, and fully zoomed out eases back to home;
- zoom-in is capped at 5×;
- `home()` animates back.

**Lifecycle:**

| Situation | Behaviour |
|---|---|
| First `open()` | Builds the city: about 1.3–1.5 s of main-thread time in simulation (§16). |
| `close()` | Stops the frame loop and every decorative animation (traffic, pedestrians, flags, beacons). Keeps the GPU resources as the **session cache**. |
| Re-`open()` | Same session: about 2 ms (no rebuild). |
| Page hidden | Loop stops; resumes on visible. |
| Hidden ≥ 5 min while closed | `release()` (low-memory policy). |
| Page frozen while closed, or `pagehide` (not persisted) | `release()`. |
| `releaseOnClose` / devices with ≤ 2 GB memory | Release on every close. |
| Host memory warning | `handleMemoryPressure()` releases if closed. |
| Sign-out / account switch | `resetInputs()` + `release('logout')`. |
| WebGL context lost | Stop, rebuild on a fresh canvas, re-apply inputs, repaint billboards. Two retries, then `fallback`. |
| `destroy()` | Releases everything, removes all DOM and listeners; a new `create()` is then allowed. |

**Safeguards:**
- one renderer per page;
- one `requestAnimationFrame` chain, however many times `open()` is called;
- event listeners are registered once per instance and removed on `destroy()`;
- a frame error triggers recovery, not an endless error loop.

## 14. Removed or isolated from production

These are not in the production bundle:
- demo HUD (profile, $1,250, "5 online", crime, laps);
- step button and local step counter;
- Day/Night toggle;
- building sheet with demo "would open" toasts;
- sample citizens and their names;
- sample billboard ads and the local 8-second slide timer;
- `window.__proto` QA hooks;
- `?shot`, `?square` and `?time` URL parameters.

All of them live under `src/demo/`, and the build checks for them.

## 15. Pending game-side changes (for the integration step, not done here)

1. **`imap.js`.** Add the 3D container and glue as in `integration/imap-3d-glue.example.js`:
   - call `isSupported()` and fall back to the existing SVG;
   - in 3D mode, route `openLocation`, the walk / presence / clock hooks, and billboard
     `start`/`stop` through the adapter.
2. **Club Tyranny name.** Change the `nightclub` display name in `LOCATIONS` and in the server
   catalog (if it carries display names).
3. **Loader.** Add `imap-city-renderer.js` to `TyrannyIMapLoader`.
4. **Tests.** Add the game-side tests for the glue (the renderer's own tests are in
   `test/renderer.test.mjs`).

## 16. Verification

- **Tests.** `test/renderer.test.mjs` runs against the production bundle in headless Chrome. The
  latest run is in `test-results.json`.
- **Performance.** See `PERFORMANCE_REPORT.md`. Everything is simulated, not physical.
- **Physical-device requirements.** Provisional benchmark targets: iPhone 11, iPhone SE
  (2nd generation) and comparable mid-range Android. Not yet measured; see `DEVICE_TEST_PLAN.md`.
