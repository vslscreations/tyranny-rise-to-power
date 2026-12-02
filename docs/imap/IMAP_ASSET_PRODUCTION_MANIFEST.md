> **Current takeover state:** all 80 delivered files are registered and byte-verified (46 approved base images, 30 approved lighting-only overlays, four NPC production candidates). Owner approved building-mounted billboard option B; the two old plaza concepts stay inactive. Local functionality is implemented; remote TEST rollout, authenticated acceptance and capacity verification remain pending. See [takeover status](IMAP_TAKEOVER_STATUS.md) and [closed-beta release checklist](IMAP_CLOSED_BETA_RELEASE_CHECKLIST.md). This entry supersedes historical pending-art/placement/external-destination statements below.

# iMap Asset Production Manifest

Status: production brief for the current iMap implementation. Paths are relative to the repository unless marked as a Storage object path.

## Scope and priority

The iMap remains fully functional with its current SVG/vector fallbacks. “Mandatory beta” below means the minimum commissioned art pack for a visually complete asset-backed beta; none of those image files are a runtime or gameplay prerequisite. Optional art can be omitted without changing gameplay.

The delivered base city pack is 50 files (5 terrain tiles, 10 landmark rasters, 20 ordinary-building sprites, 10 reusable props, 1 fixed encampment decoration, and 4 ambient-NPC sprite sheets), plus 30 approved nighttime overlays and the existing `images/icons/imap.svg`. All 80 delivered files are registered. The two old billboard lot images are deferred concepts; owner-approved option B uses code-rendered mounted frames with live content. Encounter illustrations remain out of scope and use existing fallbacks.

Phase 7 presence, Phase 8 building occupancy/chat, social encounters, and internal billboard destinations are implemented locally in the integration branch; manual acceptance and remote rollout remain pending. D16 stable-key owner-managed HTTPS destinations are implemented locally in migration 57; the allowlist starts empty and rollout remains pending. This art manifest does not specify those features. Do not create citizen portraits, named characters, external-link artwork, election results, or content-specific encounter scenes without the corresponding approved data/specification.

## Owner-approved integration placement addendum

This takeover explicitly authorizes controlled renderer corrections; original production rows below remain artwork/source-canvas specifications. Approved image pixels must not be changed.

- Billboard **B**: presidential live screen on `townhall` at `(660,695,80,80×98/144)`; community live screen on `store` at `(888,869,64,64×98/144)`. Both keep an internal `144×98` coordinate system, a code-rendered compact frame and zoom-aware minimum 44 CSS-pixel tap target within the host block. Host label tap proxies stay independent. No raster billboard concept, legs or independent lot building is used. The old central blocks remain plazas; their map/catalog keys are preserved.
- All 20 ordinary variants are represented in existing lots through deterministic best-fit/coverage selection; missing variants replace a duplicate at the smallest shape-fit cost. Ordinary source canvases/dimensions stay exact. Registry `sourceRect` values trim only verified transparent borders during rendering; approved day/night files share identical crop/placement. Width variants are genuine supplied architectures, never stretched.
- Seven decorative bottom parcels now stop at world y=2100 (height135 from y=1965). Functional footprints and all 40 walking-square coordinates are unchanged.
- Ambient cart route `(676,353)→(700,353)`, walker `(718,353)→(735,353)`, standing anchor `(750,352)`, seated anchor retained `(650,343)`. These are decorative foreground corrections, not multiplayer/NPC gameplay routes. Cart presentation scale1.18; other scales retained. All sheets keep the original 128×160 cells, row order and pixel anchor `(64,156)`. Idle sheets4×1 at2fps; movement8×4 at8fps. No source-sheet bytes were modified.
- One global tint darkens daytime art. Matching light-only overlays occupy the glow layer above the tint, not a second darkened full night image. Night path-number/outline copies remain readable. Tower penthouse, Lucky7 and Club neon retain approved pixels.

## Shared delivery rules

