// City plan for the full iMap prototype (metres; x = east, z = south, y = up).
// This file is the contract between gameplay and rendering. Gameplay speaks in square numbers
// (1–40, unchanged order and laps) and landmark keys (unchanged GEO.LOCATIONS keys and app ids);
// the renderer looks them up here. Nothing here changes a rule.

/* ------------------------------ street grid ------------------------------ */
// Ring road around the central district = the two "ring" lines on each axis.
export const RING = { x: 105.5, z: 153.5, w: 13 };
export const NS = [
  { x: -360, w: 12, walk: 4.5 }, { x: -230, w: 12, walk: 4.5 },
  { x: -RING.x, w: RING.w, walk: 4.5, ring: true, name: 'West Ring Road' },
  { x: 35, w: 12, walk: 4.5, name: 'Capitol Way' },
  { x: RING.x, w: RING.w, walk: 4.5, ring: true, name: 'East Ring Road' },
  { x: 230, w: 12, walk: 4.5 }, { x: 360, w: 12, walk: 4.5 },
];
export const EW = [
  { z: -420, w: 12, walk: 4.5 }, { z: -290, w: 12, walk: 4.5 },
  { z: -RING.z, w: RING.w, walk: 4.5, ring: true, name: 'North Ring Road' },
  { z: 0, w: 16, walk: 4.5, avenue: true, name: 'Liberty Avenue' },
  { z: RING.z, w: RING.w, walk: 4.5, ring: true, name: 'South Ring Road' },
  { z: 290, w: 12, walk: 4.5 }, { z: 420, w: 12, walk: 4.5 },
];
export const EXTENT = { x0: -470, x1: 470, z0: -520, z1: 520 };

/* --------------------- the walking promenade (route) --------------------- */
// A continuous 6 m concrete promenade on the district side of the ring road. Its centre line is a
// rectangle; squares sit on it at a uniform 24 m spacing. Corners are squares 4, 16, 24, 36 (as in
// the current game). Seen from the default camera the loop runs clockwise, starting near the
// encampment on the south side.
export const STEP = 24;
export const ROUTE = { x: 96, z: 144, width: 6 };          // centre-line half extents
export const PROMENADE = { x0: -99, x1: 99, z0: -147, z1: 147 };       // outer curb (ring-road edge)
export const DISTRICT = { x0: -93, x1: 93, z0: -141, z1: 141 };        // inner edge (lots start here)

export const SQUARES = {};
{
  const X = ROUTE.x, Z = ROUTE.z, S = STEP;
  SQUARES[36] = { p: [X, Z] };
  const bottom = [37, 38, 39, 40, 1, 2, 3, 4];                // westward along the south side
  bottom.forEach((n, i) => { SQUARES[n] = { p: [X - (i + 1) * S, Z] }; });
  for (let i = 1; i <= 12; i++) SQUARES[4 + i] = { p: [-X, Z - i * S] };      // 5..16 northward (west side)
  for (let i = 1; i <= 8; i++) SQUARES[16 + i] = { p: [-X + i * S, -Z] };     // 17..24 eastward (north side)
  for (let i = 1; i <= 11; i++) SQUARES[24 + i] = { p: [X, -Z + i * S] };     // 25..35 southward (east side)
  SQUARES[1].start = true;
}
export const SQUARE_COUNT = 40;
export const nextSquare = (n) => (n % SQUARE_COUNT) + 1;
export const SIDEWALK_Y = 0.15;

/* ------------------------------ camera ------------------------------ */
// Shared by renderer and landmark signage (signs and billboards face the gameplay camera).
export const CAMERA = { azimuthDeg: 22, elevationDeg: 50 };

