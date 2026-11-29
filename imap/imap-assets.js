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
    asphalt:  { src: null, tile: [64, 64] },   // textures/asphalt.webp
    sidewalk: { src: null, tile: [32, 32] },   // textures/sidewalk.webp
    pavers:   { src: null, tile: [48, 48] },   // textures/pavers.webp   (walking band)
    plaza:    { src: null, tile: [40, 40] },   // textures/plaza.webp
    lawn:     { src: null, tile: [48, 48] },   // textures/lawn.webp
  },

  /* Reusable props. Each replaces every copy of that prop on the map. */
  props: {
    treeA: { src: null }, // props/tree-round.webp
    treeB: { src: null }, // props/tree-oak.webp
    treeC: { src: null }, // props/tree-small.webp
    carH:  { src: null }, // props/car-horizontal.webp (front of car faces right)
    carV:  { src: null }, // props/car-vertical.webp   (front of car faces up)
    lamp:  { src: null }, // props/streetlight.webp
    bench: { src: null }, // props/bench.webp
    hvac:  { src: null }, // props/rooftop-hvac.webp
    tank:  { src: null }, // props/rooftop-water-tank.webp
    dish:  { src: null }, // props/satellite-dish.webp
  },

  /* Functional buildings. Optional per entry:
       src, nightSrc            artwork and night-lights overlay
       x, y, width, height      placement (defaults to the city block)
       z                        rendering order (default: bottom edge)
       hotspot {x,y,width,height}, label {x,y}, screen {x,y,width,height} (billboards) */
  landmarks: {
    fakebook:   { src: null, nightSrc: null }, // landmarks/fakebook.webp
    townhall:   { src: 'landmarks/presidential-tower.webp', nightSrc: null },
    lucky7:     { src: null, nightSrc: null }, // landmarks/lucky7.webp
    localnews:  { src: null, nightSrc: null }, // landmarks/local-news.webp
    presboard:  { src: null, nightSrc: null }, // landmarks/presidential-billboard.webp (+ screen rect)
    store:      { src: null, nightSrc: null }, // landmarks/store.webp
    moneytree:  { src: null, nightSrc: null }, // landmarks/moneytree.webp
    park:       { src: null, nightSrc: null }, // landmarks/community-park.webp
    nightclub:  { src: null, nightSrc: null }, // landmarks/nightclub.webp
    stocks:     { src: null, nightSrc: null }, // landmarks/stock-exchange.webp
    commboard:  { src: null, nightSrc: null }, // landmarks/community-billboard.webp (+ screen rect)
    apartments: { src: null, nightSrc: null }, // landmarks/apartments.webp
  },

  /* Ordinary (non-functional) buildings, by style. Add any number of sprites per style:
       { src: 'ordinary/brownstone-01.webp', nightSrc: 'ordinary/brownstone-01-night.webp', width: 320, height: 300 }
     width/height are the image's pixel size; they are used to pick the sprite whose
     shape best fits each lot. Sprites are scaled to fit, never stretched, and sit on
     the street (bottom) edge of the lot. */
  ordinary: {
    brownstone: [],
    office: [],
    glass: [],
    shophouse: [],
    modern: [],
  },

  decorations: {
    homelessEncampment: { src: 'decorations/homeless-encampment.webp', x: 632, y: 222, width: 136, height: 133, layer: 'props' },
  },

  ambientNpcs: {
    homelessSeatedIdle: { src: null }, // ambient-npcs/homeless-seated-idle.png (4 × 1 frames)
    homelessCartPush: { src: null }, // ambient-npcs/homeless-cart-push.png (8 × 4 frames)
    homelessStandingIdle: { src: null }, // ambient-npcs/homeless-standing-idle.png (4 × 1 frames)
    homelessShelterWalk: { src: null }, // ambient-npcs/homeless-shelter-walk.png (8 × 4 frames)
  },
};