- Map art is rendered inside the existing SVG map, whose world is 1400 × 2100 units. Preserve the existing geometry; do not redraw or move streets, blocks, walking squares, labels, hotspots, billboards, HUD, or tap areas.
- Official visual direction: stylized urban miniature realism combining realistic architecture, detailed miniature environments, gritty urban character, exaggerated landmark proportions, and rich nighttime lighting. Apply the finish and material detail without changing the existing camera, map geometry, street alignment, walking route, or movement mechanics.
- Ambient NPCs are decorative client-side scenery only. Keep character animation sheets separate from static landmark, prop, and encampment artwork. They must never represent multiplayer citizens or create interaction, collision, rewards, identity, presence, or server-side records.
- Unless a row says otherwise, map raster art is sRGB WebP with alpha, at the pixel dimensions listed. Transparent pixels must be genuinely transparent, not a checkerboard or matte. No text, numbers, watermarks, borders, or baked UI. Keep subject framing inside the canvas.
- Shared map camera: elevated near-top-down, looking north, orthographic/parallel, streets square to the image. Roofs are visible from above and the south/street-facing facade is visible. No isometric rotation, perspective convergence, fisheye, or camera changes between files. Use upper-left daylight; keep soft contact/cast shadows inside the canvas and toward lower-right.
- Map-building and texture sizes below are 4× their world-unit dimensions; props are 8×. The renderer scales to existing world geometry. Do not stretch assets to force a fit.
- Night overlays must pixel-align with their day image and use the exact same canvas size. They contain only lights/glow on transparency, not a second complete building painting.
- Keep filenames lowercase, hyphenated, and exactly as listed. No fonts, remote links, scripts, or external image dependencies embedded in SVGs.

## Mandatory beta art pack

### App entry and navigation

| Filename and destination | Dimensions / format | Perspective / transparency | Purpose and technical restrictions |
|---|---|---|---|
| `images/icons/imap.svg` (existing) | 96 × 96 viewBox; SVG | Flat icon; rounded opaque tile with transparent outside corners | Home-screen iMap launcher. Preserve square viewBox and current recognizable map-pin/grid motif. No text, external references, or embedded raster needed. Existing file is the delivery target; no new concept is requested. |
| No separate files for map controls | N/A; generated inline by `imap/imap.js` and CSS | N/A | Zoom `+`/`−`, recenter `◎`, info `i`, People, Phone, close `×`, step action, game-time symbols, and POI glyphs are code-rendered. Do not produce replacement icon files or alter meanings. |

### Map, terrain, and surfaces

| Filename and destination | Dimensions / format | Perspective / transparency | Purpose and technical restrictions |
|---|---|---|---|
| No map raster required | SVG generated by `imap/imap.js`; 1400 × 2100 world units | Existing orthographic map layers; vector | Map geometry, roads, blocks, walking loop, labels, traffic, hotspots, lighting, and live overlays are generated by code. Do not deliver a flattened map image in place of these layers. |
| `imap/assets/textures/asphalt.webp` | 256 × 256 px; WebP | Straight-down seamless tile; opaque | Road surface. Subtle asphalt variation only; no lane markings, crosswalks, curbs, text, or directional features. Repeat size: 64 × 64 world units. |
| `imap/assets/textures/sidewalk.webp` | 128 × 128 px; WebP | Straight-down seamless tile; opaque | Concrete sidewalk slabs. Repeat size: 32 × 32 world units. No curb geometry or markings. |
| `imap/assets/textures/pavers.webp` | 192 × 192 px; WebP | Straight-down seamless tile; opaque | Walking-path band surface. Repeat size: 48 × 48 world units. Keep low contrast so live square numbers and path edges remain legible. |
| `imap/assets/textures/plaza.webp` | 160 × 160 px; WebP | Straight-down seamless tile; opaque | Light stone plaza surface. Repeat size: 40 × 40 world units. No furniture or text. |
| `imap/assets/textures/lawn.webp` | 192 × 192 px; WebP | Straight-down seamless tile; opaque | Mown grass used in blocks/park. Repeat size: 48 × 48 world units. No flowers, trees, paths, or shadows baked into the tile. |

Optional alternative full-ground painting is specified below. Use the tile set above for the mandatory beta pack.