/* ------------------------------ landmarks ------------------------------ */
// key = imap.js GEO.LOCATIONS key (unchanged); site = reserved ground (tight: building + forecourt);
// hit = tap volume; label = pin anchor. Everything else in the district is ordinary infill.
// Stock Exchange glyph (vector; matches the phone's stock-market.svg chart). Static markup, never user data.
export const STOCK_ICON_SVG = '<svg class="ic-stock" viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" focusable="false"><path d="M4 20h16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".55"/><path d="M5.5 17.5v-4h3v4zM10.5 17.5v-7h3v7zM15.5 17.5V8h3v9.5z" fill="currentColor" opacity=".8"/><path d="m4.5 11 4-3.2 3.4 1.2L19.5 4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.6 4h3.9v3.9" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
export const LANDMARKS = {
  townhall:  { name: 'Presidential Tower', appId: 'voting', icon: '⚖', purpose: 'Voting Booth and political activity. Public chat is planned.', site: { x0: -40, x1: 16, z0: -100, z1: -36 }, hit: { x0: -34, x1: 10, z0: -98, z1: -50, h: 112 }, label: [-12, 26, -64] },
  stocks:    { name: 'Stock Exchange', appId: 'stockmarket', icon: '', iconSvg: STOCK_ICON_SVG, purpose: 'Buy and sell shares in city companies.', site: { x0: -83, x1: -52, z0: -60, z1: -12.5 }, hit: { x0: -81, x1: -54, z0: -58, z1: -18, h: 24 }, label: [-67, 25, -24] },
  apartments:{ name: 'Apartment Building', appId: null, icon: '⌂', purpose: 'Residential building. Functionality is still being designed.', soon: true, site: { x0: -83, x1: -52, z0: -120, z1: -88 }, hit: { x0: -81, x1: -54, z0: -118, z1: -90, h: 30 }, label: [-67, 31, -92] },
  fakebook:  { name: 'Fakebook', appId: 'social', icon: 'f', purpose: 'Social media — share posts, follow citizens and chat.', site: { x0: 50, x1: 90, z0: -62, z1: -12.5 }, hit: { x0: 52, x1: 88, z0: -60, z1: -20, h: 58 }, label: [70, 60, -26] },
  localnews: { name: 'Local News', appId: 'localnews', icon: '▤', purpose: 'Read the latest stories from around the city.', site: { x0: 50, x1: 90, z0: -126, z1: -86 }, hit: { x0: 52, x1: 86, z0: -122, z1: -88, h: 48 }, label: [69, 50, -90] },
  lucky7:    { name: 'Lucky 7', appId: 'lucky7', icon: '7', purpose: 'The city casino.', site: { x0: -83, x1: -37, z0: 12.5, z1: 58 }, hit: { x0: -80, x1: -40, z0: 16, z1: 56, h: 32 }, label: [-60, 33, 52] },
  nightclub: { name: 'Club Tyranny', appId: null, icon: '♫', purpose: 'Social gatherings and public chat.', soon: true, site: { x0: -83, x1: -52, z0: 84, z1: 128 }, hit: { x0: -80, x1: -53, z0: 86, z1: 124, h: 22 }, label: [-66, 23, 120] },
  park:      { name: 'Community Park', appId: null, icon: '❀', purpose: 'Public gathering and social interaction.', soon: true, site: { x0: -38, x1: 12, z0: 88, z1: 141 }, hit: { x0: -36, x1: 10, z0: 90, z1: 139, h: 6 }, label: [-13, 9, 114] },
  moneytree: { name: 'MoneyTree', appId: 'moneytree', icon: '♣', purpose: 'Earn money by contributing to discussions.', site: { x0: 50, x1: 88, z0: 14, z1: 56 }, hit: { x0: 50, x1: 88, z0: 18, z1: 54, h: 44 }, label: [69, 46, 52] },
  store:     { name: 'Store', appId: 'store', icon: '🛒', purpose: 'Shopping and asset purchases.', site: { x0: 50, x1: 90, z0: 90, z1: 134 }, hit: { x0: 50, x1: 90, z0: 92, z1: 128, h: 14 }, label: [70, 15, 126] },
  // Standalone street billboards (approved billboard functions), outside the promenade, facing the camera.
  presboard: { name: 'Presidential Billboard', appId: null, icon: '★', purpose: 'Shows the current president once live results are connected.', billboard: { x: -12, z: -67.2, base: SIDEWALK_Y + 78.9, w: 30, h: 12, lift: 1.6, rotY: 0 }, site: null },
  commboard: { name: 'Community Billboard', appId: null, icon: '✦', purpose: 'Community advertising, managed by administrators.', billboard: { x: 70, z: 108, base: SIDEWALK_Y + 10.5, w: 30, h: 12, lift: 3.4, rotY: CAMERA.azimuthDeg * Math.PI / 180 }, site: null },
};
// Rooftop billboards (on the Presidential Tower and the Store): tap volume and pin follow the board.
for (const l of Object.values(LANDMARKS)) if (l.billboard) { const b = l.billboard; l.hit = { x0: b.x - b.w / 2, x1: b.x + b.w / 2, z0: b.z - 2, z1: b.z + 2, h: b.lift + b.h, y0: b.base }; l.label = [b.x + (b.w / 2 - 1) * Math.cos(b.rotY), b.base + b.lift + b.h + 1.5, b.z - (b.w / 2 - 1) * Math.sin(b.rotY)]; }

// Reserved parcels the ordinary-building generator leaves free.
export const RESERVED = [
  ...Object.entries(LANDMARKS).filter(([, l]) => l.site).map(([id, l]) => ({ id, ...l.site })),
  // landscaped buffers inside the north and west promenade so buildings never hide the route
  { id: 'greenway-north', x0: -93, x1: 93, z0: -141, z1: -133 },
  { id: 'greenway-west', x0: -93, x1: -85, z0: -141, z1: 141 },
  // homeless encampment across the South Ring Road from square 1 (start)
  { id: 'encampment', x0: -60, x1: 6, z0: 164.5, z1: 198 },
];
export const ENCAMPMENT = RESERVED.find((r) => r.id === 'encampment');

// Camera may pan within this rectangle.
export const PAN_BOUNDS = { x0: -170, x1: 170, z0: -200, z1: 230 };


