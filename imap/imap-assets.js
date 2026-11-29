/*
 * iMap artwork manifest.
 *
 * Every entry is optional. `src: null` (or a file that fails to load) keeps the
 * built-in vector artwork for that item, so artwork can be added one piece at a time.
 *
 * File names are relative to `basePath` (imap/assets/). Use transparent PNG or WebP.
 * Production art requirements: docs/imap/IMAP_ASSET_PRODUCTION_MANIFEST.md
 *
 * Coordinates are iMap world units (the city is 1400 × 2100 units).
 * Artwork never contains walking squares, labels, billboard screen content,
 * avatars or HUD: those are drawn live on top.
 */
window.TyrannyIMapAssets = {
  version: 1,
  basePath: './imap/assets/',

  /* Optional single base-terrain image (roads + sidewalks) covering the whole
     1400 × 2100 world. Usually leave null and use the tileable textures below. */
  ground: { src: null },

  /* Tileable textures. `tile` = size of one repeat in world units. */
  textures: {
    asphalt:  { src: 'textures/asphalt.webp', tile: [64, 64] },
    sidewalk: { src: 'textures/sidewalk.webp', tile: [32, 32] },
    pavers:   { src: 'textures/pavers.webp', tile: [48, 48] },
    plaza:    { src: 'textures/plaza.webp', tile: [40, 40] },
    lawn:     { src: 'textures/lawn.webp', tile: [48, 48] },
  },

  /* Reusable props. Each replaces every copy of that prop on the map. */
  props: {
    treeA: { src: 'props/tree-round.webp' },
    treeB: { src: 'props/tree-oak.webp' },
    treeC: { src: 'props/tree-small.webp' },
    carH:  { src: 'props/car-horizontal.webp' },
    carV:  { src: 'props/car-vertical.webp' },
    lamp:  { src: 'props/streetlight.webp' },
    bench: { src: 'props/bench.webp' },
    hvac:  { src: 'props/rooftop-hvac.webp' },
    tank:  { src: 'props/rooftop-water-tank.webp' },
    dish:  { src: 'props/satellite-dish.webp' },
  },

  /* Functional buildings. Optional per entry:
       src, nightSrc            artwork and night-lights overlay
       x, y, width, height      placement (defaults to the city block)
       z                        rendering order (default: bottom edge)
       hotspot {x,y,width,height}, label {x,y}, screen {x,y,width,height} (billboards) */
  landmarks: {
    fakebook:   { src: 'landmarks/fakebook.webp', nightSrc: 'landmarks/fakebook-night.webp' },
    townhall:   { src: 'landmarks/presidential-tower.webp', nightSrc: 'landmarks/presidential-tower-night.webp' },
    lucky7:     { src: 'landmarks/lucky7.webp', nightSrc: 'landmarks/lucky7-night.webp' },
    localnews:  { src: 'landmarks/local-news.webp', nightSrc: 'landmarks/local-news-night.webp' },
    presboard:  { src: null, nightSrc: null, mount: 'building', host: 'townhall', screen: { x: 660, y: 695, width: 80, height: 80 * 98 / 144 }, hotspot: { x: 658, y: 693, width: 84, height: 80 * 98 / 144 + 4 } }, // landmarks/presidential-billboard.webp (+ screen rect)
    store:      { src: 'landmarks/store.webp', nightSrc: 'landmarks/store-night.webp' },
    moneytree:  { src: 'landmarks/moneytree.webp', nightSrc: 'landmarks/moneytree-night.webp' },
    park:       { src: 'landmarks/community-park.webp', nightSrc: 'landmarks/community-park-night.webp' },
    nightclub:  { src: 'landmarks/nightclub.webp', nightSrc: 'landmarks/nightclub-night.webp' },
    stocks:     { src: 'landmarks/stock-exchange.webp', nightSrc: 'landmarks/stock-exchange-night.webp' },
    commboard:  { src: null, nightSrc: null, mount: 'building', host: 'store', screen: { x: 888, y: 869, width: 64, height: 64 * 98 / 144 }, hotspot: { x: 886, y: 867, width: 68, height: 64 * 98 / 144 + 4 } }, // landmarks/community-billboard.webp (+ screen rect)
    apartments: { src: 'landmarks/apartments.webp', nightSrc: 'landmarks/apartments-night.webp' },
  },

  /* Ordinary (non-functional) buildings, by style. Add any number of sprites per style:
       { src: 'ordinary/brownstone-01.webp', nightSrc: 'ordinary/brownstone-01-night.webp', width: 320, height: 300 }
     width/height are the image's pixel size; they are used to pick the sprite whose
     shape best fits each lot. Sprites are scaled to fit, never stretched, and sit on
     the street (bottom) edge of the lot. */
  ordinary: {
    brownstone: [
      { src: 'ordinary/brownstone-narrow.webp', nightSrc: 'ordinary/brownstone-narrow-night.webp', width: 160, height: 544, sourceRect: {"x": 10, "y": 4, "width": 139, "height": 540} },
      { src: 'ordinary/brownstone-medium.webp', nightSrc: 'ordinary/brownstone-medium-night.webp', width: 260, height: 544, sourceRect: {"x": 8, "y": 4, "width": 243, "height": 540} },
      { src: 'ordinary/brownstone-wide.webp', nightSrc: 'ordinary/brownstone-wide-night.webp', width: 400, height: 544, sourceRect: {"x": 2, "y": 11, "width": 396, "height": 533} },
      { src: 'ordinary/brownstone-xwide.webp', nightSrc: 'ordinary/brownstone-xwide-night.webp', width: 532, height: 544, sourceRect: {"x": 2, "y": 33, "width": 528, "height": 511} },
    ],
    office: [
      { src: 'ordinary/office-narrow.webp', nightSrc: 'ordinary/office-narrow-night.webp', width: 160, height: 544, sourceRect: {"x": 12, "y": 4, "width": 135, "height": 540} },
      { src: 'ordinary/office-medium.webp', nightSrc: 'ordinary/office-medium-night.webp', width: 260, height: 544, sourceRect: {"x": 2, "y": 22, "width": 256, "height": 522} },
      { src: 'ordinary/office-wide.webp', nightSrc: 'ordinary/office-wide-night.webp', width: 400, height: 544, sourceRect: {"x": 2, "y": 44, "width": 396, "height": 500} },
      { src: 'ordinary/office-xwide.webp', nightSrc: 'ordinary/office-xwide-night.webp', width: 532, height: 544, sourceRect: {"x": 2, "y": 62, "width": 528, "height": 482} },
    ],
    glass: [
      { src: 'ordinary/glass-narrow.webp', nightSrc: 'ordinary/glass-narrow-night.webp', width: 160, height: 544, sourceRect: {"x": 11, "y": 4, "width": 138, "height": 540} },
      { src: 'ordinary/glass-medium.webp', nightSrc: 'ordinary/glass-medium-night.webp', width: 260, height: 544, sourceRect: {"x": 15, "y": 4, "width": 229, "height": 540} },
      { src: 'ordinary/glass-wide.webp', nightSrc: 'ordinary/glass-wide-night.webp', width: 400, height: 544, sourceRect: {"x": 2, "y": 8, "width": 396, "height": 536} },
      { src: 'ordinary/glass-xwide.webp', nightSrc: 'ordinary/glass-xwide-night.webp', width: 532, height: 544, sourceRect: {"x": 5, "y": 4, "width": 522, "height": 540} },
    ],
    shophouse: [
      { src: 'ordinary/shophouse-narrow.webp', nightSrc: 'ordinary/shophouse-narrow-night.webp', width: 160, height: 544, sourceRect: {"x": 12, "y": 4, "width": 136, "height": 540} },
      { src: 'ordinary/shophouse-medium.webp', nightSrc: 'ordinary/shophouse-medium-night.webp', width: 260, height: 544, sourceRect: {"x": 7, "y": 4, "width": 245, "height": 540} },
      { src: 'ordinary/shophouse-wide.webp', nightSrc: 'ordinary/shophouse-wide-night.webp', width: 400, height: 544, sourceRect: {"x": 7, "y": 4, "width": 385, "height": 540} },
      { src: 'ordinary/shophouse-xwide.webp', nightSrc: 'ordinary/shophouse-xwide-night.webp', width: 532, height: 544, sourceRect: {"x": 2, "y": 39, "width": 528, "height": 505} },
    ],
    modern: [
      { src: 'ordinary/modern-narrow.webp', nightSrc: 'ordinary/modern-narrow-night.webp', width: 160, height: 544, sourceRect: {"x": 9, "y": 4, "width": 142, "height": 540} },
      { src: 'ordinary/modern-medium.webp', nightSrc: 'ordinary/modern-medium-night.webp', width: 260, height: 544, sourceRect: {"x": 3, "y": 4, "width": 253, "height": 540} },
      { src: 'ordinary/modern-wide.webp', nightSrc: 'ordinary/modern-wide-night.webp', width: 400, height: 544, sourceRect: {"x": 2, "y": 12, "width": 396, "height": 532} },
      { src: 'ordinary/modern-xwide.webp', nightSrc: 'ordinary/modern-xwide-night.webp', width: 532, height: 544, sourceRect: {"x": 2, "y": 19, "width": 528, "height": 525} },
    ],
  },

  decorations: {
    homelessEncampment: { src: 'decorations/homeless-encampment.webp', x: 632, y: 222, width: 136, height: 133, layer: 'props' },
  },

  ambientNpcs: {
    homelessSeatedIdle: { src: 'ambient-npcs/homeless-seated-idle.png' }, // ambient-npcs/homeless-seated-idle.png (4 × 1 frames)
    homelessCartPush: { src: 'ambient-npcs/homeless-cart-push.png' }, // ambient-npcs/homeless-cart-push.png (8 × 4 frames)
    homelessStandingIdle: { src: 'ambient-npcs/homeless-standing-idle.png' }, // ambient-npcs/homeless-standing-idle.png (4 × 1 frames)
    homelessShelterWalk: { src: 'ambient-npcs/homeless-shelter-walk.png' }, // ambient-npcs/homeless-shelter-walk.png (8 × 4 frames)
  },
};