### Functional landmarks

Each file covers exactly one 160 × 193 world-unit block, delivered at 640 × 772 px (4×). Include the landmark's own lot treatment and its baked shadows, but not surrounding roads. The bottom image edge is the street-facing edge. Use the shared map camera and alpha rules above.

| Filename under `imap/assets/landmarks/` | Dimensions / format | Purpose and per-file constraints |
|---|---|---|
| `fakebook.webp` | 640 × 772; WebP alpha | Blue-glass social-media office tower with a small front plaza. No readable brand copy. |
| `presidential-tower.webp` | 640 × 772; WebP alpha | Presidential Tower on the existing Town Hall block: modern luxury skyscraper in black glass with bronze accents, a distinctively illuminated top-floor penthouse, prestigious presidential entrance and plaza. Produce a distinct, pixel-aligned optional `presidential-tower-night.webp`; night lighting emphasizes the penthouse and architectural lighting. Preserve the block footprint and `townhall`/Voting Booth functionality. |
| `lucky7.webp` | 640 × 772; WebP alpha | Casino facade in the established magenta/gold treatment, marquee bulbs and entrance carpet. Keep any sign graphic nonverbal; no betting numbers or offers. |
| `local-news.webp` | 640 × 772; WebP alpha | Broadcast office with roof dishes/antenna and a ticker band; no legible headlines. |
| `presidential-billboard.webp` | 640 × 772; WebP alpha | Plaza and billboard structure. Leave a flat, plain, front-facing dark screen for live content; default screen rectangle is x=628, y=863, w=144, h=98 world units. Do not paint a president, results, ads, or text into the screen. |
| `store.webp` | 640 × 772; WebP alpha | Supermarket with broad storefront, striped awning, rooftop HVAC and skylights. No readable prices or brand names. |
| `moneytree.webp` | 640 × 772; WebP alpha | Green-glass office with rooftop garden and one large tree. No money/reward values or UI symbols. |
| `community-park.webp` | 640 × 772; WebP alpha | Park lot: lawn, paths, fountain, benches, flower beds and trees; no building. Keep path geometry subordinate to the live walking route. |
| `nightclub.webp` | 640 × 772; WebP alpha | Nightclub with dark facade, restrained purple/cyan neon and rope-line entrance. Day image must remain readable under the existing day/night tint. |
| `stock-exchange.webp` | 640 × 772; WebP alpha | Classical stone exchange with columns and pediment. Do not paint a “Coming Soon” badge; the renderer supplies it. No market charts or financial claims. |
| `community-billboard.webp` | 640 × 772; WebP alpha | Community billboard structure and lot treatment. Leave a flat, plain, front-facing screen; screen placement is a manifest override if it differs from default. No ad copy or embedded image content. |
| `apartments.webp` | 640 × 772; WebP alpha | Brick apartment building, balconies, entrance canopy and rooftop water tank. No named residents or visible private interiors. |

### Fixed decorative city feature

| Filename and destination | Dimensions / format | Perspective / transparency | Purpose and technical restrictions |
|---|---|---|---|
| `imap/assets/decorations/homeless-encampment.webp` | 544 × 532 px; WebP alpha, 4× world scale | Shared elevated near-top-down orthographic miniature perspective; transparent beyond the static objects and their compact contact shadows | Static environmental art: weathered tents, makeshift shelters, folded blankets, and personal belongings, with a humane, lived-in treatment. Do not include people or a shopping cart; the cart belongs only to its separate animated NPC sheet. No readable signs, graphic debris, or gameplay/UI elements. Existing map lighting applies; no separate night overlay is required. |

Placement and render contract: reserve the existing outer filler lot `(x=625, y=215, w=150, h=150)`; its ordinary filler building is not generated. Place the 544 × 532 image in world rectangle `(x=632, y=222, w=136, h=133)`, centered inside the lot. The lot center `(700, 290)` is about 187 world units from starting square 1 `(750, 470)`. The image ends at `y=355`, before the outer road lanes at `y=374` and `y=410`; it is north of and does not overlap square 1. Render in the existing `props` SVG layer, after outer-block scenery and before the `path`, `traffic`, `lighting`, `glow`, `billboards`, `labels`, `avatars`, and `hotspots` layers. It has no hotspot, tap target, state, or interaction.

