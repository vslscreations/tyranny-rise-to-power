> **Current takeover state:** all 80 delivered files are registered and byte-verified (46 approved base images, 30 approved lighting-only overlays, four NPC production candidates). Owner approved building-mounted billboard option B; the two old plaza concepts stay inactive. Local functionality is implemented; remote TEST rollout, authenticated acceptance and capacity verification remain pending. See [takeover status](IMAP_TAKEOVER_STATUS.md) and [closed-beta release checklist](IMAP_CLOSED_BETA_RELEASE_CHECKLIST.md). This entry supersedes historical pending-art/placement/external-destination statements below.

# iMap Asset Manifest

_Created 2026-11-24 (Phase 1C — asset integration architecture)._

This document lists every image iMap can use, with its size, perspective, placement and transparency rules. The machine-readable copy is **`imap/imap-assets.js`**. Image files go in **`imap/assets/`**.

Every asset is optional. If an entry has no `src`, or its file fails to load, iMap keeps the built-in vector artwork for that item. Artwork can therefore be added and tested one piece at a time.

---

## 1. Rules for every image

| Rule | Requirement |
|---|---|
| Format | **WebP with alpha** (preferred) or **PNG-24 with alpha**. sRGB. |
| Background | **Fully transparent** outside the subject. No background colour, no ground plane, no vignette. |
| Camera | **Elevated, nearly top-down, looking north**: the same camera for every asset. The roof is seen from above, and the **south (street-facing) facade** is visible below the roof. Think of a miniature city photographed from high up and slightly south. |
| Projection | **Orthographic / parallel**: vertical edges stay vertical and parallel. No perspective convergence, no fisheye, no isometric (45°) rotation. |
| Alignment | Buildings are **square to the streets**. Roof edges are horizontal and vertical in the image. Nothing rotated or tilted. |
| Facade height | The visible front facade takes up about **35–60% of the image height**; the roof takes up the rest. Taller buildings use more facade. |
| Lighting | Sun from the **upper-left (north-west)**. Daytime, neutral white balance. |
| Shadows | Soft contact shadow and cast shadow **baked into the image**, falling to the **lower-right**, kept inside the canvas. When artwork loads, iMap hides its own vector shadow for that building. |
| Text | **No text, numbers, logos with words, labels, prices, people or vehicles** in building images (except a landmark's own storefront sign, if wanted). Building labels, square numbers and billboard content are drawn live by iMap. |
| Edges | Crop tight. The image's bottom edge is the street edge of the lot. |
| Resolution | Building and texture sizes below are given at **4× world units** (good on 3× phone screens at normal zoom). 6× is the optional maximum for very sharp zoom. Props are given at 8× because they are small. |

### Night versions (`nightSrc`, optional)
- Same canvas size and framing as the day image, pixel-aligned with it.
- **Lights only**: lit windows, shopfronts, signs, neon, lamps and their glow. Everything else transparent.
- iMap darkens the city at night and fades this overlay in on top, so lights stay bright. A complete night painting is not used: approved overlays contain lights/glow only, composited above one global night tint to avoid double-darkening.

---

## 2. Functional buildings (landmarks)

Each landmark image covers its whole city block **including its sidewalk, plaza, lawn and trees**, but **not** the surrounding road. Default placement is the block rectangle below, and can be overridden in the manifest with `x, y, width, height`. The image is scaled to fit inside that box without stretching (centred).

Block size: **160 × 193 world units → recommended 640 × 772 px** (max 960 × 1158).

| Key | Building | File | Block (x, y) | Notes |
|---|---|---|---|---|
| `fakebook` | Fakebook | `landmarks/fakebook.webp` | 400, 600 | Modern glass office tower, blue glass, small front plaza. |
| `townhall` | Town Hall | `landmarks/town-hall.webp` | 620, 600 | Neoclassical: dome, columned portico facing south, front steps, lawn, flagpole. |
| `lucky7` | Lucky 7 | `landmarks/lucky7.webp` | 840, 600 | Casino: magenta/gold facade, marquee entrance with bulbs, red carpet. Night version should glow strongly. |
| `localnews` | Local News | `landmarks/local-news.webp` | 400, 849 | Broadcast office: satellite dishes and antenna mast on roof, news-ticker band (no readable text needed). |
| `presboard` | Presidential Billboard | `landmarks/presidential-billboard.webp` | 620, 849 | Plaza with a large billboard structure. **Screen area must be a flat, plain, front-facing rectangle** (dark grey). Set its position in the manifest `screen` field. Default screen: x 628, y 863, 144 × 98 units. |
| `store` | Store | `landmarks/store.webp` | 840, 849 | Supermarket: wide glass storefront, striped awning, rooftop HVAC and skylights. |
| `moneytree` | MoneyTree | `landmarks/moneytree.webp` | 400, 1098 | Green-glass office with a rooftop garden and one large tree. |
| `park` | Community Park | `landmarks/community-park.webp` | 620, 1098 | Lawn, paths, central fountain, benches, flower beds, trees. No buildings. |
| `nightclub` | Nightclub | `landmarks/nightclub.webp` | 840, 1098 | Dark building with purple/cyan neon and an entrance with a rope line. Night version should glow strongly. |
| `stocks` | Stock Exchange | `landmarks/stock-exchange.webp` | 400, 1347 | Classical stone building with columns and pediment. It stays locked: iMap draws the "Coming Soon" badge on top, so don't paint one. |
| `commboard` | Community Billboard | `landmarks/community-billboard.webp` | 620, 1347 | Same as the presidential billboard (different styling). Plain screen rectangle; set `screen` in the manifest. |
| `apartments` | Apartment Building | `landmarks/apartments.webp` | 840, 1347 | Tall brick residential building with balconies, entrance canopy, rooftop water tank. |

Night overlays: `landmarks/<same-name>-night.webp`.

**Billboard screens:** the screen content (president information, administrator ads) stays live and independent. When billboard artwork loads, iMap hides its vector frame and fits the live screen into the `screen` rectangle (world units). Measure that rectangle on the image and convert pixels to world units by dividing by 4 (at 4×) and adding the block x/y.

**Hotspots and labels** stay independent. Defaults: hotspot = block plus 4 units on each side; label = block centre (billboards: lower part of the block). Override with `hotspot: {x, y, width, height}` and `label: {x, y}` if the artwork needs it.

---

## 3. Ordinary buildings

Ordinary buildings fill 67 lots around the neighbourhood. Each lot has a **style** and a size. iMap picks the sprite of that style whose **shape (width ÷ height)** is closest to the lot, scales it to fit without stretching, and places it on the lot's street (bottom) edge.

Measured lot sizes: **width 37–133 units, depth 120–143 units** (shape 0.27–1.1).

Provide each style in **four widths** (recommended 4× sizes):

| Shape | World size (w × h) | Image px |
|---|---|---|
| Narrow | 40 × 136 | 160 × 544 |
| Medium | 65 × 136 | 260 × 544 |
| Wide | 100 × 136 | 400 × 544 |
| Extra-wide | 133 × 136 | 532 × 544 |

| Style key | Look | Files (suggested) |
|---|---|---|
| `brownstone` | Red/brown brick row houses, white window frames, front stoops, cornices. | `ordinary/brownstone-narrow.webp`, `-medium`, `-wide`, `-xwide` |
| `office` | Grey/beige mid-rise offices, ribbon windows, lobby entrance. | `ordinary/office-*.webp` |
| `glass` | Blue/teal glass towers (tallest facades). | `ordinary/glass-*.webp` |
| `shophouse` | 2–4 storey mixed use, ground-floor shops with awnings, warm masonry. | `ordinary/shophouse-*.webp` |
| `modern` | Light concrete/white contemporary apartments, large windows. | `ordinary/modern-*.webp` |

That's 20 day sprites (+ 20 optional night overlays). More variants per shape are welcome: identical shapes are chosen in turn, so variety increases automatically.

Manifest example:
```js
ordinary: {
  brownstone: [
    { src: 'ordinary/brownstone-narrow.webp', nightSrc: 'ordinary/brownstone-narrow-night.webp', width: 160, height: 544 },
    { src: 'ordinary/brownstone-wide.webp', width: 400, height: 544 },
  ],
}
```
`width` / `height` are the image's pixel size (only the ratio matters).

---

## 4. Props (reused everywhere)

Each prop image replaces **every copy** of that prop on the map. Canvas = the world-unit box below. The subject is centred, with transparent background and a baked lower-right shadow.

| Key | Prop | World box | Image px (8×) | Placement notes |
|---|---|---|---|---|
| `treeA` | Round deciduous tree, from above | 34 × 34 | 272 × 272 | Canopy centred; shadow toward lower-right. |
| `treeB` | Dark oak/maple | 34 × 34 | 272 × 272 | |
| `treeC` | Small ornamental tree / shrub | 26 × 26 | 208 × 208 | Also used in roof gardens. |
| `carH` | Car, top-down, **front facing right** | 24 × 12 | 192 × 96 | Neutral colour. One image is used for all horizontal cars (vector cars currently vary in colour). Moving traffic flips it for left-bound lanes. |
| `carV` | Car, top-down, **front facing up** | 12 × 24 | 96 × 192 | |
| `lamp` | Streetlight from above (base at centre, head up) | 12 × 12 | 96 × 96 | Night glow pool is drawn by iMap. |
| `bench` | Park bench | 14 × 5 | 112 × 40 | |
| `hvac` | Rooftop AC unit | 16 × 12 | 128 × 96 | Used on vector fallback roofs only. |
| `tank` | Rooftop water tank | 16 × 16 | 128 × 128 | |
| `dish` | Satellite dish | 20 × 20 | 160 × 160 | |

Suggested files: `props/tree-round.webp`, `props/tree-oak.webp`, `props/tree-small.webp`, `props/car-horizontal.webp`, `props/car-vertical.webp`, `props/streetlight.webp`, `props/bench.webp`, `props/rooftop-hvac.webp`, `props/rooftop-water-tank.webp`, `props/satellite-dish.webp`.

**Batch 2B registration (2026-12-02):** all ten listed props and all five textures are registered in `imap/imap-assets.js`; supplied dimensions match this manifest. The presidential and community billboard artwork remains intentionally unregistered pending placement review. Ordinary-building sprites also remain unregistered.

**Billboard placement review (investigation only, 2026-12-02):** the existing presidential and community blocks are `(620,849)` and `(620,1347)`, each `160 × 193` world units; no map geometry, hotspots, labels, or screen rectangles were changed. The unregistered presidential concept is `620 × 849` (about `0.73` aspect) and nearly fits the current block, though its screen still needs a measured override. The community concept is `620 × 1347` (about `0.46` aspect); fitting it inside the current block yields only about `89` world units of artwork width, far narrower than the default `144`-unit screen. Enlarging it to the default screen width would exceed the block height and intrude into neighboring geometry. No spare same-size functional landmark slot exists in the fixed 3×4 grid. Recommendation: retain both vector fallbacks and existing locations until the owner approves either revised community artwork/screen dimensions or a map-layout change. This is not a placement approval.

---

## 5. Ground textures (roads and sidewalks)

Seamlessly **tileable**, viewed straight down, **no markings** (lane lines, crosswalks and curbs are drawn live by iMap). `tile` in the manifest is the size of one repeat in world units.

| Key | Surface | Default tile (units) | Image px |
|---|---|---|---|
| `asphalt` | Road asphalt, subtle wear | 64 × 64 | 256 × 256 |
| `sidewalk` | Concrete sidewalk slabs | 32 × 32 | 128 × 128 |
| `pavers` | Warm brick pavers (walking-path band) | 48 × 48 | 192 × 192 |
| `plaza` | Light stone plaza paving | 40 × 40 | 160 × 160 |
| `lawn` | Mown grass | 48 × 48 | 192 × 192 |

Files: `textures/<key>.webp`. These are opaque (no transparency needed).

**Optional:** `ground.src`, one painted base-terrain image of the whole city floor, **1400 × 2100 units → 2800 × 4200 px** (2×). It replaces all vector roads, markings and sidewalks. It must keep the walking band, blocks and streets exactly where they are today (ask for a layout guide exported from iMap before painting). Usually the tileable textures are the better choice.

---

## 6. Never in artwork (always live)

- The 40 walking squares and their numbers.
- Citizen avatars.
- Building labels and icons, and the Stock Exchange "Coming Soon" badge.
- Billboard screen content (president info, ads).
- HUD, buttons and panels.
- Tap areas (hotspots).

---

## 7. How to add artwork (developer)

1. Save the file in `imap/assets/<folder>/<name>.webp`.
2. In `imap/imap-assets.js`, set that entry's `src` (and `nightSrc` if you have one). For ordinary buildings, add an object with `src`, `width` and `height` to the style's list.
3. Reload. To compare with the vector art, add `?imapAssets=off` to the page address.
4. To check what loaded, open the browser console and run `TyrannyIMap.assets.status()`. `"loaded"` means the artwork is showing; `"fallback"` means the file failed to load and vector art is shown (the console explains why). `TyrannyIMap.assets.validate()` checks the manifest for mistakes.

## Encounter artwork (Phase 3C, optional)
- **Manifest:** `imap/imap-encounter-assets.js` (`window.TyrannyIMapEncounterAssets`); files go under `imap/assets/encounters/`.
- **Lookup:** `items[art_key]` (encounter-specific; needs a server `art_key`, not sent yet) → `categories[category]` → built-in fallback (category gradient + glyph). Missing or broken files fall back silently and never affect gameplay.
- **Format:** WebP, 4:3 landscape, at least 960 × 720, no baked-in text (title and choices are drawn live), safe centre composition (the frame crops slightly on narrow phones).
- **Category files:** `categories/trivia.webp`, `moral.webp`, `rare.webp` (`moneytree`, `financial`, `crime` and `social` for later phases).
