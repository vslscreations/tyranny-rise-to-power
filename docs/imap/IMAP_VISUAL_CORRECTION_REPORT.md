# iMap Visual Correction Report

Date: 2026-11-29

## Scope

Rendering and presentation adjustments only. The map geometry, all 40 walk squares, building footprints, hotspots, destinations, multiplayer presence, encounter rules, artwork files, and database implementation were left unchanged. No Production or GitHub Pages deployment was performed.

## Confirmed findings and corrections

- The live city was globally over-darkened at night. The night wash was reduced from 64% to 44%, preserving the time-of-day behavior and the aligned night-light layers.
- Streetlight pools and the path glow dominated nearby surfaces at night. Their opacity was reduced; square and path edge strokes were softened without changing their positions or sizes.
- Asphalt was too close in value to the empty background. Its base and texture contrast were raised slightly so road surfaces read more clearly.
- Compact building labels were suppressed at the default phone zoom (`0.313` in the inspected TEST viewport) by a `0.33` visibility threshold. The threshold is now `0.28`; labels remain shortened and scale-aware.
- Building-mounted billboards left empty paved parcels at their former standalone locations. Those duplicate lot surfaces are now omitted so the locations read as connected street space; screen hosts, coordinates, and hotspots are unchanged.
- Zoom controls were moved from the map center to the upper right, clear of the central landmark grid in the default view. At high zoom they can still overlap the map edge because the map fills the phone viewport.

## Verification

- Live guarded TEST frontend opened at `http://localhost:8787/`; its banner identified TEST project `lbudrtbplhztjsazbito`.
- The in-game map was inspected in daytime and nighttime preview modes at the available 319 × 648 CSS-pixel browser viewport, at default framing and zoomed detail. The live capture showed all 40-square geometry remains present, compact landmark labels render at default zoom, and the Presidential Tower hotspot still opens its existing panel.
- Focused automated tests: 57/57 passed across asset delivery/registration, geometry, game clock, multiplayer presence client, and walking controller.
- `git diff --check` passed.

## Owner review still required

The in-app browser used for the live TEST review exposes a fixed 319-pixel viewport and no viewport override. Exact screenshots at 320, 375, 390, and 430 pixels could not all be captured from that browser, and the 375/390/430 views remain unverified. The visual captures were returned inline in the review session rather than written to image files. No visual acceptance is claimed; owner review of the corrected live captures remains pending.

The screenshot supplied in the request was not available as an attachment in this turn, so the audit used the running guarded TEST game and the approved preview files already in the workspace.