### Ambient NPC sprite sheets (decorative client-side animation)

Deliver four separate character sheets for the encampment. They are independent transparent character assets, not frames embedded in the static encampment image. Use lossless 8-bit RGBA PNG, no matte, no background, no text, and no baked ground shadow. Keep every frame on the same cell grid with no gutters. Use a single shared animation scheduler at runtime; do not make a separate timer or animation loop per sprite.

| Filename under `imap/assets/ambient-npcs/` | Sheet dimensions / frame layout | World placement and playback | Character and production constraints |
|---|---|---|---|
| `homeless-seated-idle.png` | 512 × 160 px; 4 columns × 1 row; each frame 128 × 160 px | Cell is 32 × 40 world units at 4×. Bottom-center foot anchor `(650, 343)` in map-world coordinates. Four-frame subtle idle, 2 frames/s when played; play one 2-second cycle, then pause for a randomized 5–9 seconds. | Seated resident with gentle breathing/head movement only; keep the silhouette within its cell and at a stable ground anchor. |
| `homeless-cart-push.png` | 1024 × 640 px; 8 columns × 4 rows; each frame 128 × 160 px | Cell is 32 × 40 world units at 4×. Bottom-center foot anchor loops from `(684, 270)` to `(716, 270)` and back. Eight-frame walk cycle at 8 frames/s; translate at 8 world units/s and pause briefly at each endpoint. | Same resident and cart in every frame. Cart direction and wheels must read clearly; no cart may be baked into the static encampment image. |
| `homeless-standing-idle.png` | 512 × 160 px; 4 columns × 1 row; each frame 128 × 160 px | Cell is 32 × 40 world units at 4×. Bottom-center foot anchor `(747, 343)`. Four-frame idle at 2 frames/s; play one 2-second cycle, then pause for a randomized 5–9 seconds. | Standing resident with occasional restrained weight shift or head turn; no gestures toward the player or implied interaction. |
| `homeless-shelter-walk.png` | 1024 × 640 px; 8 columns × 4 rows; each frame 128 × 160 px | Cell is 32 × 40 world units at 4×. Bottom-center foot anchor loops between `(682, 320)` and `(715, 320)`. Eight-frame walk cycle at 8 frames/s; translate at 12 world units/s and pause briefly at each endpoint. | Resident walks between the shelters. Direction rows use this exact order: south (toward viewer), west, north (away), east. |

For all sheets, each frame is 128 × 160 px (32 × 40 world units). Keep the feet on a consistent baseline at pixel `(64, 156)`; do not shift the body or shadow between frames. The character and any carried accessory must fit inside the frame. The camp anchors and their full frame bounds stay within the decoration rectangle `(632, 222, 136, 133)` and outside the numbered walking squares, roads, functional landmarks, and hotspots. Walk routes are decorative only and do not follow, modify, or trigger the gameplay path. Render a small soft oval contact shadow separately beneath each NPC; do not bake a cast shadow into the sheet.

Direction-row order for every four-row movement sheet is fixed: south, west, north, east. Frames in each row are sequential in time and loop from frame 8 to frame 1. Idle strips use four sequential frames left-to-right. Preserve a consistent character scale, foot anchor, camera, and lighting across all actions for one character. Match the shared elevated near-top-down orthographic map camera; use readable cardinal-facing poses, not isometric rotation or perspective convergence.

**Rendering and runtime contract:** add a dedicated `ambientNpcs` SVG layer immediately after static `props` and before `path`. It receives the existing lighting/night tint above it, has `pointer-events: none`, and is hidden from accessibility interaction (`aria-hidden="true"`). Keep ambient actors visually distinct from actual citizen avatars: no profile images, labels, names, online indicators, gold “you” ring, avatar symbol, or multiplayer-presence data. Never place them on a walking square, road lane, hotspot, or functional-building hit area. They have no collision or gameplay effect.

