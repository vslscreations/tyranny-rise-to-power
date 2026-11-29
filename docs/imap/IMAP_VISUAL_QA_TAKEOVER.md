# iMap integrated visual QA

## Delivery reconciliation

Every delivered approved/candidate image is present in the integration worktree under `imap/assets/`, registered by `imap-assets.js` and pinned in `approved-artwork.json`. No staged-only required image remains. The 80 distinct hashes comprise 46 approved base files, 30 approved light-only overlays and 4 NPC production candidates. No approved image was overwritten, regenerated or stretched. Pillow inspection rechecked format, exact dimensions, opaque terrain and real alpha on all other files; all pass. Static approved encampment excludes a duplicate shopping cart.

- Functional art: 10 landmark WebP bases and 10 pixel-aligned overlays; the 2 billboards use live native SVG frames under approved optionB.
- Ordinary art: 20 width/style WebP bases plus20 exact matching overlays. Actual DOM inspection now confirms all 20 day variants and 20 night variants are used. Initial best-fit selection used only17; deterministic coverage now assigns missing variants to the most suitable existing duplicate slot, retaining every lot and aspect ratio.
- Props: 10 WebP reusable symbol images. Terrain: 5 opaque seamless WebP tiles at their original repeat sizes. Decoration: 1 encampment WebP.
- NPCs: 2 idle512×160 RGBA PNGs and 2 movement1024×640 RGBA PNGs,128×160 cells, original anchors/order and source hashes retained. Idle2fps, movement8fps. Existing reduced-motion, hidden-tab and offscreen scheduling preserved.
- Deferred: `landmarks/presidential-billboard.webp` and `landmarks/community-billboard.webp` remain untouched concept references. They are not registered and are excluded from the website artifact. No replacement billboard raster is necessary for the selected mounted-frame implementation.

## Actual renderer verification

Used the real guarded TEST index, existing lazy loader and actual game renderer, signed out. TEST project/config asserted before opening. Production host blocked at the browser network layer; no Production request occurred. This is a renderer smoke, not authenticated gameplay acceptance.

- All 80 registered files decode and all scheduled asset slots load without fallback errors. Manifest validation returns no errors. Browser reports zero uncaught runtime exceptions.
- Mobile390×844 and full-world1400×2100 previews show approved landmarks/ordinary art/terrain/props/encampment/NPCs and both lighting states. Light transitions were allowed to settle before screenshots.
- Mounted Tower/Store content keeps144:98 internal screen coordinates. Actual taps open Presidential/Community sheets; independent host-label taps still open Tower/Store. Full-map screen hit boxes are84×58.44 and 68×47.56 CSSpixels; zoom-aware bounds maintain mobile targets within host footprints.
- Seven bottom decorative lots end at y2100. Functional building/loop coordinates are unchanged. Shelter walkers remain in the foreground; cart scale/route and other anchors avoid crossing shelter artwork. Confirmed source margins are trimmed at presentation only.
- Name badges use responsive screen-sized typography; nighttime number/outline copies sit above the tint. Tower penthouse, casino/club lighting remain prominent. One global tint plus separate emissive overlays avoids double-darkening. Open central plazas are intentional under owner optionB.

## Frontend load and UI checks

A separate local-only transport fixture used the real presence controller and renderer with 1,000 anonymous display members, not real accounts/connections. It produced 240 markers plus 40 overflow badges, retained existing marker nodes on 100 count-only updates, and produced no runtime exceptions. Room UI checks verified lazy moderator reports, reasoned removal and preserved report drafts when new messages arrived. Database permission/replay tests are separate from these mocked transport checks.

On the warmed headless390×844 viewport, after recentering, the sector filter retained 250 simulated members represented by 60 markers. 120 requestAnimationFrame samples had median/p95 approximately 16.7ms, both normally and under4× CPU throttling; the throttled maximum was33.4ms. This measures local warm idle rendering, not cold-open latency, an actual phone, network throughput or1,000 concurrent authenticated players. A preliminary run made during the full SQL suite was slower and was not used as an isolated performance result. Physical-device and real-session load acceptance remain outstanding.

## Evidence

Review workspace:
`/Users/jamman/Documents/Codex/2026-11-22/referenced-chatgpt-conversation-this-is-an/output/imap-takeover/`

- `final-browser-result.json`: environment, actual loaded slots,20+20 variant coverage, mounted frames, tap sheets and runtime errors.
- `final-artwork-verification.json`: per-file format, dimensions, alpha extrema, accepted hash and bytes.
- `owner-ui-result.json`: local owner website form fixture verifies required reasons, disabled-by-default creation, stable keys/versioned edits, disabling and compatibility with older server responses. No real website approval was created.
- `frontend-load-result.json`: explicit transport-fixture status, bounded markers, warm frame samples and room moderation checks.
- `final-mobile-day-night.jpg`, `final-city-day-night.jpg`: paired actual-renderer contact sheets.
- `final-mobile-day.png`, `final-mobile-night.png`, `final-city-day.png`, `final-city-night.png`, `final-encampment-night.png`: original screenshots.

Local tests do not replace owner visual acceptance of NPC motion, authenticated A/B/private channel testing, or real iPhone/Android checks. No claim of 1,000-player capacity or Production readiness is made.