Use the four supplied camp anchor/routes as the initial configuration. Future archetypes (security guards, shoppers, pedestrians, park visitors, businesspeople, and nightclub visitors) may reuse the same cell, anchor, direction-row, and animation-rate conventions, but require separately authored character sheets and explicitly configured decorative routes. Do not extend the multiplayer presence system to support them.

Animation policy: idle cycles run at 2 frames/s; walking and cart-pushing cycles run at 8 frames/s. Use one shared, elapsed-time-based scheduler, capped at 8 frame updates/s. Run it only while iMap is open, the document is visible, and at least one ambient actor intersects the visible map viewport. Cull actors by their frame bounds against the transformed viewport (with at most one frame of margin); do not advance or draw offscreen actors. Stop the scheduler on iMap close or document hiding, and resume from current elapsed time when visible again. Load a character sheet only when that archetype is needed in or near the viewport. Keep at most 8 actors animating simultaneously on mobile and 16 on desktop; the initial encampment uses four. Under `prefers-reduced-motion: reduce`, do not move actors or advance frames: show one neutral frame per actor and schedule no animation work. Do not add a dependency or continuous per-NPC DOM/CSS animation.

### Ordinary city buildings

Deliver one day sprite for every style/shape combination below (20 files). These are separate building sprites, not a street scene. Use the shared camera, transparent background, lower-right baked shadow, and street-facing bottom edge. Keep architectural edges square to the image. The renderer selects by aspect ratio and fits without stretching.

| Filenames under `imap/assets/ordinary/` | Dimensions per filename | Purpose and technical restrictions |
|---|---|---|
| `brownstone-narrow.webp`, `brownstone-medium.webp`, `brownstone-wide.webp`, `brownstone-xwide.webp` | Respectively 160 × 544, 260 × 544, 400 × 544, 532 × 544 px; WebP alpha | Red/brown brick row houses, white window frames, stoops and cornices. |
| `office-narrow.webp`, `office-medium.webp`, `office-wide.webp`, `office-xwide.webp` | Respectively 160 × 544, 260 × 544, 400 × 544, 532 × 544 px; WebP alpha | Grey/beige mid-rise offices with ribbon windows and visible lobby entrance. |
| `glass-narrow.webp`, `glass-medium.webp`, `glass-wide.webp`, `glass-xwide.webp` | Respectively 160 × 544, 260 × 544, 400 × 544, 532 × 544 px; WebP alpha | Blue/teal glass towers; tallest facade type. Avoid mirrored text or logos. |
| `shophouse-narrow.webp`, `shophouse-medium.webp`, `shophouse-wide.webp`, `shophouse-xwide.webp` | Respectively 160 × 544, 260 × 544, 400 × 544, 532 × 544 px; WebP alpha | Two-to-four-storey mixed-use masonry with ground-floor shopfront and awning. No legible signage, prices, or brands. |
| `modern-narrow.webp`, `modern-medium.webp`, `modern-wide.webp`, `modern-xwide.webp` | Respectively 160 × 544, 260 × 544, 400 × 544, 532 × 544 px; WebP alpha | Light concrete/white contemporary apartments with large windows. No named people or readable interior details. |

The four sprite shapes correspond to nominal widths of 40, 65, 100, and 133 world units at a 136-unit nominal height. Existing lot dimensions vary; preserve each aspect ratio.

### Reusable map props

| Filename under `imap/assets/props/` | Dimensions / format | Perspective / transparency | Purpose and technical restrictions |
|---|---|---|---|
| `tree-round.webp` | 272 × 272; WebP alpha | Top-down; transparent outside canopy | Round deciduous tree, centered canopy; lower-right shadow remains within canvas. |
| `tree-oak.webp` | 272 × 272; WebP alpha | Top-down; transparent outside canopy | Dark oak/maple variant; same visual scale and anchor as round tree. |
| `tree-small.webp` | 208 × 208; WebP alpha | Top-down; transparent outside foliage | Small ornamental tree/shrub, also used in roof gardens. |
| `car-horizontal.webp` | 192 × 96; WebP alpha | Top-down; transparent outside vehicle | Neutral horizontal car, front faces right. Renderer flips it for left-bound traffic. No plate text or brand marks. |
| `car-vertical.webp` | 96 × 192; WebP alpha | Top-down; transparent outside vehicle | Neutral vertical car, front faces up. No plate text or brand marks. |
| `streetlight.webp` | 96 × 96; WebP alpha | Top-down; transparent outside fixture | Streetlight centered with head toward top. Night glow is rendered separately; don't bake a glow pool. |
| `bench.webp` | 112 × 40; WebP alpha | Top-down; transparent outside bench | Park bench aligned to the map axes. |
| `rooftop-hvac.webp` | 128 × 96; WebP alpha | Elevated top-down; transparent outside unit | Rooftop AC unit for vector-fallback roofs. |
| `rooftop-water-tank.webp` | 128 × 128; WebP alpha | Elevated top-down; transparent outside tank | Rooftop water tank for fallback roofs and compatible landmark details. |
| `satellite-dish.webp` | 160 × 160; WebP alpha | Top-down; transparent outside dish | Roof dish for the local-news landmark and fallback roofs. |

These canvas sizes correspond to 8× world-unit prop boxes. Keep the visual anchor centered so repeated instances land on existing coordinates.

### Character and profile visuals

| Filename and destination | Dimensions / format | Perspective / transparency | Purpose and technical restrictions |
|---|---|---|---|
| No file: SVG symbol `#imPerson` in `imap/imap.js` | 28 × 40 SVG viewBox; rendered at current map scale | Flat front-facing silhouette; vector transparency | Current citizen marker is a generic code-drawn figure; the local citizen has a separate gold ring. Keep it generic. No face, clothing variants, citizen identity, or replacement raster sprite is requested for beta. |
| No new portrait files | Existing profile/avatar URL is supplied by the existing citizen profile system | UI portrait, not map-perspective art | The iMap HUD may use the signed-in citizen's existing profile avatar. Do not duplicate or generate citizen-specific portrait files. Other-citizen map placement is Phase 7 and remains deferred. |

## Optional decorative assets

These improve variety or presentation but are not beta gates. Omit any item without changing map geometry or game rules.

| Filename pattern and destination | Dimensions / format | Perspective / transparency | Purpose and technical restrictions |
|---|---|---|---|
| `imap/assets/landmarks/*-night.webp` (one overlay per landmark) | Match its corresponding 640 × 772 day image; WebP alpha | Same camera and pixel alignment; transparent except lights/glow | Optional lit windows, signs and neon. Do not move edges, alter the structure, or bake in a complete opaque night scene. |
| `imap/assets/ordinary/<style>-<shape>-night.webp` (up to 20 overlays) | Match corresponding sprite exactly; WebP alpha | Same camera and pixel alignment; lights only | Optional windows/shopfront lights. Day art remains the source structure. |
| Additional ordinary variants, e.g. `<style>-<shape>-02.webp` | Match the selected shape's dimensions; WebP alpha | Same camera, bottom street edge | Optional neighborhood variety. Register each explicitly in `imap/imap-assets.js`; do not introduce new building styles or map lots. |
| `imap/assets/ground/city-base.webp` (optional alternative only) | 2800 × 4200 px; WebP opaque | Straight-down orthographic; no alpha | One complete ground-layer replacement. Must align exactly to the existing 1400 × 2100 map, roads, sidewalks, walking band, blocks and markings. Not part of the mandatory pack; use only after exporting the current layout guide. |

### Encounter category illustrations

The encounter UI already has category-color/glyph fallbacks. Images are decorative and never determine encounter type, content, choices, rewards, or outcomes. Existing manifest base is `imap/assets/encounters/`.

| Filename under `imap/assets/encounters/categories/` | Dimensions / format | Perspective / transparency | Purpose and technical restrictions |
|---|---|---|---|
| `trivia.webp` | 960 × 720 px minimum; WebP; opaque preferred | 4:3 landscape; safe centered composition | Optional generic trivia illustration. No question, answer, numbers, or text. |
| `moral.webp` | 960 × 720 px minimum; WebP; opaque preferred | 4:3 landscape; safe centered composition | Optional generic moral-dilemma illustration. No specific choice/outcome depicted. |
| `rare.webp` | 960 × 720 px minimum; WebP; opaque preferred | 4:3 landscape; safe centered composition | Optional rare-encounter illustration; no gameplay implications. |
| `moneytree.webp` | 960 × 720 px minimum; WebP; opaque preferred | 4:3 landscape; safe centered composition | Optional MoneyTree category illustration. No contribution amount, reward, prompt, or answer. |
| `financial.webp` | 960 × 720 px minimum; WebP; opaque preferred | 4:3 landscape; safe centered composition | Optional fallback art for the existing category slot. Its presence does not enable the category or authorize new financial gameplay. |
| `crime.webp` | 960 × 720 px minimum; WebP; opaque preferred | 4:3 landscape; safe centered composition | Optional neutral crime-category illustration. No actionable criminal method, victim depiction, or specific settlement outcome. |
| `social.webp` | 960 × 720 px minimum; WebP; opaque preferred | 4:3 landscape; safe centered composition | Slot exists in the manifest, but social encounters remain disabled/deferred. Do not produce for beta unless the phase is approved. |

All encounter art is cropped with `object-fit: cover` inside a portrait-first 4:3 display region (up to 30vh). Keep the focal subject centered and inside the middle 80% of the frame. No baked title, category label, choice text, UI, logos, or recognizable copyrighted characters. Item-specific files under `items/` are not requested until the server supplies an approved `art_key` catalog.

### Owner-supplied billboard artwork (runtime content, not packaged art)

| Filename and destination | Dimensions / format | Perspective / transparency | Purpose and technical restrictions |
|---|---|---|---|
| No repository file; Storage object `imap-billboards/ads/<uuid>.webp` | 144:98 aspect ratio; client output WebP, max 512 KiB | Flat/front-facing screen artwork; full-bleed, opaque output | Uploaded by an authorized owner for a day or optional night variant. The client center-crops and downscales to the screen ratio. Internal stable-key destinations are implemented. Owner-approved external HTTPS destinations are allowed in principle but are not available until the stable allowlist is implemented; arbitrary URLs are not accepted. Do not produce example ads as static assets. |

## Code-rendered visuals: no art production requested

- City geometry, road markings, walking squares and numbers, path lamps/glow, traffic motion, map labels, hotspots, POI circles/glyphs, lighting overlays, the self-avatar, zoom/recenter controls, HUD and panels are generated by existing SVG/HTML/CSS. The encampment has a simple SVG fallback at the same fixed decorative parcel until its commissioned raster loads. Ambient NPCs are independent decorative sprites and are not generated from citizen or presence data.
- Encounter glyphs, choices, results and MoneyTree response UI are generated from server data and code. Do not illustrate answers or outcomes.
- President information and community billboard content are live data layered over blank landmark screens. No president portrait, election seal, screen texture, or sample ad is part of this package.
- Phase 7 presence avatars/placement and Phase 8 building occupancy/chat artwork remain deferred with their owner decisions. Do not create named character art or building-chat interface assets in advance.

## Production handoff checklist

1. Deliver only the mandatory beta rows first; keep optional work in a separate directory or pull request so it cannot be mistaken for required runtime content.
2. Use the exact paths, lowercase filenames, dimensions/aspect ratios, and transparency rules above. Preserve alpha on map sprites; keep seamless textures opaque.
3. Do not flatten any SVG-generated map layer into the ground image. The map and encounter fallbacks must continue to work if every optional image is absent or fails to load.
4. Add delivered map sprites only through `imap/imap-assets.js`; add category art only through `imap/imap-encounter-assets.js`. Keep ambient NPC sheets independently registered from static decorations and multiplayer presence. Validate loading/fallback behavior with the existing local asset tests.
5. Keep separate day/night overlays pixel-aligned, and keep billboard screens clear for live content. Art production does not change approved gameplay, enable a disabled category, or resolve an owner decision.
