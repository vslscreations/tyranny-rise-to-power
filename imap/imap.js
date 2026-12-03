/*
 * iMap — Phase 1C (asset integration architecture).
 *
 * Artwork: buildings, props and ground textures can be replaced by transparent
 * PNG/WebP images listed in imap/imap-assets.js. The vector art below is the
 * fallback and is frozen (no further vector detail; developer decision #22).
 *
 * Presentation only: no database writes, no rewards, no saved walking state.
 * Player stats shown in the HUD are read from data the phone UI already loaded
 * from Supabase (balance, level, XP). Anything without a live source yet shows "—".
 *
 * SVG layers (bottom → top), all inside one transformed stage so they stay in sync:
 *   ground · shadows · buildings(asset slots) · props · ambient NPCs · path · traffic
 *   · lighting(tint) · glow · billboards · labels · avatars · hotspots
 *   — then the HTML HUD / sheets.
 */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Game clock (pure, testable)                                         */
  /* One in-game day = 4 real hours. Derived from UTC so every device    */
  /* shows the same time; a server time offset can be added later.       */
  /* ------------------------------------------------------------------ */
  const CLOCK = (() => {
    const REAL_MS_PER_GAME_DAY = 4 * 60 * 60 * 1000;
    const EPOCH_UTC_MS = Date.UTC(2026, 0, 1, 0, 0, 0); // game 12:00 AM aligns with real 00:00 UTC
    const DAYLIGHT_START = 6;  // proposed default: 6 AM
    const DAYLIGHT_END = 18;   // proposed default: 6 PM
    const TWILIGHT_HOURS = 1;  // fade length either side of sunrise / sunset

    function gameTime(nowMs = Date.now(), offsetMs = 0) {
      const elapsed = nowMs + offsetMs - EPOCH_UTC_MS;
      const into = ((elapsed % REAL_MS_PER_GAME_DAY) + REAL_MS_PER_GAME_DAY) % REAL_MS_PER_GAME_DAY;
      const minutes = (into / REAL_MS_PER_GAME_DAY) * 1440;
      const hour = Math.floor(minutes / 60);
      const minute = Math.floor(minutes % 60);
      return { minutes, hour, minute, isDaylight: hour >= DAYLIGHT_START && hour < DAYLIGHT_END };
    }
    // 0 = full daylight, 1 = full night. Smooth fades around sunrise and sunset.
    function darkness(minutes) {
      const h = minutes / 60, t = TWILIGHT_HOURS;
      if (h >= DAYLIGHT_START + t / 2 && h < DAYLIGHT_END - t / 2) return 0;
      if (h < DAYLIGHT_START - t / 2 || h >= DAYLIGHT_END + t / 2) return 1;
      if (h < 12) return 1 - (h - (DAYLIGHT_START - t / 2)) / t;
      return (h - (DAYLIGHT_END - t / 2)) / t;
    }
    // Warm sunrise/sunset glow, peaks at the horizon hours.
    function warmth(minutes) {
      const h = minutes / 60;
      const near = Math.min(Math.abs(h - DAYLIGHT_START), Math.abs(h - DAYLIGHT_END));
      return Math.max(0, 1 - near / 1.25);
    }
    function format({ hour, minute }) {
      const h12 = hour % 12 === 0 ? 12 : hour % 12;
      return `${h12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
    }
    return { REAL_MS_PER_GAME_DAY, EPOCH_UTC_MS, DAYLIGHT_START, DAYLIGHT_END, gameTime, darkness, warmth, format };
  })();

  /* ------------------------------------------------------------------ */
  /* Walking geometry and visual street layout                                   */
  /* ------------------------------------------------------------------ */
  function facadeMatrix(grade, centerX) { return `matrix(1 ${grade} 0 1 0 ${-grade * centerX})`; }
  const GEO = (() => {
    const W = 1400, H = 2100;
    const L = 270, R = 1130, T = 470, B = 1670; // walking loop centre line
    const SQ = 78;
    const BAND = 34;
    const SQUARE_COUNT = 40;

    const topX = Array.from({ length: 8 }, (_, i) => L + 80 + i * 100);
    const sideY = Array.from({ length: 12 }, (_, i) => Math.round(T + 80 + (i * (B - T - 160)) / 11));

    const squares = [];
    for (let n = 1; n <= SQUARE_COUNT; n++) {
      let x, y, side;
      if (n <= 4) { x = topX[3 + n]; y = T; side = 'top'; }
      else if (n <= 16) { x = R; y = sideY[n - 5]; side = 'right'; }
      else if (n <= 24) { x = topX[24 - n]; y = B; side = 'bottom'; }
      else if (n <= 36) { x = L; y = sideY[36 - n]; side = 'left'; }
      else { x = topX[n - 37]; y = T; side = 'top'; }
      squares.push({ n, x, y, side });
    }
    const corners = { 4: [R - 22, T + 22], 16: [R - 22, B - 22], 24: [L + 22, B - 22], 36: [L + 22, T + 22] };
    const nextSquare = (n) => (n % SQUARE_COUNT) + 1;

    // Local street levels run across a gently bending boulevard. East and west
    // intersections are staggered, so small blocks meet the avenue at T-junctions.
    const grade = .30;
    const spine = level => 812 - (level - 800) * .26 + Math.max(0, level - 1100) * .12;
    const streetY = (level, x) => level + grade * (x - 700);
    const facade = site => facadeMatrix(grade, site.x + site.w / 2);
    // Widths are shares of a whole street frontage. Neighbours meet at their party wall.
    const streets = [
      { side: 'west', level: 835, tenants: [['office',73], ['fakebook',126], ['shophouse',57], ['townhall',184], ['modern',59]] },
      { side: 'east', level: 778, tenants: [['glass',65], ['lucky7',142], ['office',68]] },
      { side: 'west', level: 1065, tenants: [['brownstone',78], ['localnews',139], ['office',65], ['moneytree',121]] },
      { side: 'east', level: 1030, tenants: [['modern',74], ['store',141], ['shophouse',79], ['glass',63]] },
      { side: 'west', level: 1302, tenants: [['shophouse',65], ['stocks',131], ['brownstone',72], ['office',63]] },
      { side: 'east', level: 1217, tenants: [['park',158], ['brownstone',67], ['modern',84], ['shophouse',71]] },
      { side: 'west', level: 1536, tenants: [['modern',64], ['apartments',121], ['brownstone',69], ['shophouse',59]] },
      { side: 'east', level: 1476, tenants: [['glass',79], ['shophouse',64], ['nightclub',137], ['modern',72], ['office',70]] },
    ];
    const support = [], byKey = {};
    // Visible bounds of the approved landmark masters, in their 640 × 772 cells.
    const landmarkCrops = { fakebook: [52,16,536,756], townhall: [0,0,640,763], lucky7: [8,47,624,725],
      localnews: [19,16,602,756], store: [8,161,624,611], moneytree: [45,16,549,756], stocks: [8,34,624,738],
      park: [8,20,624,752], apartments: [80,16,480,756], nightclub: [24,16,591,756] };
    function addSupport(id, arch, x, level, w, h) {
      const bottom = streetY(level, x + w / 2);
      support.push({ id, arch, x, y: bottom - h, w, h });
    }
    streets.forEach((street, index) => {
      const west = street.side === 'west';
      const junction = spine(street.level);
      const left = west ? 298 : junction + 37, right = west ? junction - 38 : 1102;
      Object.assign(street, { left, right });
      const total = street.tenants.reduce((n, t) => n + t[1], 0);
      let x = left;
      street.tenants.forEach(([key, share], i) => {
        const w = share * (right - left) / total;
        const setback = key === 'park' ? 8 : (i + index) % 3 * 1.5;
        const level = street.level - setback;
        const bottom = streetY(level, x + w / 2);
        if (landmarkCrops[key]) {
          const [, , width, height] = landmarkCrops[key];
          const h = w * height / width;
          byKey[key] = { x, y: bottom - h, w, h };
        } else {
          const h = w * [1.6, 1.98, 1.34, 2.14][(index + i) % 4];
          addSupport(`front-${index}-${i}`, key, x - 2, level, w + 4, h);
        }
        x += w;
      });
      // Back-street workshops and walk-ups rise behind the main street wall.
      // Their roofs break the skyline while shops still open on the front pavement.
      const rear = west ? left + 9 : left + 29;
      const depth = [76,54,64,87,66,56,76,69][index];
      const styles = ['brownstone', 'modern', 'office', 'shophouse', 'glass'];
      const count = index % 3 === 1 ? 2 : 3;
      let rearX = rear;
      for (let i = 0; i < count; i++) {
        const w = (right - left - 58) / (count + .35);
        addSupport(`rear-${index}-${i}`, styles[(index * 2 + i) % styles.length],
          rearX, street.level - depth, w + 3, Math.min(142, w * (1.08 + .21 * ((i + index) % 3))));
        rearX += w;
      }
      // Mid-block infill fronts the avenue between cross streets. Its narrower
      // return faces the boulevard, closing the open end of each terrace.
      const infillLevel = street.level - depth - 17;
      const infillX = spine(infillLevel) + (west ? -100 : 31);
      addSupport(`corner-${index}`, styles[(index + 2) % styles.length],
        infillX, infillLevel, west ? 63 : 56, [99, 118, 91, 106][index % 4]);

    });
    // The boulevard opens into two existing perimeter streets. Short terraces
    // follow the ends of the walk and close the long view down either approach.
    for (const [i, x] of [301, 384, 466, 546, 629, 707, 786, 878, 962, 1036].entries()) {
      const w = [83,82,80,83,78,79,92,84,74,66][i];
      const styles = ['shophouse','brownstone','office','modern','glass'];
      for (const [end, baseline] of [['north', 593], ['south', 1643]]) {
        const level = baseline - grade * (x + w / 2 - 700) - (i % 3) * 5;
        const j = spine(level);
        if (x < j + 31 && x + w > j - 31) continue;
        addSupport(`terrace-${end}-${i}`, styles[(i + (end === 'north' ? 2 : 0)) % 5],
          x, level, w + 2, end === 'north' ? 84 : 103);
      }
    }
    // These row/column identifiers belong to the server catalog. Visual addresses use the streets above.
    // Stock Exchange glyph (vector; matches the phone's stock-market.svg chart). Static markup, never user data.
    const STOCK_ICON_SVG = '<svg class="ic-stock" viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" focusable="false"><path d="M4 20h16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".55"/><path d="M5.5 17.5v-4h3v4zM10.5 17.5v-7h3v7zM15.5 17.5V8h3v9.5z" fill="currentColor" opacity=".8"/><path d="m4.5 11 4-3.2 3.4 1.2L19.5 4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.6 4h3.9v3.9" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const LOCATIONS = {
      fakebook:   { name: 'Fakebook',        col: 0, row: 0, appId: 'social',    icon: 'f',  purpose: 'Social media — share posts, follow citizens and chat.' },
      townhall:   { name: 'Presidential Tower', col: 1, row: 0, appId: 'voting', icon: '⚖', purpose: 'Voting Booth and political activity. Public chat is planned.' },
      lucky7:     { name: 'Lucky 7',         col: 2, row: 0, appId: 'lucky7',    icon: '7',  purpose: 'The city casino.' },
      localnews:  { name: 'Local News',      col: 0, row: 1, appId: 'localnews', icon: '▤',  purpose: 'Read the latest stories from around the city.' },
      presboard:  { name: 'Presidential Billboard', col: 1, row: 1, appId: null, icon: '★', purpose: 'Shows the current president once live results are connected.' },
      store:      { name: 'Store',           col: 2, row: 1, appId: 'store',     icon: '🛒', purpose: 'Shopping and asset purchases.' },
      moneytree:  { name: 'MoneyTree',       col: 0, row: 2, appId: 'moneytree', icon: '♣',  purpose: 'Earn money by contributing to discussions.' },
      park:       { name: 'Community Park',  col: 1, row: 2, appId: null,        icon: '❀',  purpose: 'Public gathering and social interaction.', soon: true },
      nightclub:  { name: 'Club Tyranny',    col: 2, row: 2, appId: null,        icon: '♫',  purpose: 'Social gatherings and public chat.', soon: true },
      stocks:     { name: 'Stock Exchange',  col: 0, row: 3, appId: 'stockmarket', icon: '', iconSvg: STOCK_ICON_SVG,  purpose: 'Buy and sell shares in city companies.' },
      commboard:  { name: 'Community Billboard', col: 1, row: 3, appId: null,    icon: '✦',  purpose: 'Community advertising, managed by administrators.' },
      apartments: { name: 'Apartment Building', col: 2, row: 3, appId: null,     icon: '⌂',  purpose: 'Residential building. Functionality is still being designed.', soon: true },
    };
    Object.entries(LOCATIONS).forEach(([key, loc]) => { loc.key = key; Object.assign(loc, byKey[key] || byKey[key === 'presboard' ? 'townhall' : 'store']); });

    // Outer filler blocks (ordinary city surrounding the neighbourhood).
    const OUTER_COLS = [10, 215, 420, 625, 830, 1035, 1240];
    const OUTER_BLOCKS = [];
    [[20, 155], [215, 150], [1775, 150], [1965, 150]].forEach(([y, h]) => OUTER_COLS.forEach((x) => OUTER_BLOCKS.push({ x, y, w: 150, h: Math.min(h, H - y) })));
    for (let i = 0; i < 7; i++) {
      const y = 405 + i * 196;
      OUTER_BLOCKS.push({ x: 10, y, w: 150, h: 160 }, { x: 1240, y, w: 150, h: 160 });
    }

    const DECORATION_PARCELS = {
      homelessEncampment: {
        lot: { x: 625, y: 215, w: 150, h: 150 },
        art: { x: 632, y: 222, width: 136, height: 133 },
      },
    };

    return { W, H, L, R, T, B, SQ, BAND, SQUARE_COUNT, squares, corners, nextSquare, streets, support, grade, spine, streetY, facade, landmarkCrops, LOCATIONS, OUTER_BLOCKS, DECORATION_PARCELS };
  })();

  /* ------------------------------------------------------------------ */
  /* Asset manifest logic (pure, testable)                               */
  /* Artwork is optional: every slot has vector fallback art. A manifest  */
  /* entry with `src` swaps in a transparent PNG/WebP when it loads.     */
  /* ------------------------------------------------------------------ */
  const ASSETS = (() => {
    const LANDMARK_KEYS = Object.keys(GEO.LOCATIONS);
    const ARCH_KEYS = ['brownstone', 'office', 'glass', 'shophouse', 'modern'];
    const DECORATION_KEYS = Object.keys(GEO.DECORATION_PARCELS);
    const AMBIENT_NPC_KEYS = ['homelessSeatedIdle', 'homelessCartPush', 'homelessStandingIdle', 'homelessShelterWalk'];
    const TEXTURES = { asphalt: 'imAsphalt', sidewalk: 'imSidewalk', pavers: 'imPavers', plaza: 'imPlaza', lawn: 'imLawn' };
    const PROPS = { treeA: 'imTreeA', treeB: 'imTreeB', treeC: 'imTreeC', carH: 'imCarH', carV: 'imCarV', lamp: 'imLamp', bench: 'imBench', hvac: 'imHvac', tank: 'imTank', dish: 'imDish' };
    const BILLBOARDS = ['presboard', 'commboard'];
    const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    const rect = (r, d) => (r && typeof r === 'object'
      ? { x: num(r.x, d.x), y: num(r.y, d.y), width: num(r.width, d.width), height: num(r.height, d.height) }
      : { ...d });

    // Final placement of a functional building, its hotspot, label and (billboards) screen.
    function resolveLandmark(key, entry) {
      const loc = GEO.LOCATIONS[key];
      if (!loc) throw new Error(`Unknown iMap location: ${key}`);
      const e = entry && typeof entry === 'object' ? entry : {};
      const box = rect(e, { x: loc.x, y: loc.y, width: loc.w, height: loc.h });
      const billboard = BILLBOARDS.includes(key);
      const host = e.mount === 'building' && GEO.LOCATIONS[e.host];
      let defaultScreen = { x: loc.x + 8, y: loc.y + 14, width: loc.w - 16, height: 98 };
      if (host && e.mountPoint) {
        const width = host.w * e.mountPoint.width;
        defaultScreen = { x: host.x + (host.w - width) / 2, y: host.y + host.h * e.mountPoint.top,
          width, height: width * 98 / 144 };
      }
      const screen = billboard ? rect(e.screen, defaultScreen) : null;
      const target = host && screen
        ? { x: screen.x - 2, y: screen.y - 2, width: screen.width + 4, height: screen.height + 4 }
        : { x: loc.x - 4, y: loc.y - 4, width: loc.w + 8, height: loc.h + 8 };
      const labelY = billboard ? loc.y + loc.h - 52 : loc.y + loc.h * 0.5;
      return {
        ...box,
        z: num(e.z, box.y + box.height),
        hotspot: rect(e.hotspot, target),
        label: { x: num(e.label?.x, loc.x + loc.w / 2), y: num(e.label?.y, labelY) },
        screen,
      };
    }

    // Choose the ordinary-building sprite whose shape best fits a footprint (no stretching).
    function pickSprite(list, w, h, seed = 0) {
      if (!Array.isArray(list) || !(w > 0) || !(h > 0)) return null;
      const valid = list.filter((s) => s && typeof s.src === 'string' && s.src && s.width > 0 && s.height > 0);
      if (!valid.length) return null;
      const target = w / h;
      const scored = valid.map((s) => ({ s, d: Math.abs(Math.log((s.width / s.height) / target)) }));
      const best = Math.min(...scored.map((x) => x.d));
      const close = scored.filter((x) => x.d <= best + 0.05).map((x) => x.s);
      return close[Math.abs(Math.floor(seed)) % close.length];
    }

    // Start with best-fit selection, then use the cheapest duplicate slot for each
    // unrepresented variant. All source art keeps aspect ratio and the same lot bounds.
    function assignSprites(slots, ordinary) {
      const result = Object.create(null);
      for (const arch of ARCH_KEYS) {
        const list = (Array.isArray(ordinary?.[arch]) ? ordinary[arch] : []).filter(s => s?.src && s.width > 0 && s.height > 0);
        const sites = slots.filter(s => s.kind === 'ordinary' && s.arch === arch && s.w > 0 && s.h > 0);
        const counts = new Map(list.map(s => [s.src, 0]));
        for (const site of sites) {
          const sprite = pickSprite(list, site.w, site.h, site.seed);
          if (sprite) { result[site.id] = sprite; counts.set(sprite.src, counts.get(sprite.src) + 1); }
        }
        const cost = (sprite, site) => Math.abs(Math.log(((sprite.sourceRect?.width || sprite.width) / (sprite.sourceRect?.height || sprite.height)) / (site.w / site.h)));
        for (const sprite of list) {
          if (counts.get(sprite.src)) continue;
          const candidates = sites.filter(s => counts.get(result[s.id]?.src) > 1);
          candidates.sort((a,b) => (cost(sprite,a)-cost(result[a.id],a)) - (cost(sprite,b)-cost(result[b.id],b)) || a.id.localeCompare(b.id));
          const site = candidates[0];
          if (!site) continue; // Small/custom cities can have fewer lots than supplied variants.
          counts.set(result[site.id].src, counts.get(result[site.id].src) - 1);
          result[site.id] = sprite; counts.set(sprite.src, 1);
        }
      }
      return result;
    }

    function validate(m) {
      const problems = [];
      if (!m || typeof m !== 'object') return ['Manifest missing or not an object.'];
      const checkSrc = (where, v) => { if (v != null && (typeof v !== 'string' || !v.trim())) problems.push(`${where}: src must be a file name or null.`); };
      Object.keys(m.landmarks || {}).forEach((k) => {
        if (!LANDMARK_KEYS.includes(k)) problems.push(`landmarks.${k}: unknown location.`);
        else {
          const e = m.landmarks[k]; checkSrc(`landmarks.${k}.src`, e?.src); checkSrc(`landmarks.${k}.nightSrc`, e?.nightSrc);
          if (e?.mount && (e.mount !== 'building' || !BILLBOARDS.includes(k) || !GEO.LOCATIONS[e.host] || BILLBOARDS.includes(e.host))) problems.push(`landmarks.${k}: invalid mounting host.`);
        }
      });
      Object.keys(m.ordinary || {}).forEach((k) => {
        if (!ARCH_KEYS.includes(k)) problems.push(`ordinary.${k}: unknown building style.`);
        else if (!Array.isArray(m.ordinary[k])) problems.push(`ordinary.${k}: must be a list.`);
        else m.ordinary[k].forEach((sp, i) => {
          checkSrc(`ordinary.${k}[${i}].src`, sp?.src);
          checkSrc(`ordinary.${k}[${i}].nightSrc`, sp?.nightSrc);
          if (sp?.sourceRect) {
            const c = sp.sourceRect;
            if (![c.x, c.y, c.width, c.height].every(Number.isFinite) || c.x < 0 || c.y < 0 || c.width <= 0 || c.height <= 0 || c.x + c.width > sp.width || c.y + c.height > sp.height) problems.push(`ordinary.${k}[${i}]: invalid source rectangle.`);
          }
          if (!(sp?.width > 0 && sp?.height > 0)) problems.push(`ordinary.${k}[${i}]: width and height (pixels) are required.`);
        });
      });
      Object.keys(m.textures || {}).forEach((k) => {
        if (!TEXTURES[k]) problems.push(`textures.${k}: unknown texture.`);
        else checkSrc(`textures.${k}.src`, m.textures[k]?.src);
      });
      Object.keys(m.props || {}).forEach((k) => {
        if (!PROPS[k]) problems.push(`props.${k}: unknown prop.`);
        else checkSrc(`props.${k}.src`, m.props[k]?.src);
      });
      Object.entries(m.decorations || {}).forEach(([k, e]) => {
        const site = GEO.DECORATION_PARCELS[k];
        if (!site) problems.push(`decorations.${k}: unknown decoration.`);
        else {
          checkSrc(`decorations.${k}.src`, e?.src);
          if (e?.layer !== 'props') problems.push(`decorations.${k}: layer must be props.`);
          for (const field of ['x', 'y', 'width', 'height']) {
            if (e?.[field] !== site.art[field]) problems.push(`decorations.${k}.${field}: must match the reserved parcel.`);
          }
        }
      });
      Object.entries(m.ambientNpcs || {}).forEach(([k, e]) => {
        if (!AMBIENT_NPC_KEYS.includes(k)) problems.push(`ambientNpcs.${k}: unknown sprite sheet.`);
        else checkSrc(`ambientNpcs.${k}.src`, e?.src);
      });
      if (m.ground) checkSrc('ground.src', m.ground.src);
      return problems;
    }

    function url(manifest, src) {
      if (!src) return null;
      const resolved = /^(https?:|data:|\/|\.\/|\.\.\/)/.test(src) ? src : `${manifest?.basePath || ''}${src}`;
      return typeof window !== 'undefined' && typeof window.TyrannyVersionedAssetUrl === 'function'
        ? window.TyrannyVersionedAssetUrl(resolved)
        : resolved;
    }

    return { LANDMARK_KEYS, ARCH_KEYS, TEXTURES, PROPS, BILLBOARDS, DECORATION_KEYS, AMBIENT_NPC_KEYS, resolveLandmark, pickSprite, assignSprites, validate, url };
  })();

  /* ------------------------------------------------------------------ */
  /* Ambient NPC presentation data and deterministic animation helpers  */
  /* ------------------------------------------------------------------ */
  const AMBIENT_NPCS = (() => {
    const FRAME = { width: 128, height: 160, worldWidth: 32, worldHeight: 40 };
    const SHEETS = {
      homelessSeatedIdle: { src: 'ambient-npcs/homeless-seated-idle.png', columns: 4, rows: 1, mode: 'idle' },
      homelessCartPush: { src: 'ambient-npcs/homeless-cart-push.png', columns: 8, rows: 4, mode: 'walk' },
      homelessStandingIdle: { src: 'ambient-npcs/homeless-standing-idle.png', columns: 4, rows: 1, mode: 'idle' },
      homelessShelterWalk: { src: 'ambient-npcs/homeless-shelter-walk.png', columns: 8, rows: 4, mode: 'walk' },
    };
    const ACTORS = [
      { id: 'homeless-seated', sheet: 'homelessSeatedIdle', anchor: { x: 650, y: 343 }, mode: 'idle', idleDuration: 2, idlePauseMin: 5, idlePauseMax: 9 },
      { id: 'homeless-cart', sheet: 'homelessCartPush', scale: 1.18, route: { from: { x: 676, y: 353 }, to: { x: 700, y: 353 }, speed: 8, pause: .7 }, mode: 'walk' },
      { id: 'homeless-standing', sheet: 'homelessStandingIdle', anchor: { x: 750, y: 352 }, mode: 'idle', idleDuration: 2, idlePauseMin: 5, idlePauseMax: 9 },
      { id: 'homeless-shelter-walk', sheet: 'homelessShelterWalk', route: { from: { x: 718, y: 353 }, to: { x: 735, y: 353 }, speed: 12, pause: .7 }, mode: 'walk' },
    ];

    function frameBox(actor) {
      const scale = actor.scale || 1;
      return { x: -16 * scale, y: -39 * scale, width: FRAME.worldWidth * scale, height: FRAME.worldHeight * scale };
    }
    function maxActors(isMobile) { return isMobile ? 8 : 16; }
    function viewportWorldBounds({ tx, ty, scale, width, height }) {
      const safeScale = scale > 0 ? scale : 1;
      return { left: -tx / safeScale, top: -ty / safeScale, right: (width - tx) / safeScale, bottom: (height - ty) / safeScale };
    }
    function routePose(actor, elapsedSeconds) {
      if (!actor.route) return { ...actor.anchor, row: 0, moving: false };
      const { from, to, speed, pause } = actor.route;
      const distance = Math.hypot(to.x - from.x, to.y - from.y);
      const travel = distance / speed;
      const cycle = 2 * (travel + pause);
      const phase = ((elapsedSeconds % cycle) + cycle) % cycle;
      let progress, moving;
      if (phase < travel) { progress = phase / travel; moving = true; }
      else if (phase < travel + pause) { progress = 1; moving = false; }
      else if (phase < 2 * travel + pause) { progress = 1 - (phase - travel - pause) / travel; moving = true; }
      else { progress = 0; moving = false; }
      const dx = (to.x - from.x) * (moving && phase >= travel + pause ? -1 : 1);
      const dy = (to.y - from.y) * (moving && phase >= travel + pause ? -1 : 1);
      const row = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 3 : 1) : (dy >= 0 ? 0 : 2);
      return { x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress, row, moving };
    }
    function frameAt(actor, elapsedSeconds, reducedMotion = false) {
      if (reducedMotion) return { column: 0, row: 0 };
      if (actor.mode === 'idle') {
        const pause = actor.idlePauseSeconds ?? (actor.idlePauseMin + actor.idlePauseMax) / 2;
        const period = actor.idleDuration + pause;
        const phase = ((elapsedSeconds + (actor.phaseOffset || 0)) % period + period) % period;
        return { column: phase < actor.idleDuration ? Math.floor(phase * 2) % 4 : 0, row: 0 };
      }
      const pose = routePose(actor, elapsedSeconds);
      return { column: pose.moving ? Math.floor(elapsedSeconds * 8) % 8 : 0, row: pose.row };
    }
    function actorIntersectsViewport(actor, pose, viewportBounds, margin = FRAME.worldHeight) {
      const x = pose.x ?? actor.anchor.x, y = pose.y ?? actor.anchor.y;
      const box = frameBox(actor);
      const left = x + box.x - margin;
      const right = left + box.width + 2 * margin;
      const top = y + box.y - margin;
      const bottom = top + box.height + 2 * margin;
      return left <= viewportBounds.right && right >= viewportBounds.left
        && top <= viewportBounds.bottom && bottom >= viewportBounds.top;
    }
    function shouldSchedule({ open, documentVisible, reducedMotion, visibleCount }) {
      return open && documentVisible && !reducedMotion && visibleCount > 0;
    }
    return { FRAME, SHEETS, ACTORS, frameBox, maxActors, viewportWorldBounds, routePose, frameAt, actorIntersectsViewport, shouldSchedule };
  })();

  if (typeof module === 'object' && module.exports) module.exports = { GEO, CLOCK, ASSETS, AMBIENT_NPCS };
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  /* ------------------------------------------------------------------ */
  /* SVG helpers                                                         */
  /* ------------------------------------------------------------------ */
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v);
    if (parent) parent.appendChild(node);
    return node;
  };
  const txt = (parent, x, y, text, attrs = {}) => { const t = el('text', { x, y, ...attrs }, parent); t.textContent = text; return t; };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function seeded(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rand = seeded(20261124);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const between = (a, b) => a + rand() * (b - a);

  /* ------------------------------------------------------------------ */
  /* Palette and building archetypes                                     */
  /* ------------------------------------------------------------------ */
  const C = {
    asphalt: '#42454b', sidewalk: '#7f7d78', curb: '#a8a59e', lane: '#f1efe8', yellow: '#e3b23c',
    band: '#8a5a3c', grass: '#4e7d3a', grassDark: '#3f6a2f',
  };
  const CAR_COLORS = ['#b8322a', '#e9e9e6', '#2c3e50', '#d9a520', '#2d6fb0', '#8a9097', '#1f7a66', '#26282c', '#c0c4c9', '#6b2a3a'];

  // Each archetype: wall colours, roof colours, window pattern(s), ground floor type, facade height range, roof extras.
  const ARCH = {
    brownstone: { walls: ['#7a4a3a', '#8b5544', '#6e3f32', '#94604a'], roofs: ['#4a4440', '#3e3a37'], wins: ['imWinBrickA', 'imWinBrickB'], ground: 'stoop', fh: [54, 72], trim: '#e6dccb' },
    office:     { walls: ['#8f949b', '#a3a6aa', '#7d848d', '#b0aaa0'], roofs: ['#55585e', '#4a4e55'], wins: ['imWinRibbonA', 'imWinRibbonB'], ground: 'lobby', fh: [64, 86], trim: '#d7d9dc' },
    glass:      { walls: ['#2e5a80', '#2f6b7a', '#3b5470'], roofs: ['#3f4650', '#384049'], wins: ['imWinGlassA', 'imWinGlassB'], ground: 'lobby', fh: [80, 100], trim: '#a9c3d6', glass: true },
    shophouse:  { walls: ['#c2a27a', '#b88f6a', '#a7876d', '#cdb48e', '#9c7b65'], roofs: ['#5a524a', '#4d4740'], wins: ['imWinBrickA', 'imWinClassic'], ground: 'shop', fh: [46, 62], trim: '#efe6d4' },
    modern:     { walls: ['#d9d6cf', '#c8c5bd', '#e3ddd2'], roofs: ['#5b5f66', '#50545b'], wins: ['imWinRibbonA', 'imWinGlassB'], ground: 'shop', fh: [56, 76], trim: '#ffffff' },
  };
  const ARCH_KEYS = ['brownstone', 'brownstone', 'office', 'glass', 'shophouse', 'shophouse', 'modern'];

  /* ------------------------------------------------------------------ */
  /* Shared definitions                                                  */
  /* ------------------------------------------------------------------ */
  function buildDefs(svg) {
    const defs = el('defs', {}, svg);
    // Window patterns. Cells are aligned to world origin; facade window areas are snapped to the cell grid.
    const brick = (lits, only) => {
      const cells = [[0, 0], [14, 0], [0, 17], [14, 17]];
      return cells.map(([x, y], i) => only
        ? (lits[i] ? `<rect class="wl" x="${x + 4}" y="${y + 4}" width="6" height="9"/>` : '')
        : `<rect x="${x + 3}" y="${y + 3}" width="8" height="11" fill="#e8e1d2"/><rect class="w${lits[i] ? ' lit' : ''}" x="${x + 4}" y="${y + 4}" width="6" height="9"/><rect x="${x + 4}" y="${y + 8}" width="6" height="1" fill="#e8e1d2" opacity=".8"/><rect x="${x + 2}" y="${y + 14}" width="10" height="1.6" fill="#f2ece0"/>`).join('');
    };
    const ribbon = (lits, only) => [0, 13].map((y, r) => [0, 12, 24].map((x, c) => {
      const lit = lits[r * 3 + c];
      if (only) return lit ? `<rect class="wl" x="${x}" y="${y + 3}" width="11" height="7"/>` : '';
      return `<rect class="w${lit ? ' lit' : ''}" x="${x}" y="${y + 3}" width="12" height="7"/><rect x="${x + 11}" y="${y + 3}" width="1" height="7" fill="#2a2f36" opacity=".55"/>`;
    }).join('')).join('');
    const glassW = (lits, only) => [0, 10, 20].map((y, r) => [0, 8, 16, 24].map((x, c) => {
      const lit = lits[(r * 4 + c) % lits.length];
      if (only) return lit ? `<rect class="wl" x="${x + .6}" y="${y + .6}" width="6.8" height="8.8"/>` : '';
      return `<rect class="gl${lit ? ' lit' : ''}" x="${x + .6}" y="${y + .6}" width="6.8" height="8.8"/>`;
    }).join('')).join('');
    const BR_A = [1, 0, 1, 1], BR_B = [0, 1, 1, 0], RB_A = [1, 1, 0, 0, 1, 1], RB_B = [0, 1, 1, 1, 0, 1];
    const GL_A = [1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 0, 1], GL_B = [0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1, 0];
    defs.innerHTML = `
      <pattern id="imWinBrickA" width="28" height="34" patternUnits="userSpaceOnUse">${brick(BR_A)}</pattern>
      <pattern id="imWinBrickB" width="28" height="34" patternUnits="userSpaceOnUse">${brick(BR_B)}</pattern>
      <pattern id="imWinRibbonA" width="36" height="26" patternUnits="userSpaceOnUse">${ribbon(RB_A)}</pattern>
      <pattern id="imWinRibbonB" width="36" height="26" patternUnits="userSpaceOnUse">${ribbon(RB_B)}</pattern>
      <pattern id="imWinGlassA" width="32" height="30" patternUnits="userSpaceOnUse"><rect width="32" height="30" fill="#1d3550"/>${glassW(GL_A)}</pattern>
      <pattern id="imWinGlassB" width="32" height="30" patternUnits="userSpaceOnUse"><rect width="32" height="30" fill="#1d3550"/>${glassW(GL_B)}</pattern>
      <pattern id="imWinClassic" width="18" height="24" patternUnits="userSpaceOnUse"><path d="M4 21V9a5 5 0 0 1 10 0v12z" fill="#efe6d4"/><path class="w lit" d="M5.2 20V9.3a3.8 3.8 0 0 1 7.6 0V20z"/><rect x="3" y="21" width="12" height="1.6" fill="#f6f0e4"/></pattern>
      <pattern id="imBalcony" width="24" height="22" patternUnits="userSpaceOnUse"><rect class="w lit" x="5" y="2" width="14" height="12"/><rect x="3" y="12" width="18" height="6" fill="#2b2b2b" opacity=".75"/><path d="M3 12h18M6 12v6M9 12v6M12 12v6M15 12v6M18 12v6" stroke="#d8d8d8" stroke-width=".7"/></pattern>
      <pattern id="imSideWin" width="10" height="17" patternUnits="userSpaceOnUse"><rect class="w" x="3" y="4" width="4" height="8"/></pattern>
      <!-- Lit-only copies drawn in the glow layer above the night shading -->
      <pattern id="imWinBrickAL" width="28" height="34" patternUnits="userSpaceOnUse">${brick(BR_A, true)}</pattern>
      <pattern id="imWinBrickBL" width="28" height="34" patternUnits="userSpaceOnUse">${brick(BR_B, true)}</pattern>
      <pattern id="imWinRibbonAL" width="36" height="26" patternUnits="userSpaceOnUse">${ribbon(RB_A, true)}</pattern>
      <pattern id="imWinRibbonBL" width="36" height="26" patternUnits="userSpaceOnUse">${ribbon(RB_B, true)}</pattern>
      <pattern id="imWinGlassAL" width="32" height="30" patternUnits="userSpaceOnUse">${glassW(GL_A, true)}</pattern>
      <pattern id="imWinGlassBL" width="32" height="30" patternUnits="userSpaceOnUse">${glassW(GL_B, true)}</pattern>
      <pattern id="imWinClassicL" width="18" height="24" patternUnits="userSpaceOnUse"><path class="wl" d="M5.2 20V9.3a3.8 3.8 0 0 1 7.6 0V20z"/></pattern>
      <pattern id="imBalconyL" width="24" height="22" patternUnits="userSpaceOnUse"><rect class="wl" x="5" y="2" width="14" height="10"/></pattern>
      <pattern id="imAsphalt" width="23" height="19" patternUnits="userSpaceOnUse"><rect width="23" height="19" fill="${C.asphalt}"/><circle cx="4" cy="5" r=".8" fill="#555960"/><circle cx="15" cy="12" r=".7" fill="#36393f"/><circle cx="19" cy="3" r=".6" fill="#555960"/><circle cx="9" cy="16" r=".7" fill="#3a3d43"/></pattern>
      <pattern id="imSidewalk" width="14" height="14" patternUnits="userSpaceOnUse"><rect width="14" height="14" fill="${C.sidewalk}"/><path d="M0 .5H14M.5 0V14" stroke="#6c6a65" stroke-width=".8"/></pattern>
      <pattern id="imWalkConcrete" width="48" height="48" patternUnits="userSpaceOnUse"><rect width="48" height="48" fill="#a5a39c"/><path d="M0 .7H48M.7 0V48" stroke="#7d7b75" stroke-width="1"/><path d="M2 2H46V46H2Z" fill="none" stroke="#c4c1b8" stroke-width=".7" opacity=".55"/></pattern>
      <pattern id="imPavers" width="16" height="10" patternUnits="userSpaceOnUse"><rect width="16" height="10" fill="#9c6a47"/><path d="M0 .5H16M0 5.5H16M.5 0V5M8.5 5V10" stroke="#6f4a31" stroke-width=".9"/></pattern>
      <pattern id="imPlaza" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="#b7b1a6"/><path d="M0 .5H20M.5 0V20" stroke="#9d978c" stroke-width=".8"/><rect x="10" y="10" width="10" height="10" fill="#c3bdb2"/></pattern>
      <pattern id="imGravel" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".7" fill="#000" opacity=".18"/><circle cx="5.5" cy="5" r=".6" fill="#fff" opacity=".12"/></pattern>
      <pattern id="imLawn" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="10" height="20" fill="${C.grass}"/><rect x="10" width="10" height="20" fill="#56883f"/></pattern>
      <pattern id="imSolar" width="10" height="7" patternUnits="userSpaceOnUse"><rect x=".5" y=".5" width="9" height="6" fill="#1f3550" stroke="#8aa1b8" stroke-width=".5"/></pattern>
      <pattern id="imAwningRed" width="8" height="10" patternUnits="userSpaceOnUse"><rect width="4" height="10" fill="#c0392b"/><rect x="4" width="4" height="10" fill="#f4efe6"/></pattern>
      <pattern id="imAwningGreen" width="8" height="10" patternUnits="userSpaceOnUse"><rect width="4" height="10" fill="#2f7a4f"/><rect x="4" width="4" height="10" fill="#f4efe6"/></pattern>
      <pattern id="imAwningBlue" width="8" height="10" patternUnits="userSpaceOnUse"><rect width="4" height="10" fill="#2a5d8f"/><rect x="4" width="4" height="10" fill="#f4efe6"/></pattern>
      <pattern id="imMarquee" width="6" height="6" patternUnits="userSpaceOnUse"><circle class="bulbdot" cx="3" cy="3" r="1.3"/></pattern>
      <pattern id="imBrickTex" width="10" height="6" patternUnits="userSpaceOnUse"><path d="M0 .5H10M0 3.5H10M2.5 .5V3.5M7.5 3.5V6" stroke="#000" stroke-opacity=".12" stroke-width=".6"/></pattern>

      <linearGradient id="imFacadeShade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".10"/><stop offset=".6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".32"/></linearGradient>
      <linearGradient id="imGlassSheen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset=".55" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <linearGradient id="imRoofShade" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".10"/><stop offset="1" stop-color="#000" stop-opacity=".18"/></linearGradient>
      <linearGradient id="imSquareFace" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b3428"/><stop offset="1" stop-color="#211c15"/></linearGradient>
      <radialGradient id="imDome" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#d9ecff"/><stop offset=".55" stop-color="#6f97cf"/><stop offset="1" stop-color="#2b4a7c"/></radialGradient>
      <radialGradient id="imLampPool"><stop offset="0" stop-color="#ffd98a" stop-opacity=".75"/><stop offset=".55" stop-color="#ffc861" stop-opacity=".25"/><stop offset="1" stop-color="#ffc861" stop-opacity="0"/></radialGradient>
      <radialGradient id="imWater" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#9fd9ff"/><stop offset="1" stop-color="#2f78b8"/></radialGradient>
      <linearGradient id="imPresScreen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0d1d47"/><stop offset="1" stop-color="#1b2f6e"/></linearGradient>
      <linearGradient id="imAdScreen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a1b78"/><stop offset="1" stop-color="#1c2f8a"/></linearGradient>
      <linearGradient id="imBeam" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#d9b3ff" stop-opacity=".55"/><stop offset="1" stop-color="#d9b3ff" stop-opacity="0"/></linearGradient>
      <filter id="imNeon" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>

      <symbol id="imTreeA" viewBox="-16 -16 34 34" overflow="visible">
        <ellipse cx="5" cy="6" rx="13" ry="9" fill="#000" opacity=".28" class="shadow"/>
        <circle r="12" fill="#2d5e2a"/><circle cx="-4" cy="-3" r="8" fill="#3c7a35"/><circle cx="4" cy="-4" r="7" fill="#438a3a"/><circle cx="2" cy="4" r="7" fill="#37702f"/>
        <circle cx="-5" cy="-6" r="3.5" fill="#6bb25a" opacity=".75"/><circle cx="3" cy="-8" r="2.5" fill="#7cc066" opacity=".6"/>
      </symbol>
      <symbol id="imTreeB" viewBox="-16 -16 34 34" overflow="visible">
        <ellipse cx="5" cy="6" rx="12" ry="8" fill="#000" opacity=".28" class="shadow"/>
        <circle r="11" fill="#244d2a"/><circle cx="-5" cy="1" r="6.5" fill="#2f6234"/><circle cx="5" cy="1" r="6.5" fill="#2f6234"/><circle cx="0" cy="-5" r="6.5" fill="#3a7540"/>
        <circle cx="-2" cy="-7" r="3" fill="#5c9d5c" opacity=".7"/>
      </symbol>
      <symbol id="imTreeC" viewBox="-12 -12 26 26" overflow="visible">
        <ellipse cx="4" cy="4" rx="8" ry="6" fill="#000" opacity=".25" class="shadow"/>
        <circle r="8" fill="#4f7d2e"/><circle cx="-2" cy="-2" r="5" fill="#6d9c3a"/><circle cx="-3" cy="-4" r="2" fill="#a9cf6a" opacity=".8"/>
      </symbol>
      <symbol id="imCarH" viewBox="0 0 24 12" overflow="visible">
        <rect x="1" y="2" width="24" height="11" rx="3" fill="#000" opacity=".3" class="shadow"/>
        <rect width="24" height="11" rx="3.2" fill="currentColor"/><rect x="5" y="1.6" width="12" height="7.8" rx="2" fill="#fff" opacity=".18"/>
        <rect x="15" y="1.8" width="3" height="7.4" rx="1" fill="#16202c" opacity=".8"/><rect x="5" y="1.8" width="2.4" height="7.4" rx="1" fill="#16202c" opacity=".7"/>
        <rect x="22.4" y="1.4" width="1.6" height="2.2" class="hl"/><rect x="22.4" y="7.4" width="1.6" height="2.2" class="hl"/>
        <rect x="0" y="1.4" width="1.4" height="2.2" class="tl"/><rect x="0" y="7.4" width="1.4" height="2.2" class="tl"/>
      </symbol>
      <symbol id="imCarV" viewBox="0 0 12 24" overflow="visible">
        <rect x="2" y="1" width="11" height="24" rx="3" fill="#000" opacity=".3" class="shadow"/>
        <rect width="11" height="24" rx="3.2" fill="currentColor"/><rect x="1.6" y="7" width="7.8" height="12" rx="2" fill="#fff" opacity=".18"/>
        <rect x="1.8" y="6" width="7.4" height="3" rx="1" fill="#16202c" opacity=".8"/><rect x="1.8" y="16.6" width="7.4" height="2.4" rx="1" fill="#16202c" opacity=".7"/>
        <rect x="1.4" y="0" width="2.2" height="1.6" class="hl"/><rect x="7.4" y="0" width="2.2" height="1.6" class="hl"/>
        <rect x="1.4" y="22.6" width="2.2" height="1.4" class="tl"/><rect x="7.4" y="22.6" width="2.2" height="1.4" class="tl"/>
      </symbol>
      <symbol id="imLamp" viewBox="-6 -6 12 12" overflow="visible">
        <circle cx="1.5" cy="1.5" r="2.2" fill="#000" opacity=".3" class="shadow"/>
        <circle r="2" fill="#5d6168"/><rect x="-.6" y="-6" width="1.2" height="6" fill="#5d6168"/><rect x="-2.6" y="-7.5" width="5.2" height="2.4" rx="1" fill="#3f4349"/><circle cy="-6.3" r="1.2" class="bulb"/>
      </symbol>
      <symbol id="imBench" viewBox="0 0 14 5" overflow="visible"><rect width="14" height="5" rx="1" fill="#6d4c33"/><rect y="1.6" width="14" height=".7" fill="#3e2b1d"/></symbol>
      <symbol id="imHvac" viewBox="0 0 16 12" overflow="visible"><rect x="1.5" y="1.5" width="16" height="12" fill="#000" opacity=".25"/><rect width="16" height="12" rx="1" fill="#a8adb4"/><rect width="16" height="3" fill="#c7ccd2"/><circle cx="8" cy="7.5" r="3.4" fill="#6c7178"/><path d="M5 7.5h6M8 4.5v6" stroke="#4d5157" stroke-width=".8"/></symbol>
      <symbol id="imTank" viewBox="-8 -8 16 16" overflow="visible"><ellipse cx="2" cy="3" rx="8" ry="6" fill="#000" opacity=".25"/><circle r="7" fill="#7a5a3e"/><circle r="5.5" fill="#8f6a49"/><circle cy="-1" r="2.2" fill="#5e4430"/></symbol>
      <symbol id="imDish" viewBox="-10 -10 20 20" overflow="visible"><ellipse cx="2" cy="3" rx="9" ry="7" fill="#000" opacity=".25"/><circle r="8.5" fill="#e3e6ea" stroke="#9aa1aa" stroke-width="1"/><circle r="5" fill="#cfd4da"/><line x1="0" y1="0" x2="5" y2="-6" stroke="#7d848d" stroke-width="1.4"/></symbol>
      <symbol id="imPerson" viewBox="-14 -34 28 40" overflow="visible">
        <ellipse cx="2" cy="3" rx="11" ry="4" fill="#000" opacity=".35"/>
        <path d="M-10 0 C -10 -14 10 -14 10 0 Z" fill="#c9ccd2" stroke="#5c6470" stroke-width="1.5"/>
        <circle cy="-20" r="7.5" fill="#e3e6ea" stroke="#5c6470" stroke-width="1.5"/>
      </symbol>
    `;
  }

  /* ------------------------------------------------------------------ */
  /* Ground: asphalt, sidewalks, curbs, markings                         */
  /* ------------------------------------------------------------------ */
  function isMainDistrictSite(b) {
    return Object.values(GEO.LOCATIONS).some((loc) => loc.x === b.x && loc.y === b.y);
  }
  function sidewalkLot(g, b, inner) {
    // Main-district lots share continuous block paving drawn by drawInner. This
    // avoids the isolated, outlined pads that made the district read like a board.
    if (isMainDistrictSite(b)) return;
    el('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: 6, fill: 'url(#imSidewalk)', stroke: C.curb, 'stroke-width': 1.6 }, g);
    if (inner) el('rect', { x: b.x + 9, y: b.y + 9, width: b.w - 18, height: b.h - 18, rx: 2, fill: inner }, g);
  }
  function zebra(g, x, y, w, h, vertical) {
    const step = 7, n = Math.floor((vertical ? w : h) / step);
    const off = ((vertical ? w : h) - n * step) / 2;
    for (let i = 0; i < n; i++) {
      el('rect', vertical
        ? { x: x + off + i * step + 1.5, y, width: 4, height: h, fill: C.lane, opacity: .82 }
        : { x, y: y + off + i * step + 1.5, width: w, height: 4, fill: C.lane, opacity: .82 }, g);
    }
  }
  function drawGround(g) {
    el('rect', { x: 0, y: 0, width: GEO.W, height: GEO.H, fill: 'url(#imAsphalt)' }, g);
    [195, 393, 1745, 1945].forEach(y => el('path', { d: `M0 ${y}H${GEO.W}`, fill: 'none',
      stroke: C.lane, 'stroke-width': 1.6, 'stroke-dasharray': '14 14', opacity: .56 }, g));
    [191, 1209].forEach(x => el('path', { d: `M${x} 400V1740`, fill: 'none',
      stroke: C.lane, 'stroke-width': 1.6, 'stroke-dasharray': '14 14', opacity: .56 }, g));
  }

  /* ------------------------------------------------------------------ */
  /* Asset slots                                                         */
  /* Every building is drawn into its own slot:                          */
  /*   buildings layer → <g data-asset> ⊃ fallback (vector) + raster      */
  /*   shadows layer   → its vector cast shadow                           */
  /*   glow layer      → its vector night lights / raster night overlay  */
  /* so replacing the art never touches squares, hotspots or labels.     */
  /* ------------------------------------------------------------------ */
  const SLOTS = [];
  function slot(id, info, draw) {
    const g = el('g', { class: 'asset-slot', 'data-asset': id }, layers.buildings);
    const fallback = el('g', { class: 'asset-fallback' }, g);
    const shadow = el('g', { 'data-asset-shadow': id }, layers.shadows);
    const glow = el('g', { 'data-asset-glow': id }, layers.glow);
    if (info.transform) [g, shadow, glow].forEach(node => node.setAttribute('transform', info.transform));
    const prev = GLOW;
    GLOW = glow;
    try { draw(fallback, shadow, glow); } finally { GLOW = prev; }
    const s = { ...info, id, g, fallback, shadow, glow, z: info.z ?? info.y + info.h };
    SLOTS.push(s);
    return s;
  }
  // Rendering order: lower z first (default = bottom edge, so southern buildings overlap northern ones).
  function sortSlots() { SLOTS.slice().sort((a, b) => a.z - b.z).forEach((s) => layers.buildings.appendChild(s.g)); }

  /* ------------------------------------------------------------------ */
  /* Buildings                                                           */
  /* ------------------------------------------------------------------ */
  // Light-emitting copies (lit windows, shopfronts, neon) live in the glow
  // layer, above the night shading, so they stay bright after dark.
  let GLOW = null;
  function emit(node) {
    if (!GLOW) return node;
    const c = node.cloneNode(true);
    c.setAttribute('class', `${node.getAttribute('class') || ''} emit`.trim());
    GLOW.appendChild(c);
    return node;
  }
  // Snap a window area to the pattern grid so windows line up with the building edges.
  function snapArea(x, y, w, h, cw, ch) {
    const ax = Math.ceil(x / cw) * cw, ay = Math.ceil(y / ch) * ch;
    const aw = Math.floor((x + w - ax) / cw) * cw, ah = Math.floor((y + h - ay) / ch) * ch;
    return { x: ax, y: ay, w: Math.max(0, aw), h: Math.max(0, ah) };
  }
  const PATTERN_CELL = { imWinBrickA: [14, 17], imWinBrickB: [14, 17], imWinRibbonA: [12, 13], imWinRibbonB: [12, 13], imWinGlassA: [8, 10], imWinGlassB: [8, 10], imWinClassic: [18, 24], imBalcony: [24, 22] };

  function cast(sh, x, y, w, d, fh) {
    const s = Math.min(34, fh * 0.42);
    el('path', { d: `M${x + w} ${y + 4} L${x + w + s} ${y + 4 + s * .55} L${x + w + s} ${y + d + s * .55} L${x + s} ${y + d + s * .55} L${x} ${y + d} L${x + w} ${y + d} Z`, class: 'cast' }, sh);
  }

  function groundFloor(g, x, y, w, gf, o) {
    const by = y - gf;
    if (o.ground === 'shop') {
      emit(el('rect', { x: x + 3, y: by + 6, width: w - 6, height: gf - 6, class: 'shopfront' }, g));
      for (let mx = x + 3 + 14; mx < x + w - 6; mx += 14) el('rect', { x: mx, y: by + 6, width: 1.4, height: gf - 6, fill: '#2a2d33', opacity: .7 }, g);
      el('rect', { x: x + w / 2 - 5, y: by + 8, width: 10, height: gf - 8, class: 'door' }, g);
      const aw = o.awning || pick(['imAwningRed', 'imAwningGreen', 'imAwningBlue']);
      el('path', { d: `M${x + 1} ${by + 1} H${x + w - 1} L${x + w + 2} ${by + 8} H${x - 2} Z`, fill: `url(#${aw})` }, g);
      el('rect', { x: x - 2, y: by + 7, width: w + 4, height: 1.6, fill: '#000', opacity: .3 }, g);
    } else if (o.ground === 'lobby') {
      emit(el('rect', { x: x + w / 2 - 16, y: by + 4, width: 32, height: gf - 4, class: 'shopfront' }, g));
      el('rect', { x: x + w / 2 - 5, y: by + 6, width: 10, height: gf - 6, class: 'door' }, g);
      el('rect', { x: x + w / 2 - 20, y: by + 1, width: 40, height: 4, fill: o.trim || '#ddd' }, g);
      el('rect', { x: x + w / 2 - 20, y: by + 5, width: 40, height: 1.4, fill: '#000', opacity: .3 }, g);
    } else if (o.ground === 'stoop') {
      const dx = x + (w > 60 ? w * 0.3 : w / 2) - 5;
      el('rect', { x: dx, y: by + 3, width: 10, height: gf - 6, class: 'door' }, g);
      el('rect', { x: dx - 2, y: by + 1, width: 14, height: 2.4, fill: o.trim }, g);
      for (let i = 0; i < 3; i++) el('rect', { x: dx - 2 - i, y: y - 3 + i * 2 - 2, width: 14 + i * 2, height: 2, fill: '#b8afa2' }, g);
      if (w > 60) emit(el('rect', { x: x + w * .62, y: by + 4, width: 18, height: gf - 8, class: 'shopfront' }, g));
    }
  }

  function roofItems(g, x, y, w, rd, o) {
    if (rd < 22) return;
    const roll = rand();
    if (o.glass && roll < .35) { // helipad-ish service roof
      el('circle', { cx: x + w / 2, cy: y + rd / 2, r: Math.min(w, rd) * .28, fill: 'none', stroke: '#e7e7e7', 'stroke-width': 1.6, opacity: .7 }, g);
    } else if (roll < .22 && w > 50) {
      el('rect', { x: x + 8, y: y + 7, width: w * .5, height: rd * .45, fill: 'url(#imSolar)' }, g);
    } else if (roll < .38 && w > 50 && rd > 34) {
      el('rect', { x: x + 7, y: y + 7, width: w - 14, height: rd - 14, rx: 3, fill: '#4f7a3a' }, g);
      for (let i = 0; i < 3; i++) el('use', { href: '#imTreeC', x: x + 14 + rand() * (w - 34), y: y + 10 + rand() * (rd - 30), width: 16, height: 16 }, g);
      return;
    }
    const n = 1 + Math.floor(rand() * 3);
    for (let i = 0; i < n; i++) {
      const s = between(.8, 1.2);
      el('use', { href: '#imHvac', x: x + 7 + rand() * Math.max(1, w - 28), y: y + 6 + rand() * Math.max(1, rd - 24), width: 16 * s, height: 12 * s }, g);
    }
    if (rand() < .45) el('use', { href: '#imTank', x: x + w - 22, y: y + 6, width: 16, height: 16 }, g);
    if (rand() < .4 && rd > 30) { // stair bulkhead with its own little facade
      const bx = x + 8 + rand() * (w - 32), byy = y + rd - 20;
      el('rect', { x: bx, y: byy, width: 18, height: 9, fill: o.roofLight || '#6a6e75' }, g);
      el('rect', { x: bx, y: byy + 9, width: 18, height: 6, fill: o.wall, opacity: .9 }, g);
      el('rect', { x: bx + 7, y: byy + 10, width: 4, height: 5, class: 'door' }, g);
    }
    if (rand() < .3) el('rect', { x: x + w - 26, y: y + rd - 16, width: 14, height: 9, fill: '#9fc3dd', stroke: '#e3e6ea', 'stroke-width': 1, class: 'skylight' }, g);
  }

  /**
   * Draw an oblique building inside its footprint box (x, y, w, d):
   * the top part is the roof, the bottom `fh` is the street-facing facade.
   * Away from the city centre the wall facing the centre is also visible
   * (a consistent perspective cue, not a rotation), so buildings get depth.
   */
  function drawBuilding(g, sh, o) {
    const { x, y, w, d } = o;
    const fh = Math.min(o.fh, d * 0.66);
    const rd = d - fh;
    const off = Math.max(-1.3, Math.min(1.3, (x + w / 2 - GEO.W / 2) / 560));
    let s = o.noSide ? 0 : Math.round(Math.min(14, fh * 0.17 * Math.abs(off), w * .14));
    if (s < 3) s = 0;
    const sideRight = off < 0;              // left of centre → east wall shows on the right
    const fx = sideRight || !s ? x : x + s;  // facade / roof x
    const fw = w - s;
    const gf = o.ground && o.ground !== 'none' ? Math.min(20, fh * .34) : 0;
    const bg = el('g', { class: 'bld' }, g);
    cast(sh, x, y, w, d, fh);

    // Side wall
    if (s) {
      const sx = sideRight ? x + w - s : x;
      const pts = sideRight
        ? `${sx},${y} ${x + w},${y + s * .7} ${x + w},${y + d} ${sx},${y + d}`
        : `${x + s},${y} ${x},${y + s * .7} ${x},${y + d} ${x + s},${y + d}`;
      el('polygon', { points: pts, fill: o.wall }, bg);
      if (!o.glass) emit(el('rect', { x: sx, y: y + rd + 8, width: s, height: fh - gf - 10, fill: 'url(#imSideWin)', class: 'sidewin' }, bg));
      el('polygon', { points: pts, fill: '#000', opacity: sideRight ? .34 : .18 }, bg);
    }

    // Facade
    const fy = y + rd;
    el('rect', { x: fx, y: fy, width: fw, height: fh, fill: o.wall }, bg);
    if (o.brickTex) el('rect', { x: fx, y: fy, width: fw, height: fh, fill: 'url(#imBrickTex)' }, bg);
    const win = o.win;
    if (win) {
      const [cw, ch] = PATTERN_CELL[win];
      const a = snapArea(fx + 4, fy + 7, fw - 8, fh - gf - 9, cw, ch);
      if (a.w > 0 && a.h > 0) {
        el('rect', { x: a.x, y: a.y, width: a.w, height: a.h, fill: `url(#${win})` }, bg);
        if (GLOW) el('rect', { x: a.x, y: a.y, width: a.w, height: a.h, fill: `url(#${win}L)`, class: 'emit' }, GLOW);
      }
    }
    if (o.glass) el('rect', { x: fx, y: fy, width: fw, height: fh - gf, fill: 'url(#imGlassSheen)' }, bg);
    if (!o.glass && o.bands !== false) for (let by = fy + 24; by < y + d - gf - 6; by += 17) el('rect', { x: fx, y: by - 2, width: fw, height: 1.2, fill: '#000', opacity: .12 }, bg);
    if (gf) groundFloor(bg, fx, y + d, fw, gf, o);
    el('rect', { x: fx, y: fy, width: 2.5, height: fh, fill: '#fff', opacity: .12 }, bg);
    el('rect', { x: fx + fw - 2.5, y: fy, width: 2.5, height: fh, fill: '#000', opacity: .2 }, bg);
    el('rect', { x: fx, y: fy, width: fw, height: fh, fill: 'url(#imFacadeShade)' }, bg);
    el('rect', { x: fx - 1.5, y: fy - 1, width: fw + 3, height: 4, fill: o.trim || '#d0ccc4' }, bg);
    el('rect', { x: fx - 1.5, y: fy + 3, width: fw + 3, height: 2, fill: '#000', opacity: .28 }, bg);

    // Roof
    el('rect', { x: fx, y, width: fw, height: rd, fill: o.roof }, bg);
    el('rect', { x: fx, y, width: fw, height: rd, fill: 'url(#imGravel)' }, bg);
    el('rect', { x: fx, y, width: fw, height: rd, fill: 'url(#imRoofShade)' }, bg);
    el('rect', { x: fx + 1.5, y: y + 1.5, width: fw - 3, height: rd - 3, fill: 'none', stroke: o.trim || '#c9c4bb', 'stroke-width': 3, opacity: .55 }, bg);
    el('path', { d: `M${fx + 3} ${y + rd - 3} V${y + 3} H${fx + fw - 3}`, fill: 'none', stroke: '#000', 'stroke-opacity': .25, 'stroke-width': 2 }, bg);
    if (o.roofItems !== false) roofItems(bg, fx, y, fw, rd, o);
    return { g: bg, fy, rd, fh, fx, fw };
  }

  function archBuilding(g, sh, r, key, extra = {}) {
    const a = ARCH[key];
    return drawBuilding(g, sh, {
      ...r, wall: pick(a.walls), roof: pick(a.roofs), win: pick(a.wins), ground: a.ground, trim: a.trim,
      fh: between(a.fh[0], a.fh[1]), glass: a.glass, brickTex: key === 'brownstone', ...extra,
    });
  }

  /* ---- Scenery ---- */
  function tree(g, x, y, s = 1, kind) {
    const id = kind || pick(['imTreeA', 'imTreeA', 'imTreeB', 'imTreeC']);
    const size = id === 'imTreeC' ? 26 : 34;
    el('use', { href: `#${id}`, x: x - size / 2 * s, y: y - size / 2 * s, width: size * s, height: size * s }, g);
  }
  function streetTree(g, x, y, s = .85) {
    el('rect', { x: x - 5, y: y - 5, width: 10, height: 10, fill: '#4a3b2c', opacity: .8 }, g);
    tree(g, x, y, s);
  }
  function car(g, x, y, vertical) {
    el('use', { href: vertical ? '#imCarV' : '#imCarH', x, y, width: vertical ? 11 : 24, height: vertical ? 24 : 11, style: `color:${pick(CAR_COLORS)}` }, g);
  }
  function lamp(g, glowG, x, y) {
    el('use', { href: '#imLamp', x: x - 6, y: y - 6, width: 12, height: 12 }, g);
    el('ellipse', { cx: x + 2, cy: y + 4, rx: 30, ry: 22, fill: 'url(#imLampPool)', class: 'lamp-pool' }, glowG);
  }

  /* ---- Ordinary blocks ---- */
  let ordinaryCount = 0;
  function drawFillerBlock(groundG, propsG, glowG, b) {
    const ix = b.x + 2, iy = b.y + 6, iw = b.w - 4, ih = b.h - 17;
    const r = rand();
    if (r < .08) { // pocket park
      el('rect', { x: ix, y: iy, width: iw, height: ih, rx: 4, fill: 'url(#imLawn)' }, groundG);
      el('path', { d: `M${ix} ${iy + ih / 2} Q ${ix + iw / 2} ${iy + ih * .2} ${ix + iw} ${iy + ih / 2}`, fill: 'none', stroke: '#c8b896', 'stroke-width': 7 }, groundG);
      for (let i = 0; i < 6; i++) tree(propsG, ix + 14 + rand() * (iw - 28), iy + 14 + rand() * (ih - 28), between(.8, 1.2));
      el('use', { href: '#imBench', x: ix + iw / 2 - 7, y: iy + ih / 2 + 6, width: 14, height: 5 }, propsG);
      return;
    }
    if (r < .15) { // surface parking lot
      el('rect', { x: ix, y: iy, width: iw, height: ih, rx: 3, fill: '#45484e' }, groundG);
      for (let px = ix + 4; px < ix + iw - 10; px += 16) {
        el('line', { x1: px, y1: iy + 4, x2: px, y2: iy + 30, stroke: C.lane, 'stroke-width': 1, opacity: .7 }, groundG);
        el('line', { x1: px, y1: iy + ih - 30, x2: px, y2: iy + ih - 4, stroke: C.lane, 'stroke-width': 1, opacity: .7 }, groundG);
        if (rand() < .6) car(propsG, px + 3, iy + 6, true);
        if (rand() < .6) car(propsG, px + 3, iy + ih - 28, true);
      }
      return;
    }
    // 1–3 buildings side by side, facades facing the street to the south. Each is its own asset slot.
    const parts = iw > 165 ? 3 : 2;
    let cx = ix;
    for (let i = 0; i < parts; i++) {
      const remaining = ix + iw - cx;
      const wPart = i === parts - 1 ? remaining : Math.max(42, Math.round((remaining / (parts - i)) * between(.8, 1.2)));
      const depthCut = rand() < .3 ? between(0, 14) : 0;
      const arch = pick(ARCH_KEYS);
      const box = { x: cx, y: iy + depthCut + b.grade * (cx + wPart / 2 - b.x - b.w / 2), w: wPart + 1, d: ih - depthCut };
      const n = ordinaryCount++;
      slot(`ordinary-${n}`, { kind: 'ordinary', arch, seed: n, x: box.x, y: box.y, w: box.w, h: box.d,
        perimeter: true, transform: facadeMatrix(b.grade, box.x + box.w / 2) }, (fb, sh) => archBuilding(fb, sh, box, arch));
      cx += wPart;
    }
    if (rand() < .7) streetTree(propsG, b.x + 12 + rand() * 20, b.y + b.h - 6);
    if (rand() < .5) streetTree(propsG, b.x + b.w - 14 - rand() * 20, b.y + b.h - 6);
    lamp(propsG, glowG, b.x + b.w / 2, b.y + b.h - 4);
  }

  function drawOuterCity(groundG, propsG, glowG) {
    // Adjacent perimeter parcels share a pavement. Only actual side streets
    // interrupt it; the encampment retains its dedicated lot and routes.
    const horizontalRows = [20, 215, 1775, 1965];
    for (const b of GEO.OUTER_BLOCKS) {
      const horizontal = horizontalRows.includes(b.y);
      const col = Math.round((b.x - 10) / 205);
      const sideRow = Math.round((b.y - 405) / 196);
      const joinsNext = horizontal
        ? col < 6 && !((b.y === 215 && [2,3].includes(col)) || col === (b.y < 400 ? 4 : 2))
        : sideRow < 6 && sideRow !== (b.x === 10 ? 2 : 4);
      const w = b.w + (horizontal && joinsNext ? 55 : 0);
      const h = b.h + (!horizontal && joinsNext ? 36 : 0);
      const reserved = Object.values(GEO.DECORATION_PARCELS).some(s => s.lot.x === b.x && s.lot.y === b.y);
      if (reserved) { sidewalkLot(groundG, b); continue; }
      el('rect', { x: b.x, y: b.y, width: w, height: h, fill: 'url(#imSidewalk)' }, groundG);
      const box = { ...b, w, h, grade: horizontal ? .13 : -.19 };
      drawFillerBlock(groundG, propsG, glowG, box);
    }
    for (let i = 0; i < 20; i++) car(propsG, between(20, 1360), pick([170, 206, 372, 403, 1724, 1758, 1928, 1950]), false);
    for (let i = 0; i < 14; i++) car(propsG, pick([166, 199, 1182, 1217]), between(420, 1700), true);
    drawEncampmentFallback(propsG);
  }

  function drawEncampmentFallback(g) {
    const { x, y } = GEO.DECORATION_PARCELS.homelessEncampment.art;
    encampmentFallback = el('g', { class: 'imap-encampment-fallback', 'data-decoration': 'homeless-encampment', 'pointer-events': 'none' }, g);
    el('ellipse', { cx: x + 70, cy: y + 110, rx: 55, ry: 12, fill: '#000', opacity: .24 }, encampmentFallback);
    el('polygon', { points: `${x + 9},${y + 60} ${x + 30},${y + 30} ${x + 56},${y + 60} ${x + 53},${y + 89} ${x + 12},${y + 89}`, fill: '#59634f', stroke: '#30362d', 'stroke-width': 2 }, encampmentFallback);
    el('polygon', { points: `${x + 30},${y + 30} ${x + 56},${y + 60} ${x + 53},${y + 89} ${x + 31},${y + 83}`, fill: '#46503f', stroke: '#30362d', 'stroke-width': 1.5 }, encampmentFallback);
    el('path', { d: `M${x + 17} ${y + 62}h12v27H${x + 17}z`, fill: '#20251e', opacity: .9 }, encampmentFallback);
    el('polygon', { points: `${x + 69},${y + 57} ${x + 91},${y + 35} ${x + 119},${y + 48} ${x + 117},${y + 77} ${x + 71},${y + 78}`, fill: '#596d73', stroke: '#334145', 'stroke-width': 2 }, encampmentFallback);
    el('path', { d: `M${x + 69} ${y + 57}l22 -22 5 5 -19 20zM${x + 95} ${y + 43}l24 5 -2 8 -23 -5z`, fill: '#839398', opacity: .65 }, encampmentFallback);
    el('rect', { x: x + 5, y: y + 99, width: 30, height: 11, rx: 3, fill: '#8a6c58', transform: `rotate(-7 ${x + 20} ${y + 104})` }, encampmentFallback);
    el('rect', { x: x + 44, y: y + 99, width: 25, height: 13, rx: 3, fill: '#536777', transform: `rotate(5 ${x + 56} ${y + 105})` }, encampmentFallback);
    el('rect', { x: x + 95, y: y + 91, width: 24, height: 18, rx: 2, fill: '#746c5d' }, encampmentFallback);
    el('rect', { x: x + 98, y: y + 87, width: 18, height: 5, rx: 2, fill: '#958976' }, encampmentFallback);
    el('path', { d: `M${x + 40} ${y + 120}h35l-4 8H${x + 44}z`, fill: '#a58a69' }, encampmentFallback);
    el('path', { d: `M${x + 84} ${y + 121}h31l-5 7H${x + 87}z`, fill: '#786452' }, encampmentFallback);
  }

  /* ---- Landmarks ---- */
  const LANDMARK = {
    fakebook(g, sh, glowG, b) {
      sidewalkLot(g, b, 'url(#imPlaza)');
      const t = drawBuilding(g, sh, { x: b.x + 14, y: b.y + 10, w: b.w - 28, d: b.h - 40, fh: 98, wall: '#24507e', roof: '#33465c', win: 'imWinGlassA', glass: true, ground: 'lobby', trim: '#b7d0e4', roofItems: false });
      for (let fx = b.x + 14 + 16; fx < b.x + b.w - 20; fx += 16) el('rect', { x: fx, y: t.fy, width: 1.6, height: t.fh - 18, fill: '#c9dced', opacity: .5 }, g);
      el('rect', { x: b.x + b.w / 2 - 15, y: b.y + 16, width: 30, height: 30, rx: 7, fill: '#1877f2', stroke: '#e8f1ff', 'stroke-width': 2 }, g);
      txt(g, b.x + b.w / 2 + 2, b.y + 41, 'f', { 'text-anchor': 'middle', 'font-size': 26, 'font-weight': 900, fill: '#fff', 'font-family': 'Arial, sans-serif' });
      [[b.x + 18, b.y + b.h - 14], [b.x + b.w - 18, b.y + b.h - 14]].forEach(([x, y]) => tree(g, x, y, .9, 'imTreeC'));
      el('use', { href: '#imBench', x: b.x + b.w / 2 - 7, y: b.y + b.h - 18, width: 14, height: 5 }, g);
    },
    townhall(g, sh, glowG, b) {
      sidewalkLot(g, b);
      el('rect', { x: b.x + 9, y: b.y + b.h - 46, width: b.w - 18, height: 37, fill: 'url(#imLawn)' }, g);
      el('rect', { x: b.x + b.w / 2 - 14, y: b.y + b.h - 46, width: 28, height: 37, fill: 'url(#imPlaza)' }, g);
      const t = drawBuilding(g, sh, { x: b.x + 12, y: b.y + 14, w: b.w - 24, d: b.h - 62, fh: 64, wall: '#e2d4b2', roof: '#9b9384', win: 'imWinClassic', ground: 'none', trim: '#f4ecd9', roofItems: false, bands: false });
      // portico: columns + pediment + steps
      const px = b.x + 40, pw = b.w - 80, top = t.fy + 10;
      el('rect', { x: px - 4, y: top - 3, width: pw + 8, height: t.fh - 7, fill: '#d6c7a3' }, g);
      for (let i = 0; i < 6; i++) {
        const cx = px + 4 + i * (pw - 8) / 5;
        el('rect', { x: cx - 3, y: top + 4, width: 6, height: t.fh - 14, fill: '#f6efdf' }, g);
        el('rect', { x: cx - 4, y: top + 2, width: 8, height: 3, fill: '#fff' }, g);
        el('rect', { x: cx + 1.5, y: top + 4, width: 1.5, height: t.fh - 14, fill: '#000', opacity: .12 }, g);
      }
      el('path', { d: `M${px - 8} ${top - 2} L${px + pw / 2} ${top - 20} L${px + pw + 8} ${top - 2} Z`, fill: '#efe5cf', stroke: '#c8b994', 'stroke-width': 1.2 }, g);
      for (let i = 0; i < 4; i++) el('rect', { x: px - 6 - i * 3, y: b.y + b.h - 48 + i * 4, width: pw + 12 + i * 6, height: 4, fill: i % 2 ? '#d8ceb6' : '#e7decb' }, g);
      // dome on drum
      const dx = b.x + b.w / 2, dy = b.y + 46;
      el('ellipse', { cx: dx + 8, cy: dy + 10, rx: 30, ry: 16, fill: '#000', opacity: .22 }, g);
      el('rect', { x: dx - 26, y: dy - 2, width: 52, height: 16, fill: '#e9dfc7' }, g);
      for (let i = 0; i < 7; i++) el('rect', { x: dx - 22 + i * 7, y: dy + 1, width: 3, height: 10, fill: '#8c99ab' }, g);
      el('ellipse', { cx: dx, cy: dy - 2, rx: 27, ry: 25, fill: 'url(#imDome)', stroke: '#33507e', 'stroke-width': 1.5 }, g);
      el('path', { d: `M${dx - 20} ${dy - 12} Q ${dx} ${dy - 32} ${dx + 20} ${dy - 12}`, fill: 'none', stroke: '#fff', 'stroke-opacity': .35, 'stroke-width': 1.5 }, g);
      el('rect', { x: dx - 4, y: dy - 34, width: 8, height: 8, fill: '#e9dfc7' }, g);
      el('line', { x1: dx, y1: dy - 34, x2: dx, y2: dy - 52, stroke: '#ccc', 'stroke-width': 1.6 }, g);
      el('path', { d: `M${dx} ${dy - 52} h14 l-3 4 l3 4 h-14z`, fill: '#c0392b', class: 'flag' }, g);
      [[b.x + 18, b.y + b.h - 26], [b.x + b.w - 18, b.y + b.h - 26]].forEach(([x, y]) => tree(g, x, y, .8, 'imTreeB'));
      lamp(g, glowG, b.x + 38, b.y + b.h - 12); lamp(g, glowG, b.x + b.w - 38, b.y + b.h - 12);
    },
    lucky7(g, sh, glowG, b) {
      sidewalkLot(g, b);
      const t = drawBuilding(g, sh, { x: b.x + 12, y: b.y + 12, w: b.w - 24, d: b.h - 34, fh: 92, wall: '#5a1446', roof: '#3a0f30', win: 'imWinRibbonA', ground: 'none', trim: '#ff9de8', roofItems: false });
      el('rect', { x: b.x + 12, y: b.y + 12, width: b.w - 24, height: b.h - 34, fill: 'none', stroke: '#ff3fd2', 'stroke-width': 2.5, class: 'neon', filter: 'url(#imNeon)' }, glowG);
      // marquee canopy with chaser bulbs
      el('rect', { x: b.x + 26, y: b.y + b.h - 48, width: b.w - 52, height: 16, rx: 3, fill: '#2a0a22', stroke: '#ffcf4d', 'stroke-width': 1.5 }, g);
      emit(el('rect', { x: b.x + 28, y: b.y + b.h - 46, width: b.w - 56, height: 12, fill: 'url(#imMarquee)' }, g));
      el('rect', { x: b.x + b.w / 2 - 12, y: b.y + b.h - 32, width: 24, height: 12, class: 'shopfront' }, g);
      el('rect', { x: b.x + b.w / 2 - 9, y: b.y + b.h - 20, width: 18, height: 12, fill: '#b0182c' }, g); // red carpet
      txt(glowG, b.x + b.w / 2, t.fy + 30, 'LUCKY 7', { class: 'neon-text glowtext', fill: '#ffb3f3', stroke: '#ff3fd2', 'stroke-width': .6, 'font-size': 21, 'font-weight': 900, 'text-anchor': 'middle', filter: 'url(#imNeon)' });
      // rooftop sign frame
      el('rect', { x: b.x + 34, y: b.y + 22, width: b.w - 68, height: 30, rx: 4, fill: '#1c0618', stroke: '#ffcf4d', 'stroke-width': 1.5 }, g);
      txt(glowG, b.x + b.w / 2, b.y + 44, '777', { class: 'neon-text glowtext', fill: '#ffe066', 'font-size': 20, 'font-weight': 900, 'text-anchor': 'middle', filter: 'url(#imNeon)' });
      [[b.x + 18, b.y + b.h - 12], [b.x + b.w - 18, b.y + b.h - 12]].forEach(([x, y]) => tree(g, x, y, .8, 'imTreeC'));
    },
    localnews(g, sh, glowG, b) {
      sidewalkLot(g, b);
      const t = drawBuilding(g, sh, { x: b.x + 12, y: b.y + 12, w: b.w - 24, d: b.h - 30, fh: 82, wall: '#6c7380', roof: '#444a54', win: 'imWinRibbonB', ground: 'lobby', trim: '#e0e3e8', roofItems: false });
      // news ticker band
      el('rect', { x: b.x + 12, y: t.fy + 8, width: b.w - 24, height: 12, fill: '#141821' }, g);
      txt(g, b.x + b.w / 2, t.fy + 17.5, 'LOCAL NEWS • LIVE • BREAKING', { 'text-anchor': 'middle', 'font-size': 8, 'font-weight': 800, fill: '#ff5a4f', class: 'ticker' });
      el('use', { href: '#imDish', x: b.x + b.w - 56, y: b.y + 18, width: 24, height: 24 }, g);
      el('use', { href: '#imDish', x: b.x + b.w - 84, y: b.y + 34, width: 18, height: 18 }, g);
      el('line', { x1: b.x + 34, y1: b.y + 60, x2: b.x + 34, y2: b.y + 14, stroke: '#9aa1aa', 'stroke-width': 2 }, g);
      el('path', { d: `M${b.x + 28} ${b.y + 60} L${b.x + 34} ${b.y + 20} L${b.x + 40} ${b.y + 60}`, fill: 'none', stroke: '#9aa1aa', 'stroke-width': 1 }, g);
      el('circle', { cx: b.x + 34, cy: b.y + 13, r: 2.2, fill: '#ff3b30', class: 'beacon' }, g);
      el('use', { href: '#imHvac', x: b.x + 50, y: b.y + 50, width: 16, height: 12 }, g);
      streetTree(g, b.x + 20, b.y + b.h - 8); streetTree(g, b.x + b.w - 20, b.y + b.h - 8);
    },
    store(g, sh, glowG, b) {
      sidewalkLot(g, b);
      const t = drawBuilding(g, sh, { x: b.x + 10, y: b.y + 12, w: b.w - 20, d: b.h - 30, fh: 66, wall: '#c9b79a', roof: '#5e574f', win: null, ground: 'none', trim: '#f2eadb', roofItems: false });
      el('rect', { x: b.x + 16, y: t.fy + 8, width: b.w - 32, height: 14, rx: 2, fill: '#b5251c' }, g);
      txt(g, b.x + b.w / 2, t.fy + 19, 'STORE', { 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 900, fill: '#fff', 'letter-spacing': 2, class: 'signtext' });
      emit(el('rect', { x: b.x + 14, y: t.fy + 30, width: b.w - 28, height: t.fh - 34, class: 'shopfront' }, g));
      for (let mx = b.x + 14 + 16; mx < b.x + b.w - 14; mx += 16) el('rect', { x: mx, y: t.fy + 30, width: 1.4, height: t.fh - 34, fill: '#2a2d33', opacity: .6 }, g);
      el('path', { d: `M${b.x + 12} ${t.fy + 26} H${b.x + b.w - 12} L${b.x + b.w - 8} ${t.fy + 34} H${b.x + 8} Z`, fill: 'url(#imAwningRed)' }, g);
      el('rect', { x: b.x + b.w / 2 - 9, y: t.fy + 38, width: 18, height: t.fh - 42, class: 'door' }, g);
      for (let i = 0; i < 4; i++) el('use', { href: '#imHvac', x: b.x + 22 + i * 30, y: b.y + 22 + (i % 2) * 22, width: 16, height: 12 }, g);
      el('rect', { x: b.x + 22, y: b.y + 66, width: 36, height: 10, fill: '#9fc3dd', class: 'skylight' }, g);
      el('rect', { x: b.x + 70, y: b.y + 66, width: 36, height: 10, fill: '#9fc3dd', class: 'skylight' }, g);
      for (let i = 0; i < 3; i++) el('rect', { x: b.x + 20 + i * 8, y: b.y + b.h - 15, width: 6, height: 4, fill: '#b6bcc4', stroke: '#5f656d', 'stroke-width': .6 }, g); // carts
    },
    moneytree(g, sh, glowG, b) {
      sidewalkLot(g, b);
      const t = drawBuilding(g, sh, { x: b.x + 12, y: b.y + 12, w: b.w - 24, d: b.h - 30, fh: 76, wall: '#2f6e5c', roof: '#3d5b4a', win: 'imWinGlassB', glass: true, ground: 'lobby', trim: '#d8efe3', roofItems: false });
      el('rect', { x: b.x + 20, y: b.y + 20, width: b.w - 40, height: t.rd - 16, rx: 6, fill: 'url(#imLawn)' }, g);
      el('rect', { x: b.x + 20, y: b.y + 20, width: b.w - 40, height: t.rd - 16, rx: 6, fill: 'none', stroke: '#2b4a38', 'stroke-width': 3 }, g);
      tree(g, b.x + b.w / 2, b.y + 20 + (t.rd - 16) / 2, 1.9, 'imTreeA');
      tree(g, b.x + 34, b.y + 34, .8, 'imTreeC'); tree(g, b.x + b.w - 34, b.y + 34, .8, 'imTreeC');
      el('rect', { x: b.x + b.w / 2 - 26, y: t.fy + 6, width: 52, height: 10, rx: 2, fill: '#163d2f' }, g);
      txt(g, b.x + b.w / 2, t.fy + 14, 'MONEYTREE', { 'text-anchor': 'middle', 'font-size': 7.5, 'font-weight': 900, fill: '#9df0b9', class: 'signtext' });
      streetTree(g, b.x + 20, b.y + b.h - 8); streetTree(g, b.x + b.w - 20, b.y + b.h - 8);
    },
    nightclub(g, sh, glowG, b) {
      sidewalkLot(g, b);
      const t = drawBuilding(g, sh, { x: b.x + 14, y: b.y + 14, w: b.w - 28, d: b.h - 34, fh: 84, wall: '#2c1747', roof: '#22113a', win: null, ground: 'none', trim: '#7d4bc4', roofItems: false });
      for (let i = 0; i < 4; i++) el('rect', { x: b.x + 14, y: t.fy + 14 + i * 14, width: b.w - 28, height: 2, fill: i % 2 ? '#3ce0ff' : '#c66bff', class: 'neon', filter: 'url(#imNeon)' }, glowG);
      el('rect', { x: b.x + 14, y: b.y + 14, width: b.w - 28, height: b.h - 34, fill: 'none', stroke: '#b45bff', 'stroke-width': 2.5, class: 'neon', filter: 'url(#imNeon)' }, glowG);
      txt(glowG, b.x + b.w / 2, t.fy + 76, 'NIGHTCLUB', { class: 'neon-text glowtext', fill: '#e8c6ff', stroke: '#b45bff', 'stroke-width': .5, 'font-size': 14, 'font-weight': 900, 'text-anchor': 'middle', filter: 'url(#imNeon)' });
      el('rect', { x: b.x + b.w / 2 - 8, y: b.y + b.h - 26, width: 16, height: 6, class: 'door' }, g);
      for (let i = 0; i < 5; i++) el('circle', { cx: b.x + b.w / 2 + 14 + i * 5, cy: b.y + b.h - 12, r: 1.4, fill: '#d4af37' }, g); // rope posts
      el('path', { d: `M${b.x + b.w / 2 + 14} ${b.y + b.h - 12} q 10 3 20 0`, fill: 'none', stroke: '#9b1b30', 'stroke-width': 1.2 }, g);
      // searchlight beams (glow layer, night only)
      [[b.x + 36, -18], [b.x + b.w - 36, 18]].forEach(([x, ang]) => el('path', { d: `M${x} ${b.y + 30} l-10 -120 l20 0 z`, fill: 'url(#imBeam)', class: 'beam', transform: `rotate(${ang} ${x} ${b.y + 30})` }, glowG));
      el('use', { href: '#imHvac', x: b.x + 30, y: b.y + 30, width: 16, height: 12 }, g);
    },
    park(g, sh, glowG, b) {
      el('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: 8, fill: 'url(#imLawn)', stroke: C.curb, 'stroke-width': 2.2 }, g);
      el('rect', { x: b.x + 4, y: b.y + 4, width: b.w - 8, height: b.h - 8, rx: 6, fill: 'none', stroke: '#2f5a28', 'stroke-width': 5, opacity: .8 }, g); // hedge
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const path = { fill: 'none', stroke: '#cdbd98', 'stroke-width': 10, 'stroke-linecap': 'round' };
      el('path', { d: `M${cx} ${b.y + 2} V${b.y + b.h - 2}`, ...path }, g);
      el('path', { d: `M${b.x + 2} ${cy} Q ${cx - 40} ${cy - 30} ${cx} ${cy} T ${b.x + b.w - 2} ${cy}`, ...path }, g);
      el('circle', { cx, cy, r: 34, fill: 'url(#imPlaza)', stroke: '#a59b88', 'stroke-width': 1.5 }, g);
      el('circle', { cx: cx + 3, cy: cy + 4, r: 22, fill: '#000', opacity: .18 }, g);
      el('circle', { cx, cy, r: 22, fill: '#c9c2b2', stroke: '#e9e4d9', 'stroke-width': 2 }, g);
      el('circle', { cx, cy, r: 18, fill: 'url(#imWater)' }, g);
      [12, 7].forEach((r) => el('circle', { cx, cy, r, fill: 'none', stroke: '#e3f5ff', 'stroke-width': .8, opacity: .7 }, g));
      el('circle', { cx, cy, r: 4, fill: '#fff', opacity: .9, class: 'fountain' }, g);
      // flower beds
      [[b.x + 30, b.y + 30], [b.x + b.w - 30, b.y + b.h - 30]].forEach(([x, y]) => {
        el('ellipse', { cx: x, cy: y, rx: 16, ry: 10, fill: '#5b3a24' }, g);
        for (let i = 0; i < 9; i++) el('circle', { cx: x + between(-12, 12), cy: y + between(-6, 6), r: 2, fill: pick(['#ff6b8a', '#ffd166', '#f78c3b', '#e9e9ff']) }, g);
      });
      [[cx - 46, cy + 10], [cx + 34, cy - 14]].forEach(([x, y]) => el('use', { href: '#imBench', x, y, width: 14, height: 5 }, g));
      const spots = [[b.x + 22, b.y + 70], [b.x + 50, b.y + 22], [b.x + 112, b.y + 26], [b.x + 140, b.y + 60], [b.x + 24, b.y + 130], [b.x + 52, b.y + 168], [b.x + 112, b.y + 128], [b.x + 140, b.y + 112], [b.x + 104, b.y + 170], [b.x + 30, b.y + 160]];
      spots.forEach(([x, y]) => tree(g, x, y, between(.95, 1.35)));
      lamp(g, glowG, cx - 14, b.y + 20); lamp(g, glowG, cx + 14, b.y + b.h - 20); lamp(g, glowG, b.x + 20, cy - 12); lamp(g, glowG, b.x + b.w - 20, cy + 12);
    },
    stocks(g, sh, glowG, b) {
      sidewalkLot(g, b);
      const t = drawBuilding(g, sh, { x: b.x + 12, y: b.y + 14, w: b.w - 24, d: b.h - 44, fh: 70, wall: '#b8b2a5', roof: '#6c6a64', win: 'imWinClassic', ground: 'none', trim: '#ece6d8', roofItems: false, bands: false });
      const px = b.x + 26, pw = b.w - 52;
      el('rect', { x: px, y: t.fy + 6, width: pw, height: t.fh - 6, fill: '#aaa496' }, g);
      for (let i = 0; i < 6; i++) {
        const cx = px + 6 + i * (pw - 12) / 5;
        el('rect', { x: cx - 3, y: t.fy + 10, width: 6, height: t.fh - 12, fill: '#f0ebdf' }, g);
        el('rect', { x: cx + 1.5, y: t.fy + 10, width: 1.5, height: t.fh - 12, fill: '#000', opacity: .12 }, g);
      }
      el('path', { d: `M${px - 6} ${t.fy + 8} L${px + pw / 2} ${t.fy - 10} L${px + pw + 6} ${t.fy + 8} Z`, fill: '#ece6d8', stroke: '#c2b9a5', 'stroke-width': 1.2 }, g);
      for (let i = 0; i < 4; i++) el('rect', { x: px - 4 - i * 3, y: b.y + b.h - 32 + i * 4, width: pw + 8 + i * 6, height: 4, fill: i % 2 ? '#cfc8b8' : '#ddd6c7' }, g);
      el('rect', { x: b.x + 24, y: b.y + 24, width: b.w - 48, height: 18, rx: 2, fill: '#2a2f36' }, g);
      txt(g, b.x + b.w / 2, b.y + 37, 'EXCHANGE', { 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 900, fill: '#d9c27a', 'letter-spacing': 1.5 }, g);
      el('use', { href: '#imHvac', x: b.x + 30, y: b.y + 50, width: 16, height: 12 }, g);
      el('use', { href: '#imHvac', x: b.x + b.w - 48, y: b.y + 50, width: 16, height: 12 }, g);
    },
    apartments(g, sh, glowG, b) {
      sidewalkLot(g, b);
      const t = drawBuilding(g, sh, { x: b.x + 12, y: b.y + 10, w: b.w - 24, d: b.h - 26, fh: 104, wall: '#8c4b37', roof: '#4b3a33', win: 'imBalcony', ground: 'lobby', trim: '#efe2d3', brickTex: true, roofItems: false });
      el('use', { href: '#imTank', x: b.x + b.w - 44, y: b.y + 18, width: 20, height: 20 }, g);
      el('rect', { x: b.x + 22, y: b.y + 22, width: 46, height: 30, rx: 3, fill: '#4f7a3a' }, g);
      tree(g, b.x + 34, b.y + 36, .7, 'imTreeC'); tree(g, b.x + 56, b.y + 38, .7, 'imTreeC');
      el('use', { href: '#imHvac', x: b.x + 80, y: b.y + 26, width: 16, height: 12 }, g);
      el('use', { href: '#imHvac', x: b.x + 80, y: b.y + 44, width: 16, height: 12 }, g);
      streetTree(g, b.x + 20, b.y + b.h - 6); streetTree(g, b.x + b.w - 20, b.y + b.h - 6);
    },
    presboard(g, sh, glowG, b) {
      sidewalkLot(g, b, 'url(#imPlaza)');
      drawBuilding(g, sh, { x: b.x + 14, y: b.y + b.h - 70, w: b.w - 28, d: 54, fh: 30, wall: '#5d6b7a', roof: '#3d4450', win: null, ground: 'shop', awning: 'imAwningBlue', trim: '#d7d9dc', roofItems: false });
      [[b.x + 16, b.y + b.h - 10], [b.x + b.w - 16, b.y + b.h - 10]].forEach(([x, y]) => tree(g, x, y, .75, 'imTreeC'));
      lamp(g, glowG, b.x + 14, b.y + 120); lamp(g, glowG, b.x + b.w - 14, b.y + 120);
    },
    commboard(g, sh, glowG, b) {
      sidewalkLot(g, b, 'url(#imPlaza)');
      drawBuilding(g, sh, { x: b.x + 14, y: b.y + b.h - 70, w: b.w - 28, d: 54, fh: 30, wall: '#6e5d72', roof: '#3d4450', win: null, ground: 'shop', awning: 'imAwningGreen', trim: '#e9e0ee', roofItems: false });
      [[b.x + 16, b.y + b.h - 10], [b.x + b.w - 16, b.y + b.h - 10]].forEach(([x, y]) => tree(g, x, y, .75, 'imTreeC'));
      lamp(g, glowG, b.x + 14, b.y + 120); lamp(g, glowG, b.x + b.w - 14, b.y + 120);
    },
  };

  function drawInner(groundG, props, glowG, manifest) {
    const { L, R, T, B, grade, spine, streets, streetY } = GEO;
    const clip = el('clipPath', { id: 'imDistrictBounds' }, svg.querySelector('defs'));
    el('rect', { x: L - 17, y: T - 17, width: R - L + 34, height: B - T + 34, rx: 24 }, clip);
    const base = el('g', { 'clip-path': 'url(#imDistrictBounds)' }, groundG);
    el('rect', { x: L - 17, y: T - 17, width: R - L + 34, height: B - T + 34, fill: 'url(#imSidewalk)' }, base);
    const plane = el('g', { transform: `matrix(1 ${grade} 0 1 0 ${-700 * grade})` }, base);
    const lane = (parent, d, width, color) => el('path', {
      d, fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linejoin': 'round' }, parent);
    const asphalt = (d, w) => {
      lane(plane, d, w + 7, '#87857e');
      lane(plane, d, w + 3, '#d6d1c8');
      lane(plane, d, w, 'url(#imAsphalt)');
    };
    const roadD = s => `M${s.side === 'west' ? L - 42 : R + 42} ${s.level + 32} H${spine(s.level + 32)}`;
    const levels = [340, 1100, 1840];
    const boulevard = levels.map((v,i) => `${i ? 'L' : 'M'}${spine(v)} ${v}`).join(' ');
    // Paved service courts sit behind each shop row. Narrow planting beds
    // soften their edges and distinguish these interior spaces from public roads.
    for (const [i, s] of streets.entries()) {
      const width = s.right - s.left, back = s.level - 147;
      el('rect', { x: s.left + 3, y: back - 42, width: width - 4, height: 104,
        fill: i % 3 === 1 ? 'url(#imPlaza)' : 'url(#imPavers)' }, plane);
      const vergeX = s.side === 'west' ? s.right - 19 : s.left + 5;
      el('rect', { x: vergeX, y: back - 48, width: 14, height: 112, rx: 5, fill: 'url(#imLawn)' }, plane);
      for (const offset of [-28, 15, 55]) tree(plane, vergeX + 7, back + offset, .80, 'imTreeB');
    }
    streets.forEach(s => asphalt(roadD(s), 39));
    asphalt(boulevard, 46);
    // Keep side roads open through the boulevard curb and stop the paint short of each junction.
    streets.forEach(s => {
      const level = s.level + 32, j = spine(level), west = s.side === 'west', sign = west ? -1 : 1;
      lane(plane, `M${j} ${level} h${sign * 31}`, 39, 'url(#imAsphalt)');
      const curbEnd = west ? L - 15 : R + 15;
      el('path', { d: `M${curbEnd} ${level} H${j + sign * 48}`, fill: 'none',
        stroke: '#dbc381', 'stroke-width': 1.35, 'stroke-dasharray': '11 11', opacity: .83 }, plane);
      zebra(plane, j + sign * 38 - 5, level - 18, 10, 36, false);
      const length = s.right - s.left;
      [0.1,.36,.83].forEach((fraction,i) => {
        const x = s.left + length * fraction, y = streetY(s.level + 6, x);
        tree(props, x, y - 5, .7 + .12 * i, i === 1 ? 'imTreeB' : 'imTreeA');
        if (i === 1) lamp(props, glowG, x + 18, y + 2);
      });
      const x = s.left + length * (west ? .23 : .60);
      car(plane, x, level + 8, false);
      if (length > 355) car(plane, s.left + length * .72, level - 16, false);
    });
    // Parallel parking follows the bend on both sides. Leave the junction mouths clear.
    for (const level of [633, 715, 918, 974, 1150, 1381, 1431, 1608]) {
      const nearJunction = streets.some(s => Math.abs(s.level + 32 - level) < 34);
      if (nearJunction) continue;
      const dx = level < 1100 ? -.26 : -.14;
      const x = spine(level) + (level % 2 ? 16 : -16);
      const angle = Math.atan2(1 + grade * dx, dx) * 180 / Math.PI;
      const parked = el('g', { transform: `translate(${x} ${streetY(level, x)}) rotate(${angle})` }, base);
      car(parked, -12, -5.5, false);
    }
    const median = lane(plane, boulevard, 2.1, '#d3b677');
    median.setAttribute('stroke-dasharray','15 12');

    for (const loc of Object.values(GEO.LOCATIONS)) {
      const entry = manifest?.landmarks?.[loc.key];
      const place = ASSETS.resolveLandmark(loc.key, entry);
      slot(loc.key, { kind: 'landmark', key: loc.key, ...loc, z: place.z, transform: GEO.facade(loc) },
        (fb, sh, glow) => { if (entry?.mount !== 'building') LANDMARK[loc.key](fb, sh, glow, loc); });
    }
    GEO.support.forEach((site, seed) => {
      const { x, y, w, h, arch } = site;
      slot(`support-${site.id}`, { ...site, kind: 'ordinary', seed, transform: GEO.facade(site) },
        (fb, sh) => archBuilding(fb, sh, { x, y, w, d: h }, arch));
    });
  }

  /* ---- Moving traffic (CSS-animated, purely decorative) ---- */
  function drawTraffic(g) {
    const lanes = [
      { y: 374, dir: 1, dur: 38 }, { y: 410, dir: -1, dur: 44 },
      { y: 1729, dir: 1, dur: 41 }, { y: 1760, dir: -1, dur: 35 },
    ];
    lanes.forEach((ln, i) => {
      const x0 = ln.x0 ?? -40, x1 = ln.x1 ?? GEO.W + 40;
      const wrap = el('g', { class: 'drive', style: `--dx:${(x1 - x0) * ln.dir}px; animation-duration:${ln.dur}s; animation-delay:-${(i * 7) % ln.dur}s` }, g);
      const startX = ln.dir > 0 ? x0 : x1;
      const c = el('use', { href: '#imCarH', x: startX, y: ln.y, width: 24, height: 11, style: `color:${pick(CAR_COLORS)}` }, wrap);
      if (ln.dir < 0) c.setAttribute('transform', `rotate(180 ${startX + 12} ${ln.y + 5.5})`);
    });
  }

  /* ---- Walking path ---- */
  function drawPath(g) {
    const { L, R, T, B, BAND } = GEO;
    const ring = { x: L, y: T, width: R - L, height: B - T, rx: 70, fill: 'none' };
    el('rect', { ...ring, stroke: 'url(#imWalkConcrete)', 'stroke-width': BAND }, g);
    for (const s of GEO.squares) {
      const sg = el('g', { class: 'walk-zone', 'data-square': s.n }, g);
      const horizontal = s.side === 'top' || s.side === 'bottom';
      const w = horizontal ? 48 : BAND - 5, h = horizontal ? BAND - 5 : 48;
      el('rect', { x: s.x - w / 2, y: s.y - h / 2, width: w, height: h, rx: 5, class: 'walk-zone-panel' }, sg);
    }
    // Crossings carry the perimeter sidewalk across the ends of the side streets.
    for (const street of GEO.streets) {
      const x = street.side === 'west' ? L : R;
      const crossing = el('g', { transform: `translate(${x},${GEO.streetY(street.level + 32, x)}) skewY(${Math.atan(GEO.grade) * 180 / Math.PI})` }, g);
      el('rect', { x: -BAND/2, y: -19.5, width: BAND, height: 39, fill: 'url(#imAsphalt)' }, crossing);
      zebra(crossing, -10, -19, 20, 38, false);
    }
    for (const y of [T, B]) {
      // Invert the avenue projection at the north and south sidewalk crossings.
      const slope = y < 1100 ? -.26 : -.14;
      const level = (y - GEO.grade * (GEO.spine(1100) - slope * 1100 - 700)) / (1 + GEO.grade * slope);
      const x = GEO.spine(level);
      const crossing = el('g', { transform: `matrix(1 0 ${slope / (1 + slope * GEO.grade)} 1 ${x} ${y})` }, g);
      el('rect', { x: -24, y: -BAND/2, width: 48, height: BAND, fill: 'url(#imAsphalt)' }, crossing);
      zebra(crossing, -23, -10, 46, 20, true);
    }
  }
  function drawPathLamps(g, glowG) {
    for (const x of [385, 691, 1010]) {
      lamp(g, glowG, x, GEO.T - 20); lamp(g, glowG, x, GEO.B + 20);
    }
    for (const y of [596, 924, 1240, 1542]) {
      lamp(g, glowG, GEO.L - 20, y); lamp(g, glowG, GEO.R + 20, y);
    }
  }

  /* ---- Billboards (independent, self-lit screens) ---- */
  // Billboard frames are artwork (replaceable). Screens are independent content groups,
  // 144×98 units internally, scaled into whatever screen rectangle the artwork defines.
  const SCREEN_W = 144, SCREEN_H = 98;
  const screens = {};
  function placeScreen(key, r) {
    const scr = screens[key];
    if (scr) scr.setAttribute('transform', `translate(${r.x},${r.y}) scale(${r.width / SCREEN_W},${r.height / SCREEN_H})`);
  }
  function drawBillboards(g, manifest) {
    const p = GEO.LOCATIONS.presboard, c = GEO.LOCATIONS.commboard;
    const board = (b, gradient, id) => {
      const entry = manifest?.landmarks?.[b.key];
      const r = ASSETS.resolveLandmark(b.key, entry).screen;
      const mounted = entry?.mount === 'building';
      const wall = el('g', { transform: GEO.facade(GEO.LOCATIONS[entry?.host] || b) }, g);
      const bx = 0, by = 0, bw = SCREEN_W, bh = SCREEN_H;
      const frame = el('g', { class: 'billboard-frame', 'data-asset-frame': b.key,
        transform: `translate(${r.x},${r.y}) scale(${r.width / SCREEN_W},${r.height / SCREEN_H})` }, wall);
      if (!mounted) {
        el('ellipse', { cx: bw / 2 + 10, cy: bh + 22, rx: bw / 2, ry: 8, fill: '#000', opacity: .25, class: 'board-shadow' }, frame);
        [28, bw - 34].forEach(lx => { el('rect', { x: lx, y: bh, width: 6, height: 22, fill: '#5a5f66' }, frame); });
      }
      el('rect', { x: bx - 5, y: by - 5, width: bw + 10, height: bh + 10, rx: 5, fill: '#1a1d22', stroke: '#9aa2ad', 'stroke-width': 2 }, frame);
      if (!mounted) el('rect', { x: bx - 5, y: by + bh + 5, width: bw + 10, height: 6, fill: '#3b3f46' }, frame); // catwalk
      if (!mounted) for (let i = 0; i < 4; i++) el('rect', { x: bx + 10 + i * (bw - 20) / 3 - 3, y: by - 10, width: 6, height: 5, rx: 1, fill: '#c9ccd2' }, frame); // spot lamps
      const scr = el('g', { id, class: 'billboard-screen', 'data-screen': b.key }, wall);
      el('rect', { x: 0, y: 0, width: bw, height: bh, rx: 3, fill: `url(#${gradient})`, class: 'screen' }, scr);
      screens[b.key] = scr;
      placeScreen(b.key, r);
      return scr;
    };
    const pres = board(p, 'imPresScreen', 'imPresContent');
    txt(pres, 72, 24, 'THE PRESIDENT', { 'text-anchor': 'middle', 'font-size': 15, 'font-weight': 800, fill: '#f5d36b', 'letter-spacing': 1 });
    txt(pres, 72, 50, 'Awaiting official', { 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 700, fill: '#fff', class: 'pres-line1' });
    txt(pres, 72, 67, 'election results', { 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 700, fill: '#fff', class: 'pres-line2' });
    for (let i = 0; i < 10; i++) el('rect', { x: 2 + i * 14, y: 82, width: 12, height: 8, fill: i < 5 ? '#2f5bd3' : '#d03a3a' }, pres);
    const ad = board(c, 'imAdScreen', 'imAdContent');
    txt(ad, 72, 30, 'COMMUNITY', { 'text-anchor': 'middle', 'font-size': 17, 'font-weight': 800, fill: '#ffe27a' });
    txt(ad, 72, 50, 'BILLBOARD', { 'text-anchor': 'middle', 'font-size': 17, 'font-weight': 800, fill: '#ffe27a' });
    txt(ad, 72, 78, 'Your ad here soon', { 'text-anchor': 'middle', 'font-size': 12, fill: '#e6dcff', class: 'ad-line' });
  }

  const labels = {};
  const SHORT_LABELS = { fakebook: 'Fakebook', townhall: 'Tower', lucky7: 'Lucky 7', localnews: 'News', presboard: 'President', store: 'Store', moneytree: 'MoneyTree', park: 'Park', nightclub: 'Club', stocks: 'Stocks', commboard: 'Community', apartments: 'Homes' };
  function setLabelText(key, text) {
    const l = labels[key];
    if (!l) return;
    l.fullText = String(text ?? '').slice(0, 40);
    syncLabels();
  }
  function syncLabels() {
    const scale = Math.max(.1, state.scale);
    for (const [key, l] of Object.entries(labels)) {
      const compact = scale < .75;
      const text = compact && l.fullText === l.defaultText ? SHORT_LABELS[key] : l.fullText;
      l.g.style.display = text && scale >= .28 && !l.mounted ? '' : 'none';
      const font = compact ? 10 : 12;
      const limit = Math.max(32, l.loc.w * scale - 4);
      const maxChars = Math.max(3, Math.floor((limit - 8) / (font * .55)));
      l.text.textContent = text.length > maxChars ? text.slice(0, maxChars - 1) + '…' : text;
      const width = Math.min(limit, l.text.textContent.length * font * .55 + 10) / scale;
      const height = 19 / scale;
      l.pill.setAttribute('x', -width / 2); l.pill.setAttribute('width', width);
      l.pill.setAttribute('y', 0); l.pill.setAttribute('height', height); l.pill.setAttribute('rx', 7 / scale);
      l.pill.setAttribute('stroke-width', (key === 'townhall' ? 1.5 : .7) / scale);
      l.text.setAttribute('font-size', font / scale); l.text.setAttribute('y', 13.5 / scale);
      const x = l.customLabel ? l.place.label.x : l.loc.x + l.loc.w / 2;
      const y = l.customLabel ? l.place.label.y : l.loc.y + l.loc.h - height - 4;
      l.g.setAttribute('transform', `translate(${x},${y})`);
      if (l.hit) {
        l.hit.setAttribute('transform', `translate(${x},${y})`); l.hit.style.display = l.g.style.display;
        for (const [k,v] of Object.entries({ x: -width/2, y: 0, width, height })) l.hitRect.setAttribute(k,v);
      }
    }
  }
  function drawLabelsAndHotspots(labelsG, hotG, manifest) {
    Object.values(GEO.LOCATIONS).forEach((loc) => {
      const place = ASSETS.resolveLandmark(loc.key, manifest?.landmarks?.[loc.key]);
      const lg = el('g', { class: 'loc-label', 'data-label': loc.key, transform: `translate(${place.label.x},${place.label.y})` }, labelsG);
      const label = loc.name.replace(' Billboard', '').replace(' Building', '');
      const w = Math.max(70, label.length * 8.6 + 20);
      const pill = el('rect', { x: -w / 2, y: 6, width: w, height: 24, rx: 12, fill: '#0b0f16', opacity: .85, stroke: '#f0b54a', 'stroke-opacity': .55 }, lg);
      const text = txt(lg, 0, 23, label, { 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 700, fill: '#fff' });
      labels[loc.key] = { g: lg, pill, text, fullText: label, defaultText: label, loc, place, customLabel: !!manifest?.landmarks?.[loc.key]?.label, mounted: manifest?.landmarks?.[loc.key]?.mount === 'building' };
      const hs = el('rect', {
        x: place.hotspot.x, y: place.hotspot.y, width: place.hotspot.width, height: place.hotspot.height, rx: 8,
        class: 'hotspot', tabindex: 0, role: 'button', 'aria-label': `${loc.name}${loc.locked ? ' (coming soon)' : ''}`,
        'data-imap-hotspot': loc.key,
      }, hotG);
      hs.setAttribute('transform', GEO.facade(loc));
      hs.style.fill = 'transparent';
    });
    for (const key of ['presboard', 'commboard']) {
      const screen = hotG.querySelector('[data-imap-hotspot="' + key + '"]');
      if (screen) hotG.appendChild(screen);
    }
    // Keep the visible host-name badges actionable above mounted-screen touch targets.
    for (const [key,l] of Object.entries(labels)) {
      l.hit = el('g', { 'data-imap-label-hotspot': key, 'aria-hidden': 'true' }, hotG);
      l.hitRect = el('rect', { fill: 'transparent', 'pointer-events': 'all' }, l.hit);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Controller                                                          */
  /* ------------------------------------------------------------------ */
  const LIGHTING_PRESETS = { day: { dark: 0, warm: 0 }, dusk: { dark: .55, warm: 1 }, night: { dark: 1, warm: 0 } };
  const state = {
    built: false, open: false, positioned: false,
    scale: 1, tx: 0, ty: 0, minScale: .3, maxScale: 2.6,
    previewSquare: 1, previewSteps: 0, previewLaps: 0, moving: false,
    walkMode: 'preview', liveSquare: null, walkTicker: null,
    lightingOverride: null, clockTimer: null, serverOffsetMs: 0,
    renderer: '2d', rendererReason: null, rendererStatus: null,
  };
  let root, viewport, stage, svg, avatarG, encampmentFallback;
  // 3D city renderer (imap/imap-city-renderer.js): presentation only, fed from the state below.
  let city3d = null, board3d = null, host3d = null, mode3d = false, pendingWalk3d = null;
  let deferredManifest = null;      // 2D artwork waiting for a 2D fallback (see build())
  const layers = {};
  let peerAvatarLayer = null;
  let presence = null;
  let buildingController = null;
  let buildingView = { buildingKey: null, chatEnabled: false, occupants: [], messages: [], nextCursor: null };
  let buildingSummary = new Map();
  let locationRequest = 0;
  let openLocationKey = null;
  let presenceClient = null;
  let presenceUser = null;
  let presenceView = { onlineCount: null, members: [] };
  let peopleRows = [];
  let ambientActors = [];
  let ambientManifest = null;
  let ambientTimer = null;
  let ambientLastTime = null;
  let ambientReducedMotion = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function drawAmbientFallback(actor, parent) {
    const figure = el('g', { class: 'ambient-npc-figure' }, parent);
    const skin = '#bd9478';
    const jacket = actor.mode === 'idle' ? '#54616a' : '#596d73';
    if (actor.id === 'homeless-seated') {
      el('circle', { cx: -1, cy: -28, r: 4, fill: skin }, figure);
      el('path', { d: 'M-4 -23Q-8 -19 -5 -12L5 -12Q7 -18 3 -23Z', fill: jacket }, figure);
      el('path', { d: 'M-4 -13L-8 -8L-1 -6L2 -12M2 -12L6 -8L10 -9L6 -13', fill: '#343b40' }, figure);
      el('path', { d: 'M-5 -20L-9 -14M4 -20L8 -14', fill: 'none', stroke: jacket, 'stroke-width': 3, 'stroke-linecap': 'round' }, figure);
      el('path', { d: 'M-9 -7h18', fill: 'none', stroke: '#665546', 'stroke-width': 2 }, figure);
    } else {
      el('circle', { cx: 0, cy: -31, r: 4, fill: skin }, figure);
      el('path', { d: 'M-4 -26Q-6 -19 -4 -13H4Q6 -20 4 -26Z', fill: jacket }, figure);
      el('path', { d: 'M-3 -13L-4 -2M3 -13L5 -2', fill: 'none', stroke: '#353b40', 'stroke-width': 2.5, 'stroke-linecap': 'round' }, figure);
      el('path', { d: 'M-4 -24L-7 -16M4 -24L7 -17', fill: 'none', stroke: jacket, 'stroke-width': 2.5, 'stroke-linecap': 'round' }, figure);
      if (actor.id === 'homeless-cart') {
        el('path', { d: 'M7 -18L12 -14H22L20 -6H13L11 -14M12 -6v2M20 -6v2', fill: 'none', stroke: '#555b5a', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, figure);
        el('circle', { cx: 13, cy: -3, r: 1.5, fill: '#343a3b' }, figure);
        el('circle', { cx: 20, cy: -3, r: 1.5, fill: '#343a3b' }, figure);
      }
    }
    return figure;
  }

  function buildAmbientNpcs(manifest) {
    ambientManifest = manifest;
    ambientActors = AMBIENT_NPCS.ACTORS.slice(0, AMBIENT_NPCS.maxActors(false)).map((definition) => {
      const actor = {
        ...definition,
        elapsed: 0,
        idlePauseSeconds: definition.idlePauseMin
          ? definition.idlePauseMin + Math.random() * (definition.idlePauseMax - definition.idlePauseMin)
          : 0,
        phaseOffset: Math.random() * 5,
        sheetPromise: null,
        hasSheet: false,
      };
      actor.node = el('g', { class: 'ambient-npc', 'data-ambient-npc': actor.id, 'aria-hidden': 'true', 'pointer-events': 'none' }, layers.ambientNpcs);
      actor.node.style.display = 'none';
      el('ellipse', { cx: 0, cy: -1, rx: 7, ry: 2, class: 'ambient-npc-shadow' }, actor.node);
      const frameBox = AMBIENT_NPCS.frameBox(actor);
      actor.frameView = el('svg', {
        ...frameBox,
        viewBox: `0 0 ${AMBIENT_NPCS.FRAME.width} ${AMBIENT_NPCS.FRAME.height}`,
        preserveAspectRatio: 'none', overflow: 'hidden',
      }, actor.node);
      actor.fallback = el('g', { class: 'ambient-npc-fallback' }, actor.node);
      actor.figure = drawAmbientFallback(actor, actor.fallback);
      return actor;
    });
  }

  function ambientPose(actor) { return AMBIENT_NPCS.routePose(actor, actor.elapsed); }

  function renderAmbientActor(actor) {
    const pose = ambientPose(actor);
    const frame = AMBIENT_NPCS.frameAt(actor, actor.elapsed, ambientReducedMotion);
    actor.node.setAttribute('transform', `translate(${pose.x} ${pose.y})`);
    actor.frameView.setAttribute('viewBox', `${frame.column * AMBIENT_NPCS.FRAME.width} ${frame.row * AMBIENT_NPCS.FRAME.height} ${AMBIENT_NPCS.FRAME.width} ${AMBIENT_NPCS.FRAME.height}`);
    const facingLeft = pose.row === 1;
    const idleNudge = actor.mode === 'idle' && !ambientReducedMotion ? (frame.column % 2 ? -.35 : 0) : 0;
    actor.figure.setAttribute('transform', `translate(0 ${idleNudge})${facingLeft ? ' scale(-1 1)' : ''}`);
  }

  function ensureAmbientSheet(actor) {
    const entry = ambientManifest?.ambientNpcs?.[actor.sheet];
    if (!entry?.src || actor.sheetPromise) return;
    const sheet = AMBIENT_NPCS.SHEETS[actor.sheet];
    const src = ASSETS.url(ambientManifest, entry.src);
    const statusKey = `ambient:${actor.sheet}`;
    actor.sheetPromise = loadImage(src).then((image) => {
      const expectedWidth = sheet.columns * AMBIENT_NPCS.FRAME.width;
      const expectedHeight = sheet.rows * AMBIENT_NPCS.FRAME.height;
      if (image.naturalWidth !== expectedWidth || image.naturalHeight !== expectedHeight) {
        throw new Error(`expected ${expectedWidth}x${expectedHeight}px sprite sheet`);
      }
      el('image', { href: src, x: 0, y: 0, width: expectedWidth, height: expectedHeight, preserveAspectRatio: 'none' }, actor.frameView);
      actor.hasSheet = true;
      actor.fallback.style.display = 'none';
      assetStatus[statusKey] = 'loaded';
      renderAmbientActor(actor);
    }).catch((err) => {
      assetStatus[statusKey] = 'fallback';
      console.warn(`[iMap] using vector fallback for ${statusKey}: ${err.message}`);
    });
    assetStatus[statusKey] = 'loading';
  }

  function visibleAmbientActors() {
    const canRender = state.open && !document.hidden && !mode3d;
    if (!canRender) {
      ambientActors.forEach((actor) => { actor.node.style.display = 'none'; });
      return [];
    }
    const isMobile = !!window.matchMedia?.('(max-width: 700px), (pointer: coarse)').matches;
    const actorLimit = AMBIENT_NPCS.maxActors(isMobile);
    ambientActors.slice(actorLimit).forEach((actor) => { actor.node.style.display = 'none'; });
    const bounds = AMBIENT_NPCS.viewportWorldBounds({
      tx: state.tx, ty: state.ty, scale: state.scale,
      width: viewport.clientWidth || 390, height: viewport.clientHeight || 844,
    });
    return ambientActors.slice(0, actorLimit).filter((actor) => {
      const pose = ambientPose(actor);
      const visible = AMBIENT_NPCS.actorIntersectsViewport(actor, pose, bounds);
      actor.node.style.display = visible ? '' : 'none';
      if (visible) {
        ensureAmbientSheet(actor);
        renderAmbientActor(actor);
      }
      return visible;
    });
  }

  function stopAmbientScheduler() {
    if (ambientTimer !== null) window.clearTimeout(ambientTimer);
    ambientTimer = null;
    ambientLastTime = null;
  }

  function scheduleAmbientTick() {
    if (ambientTimer !== null) return;
    if (ambientLastTime === null) ambientLastTime = performance.now();
    ambientTimer = window.setTimeout(tickAmbientNpcs, 125);
  }

  function tickAmbientNpcs() {
    ambientTimer = null;
    const active = visibleAmbientActors();
    if (!AMBIENT_NPCS.shouldSchedule({ open: state.open, documentVisible: !document.hidden, reducedMotion: ambientReducedMotion, visibleCount: active.length })) {
      stopAmbientScheduler();
      return;
    }
    const now = performance.now();
    const delta = Math.min(.25, Math.max(0, (now - (ambientLastTime ?? now)) / 1000));
    ambientLastTime = now;
    active.forEach((actor) => { actor.elapsed += delta; renderAmbientActor(actor); });
    if (visibleAmbientActors().length) scheduleAmbientTick();
    else stopAmbientScheduler();
  }

  function syncAmbientNpcs() {
    const active = visibleAmbientActors();
    if (!AMBIENT_NPCS.shouldSchedule({ open: state.open, documentVisible: !document.hidden, reducedMotion: ambientReducedMotion, visibleCount: active.length })) stopAmbientScheduler();
    else scheduleAmbientTick();
  }

  const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const onReducedMotionChange = (event) => {
    ambientReducedMotion = event.matches;
    syncAmbientNpcs();
  };
  if (reducedMotionQuery?.addEventListener) reducedMotionQuery.addEventListener('change', onReducedMotionChange);
  else reducedMotionQuery?.addListener?.(onReducedMotionChange);
  window.addEventListener('resize', syncAmbientNpcs);

  const hudHTML = `
    <div class="imap-viewport" data-imap-viewport></div>
    <div class="imap-hud-top">
      <div class="imap-hud-row">
        <div class="imap-profile">
          <span class="imap-avatar" data-imap="avatar"></span>
          <div class="imap-profile-copy">
            <strong data-imap="name">Citizen</strong>
            <span data-imap="level">Level —</span>
            <progress data-imap="xpbar" max="100" value="0" aria-label="XP progress"></progress>
            <small data-imap="xp">— XP</small>
          </div>
        </div>
        <div class="imap-title"><span class="imap-crown" aria-hidden="true">♛</span><b>Tyranny</b><small>iMap</small></div>
        <div class="imap-wallet">
          <span><b class="imap-coin" aria-hidden="true">$</b><span data-imap="balance">—</span></span>
          <span title="Signed-in citizens currently active in iMap"><b aria-hidden="true">●</b> <span data-imap="online">—</span> online</span>
        </div>
      </div>
      <div class="imap-chips">
        <div class="imap-chip"><i aria-hidden="true" data-imap="phaseicon">☀</i><span><small>Game time</small><b data-imap="time">—</b></span></div>
        <div class="imap-chip"><i aria-hidden="true">🛡</i><span><small>Crime rate</small><b data-imap="crime">—</b></span></div>
        <div class="imap-chip"><i aria-hidden="true">👣</i><span><small>Daily walk</small><b data-imap="laps">— / 2 laps</b></span></div>
        <div class="imap-chip"><i aria-hidden="true">⤳</i><span><small>Steps left</small><b data-imap="steps">— / 80</b></span></div>
        <button type="button" class="imap-info-btn" data-imap-action="info" aria-label="About iMap">i</button>
      </div>
    </div>
    <div class="imap-zoom">
      <button type="button" data-imap-action="zoomin" aria-label="Zoom in">+</button>
      <button type="button" data-imap-action="zoomout" aria-label="Zoom out">−</button>
      <button type="button" data-imap-action="home" aria-label="Show the whole walking route">⌂</button>
      <button type="button" data-imap-action="recenter" aria-label="Center on my citizen">◎</button>
    </div>
    <div class="imap-hud-bottom">
      <button type="button" class="imap-side-btn" data-imap-action="people" aria-label="People in the Neighborhood">👥<small>People</small></button>
      <button type="button" class="imap-step-btn" data-imap-action="step" data-imap="stepbtn"><span data-imap="steplabel">Go for a Walk</span><small data-imap="stepsub">Preview · not saved</small></button>
      <button type="button" class="imap-side-btn" data-imap-action="phone" aria-label="Open your phone">📱<small>Phone</small></button>
    </div>
    <div class="imap-sheet" role="dialog" aria-modal="false" aria-hidden="true" data-imap="sheet">
      <button type="button" class="imap-sheet-close" data-imap-action="closesheet" aria-label="Close">×</button>
      <div data-imap="sheetbody"></div>
    </div>
    <div class="imap-toast" role="status" aria-live="polite" data-imap="toast"></div>
  `;

  const q = (key) => root.querySelector(`[data-imap="${key}"]`);

  function build() {
    if (state.built) return;
    const host = document.querySelector('.phone-screen') || document.body;
    root = document.createElement('section');
    root.className = 'imap-overlay';
    root.id = 'imap-screen';
    root.setAttribute('aria-label', 'iMap city');
    root.innerHTML = hudHTML;
    host.appendChild(root);
    viewport = root.querySelector('[data-imap-viewport]');

    stage = document.createElement('div');
    stage.className = 'imap-stage';
    stage.style.width = `${GEO.W}px`; stage.style.height = `${GEO.H}px`;
    viewport.appendChild(stage);

    svg = el('svg', { width: GEO.W, height: GEO.H, viewBox: `0 0 ${GEO.W} ${GEO.H}`, class: 'imap-svg', role: 'img', 'aria-label': 'City map' });
    stage.appendChild(svg);
    buildDefs(svg);
    ['ground', 'shadows', 'buildings', 'props', 'ambientNpcs', 'path', 'traffic', 'lighting', 'glow', 'billboards', 'labels', 'avatars', 'hotspots'].forEach((name) => {
      layers[name] = el('g', { class: `layer layer-${name}` }, svg);
    });
    const manifest = activeManifest();
    GLOW = layers.glow;
    drawGround(layers.ground);
    drawOuterCity(layers.ground, layers.props, layers.glow);
    drawInner(layers.ground, layers.props, layers.glow, manifest);
    buildAmbientNpcs(manifest);
    sortSlots();
    drawPath(layers.path);
    drawPathLamps(layers.path, layers.glow);
    drawTraffic(layers.traffic);
    drawBillboards(layers.billboards, manifest);
    drawLabelsAndHotspots(layers.labels, layers.hotspots, manifest);
    el('rect', { x: 0, y: 0, width: GEO.W, height: GEO.H, class: 'warm-tint' }, layers.lighting);
    el('rect', { x: 0, y: 0, width: GEO.W, height: GEO.H, class: 'night-tint' }, layers.lighting);

    // Generic avatar: the same design for every citizen on the map. The gold ring marks "you".
    avatarG = el('g', { class: 'imap-me', 'aria-hidden': 'true' }, layers.avatars);
    el('ellipse', { cx: 0, cy: 4, rx: 22, ry: 8, fill: 'none', stroke: '#f5c451', 'stroke-width': 3, class: 'me-ring' }, avatarG);
    el('use', { href: '#imPerson', x: -14, y: -34, width: 28, height: 40 }, avatarG);
    placeAvatar(currentSquare(), false);
    peerAvatarLayer = el('g', { class: 'imap-citizens', 'aria-hidden': 'true', 'pointer-events': 'none' }, layers.avatars);

    bindInput();
    root.addEventListener('click', onAction);
    state.built = true;
    // The 2D raster artwork (~6 MB) only dresses the SVG map. In 3D mode that map is hidden, so the
    // artwork is fetched only if the map falls back to 2D (fallbackTo2D applies it then).
    if (init3D()) deferredManifest = manifest;
    else applyAssets(manifest);
  }

  /* ---- 3D renderer (default on compatible devices; 2D SVG map stays as the fallback) ---- */
  function renderer3dDisabled() {
    try { return /(?:^|[?&])imap2d(?:[=&]|$)/.test(window.location?.search || '') || window.localStorage?.getItem('tyranny.imap.renderer') === '2d'; }
    catch { return false; }
  }
  function currentLighting() {
    const gt = CLOCK.gameTime(Date.now(), state.serverOffsetMs);
    const preset = state.lightingOverride ? LIGHTING_PRESETS[state.lightingOverride] : null;
    return { gt, dark: preset ? preset.dark : CLOCK.darkness(gt.minutes), warm: preset ? preset.warm : CLOCK.warmth(gt.minutes) };
  }
  function safeArea3d() {
    // Keep the whole walking loop clear of the existing HUD (top bar + chips, bottom step bar).
    const r = root?.getBoundingClientRect(), top = root?.querySelector('.imap-hud-top')?.getBoundingClientRect(), bottom = root?.querySelector('.imap-hud-bottom')?.getBoundingClientRect();
    if (!r || !r.height || !top || !bottom) return { top: 150, bottom: 104, side: 10 };
    // The Tips & Tricks strip sits above the walking controls: keep it out of the framing too.
    const tips = root.querySelector('.imap-tips:not([hidden])')?.getBoundingClientRect();
    const low = tips && tips.height ? Math.min(bottom.top, tips.top) : bottom.top;
    return { top: Math.max(60, Math.round(top.bottom - r.top + 8)), bottom: Math.max(60, Math.round(r.bottom - low + 8)), side: 10 };
  }
  function billboardImageBase() {
    try {
      const B = window.TyrannyBillboards;
      return window.TYRANNY_BILLBOARD_IMAGE_BASE || (typeof B?.publicImageBase === 'function' ? B.publicImageBase(window.TYRANNY_SUPABASE_CONFIG?.url || window.TYRANNY_SUPABASE?.supabaseUrl) : null);
    } catch { return null; }
  }
  function landmarkNames3d() {
    return Object.fromEntries(Object.entries(GEO.LOCATIONS).map(([key, loc]) => [key, loc.name]));
  }
  function init3D() {
    const R = window.TyrannyCityRenderer;
    if (!R || typeof R.create !== 'function') { state.rendererReason = 'not-loaded'; return false; }
    if (renderer3dDisabled()) { state.rendererReason = 'disabled'; return false; }
    let support;
    try { support = R.isSupported(); } catch { support = { ok: false, reason: 'error' }; }
    if (!support?.ok) { state.rendererReason = support?.reason || 'unsupported'; return false; }
    host3d = document.createElement('div');
    host3d.className = 'imap-3d';
    viewport.appendChild(host3d);
    try {
      city3d = R.create({
        container: host3d,
        startSquare: currentSquare(),
        darkness: currentLighting().dark,
        safeArea: safeArea3d(),
        controls: false,                      // the existing HUD buttons drive the camera
        landmarkNames: landmarkNames3d(),
        playerVisible: false,                 // shown once this citizen's authoritative square is known
        on: {
          landmarkTap: (key) => openLocation(key),
          backgroundTap: () => { if (sheetOpen()) closeSheet(); },
          walkComplete: (square) => finishWalk3d(square),
          visibleSectors: () => syncVisiblePresenceSectors(),
          status: (status) => { state.rendererStatus = status; },
          fallback: (reason) => fallbackTo2D(reason),
        },
      });
    } catch (error) {
      console.warn('[iMap] 3D renderer unavailable; using the 2D map.', error);
      host3d.remove(); host3d = null; city3d = null; state.rendererReason = 'create-failed';
      return false;
    }
    mode3d = true; state.renderer = '3d'; state.rendererReason = null;
    root.classList.add('imap-3d-mode');
    try {
      board3d = R.createBillboardAdapter({ renderer: city3d, billboards: window.TyrannyBillboards, screensRoot: layers.billboards, imageBase: billboardImageBase() });
    } catch { board3d = null; }                 // billboards keep their placeholder state
    return true;
  }
  // Automatic compatibility fallback (no WebGL2, unrecoverable context loss, build failure).
  function fallbackTo2D(reason) {
    if (!mode3d && !city3d) return;
    mode3d = false; state.renderer = '2d'; state.rendererReason = reason || 'fallback';
    root?.classList.remove('imap-3d-mode');
    if (deferredManifest) { const m = deferredManifest; deferredManifest = null; applyAssets(m); }
    const finishing = pendingWalk3d; pendingWalk3d = null;
    try { board3d?.destroy(); } catch { /* ignore */ }
    try { city3d?.destroy(); } catch { /* ignore */ }
    board3d = null; city3d = null; host3d?.remove(); host3d = null;
    placeAvatar(currentSquare(), false);
    if (finishing) { clearTimeout(finishing.timer); state.moving = false; finishing.done?.(); }
    if (state.open) {
      if (!state.positioned) { fitNeighborhood(); state.positioned = true; } else { computeMinScale(); apply(); }
      renderedPresenceKey = null; renderPresence(presenceView); syncAmbientNpcs();
    }
    renderWalk();
  }
  function finishWalk3d(square) {
    const p = pendingWalk3d;
    if (!p || p.to !== square) return;
    pendingWalk3d = null; clearTimeout(p.timer);
    p.done?.();
  }

  /* ---- Artwork loading (progressive; vector art stays until an image loads) ---- */
  const assetStatus = {};
  const imageCache = new Map();
  function activeManifest() {
    try { if (new URLSearchParams(window.location.search).get('imapAssets') === 'off') return null; } catch { /* ignore */ }
    const m = window.TyrannyIMapAssets;
    if (!m) return null;
    const problems = ASSETS.validate(m);
    if (problems.length) console.warn('[iMap] asset manifest problems:\n- ' + problems.join('\n- '));
    return m;
  }
  function loadImage(src) {
    if (!imageCache.has(src)) {
      imageCache.set(src, new Promise((resolve, reject) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`could not load ${src}`));
        img.src = src;
      }));
    }
    return imageCache.get(src);
  }
  function track(id, promise) {
    assetStatus[id] = 'loading';
    return promise.then(
      () => { assetStatus[id] = 'loaded'; },
      (err) => { assetStatus[id] = 'fallback'; console.warn(`[iMap] using vector fallback for ${id}: ${err.message}`); },
    );
  }
  // Project the photographed roof and facade bays onto three adjoining faces.
  // All faces, including their night lights, sample the same approved sprite.
  const streetBuildingFaces = new Map();
  function drawStreetBuilding(parent, site, sprite, href, night) {
    const c = sprite.sourceRect;
    const s = site.perimeter ? Math.min(site.w / c.width, site.h / c.height) : site.w / c.width;
    const x = site.x + (site.w - c.width * s) / 2, y = site.y + site.h - c.height * s;
    let id = streetBuildingFaces.get(href);
    if (!id) {
      id = 'imStreetFacade' + streetBuildingFaces.size;
      streetBuildingFaces.set(href, id);
      makeStreetBuildingFaces(svg.querySelector('defs'), id, site.arch, sprite, href, night);
    }
    el('use', { href: '#' + id, transform: `translate(${x} ${y}) scale(${s})`,
      class: night ? 'asset-night emit' : 'asset-raster' }, parent);
  }

  function makeStreetBuildingFaces(defs, id, arch, sprite, href, night) {
    const c = sprite.sourceRect, width = c.width, height = c.height;
    const roofRatio = { office: .14, brownstone: .13, glass: .13, shophouse: .17, modern: .17 }[arch];
    const roofSource = Math.round(c.height * roofRatio);
    const roof = roofSource, face = height - roof;
    const dx = width * .26, lift = dx * .58;
    const group = el('g', { id }, defs);
    const piece = (target, x, y, w, h, sx, sy, sw, sh) => {
      const viewport = el('svg', { x, y, width: w, height: h, viewBox: [sx,sy,sw,sh].join(' '),
        preserveAspectRatio: 'none', overflow: 'hidden' }, target);
      el('image', { href, width: sprite.width, height: sprite.height }, viewport);
    };
    const side = el('g', { transform: `matrix(1 ${-(roof + lift) / dx} 0 1 ${width - .5} ${roof})` }, group);
    piece(side, 0, 0, dx, face, c.x + c.width * .41, c.y + roofSource, c.width * .29, c.height - roofSource);
    if (!night) el('rect', { width: dx, height: face, fill: '#19202b', opacity: .34 }, side);
    const top = el('g', { transform: `matrix(1 0 ${-dx / roof} ${1 + lift / roof} ${dx} ${-lift})` }, group);
    piece(top, 0, 0, width, roof + .25, c.x, c.y, c.width, roofSource);
    piece(group, 0, roof, width, face, c.x, c.y + roofSource, c.width, c.height - roofSource);
  }

  function placeRaster(s, r, src, nightSrc, fit, sprite) {
    const addRaster = (parent, href, night) => {
      if (s.kind === 'ordinary' && s.transform && sprite?.sourceRect) {
        return drawStreetBuilding(parent, s, sprite, href, night);
      }
      if (sprite?.sourceRect) {
        const c = sprite.sourceRect;
        const frame = el('svg', { x: r.x, y: r.y, width: r.width, height: r.height,
          viewBox: `${c.x} ${c.y} ${c.width} ${c.height}`, preserveAspectRatio: fit, overflow: 'hidden',
          class: night ? 'asset-night emit' : 'asset-raster' }, parent);
        return el('image', { href, x: 0, y: 0, width: sprite.width, height: sprite.height,
          class: night ? 'asset-night-image' : 'asset-img' }, frame);
      }
      return el('image', { href, x: r.x, y: r.y, width: r.width, height: r.height,
        preserveAspectRatio: fit, class: night ? 'asset-night emit' : 'asset-img' }, parent);
    };
    addRaster(s.g, src, false);
    s.fallback.style.display = 'none';
    s.shadow.style.display = 'none'; // shadows are baked into the artwork
    s.glow.style.display = 'none';   // vector night lights belong to the fallback art
    if (nightSrc) {
      track(`${s.id}:night`, loadImage(nightSrc).then(() => {
        // Keep each light pass on its own facade so nearer roofs correctly occlude it.
        const ng = el('g', { 'data-asset-night': s.id }, s.g);
        addRaster(ng, nightSrc, true);
      }));
    }
  }
  function replaceSymbol(id, src) {
    const sym = svg.querySelector(`#${id}`);
    if (!sym) return;
    const [vx, vy, vw, vh] = (sym.getAttribute('viewBox') || '0 0 10 10').split(/[\s,]+/).map(Number);
    sym.textContent = '';
    el('image', { href: src, x: vx, y: vy, width: vw, height: vh, preserveAspectRatio: 'xMidYMid meet' }, sym);
  }
  function replacePattern(id, src, tile) {
    const pat = svg.querySelector(`#${id}`);
    if (!pat) return;
    const [tw, th] = Array.isArray(tile) && tile[0] > 0 && tile[1] > 0 ? tile : [64, 64];
    pat.setAttribute('width', tw); pat.setAttribute('height', th);
    pat.textContent = '';
    el('image', { href: src, x: 0, y: 0, width: tw, height: th, preserveAspectRatio: 'none' }, pat);
  }
  function applyAssets(m) {
    if (!m) return;
    const u = (src) => ASSETS.url(m, src);
    if (m.ground?.src) {
      const src = u(m.ground.src);
      track('ground', loadImage(src).then(() => {
        [...layers.ground.childNodes].forEach((n) => { n.style.display = 'none'; });
        el('image', { href: src, x: 0, y: 0, width: GEO.W, height: GEO.H, preserveAspectRatio: 'none', class: 'asset-ground' }, layers.ground);
      }));
    }
    Object.entries(ASSETS.TEXTURES).forEach(([name, patId]) => {
      const t = m.textures?.[name];
      if (t?.src) { const src = u(t.src); track(`texture:${name}`, loadImage(src).then(() => replacePattern(patId, src, t.tile))); }
    });
    Object.entries(ASSETS.PROPS).forEach(([name, symId]) => {
      const p = m.props?.[name];
      if (p?.src) { const src = u(p.src); track(`prop:${name}`, loadImage(src).then(() => replaceSymbol(symId, src))); }
    });
    Object.entries(m.decorations || {}).forEach(([key, entry]) => {
      if (!entry?.src) return;
      const site = GEO.DECORATION_PARCELS[key];
      if (!site) return;
      const src = u(entry.src);
      track(`decoration:${key}`, loadImage(src).then(() => {
        if (key === 'homelessEncampment' && encampmentFallback) encampmentFallback.style.display = 'none';
        el('image', { href: src, x: site.art.x, y: site.art.y, width: site.art.width, height: site.art.height,
          preserveAspectRatio: 'xMidYMid meet', 'pointer-events': 'none', 'aria-hidden': 'true' }, layers.props);
      }));
    });
    // Reserve complete variant coverage for the perimeter. Terraced neighbours
    // always get the closest aspect ratio to their individual frontage.
    const ordinarySprites = ASSETS.assignSprites(SLOTS.filter(s => !s.id.startsWith('support-')), m.ordinary);
    SLOTS.forEach((s) => {
      if (s.kind === 'landmark') {
        const e = m.landmarks?.[s.key];
        if (!e?.src) return;
        const r = ASSETS.resolveLandmark(s.key, e);
        const src = u(e.src);
        track(s.key, loadImage(src).then(() => {
          const crop = GEO.landmarkCrops[s.key];
          const sprite = crop && { width: 640, height: 772, sourceRect: { x: crop[0], y: crop[1], width: crop[2], height: crop[3] } };
          placeRaster(s, r, src, u(e.nightSrc), 'xMidYMax meet', sprite);
          if (r.screen) { // billboard artwork includes its own frame; the live screen moves into it
            svg.querySelector(`[data-asset-frame="${s.key}"]`)?.style.setProperty('display', 'none');
            placeScreen(s.key, r.screen);
          }
        }));
      } else if (s.kind === 'ordinary') {
        const sprite = ordinarySprites[s.id] || ASSETS.pickSprite(m.ordinary?.[s.arch], s.w, s.h, s.seed);
        if (!sprite) return;
        const src = u(sprite.src);
        // Bottom-aligned, never stretched: the facade always sits on the street edge of its lot.
        track(s.id, loadImage(src).then(() => placeRaster(s, { x: s.x, y: s.y, width: s.w, height: s.h }, src, u(sprite.nightSrc), 'xMidYMax meet', sprite)));
      }
    });
  }

  function placeAvatar(n, animate = true) {
    const s = GEO.squares[n - 1];
    moveAvatarTo(s.x, s.y + 10, animate);
    if (mode3d && !animate) city3d?.setPlayerSquare(n, { animate: false });
  }
  function moveAvatarTo(x, y, animate) {
    avatarG.style.transition = animate ? 'transform .32s ease-in-out' : 'none';
    avatarG.style.transform = `translate(${x}px, ${y}px)`;
  }

  /* ---- Pan / zoom ---- */
  function viewSize() { return { vw: viewport.clientWidth || 390, vh: viewport.clientHeight || 844 }; }
  function computeMinScale() { const { vw, vh } = viewSize(); state.minScale = Math.max(vw / GEO.W, vh / GEO.H); }
  function clamp() {
    const { vw, vh } = viewSize();
    state.scale = Math.min(state.maxScale, Math.max(state.minScale, state.scale));
    const sw = GEO.W * state.scale, sh = GEO.H * state.scale;
    state.tx = sw <= vw ? (vw - sw) / 2 : Math.min(0, Math.max(vw - sw, state.tx));
    state.ty = sh <= vh ? (vh - sh) / 2 : Math.min(0, Math.max(vh - sh, state.ty));
  }
  function apply() {
    clamp(); stage.style.transform = `translate3d(${state.tx}px, ${state.ty}px, 0) scale(${state.scale})`;
    syncLabels(); syncBillboardHotspots(); syncAmbientNpcs(); syncVisiblePresenceSectors();
  }
  function syncBillboardHotspots() {
    const manifest = window.TyrannyIMapAssets;
    for (const key of ['presboard','commboard']) {
      const entry = manifest?.landmarks?.[key];
      if (entry?.mount !== 'building') continue;
      const host = GEO.LOCATIONS[entry.host], r = ASSETS.resolveLandmark(key, entry);
      if (!host || !r.screen) continue;
      const width = Math.min(host.w - 4, Math.max(r.hotspot.width, 44 / state.scale));
      const height = Math.min(host.h - 4, Math.max(r.hotspot.height, 44 / state.scale));
      const x = Math.max(host.x + 2, Math.min(host.x + host.w - width - 2, r.screen.x + r.screen.width / 2 - width / 2));
      const y = Math.max(host.y + 2, Math.min(host.y + host.h - height - 2, r.screen.y + r.screen.height / 2 - height / 2));
      const hs = svg.querySelector(`[data-imap-hotspot="${key}"]`);
      for (const [k,v] of Object.entries({ x,y,width,height })) hs?.setAttribute(k,v);
    }
  }
  function visiblePresenceSectors() {
    if (!state.open || document.hidden || !viewport) return [];
    if (mode3d && city3d) return city3d.visibleSectors();   // same floor((n−1)/5) rule, from the 3D camera
    const { vw, vh } = viewSize();
    const sectors = new Set();
    GEO.squares.forEach((square) => {
      const x = square.x * state.scale + state.tx;
      const y = square.y * state.scale + state.ty;
      if (x >= 0 && x <= vw && y >= 0 && y <= vh) sectors.add(Math.floor((square.n - 1) / 5));
    });
    return [...sectors];
  }
  function syncVisiblePresenceSectors() { presence?.setVisibleSectors(visiblePresenceSectors()); }
  function zoomAt(factor, px, py) {
    const ns = Math.min(state.maxScale, Math.max(state.minScale, state.scale * factor));
    const k = ns / state.scale;
    state.tx = px - (px - state.tx) * k; state.ty = py - (py - state.ty) * k; state.scale = ns;
    apply();
  }
  function centerOn(x, y, scale) {
    const { vw, vh } = viewSize();
    if (scale) state.scale = scale;
    state.tx = vw / 2 - x * state.scale; state.ty = vh / 2 - y * state.scale;
    apply();
  }
  function fitNeighborhood() {
    computeMinScale();
    const { vw } = viewSize();
    const s = Math.max(state.minScale, vw / 548);
    centerOn((GEO.L + GEO.R) / 2, (GEO.T + GEO.B) / 2 - 26, s);
  }

  function bindInput() {
    const pts = new Map();
    let last = null, moved = 0, downTarget = null;
    const local = (e) => { const r = viewport.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

    viewport.addEventListener('pointerdown', (e) => {
      if (mode3d) return;                    // the 3D canvas handles pan/zoom/taps itself
      pts.set(e.pointerId, local(e));
      if (pts.size === 1) { moved = 0; downTarget = e.target; }
      last = null;
      viewport.classList.add('dragging');
    });
    window.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      const p = local(e);
      const prev = pts.get(e.pointerId);
      pts.set(e.pointerId, p);
      if (pts.size === 1) {
        moved += Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
        state.tx += p.x - prev.x; state.ty += p.y - prev.y; apply();
      } else if (pts.size === 2) {
        moved += 99;
        const [a, b] = [...pts.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (last) {
          state.tx += mid.x - last.mid.x; state.ty += mid.y - last.mid.y;
          zoomAt(dist / last.dist, mid.x, mid.y);
        }
        last = { dist, mid };
      }
    });
    const end = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      last = null;
      if (pts.size === 0) {
        viewport.classList.remove('dragging');
        if (moved < 8 && e.type === 'pointerup') {
          const hs = downTarget?.closest?.('[data-imap-hotspot], [data-imap-label-hotspot]');
          if (hs) openLocation(hs.getAttribute('data-imap-hotspot') || hs.getAttribute('data-imap-label-hotspot'));
        }
      }
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    viewport.addEventListener('wheel', (e) => {
      if (mode3d) return;
      e.preventDefault();
      const p = local(e);
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), p.x, p.y);
    }, { passive: false });
    viewport.addEventListener('keydown', (e) => {
      const hs = e.target.closest?.('[data-imap-hotspot]');
      if (hs && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openLocation(hs.getAttribute('data-imap-hotspot')); }
    });
    window.addEventListener('resize', () => { if (state.open && !mode3d) { computeMinScale(); apply(); } else if (state.open && city3d) city3d.setSafeArea(safeArea3d()); });
    document.addEventListener('keydown', (e) => { if (state.open && e.key === 'Escape' && sheetOpen()) closeSheet(); });
  }

  /* ---- HUD ---- */
  function readText(id) { return document.getElementById(id)?.textContent?.trim() || ''; }
  let hudObserver = null;
  function observePlayerHud() {
    hudObserver?.disconnect();
    if (typeof MutationObserver !== 'function') return;
    hudObserver = new MutationObserver(() => { if (state.open && !document.hidden) refreshHud(); });
    const nodes = new Set(['playerLevel', 'playerXpTotal', 'playerXpProgress', 'walletBalance'].map(id => document.getElementById(id)));
    nodes.add(document.querySelector('#home-screen .balance-value') || document.querySelector('.balance-value'));
    for (const node of nodes) if (node) hudObserver.observe(node, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['value'] });
  }
  function refreshHud() {
    if (!root) return;
    /* global player, profileState, getCitizenAvatarUrl */
    const p = typeof player !== 'undefined' ? player : null;
    const citizen = typeof profileState !== 'undefined' ? profileState.citizen : null;
    q('name').textContent = citizen?.public_name || 'Citizen';
    q('level').textContent = readText('playerLevel') || 'Level —';
    q('xp').textContent = readText('playerXpTotal') || '— XP';
    const bar = document.getElementById('playerXpProgress');
    q('xpbar').value = bar ? Number(bar.value) || 0 : 0;
    q('balance').textContent = (p?.balance || '—').replace(/^\$/, '');
    let url = null;
    try { url = citizen && typeof getCitizenAvatarUrl === 'function' ? getCitizenAvatarUrl(citizen) : null; } catch { url = null; }
    q('avatar').style.backgroundImage = url ? `url("${url}")` : ''; // HUD profile photo only; map avatars stay generic.
    refreshClock();
  }
  let renderedPresenceKey = null;
  function renderPresence(view) {
    presenceView = view;
    if (!root) return;
    if (view.state === 'hidden' || view.state === 'unavailable') buildingController?.stop();
    const enter = root.querySelector('[data-imap-action="enter-building"]');
    if (enter) enter.disabled = !buildingController || view.state !== 'live';
    q('online').textContent = view.onlineCount != null && Number.isFinite(Number(view.onlineCount))
      ? String(Number(view.onlineCount)) : '—';
    if (mode3d && city3d) {
      // One instanced crowd in 3D (≤ 6 per square, ≤ 300 shown — same limits as the 2D map).
      city3d.setPresence(state.open && !document.hidden ? view.members : []);
      peerAvatarLayer?.replaceChildren(); renderedPresenceKey = null;
      return;
    }
    if (!peerAvatarLayer) return;
    if (!state.open || document.hidden) { peerAvatarLayer.replaceChildren(); renderedPresenceKey = null; return; }
    const key = view.members.map(m => `${m.presence_id}:${m.square}:${m.sector}`).sort().join('|');
    if (key === renderedPresenceKey) return;
    renderedPresenceKey = key;
    peerAvatarLayer.replaceChildren();
    const bySquare = new Map();
    view.members.forEach((member) => {
      const square = Number(member.square);
      if (square < 1 || square > 40) return;
      if (!bySquare.has(square)) bySquare.set(square, []);
      bySquare.get(square).push(member);
    });
    let rendered = 0;
    GEO.squares.forEach((square) => {
      const members = (bySquare.get(square.n) || []).sort((a, b) => a.presence_id.localeCompare(b.presence_id));
      if (!members.length) return;
      const shown = Math.min(6, members.length, Math.max(0, 300 - rendered));
      for (let i = 0; i < shown; i++) {
        const member = members[i];
        let hash = 0;
        for (const char of member.presence_id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
        const angle = ((hash % 360) + i * 137.5) * Math.PI / 180;
        const radius = shown === 1 ? 0 : 12 + (i % 3) * 3;
        const x = square.x + Math.cos(angle) * radius;
        const y = square.y + 10 + Math.sin(angle) * radius * .55;
        const citizen = el('g', { class: 'imap-citizen', transform: `translate(${x} ${y}) scale(.72)` }, peerAvatarLayer);
        el('ellipse', { cx: 0, cy: 3, rx: 11, ry: 4, fill: '#101820', opacity: .55 }, citizen);
        el('use', { href: '#imPerson', x: -14, y: -34, width: 28, height: 40 }, citizen);
        rendered++;
      }
      const overflow = members.length - shown;
      if (overflow > 0) {
        const badge = el('g', { class: 'imap-citizen-overflow', transform: `translate(${square.x + 23} ${square.y - 20})` }, peerAvatarLayer);
        el('circle', { cx: 0, cy: 0, r: 12, fill: '#182b38', stroke: '#f0b54a', 'stroke-width': 2 }, badge);
        txt(badge, 0, 4, `+${overflow}`, { 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 800, fill: '#fff' });
      }
    });
  }
  function refreshClock() {
    const { gt, dark, warm } = currentLighting();
    q('time').textContent = CLOCK.format(gt);
    city3d?.setDarkness(dark);
    root.style.setProperty('--imap-dark', dark.toFixed(3));
    root.style.setProperty('--imap-warm', warm.toFixed(3));
    root.classList.toggle('lights-on', dark > 0.3);
    root.classList.toggle('is-night', dark > 0.75);
    q('phaseicon').textContent = dark > .75 ? '☾' : dark > .05 || warm > .3 ? '◐' : '☀';
  }

  /* ---- Sheets ---- */
  function sheetOpen() { return q('sheet').classList.contains('open'); }
  function openSheet(html) {
    q('sheetbody').innerHTML = html;
    q('sheet').classList.add('open');
    root?.classList.add('has-sheet');
    q('sheet').setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => {
      q('sheet').querySelector('button:not(.imap-sheet-close):not(:disabled)')?.focus?.({ preventScroll: true });
      root.scrollTop = 0; root.scrollLeft = 0;
    });
  }
  function closeSheet() {
    q('sheet').classList.remove('open'); q('sheet').setAttribute('aria-hidden', 'true');
    root?.classList.remove('has-sheet');
    root.scrollTop = 0; root.scrollLeft = 0;
  }
  let toastTimer = null;
  function toast(msg) {
    const t = q('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  function openLocation(key) {
    const loc = GEO.LOCATIONS[key];
    if (!loc) return;
    openLocationKey = key;
    const request = ++locationRequest;
    if (loc.locked) {
      openSheet(`<div class="imap-soon"><div class="imap-soon-icon">🔒</div><h3>${esc(loc.name)}</h3><p class="imap-soon-tag">Coming Soon</p><p>The stock market isn't open yet. Check back after it launches.</p></div>`);
      return;
    }
    /* global appCatalog */
    const appName = loc.appId && typeof appCatalog !== 'undefined' ? appCatalog[loc.appId]?.name : null;
    const actions = loc.appId
      ? `<button type="button" class="imap-primary" data-imap-action="openapp" data-app="${esc(loc.appId)}">Open ${esc(appName || loc.name)}</button>`
      : `<button type="button" class="imap-primary" disabled>${loc.soon ? 'Coming soon' : 'Nothing to do here yet'}</button>`;
    let extra = '';
    if (key === 'presboard') { const president = window.TyrannyBillboards?.view()?.president; extra = president?.state === 'holder' ? `<p>${esc(president.name)}</p><p class="imap-note">Current certified president.</p>` : '<p class="imap-note">Awaiting official election results.</p>'; }
    if (key === 'commboard') { const ad = window.TyrannyBillboards?.view()?.ad; extra = ad ? `<h4>${esc(ad.title)}</h4><p>${esc(ad.body)}</p>${ad.destination ? `<button type="button" class="imap-primary" data-imap-action="billboard-open" data-ad-id="${esc(ad.id)}">Open destination</button>` : ''}` : '<p class="imap-note">No live community advertisements.</p>'; }
    const buildingKey = ['presboard', 'commboard'].includes(key) ? null : key;
    const summary = buildingKey ? buildingSummary.get(buildingKey) : null;
    const room = buildingKey ? `
      <ul class="imap-loc-facts">
        <li><span>Citizens here</span><b data-building-count>${summary?.occupants ?? '—'}</b></li>
      </ul>
      <!-- Enter Building was removed from the popup (beta refinements). The room/chat markup and the
           building presence controller remain; with no Enter button they are not reachable from iMap. -->
      <section class="imap-building-room" data-building-room="${esc(buildingKey)}" hidden>
        <h4>Citizens inside</h4><ul class="imap-room-occupants" data-building-occupants></ul>
        <button type="button" class="imap-secondary" data-imap-action="leave-building">Leave building</button>
        <div data-building-chat hidden>
          <h4>Room chat</h4><button type="button" class="imap-secondary" data-imap-action="chat-review" hidden>Review reported messages</button><div data-chat-reports hidden></div><ol class="imap-chat-messages" data-building-messages aria-live="polite"></ol>
          <button type="button" class="imap-secondary" data-imap-action="chat-more" hidden>Load earlier messages</button>
          <div class="imap-chat-compose"><input type="text" maxlength="500" data-chat-input aria-label="Message" placeholder="Write a message"><button type="button" data-imap-action="chat-send" aria-label="Send message">Send</button></div>
        </div>
      </section>` : '';
    openSheet(`
      <div class="imap-loc-head"><span class="imap-loc-icon">${loc.iconSvg || esc(loc.icon)}</span><div><h3>${esc(loc.name)}</h3><p>${esc(loc.purpose)}</p></div></div>
      <ul class="imap-loc-facts">
        ${buildingKey ? '' : '<li><span>Citizens here</span><b>—</b></li>'}
        ${appName ? `<li><span>App</span><b>${esc(appName)}</b></li>` : ''}
      </ul>
      ${room}
      ${extra}
      ${actions}
    `);
    if (buildingKey) {
      renderBuildingState(buildingView);
      void refreshBuildingSummary(buildingKey, request);
    }
  }

  async function refreshBuildingSummary(key, request) {
    const client = authClient();
    if (!client) return;
    try {
      const result = await client.rpc('imap_building_summary');
      if (result?.error) throw result.error;
      const item = (result?.data?.items || []).find((entry) => entry.key === key);
      if (!item) return;
      buildingSummary.set(key, item);
      if (request !== locationRequest || openLocationKey !== key) return;
      const count = root.querySelector('[data-building-count]');
      const chatState = root.querySelector('[data-building-chat-state]');
      if (count) count.textContent = String(item.occupants);
      if (chatState) chatState.textContent = item.chat_enabled ? 'Available inside' : 'Not enabled';
    } catch { /* occupancy remains unavailable rather than showing an invented value */ }
  }

  function renderBuildingState(view) {
    buildingView = view;
    const key = openLocationKey;
    if (!root || !key || !root.classList.contains('open')) return;
    const room = root.querySelector(`[data-building-room="${key}"]`);
    if (!room) return;
    const inside = view.buildingKey === key;
    const enter = root.querySelector('[data-imap-action="enter-building"]');
    if (enter) enter.hidden = inside;
    room.hidden = !inside;
    if (!inside) return;
    const count = root.querySelector('[data-building-count]');
    if (count && view.occupantCount != null && Number.isFinite(Number(view.occupantCount))) count.textContent = String(view.occupantCount);
    const occupants = room.querySelector('[data-building-occupants]');
    if (occupants) occupants.innerHTML = view.occupants.length
      ? view.occupants.map((person) => `<li>${esc(person.public_name || 'Citizen')}</li>`).join('')
      : '<li>No other citizens are inside.</li>';
    const chat = room.querySelector('[data-building-chat]');
    if (chat) chat.hidden = !view.chatEnabled;
    const messages = room.querySelector('[data-building-messages]');
    if (messages) {
      const drafts = new Map(Array.from(messages.querySelectorAll('[data-message-report]')).map(item => [item.dataset.messageReport, { open: item.open, value: item.querySelector('input')?.value || '' }]));
      const signature = JSON.stringify(view.messages);
      if (messages.dataset.signature !== signature) {
        messages.dataset.signature = signature;
        messages.innerHTML = view.messages.map((message) => `
      <li><b>${esc(message.public_name || 'You')}</b><p>${esc(message.body)}</p>
        <details data-message-report="${esc(message.id)}"><summary>Report</summary><input type="text" maxlength="500" data-report-reason aria-label="Report reason" placeholder="Why are you reporting this message?">
          <button type="button" class="imap-secondary" data-imap-action="chat-report" data-message-id="${esc(message.id)}">Submit report</button></details>
      </li>`).join('') || '<li class="imap-chat-empty">No messages yet.</li>';
        for (const item of messages.querySelectorAll('[data-message-report]')) {
          const draft = drafts.get(item.dataset.messageReport);
          if (draft) { item.open = draft.open; item.querySelector('input').value = draft.value; }
        }
      }
    }
    const review = room.querySelector('[data-imap-action="chat-review"]');
    if (review) review.hidden = !view.canModerate;
    const queue = room.querySelector('[data-chat-reports]');
    if (queue) {
      queue.hidden = !view.canModerate || view.reports === null;
      const signature = JSON.stringify(view.reports);
      if (queue.dataset.signature !== signature) {
        queue.dataset.signature = signature;
        queue.innerHTML = (view.reports || []).map(r => `<article data-chat-review="${esc(r.id)}"><b>${esc(r.author_name)}</b><p>${esc(r.body)}</p><p>Report: ${esc(r.reason)}</p><input maxlength="300" data-review-reason aria-label="Moderation reason" placeholder="Reason for your decision"><button type="button" data-imap-action="chat-review-resolve" data-report-id="${esc(r.id)}" data-decision="remove">Remove message</button><button type="button" data-imap-action="chat-review-resolve" data-report-id="${esc(r.id)}" data-decision="dismiss">Dismiss report</button></article>`).join('') || '<p>No pending reports.</p>';
        if (view.reportCursor) queue.innerHTML += '<button type="button" data-imap-action="chat-review-more">More reports</button>';
      }
    }
    const older = room.querySelector('[data-imap-action="chat-more"]');
    if (older) older.hidden = !view.nextCursor;
  }

  function onAction(e) {
    const btn = e.target.closest('[data-imap-action]');
    if (!btn) return;
    const a = btn.getAttribute('data-imap-action');
    if (tutorial?.active()) return;                         // the tutorial overlay owns all input
    const { vw, vh } = viewSize();
    if (mode3d && city3d && ['zoomin', 'zoomout', 'recenter', 'home'].includes(a)) {
      if (a === 'zoomin') city3d.zoomBy(1.3);
      else if (a === 'zoomout') city3d.zoomBy(1 / 1.3);
      else if (a === 'recenter') city3d.recenter();
      else city3d.home();
    }
    else if (a === 'zoomin') zoomAt(1.3, vw / 2, vh / 2);
    else if (a === 'zoomout') zoomAt(1 / 1.3, vw / 2, vh / 2);
    else if (a === 'recenter') { const s = GEO.squares[currentSquare() - 1]; centerOn(s.x, s.y, Math.max(state.scale, 0.8)); }
    else if (a === 'home') fitNeighborhood();
    else if (a === 'phone') { close(); if (typeof returnHome === 'function') returnHome(); }
    else if (a === 'closesheet') closeSheet();
    else if (a === 'billboard-open') { void Promise.resolve(window.TyrannyBillboards?.activate(btn.dataset.adId)).then(ok => { if (!ok) toast('This advertisement changed or its destination is unavailable. Reopen the billboard.'); }); }
    else if (a === 'step') {
      if (state.walkMode === 'preview') previewStep();
      else if (state.walkMode === 'live' && walk) {
        const v = walk.view();
        if (v.unresolved && !v.pending) void walk.retryNow();
        else if (v.state?.reason === 'blocked') void encounter?.refresh();
        else void walk.step();
      } else if (state.walkMode === 'unavailable' && walk) void walk.retryNow();
    }
    else if (a === 'openapp') {
      const appId = btn.getAttribute('data-app');
      closeSheet(); close();
      // source 'imap' lets the phone show the shared Return to iMap button (imap/imap-return.js).
      if (typeof openApp === 'function') openApp(appId, typeof appCatalog !== 'undefined' && appCatalog[appId]?.locked ? 'locked' : 'normal', { source: 'imap' });
    } else if (a === 'people') {
      void loadPeople();
    } else if (a === 'people-more') {
      void loadPeople(btn.getAttribute('data-cursor'));
    } else if (a === 'enter-building') {
      const key = btn.getAttribute('data-building');
      if (!buildingController) { toast('Building access is unavailable.'); return; }
      btn.disabled = true;
      void buildingController.enter(key).then((result) => {
        buildingSummary.set(key, { ...buildingSummary.get(key), key, occupants: result?.occupants ?? 0, chat_enabled: result?.chat_enabled === true });
      }).catch(() => toast('Could not enter this building. Try again.')).finally(() => { btn.disabled = false; });
    } else if (a === 'leave-building') {
      void buildingController?.leave().catch(() => toast('Could not leave this building.'));
    } else if (a === 'chat-send') {
      const input = btn.closest('.imap-chat-compose')?.querySelector('[data-chat-input]');
      const body = input?.value?.trim();
      if (!body || !buildingController) return;
      btn.disabled = true;
      void buildingController.send(body, newId()).then(() => { input.value = ''; })
        .catch(() => toast('Message was not sent. Check your connection and try again.'))
        .finally(() => { btn.disabled = false; });
    } else if (a === 'chat-report') {
      const reason = btn.parentElement.querySelector('[data-report-reason]')?.value?.trim();
      if (!reason || !buildingController) { toast('Add a reason before submitting.'); return; }
      btn.disabled = true;
      void buildingController.report(btn.getAttribute('data-message-id'), reason)
        .then(() => toast('Report sent to newsroom moderation.'))
        .catch(() => toast('Could not submit the report. Try again.'))
        .finally(() => { btn.disabled = false; });
    } else if (a === 'chat-review' || a === 'chat-review-more') {
      void buildingController?.loadReports(a === 'chat-review-more' ? buildingView.reportCursor : null).catch(() => toast('Reports could not be loaded.'));
    } else if (a === 'chat-review-resolve') {
      const reason = btn.closest('[data-chat-review]')?.querySelector('[data-review-reason]')?.value?.trim();
      if (!reason || reason.length < 5) { toast('Add a reason of at least 5 characters.'); return; }
      btn.disabled = true;
      void buildingController?.resolveReport(btn.dataset.reportId, btn.dataset.decision, reason, newId())
        .then(() => toast('Report reviewed.')).catch(() => toast('Review failed. Reload reports and try again.')).finally(() => { btn.disabled = false; });
    } else if (a === 'chat-more') {
      void buildingController?.loadOlder().catch(() => toast('Earlier messages could not be loaded.'));
    } else if (a === 'info') {
      const cur = state.lightingOverride || 'auto';
      openSheet(`
        <h3>About iMap</h3>
        <p class="imap-note">${state.walkMode === 'preview'
          ? 'You are signed out, so this is a <b>preview</b>: steps are not saved and give no rewards.'
          : 'Your walk is saved on the server. Laps give no rewards yet.'}</p>
        <ul class="imap-loc-facts">
          <li><span>Game day</span><b>4 real hours</b></li>
          <li><span>Daylight</span><b>6 AM – 6 PM</b></li>
          <li><span>Walking loop</span><b>40 squares</b></li>
          <li><span>Daily limit</span><b>2 laps · 80 steps</b></li>
          <li><span>Walking reset</span><b>Midnight UTC</b></li>
        </ul>
        <p class="imap-note">Lighting preview</p>
        <div class="imap-seg">${['auto', 'day', 'dusk', 'night'].map((m) => `<button type="button" data-imap-action="light" data-mode="${m}" class="${m === cur ? 'on' : ''}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div>
      `);
    } else if (a === 'light') {
      const m = btn.getAttribute('data-mode');
      state.lightingOverride = m === 'auto' ? null : m;
      btn.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
      refreshClock();
    }
  }

  async function loadPeople(after = null) {
    if (!presence || presenceView.state === 'unavailable') {
      openSheet('<h3>People in the Neighborhood</h3><p class="imap-note">Sign in to see active citizens.</p>');
      return;
    }
    if (!after) {
      peopleRows = [];
      openSheet('<h3>People in the Neighborhood</h3><p class="imap-note">Loading active citizens…</p>');
    }
    try {
      const page = await presence.peopleList(after || null, 50);
      peopleRows.push(...(page.items || []));
      const rows = peopleRows.length
        ? `<ul class="imap-loc-facts">${peopleRows.map((item) => `<li><span>${esc(item.public_name || 'Citizen')}</span><b>Square ${Number(item.square) || '—'}</b></li>`).join('')}</ul>`
        : '<p class="imap-note">No other citizens are active right now.</p>';
      const more = page.next_cursor
        ? `<button type="button" class="imap-primary" data-imap-action="people-more" data-cursor="${esc(page.next_cursor)}">Load more</button>`
        : '';
      openSheet(`<h3>People in the Neighborhood</h3>${rows}${more}`);
    } catch {
      openSheet('<h3>People in the Neighborhood</h3><p class="imap-note">The active-citizen list could not be loaded. Try again.</p><button type="button" class="imap-primary" data-imap-action="people">Retry</button>');
    }
  }

  // Animate one square forward (only ever called after the move is confirmed, or in preview).
  function animateStep(from, to, done) {
    state.moving = true;
    if (mode3d && city3d) {
      moveAvatarTo(GEO.squares[to - 1].x, GEO.squares[to - 1].y + 10, false);   // keep the hidden 2D marker in sync
      const result = city3d.setPlayerSquare(to, { animate: to === GEO.nextSquare(from) });
      // The step is already confirmed (or is a local preview); release the button after a short beat
      // instead of the full walk so a newer confirmation can continue the walk seamlessly.
      const release = () => { if (state.moving) { state.moving = false; done?.(); } };
      if (result === 'walking') {
        pendingWalk3d && clearTimeout(pendingWalk3d.timer);
        // Released on arrival (walkComplete), or after a safety timeout if frames stop (hidden tab).
        pendingWalk3d = { to, done: release, timer: setTimeout(() => { pendingWalk3d = null; release(); }, 3500) };
      } else release();
      return;
    }
    const corner = to === GEO.nextSquare(from) ? GEO.corners[from] : null;
    const finish = () => {
      placeAvatar(to, true);
      setTimeout(() => {
        state.moving = false;
        const s = GEO.squares[to - 1];
        const { vw, vh } = viewSize();
        const sx = s.x * state.scale + state.tx, sy = s.y * state.scale + state.ty;
        if (sx < 40 || sx > vw - 40 || sy < 140 || sy > vh - 120) centerOn(s.x, s.y);
        done?.();
      }, 330);
    };
    if (corner) { moveAvatarTo(corner[0], corner[1] + 10, true); setTimeout(finish, 300); }
    else finish();
  }

  // Signed-out preview only: local, never sent to the server, never mixed with real progress.
  function previewStep() {
    if (state.moving || state.walkMode !== 'preview') return;
    const from = state.previewSquare, to = GEO.nextSquare(from);
    animateStep(from, to, () => {
      state.previewSquare = to; state.previewSteps += 1;
      if (to === 1) { state.previewLaps += 1; toast(`Preview lap complete (${state.previewLaps}). Nothing was saved.`); }
      renderWalk();
    });
    renderWalk();
  }

  /* ---- Server-authoritative walking (signed-in citizens) ---- */
  let walk = null;
  let lastNotice = null;
  // Encounters (Phase 3C): controller + view live in imap/imap-encounter.js.
  let encounter = null;
  let encView = null;
  function ensureEncounterView() {
    if (encView || !root || !window.TyrannyIMapEncounter) return encView;
    encView = window.TyrannyIMapEncounter.createEncounterView({
      container: root,
      manifest: () => window.TyrannyIMapEncounterAssets,
      onSelect: (k) => encounter?.select(k),
      onConfirm: () => { void encounter?.confirm(); },
      onMoneyTreeDraft: (value) => encounter?.setMoneyTreeDraft(value, false),
      onMoneyTreeSubmit: (value) => { void encounter?.submitMoneyTree(value); },
      onRetry: () => { void encounter?.retryNow(); },
      onContinue: () => { encounter?.acknowledge(); renderWalk(); },
      onPhone: () => { close(); if (typeof returnHome === 'function') returnHome(); },
    });
    return encView;
  }
  // While the citizen is walking to the confirmed square, a newly arrived encounter is held back and
  // shown on arrival (or after a safety timeout). The server has already settled the step; only the
  // panel's appearance waits. A restored encounter (reload, reopen) is shown at once.
  let heldEncounterView = null;
  function onEncounterChange(v) {
    if (state.arriving && v.active && v.phase === 'open') { heldEncounterView = v; renderWalk(); return; }
    heldEncounterView = null;
    ensureEncounterView()?.render(v);
    root?.classList.toggle('has-encounter', v.active);
    renderWalk();
  }
  function beginArrival() {
    state.arriving = true;
    clearTimeout(state.arrivalTimer);
    state.arrivalTimer = setTimeout(endArrival, 4000);       // never hold an encounter longer than this
  }
  function endArrival() {
    clearTimeout(state.arrivalTimer); state.arrivalTimer = null;
    if (!state.arriving) return;
    state.arriving = false;
    const held = heldEncounterView; heldEncounterView = null;
    if (held) onEncounterChange(encounter ? encounter.view?.() || held : held);
    renderWalk();
  }
  function stopEncounter() {
    heldEncounterView = null; state.arriving = false; clearTimeout(state.arrivalTimer);
    encounter?.stop();
    encView?.render({ phase: 'hidden', active: false, encounter: null });
    root?.classList.remove('has-encounter');
  }
  function currentSquare() { return state.walkMode === 'preview' ? state.previewSquare : (state.liveSquare || 1); }
  function authClient() {
    /* global getAuthClient */
    try { return typeof getAuthClient === 'function' ? getAuthClient() : (window.TYRANNY_SUPABASE || null); } catch { return null; }
  }
  const newId = () => (window.crypto?.randomUUID ? window.crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = window.crypto.getRandomValues(new Uint8Array(1))[0] & 15;
      return (c === 'x' ? r : (r & 3) | 8).toString(16);
    }));

  function formatCountdown(ms) {
    const t = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
    return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function syncWalkMarker() {
    if (!svg) return;
    const active = currentSquare();
    svg.querySelectorAll('.walk-zone').forEach((zone) => {
      zone.classList.toggle('active', Number(zone.getAttribute('data-square')) === active);
    });
  }
  function renderWalk() {
    // Never show a position that isn't this citizen's: hide the avatar until their state has loaded.
    const showAvatar = state.walkMode === 'preview' || !!walk?.view().state;
    if (avatarG) avatarG.style.visibility = showAvatar ? '' : 'hidden';
    city3d?.setPlayerVisible(showAvatar);
    if (!root) return;
    syncWalkMarker();
    const btn = q('stepbtn'), label = q('steplabel'), sub = q('stepsub');
    if (state.walkMode === 'preview') {
      q('laps').textContent = 'Preview';
      q('steps').textContent = 'Preview';
      label.textContent = 'Go for a Walk'; sub.textContent = 'Preview · not saved';
      btn.disabled = state.moving;
      return;
    }
    const v = walk ? walk.view() : { mode: 'loading' };
    const st = v.state;
    q('laps').textContent = st ? `${st.laps_today} / ${st.max_laps} laps` : '— / 2 laps';
    q('steps').textContent = st ? `${st.steps_remaining} / ${st.max_steps}` : '— / 80';
    let text = 'Go for a Walk', small = '', disabled = true;
    if (state.walkMode === 'unavailable' || v.mode === 'unavailable') {
      text = 'Walking unavailable'; small = 'Tap to try again'; disabled = false;
    } else if (v.mode === 'loading' || !st) {
      text = 'Loading your walk…';
    } else if (v.pending || state.moving || state.arriving) {
      text = 'Walking…';
    } else if (v.unresolved) {
      text = 'Retry step'; small = 'Connection problem'; disabled = false;
    } else if (st.reason === 'daily_limit') {
      text = 'Daily walk complete'; small = `Resets in ${formatCountdown(v.countdownMs || 0)}`;
    } else if (st.reason === 'blocked') {
      text = 'Encounter pending'; small = 'Tap to view it'; disabled = false;
    } else if (st.reason === 'disabled') {
      text = 'Walking paused'; small = 'Check back soon';
    } else {
      small = `${st.steps_remaining} step${st.steps_remaining === 1 ? '' : 's'} left today`; disabled = false;
    }
    label.textContent = text; sub.textContent = small; btn.disabled = disabled;
    if (st && !disabled && state.open && !state.interactiveMarked) { state.interactiveMarked = true; try { performance.mark('tyr:interactive'); } catch { /* timing unavailable */ } }
    // Keep the 1-second countdown ticking only while it is shown.
    const needTick = st?.reason === 'daily_limit' && state.open;
    if (needTick && !state.walkTicker) state.walkTicker = setInterval(renderWalk, 1000);
    if (!needTick && state.walkTicker) { clearInterval(state.walkTicker); state.walkTicker = null; }
  }

  function onWalkChange(v) {
    if (v.mode === 'unavailable') state.walkMode = 'unavailable';
    else if (v.mode === 'live' || v.mode === 'loading') state.walkMode = 'live';
    if (v.state && !state.moving && state.liveSquare !== v.state.current_square) {
      state.liveSquare = v.state.current_square;
      placeAvatar(state.liveSquare, false);
    }
    if (v.notice && v.notice !== lastNotice) toast(v.notice.text);
    lastNotice = v.notice;
    if (v.state && encounter) void encounter.syncBlock(v.state.block);
    renderWalk();
  }

  function onWalkMove(from, to, result) {
    // An accepted step that triggered an encounter shows it straight away (the panel fades in
    // after the step animation); no extra request is needed.
    state.liveSquare = to;
    if (to === GEO.nextSquare(from)) {
      beginArrival();
      if (result?.encounter) encounter?.present(result.encounter);   // held until arrival
      animateStep(from, to, () => { endArrival(); renderWalk(); });
    } else {
      placeAvatar(to, false);
      if (result?.encounter) encounter?.present(result.encounter);
    }
    renderWalk();
  }

  async function startWalk() {
    const client = authClient();
    let uid = null;
    try { uid = client ? (await client.auth.getSession())?.data?.session?.user?.id || null : null; } catch { uid = null; }
    if (!state.open) return;
    if (!client || !uid) {
      // Signed out: isolated local preview.
      if (city3d && state.walkMode !== 'preview') city3d.resetInputs();
      buildingController?.stop(); buildingController = null;
      presence?.stop();
      walk?.stop(); walk = null;
      stopEncounter(); encounter = null;
      state.walkMode = 'preview';
      placeAvatar(state.previewSquare, false);
      renderWalk();
      return;
    }
    if (!window.TyrannyIMapWalk) { state.walkMode = 'unavailable'; renderWalk(); return; }
    if (window.TyrannyIMapPresence) {
      if (!presence || presenceClient !== client || presenceUser !== uid) {
        buildingController?.stop(); buildingController = null;
        presence?.stop();
        presenceClient = client; presenceUser = uid;
        presence = window.TyrannyIMapPresence.createPresenceController({
          client, document, window, getVisibleSectors: visiblePresenceSectors, onChange: renderPresence,
        });
      }
      if (!buildingController && window.TyrannyIMapBuildings) {
        buildingController = window.TyrannyIMapBuildings.createBuildingController({
          client, presence, onChange: renderBuildingState,
        });
      }
    }
    state.walkMode = 'live';
    if (!walk || walk.user !== uid) {
      walk?.stop();
      state.liveSquare = null;
      city3d?.resetInputs();                // never show the previous account's square or crowd
      walk = window.TyrannyIMapWalk.createWalkController({
        rpc: (name, args) => client.rpc(name, args),
        subscribe: (onSignal) => {
          const ch = client.channel(`imap-walk:${uid}`, { config: { private: true } });
          ch.on('broadcast', { event: 'walk_changed' }, () => onSignal())
            .subscribe((status) => { if (status === 'SUBSCRIBED') onSignal(); });
          return () => { void client.removeChannel(ch); };
        },
        storage: window.sessionStorage,
        uuid: newId,
        onChange: onWalkChange,
        onMove: onWalkMove,
      });
    }
    if (window.TyrannyIMapEncounter && (!encounter || encounter.user !== uid)) {
      stopEncounter();
      encounter = window.TyrannyIMapEncounter.createEncounterController({
        rpc: (name, args) => client.rpc(name, args),
        storage: window.sessionStorage,
        uuid: newId,
        onChange: onEncounterChange,
        // The resolve response already carries the new walking state; refresh to apply it.
        onResolved: () => { void walk?.refresh(); },
      });
    }
    renderWalk();
    await Promise.all([walk.start(uid), encounter?.start(uid), presence?.start(uid)]);
  }

  /* ---- Tutorial + Tips & Tricks (pre-beta Phase 1) ---- */
  let tutorial = null, tips = null, tutorialAutoToken = 0;
  function tutorialTarget(name) {
    if (!root) return null;
    const landmark = (key) => (mode3d && city3d ? root.querySelector(`.tcr-lbl.landmark[data-key="${key}"]`) : labels[key]?.g) || null;
    switch (name) {
      case 'city': return viewport;
      case 'you': return (mode3d && city3d ? root.querySelector('.tcr-lbl.you') : avatarG) || null;
      case 'phone': return root.querySelector('[data-imap-action="phone"]');
      case 'walk': return q('stepbtn');
      case 'people': return root.querySelector('[data-imap-action="people"]');
      case 'peer': {
        if (!(mode3d && city3d)) return peerAvatarLayer?.firstElementChild || null;
        const r = city3d.peerRect?.(); if (!r) return null;
        const host = root.querySelector('.tcr-root') || root, hr = host.getBoundingClientRect();
        return { isConnected: true, getBoundingClientRect: () => ({ left: hr.left + r.left, top: hr.top + r.top, width: r.width, height: r.height, right: hr.left + r.left + r.width, bottom: hr.top + r.top + r.height }) };
      }
      case 'store': return landmark('store');
      case 'tower': return landmark('townhall');
      case 'race': return root.querySelector('.imap-live-card');
      default: return null;
    }
  }
  function tutorialCamera(kind) {
    if (kind === 'home') { if (mode3d && city3d) city3d.home(); else fitNeighborhood(); }
    else if (kind === 'player') {
      if (mode3d && city3d) city3d.recenter();
      else { const s = GEO.squares[currentSquare() - 1]; if (s) centerOn(s.x, s.y, Math.max(state.scale, 0.8)); }
    }
  }
  function tutorialContext() {
    try { return typeof getIMapTutorialContext === 'function' ? getIMapTutorialContext() : null; } catch { return null; }
  }
  function ensureTutorialParts() {
    const client = () => (typeof getAuthClient === 'function' ? getAuthClient() : null);
    const rpc = async (name, args) => {
      const c = client(); if (!c?.rpc) throw new Error('offline');
      const { data, error } = await c.rpc(name, args || {});
      if (error) throw error;
      return data;
    };
    if (!tutorial && window.TyrannyIMapTutorial) {
      tutorial = window.TyrannyIMapTutorial.createController({
        host: root, target: tutorialTarget, camera: tutorialCamera, rpc, ready: () => state.open,
        onOpen: () => closeSheet(),
      });
    }
    if (!tips && window.TyrannyIMapTips) {
      tips = window.TyrannyIMapTips.create({ host: root, before: root.querySelector('.imap-hud-bottom'), rpc, paused: () => !!tutorial?.active() });
    }
  }
  // Auto-start once the city is on screen (never during an app launch screen).
  function scheduleTutorial() {
    const token = ++tutorialAutoToken;
    void whenReady().then((ok) => {
      if (!ok || token !== tutorialAutoToken || !state.open || tutorial?.active()) return;
      const ctx = tutorialContext();
      if (ctx) void tutorial?.auto(ctx);
    });
  }
  function startTutorial({ replay = true } = {}) {
    ensureTutorialParts();
    const ctx = tutorialContext();
    if (!tutorial || !ctx || !state.open) return false;
    return tutorial.start(ctx, { replay });
  }

  /* ---- Public API ---- */
  // Live events (imap-live-events.js): compact card in the HUD, board on tap. Created on open and
  // destroyed on close, so its Realtime channel exists only while iMap is open.
  let liveEvents = null;
  function liveEventsSubscribe(topic, handlers) {
    const client = typeof getAuthClient === 'function' ? getAuthClient() : null;
    if (!client?.channel) { handlers.status?.('CHANNEL_ERROR'); return () => {}; }
    let channel = client.channel(topic, { config: { private: true } });
    for (const [name, fn] of Object.entries(handlers)) if (name !== 'status') channel = channel.on('broadcast', { event: name }, () => fn());
    channel.subscribe((status) => handlers.status?.(status));
    return () => { void client.removeChannel(channel); };
  }
  function openEventProfile(citizenId) {
    close();
    openApp('social', 'normal', { source: 'imap' });       // shows the shared "Return to iMap" button
    window.__imapEventProfileReturn = { citizenId: String(citizenId), back: () => { openApp('imap'); reopenEventBoard(); } };
    void loadSocialProfileView(citizenId);                   // fetches the profile (openSocialProfileView only shows a loading state)
  }
  function reopenEventBoard() {
    let tries = 0;
    const attempt = () => { if (liveEvents?.openBoard()) return; if (++tries < 40) setTimeout(attempt, 150); };
    attempt();
  }
  function startLiveEvents() {
    if (liveEvents || !window.TyrannyLiveEvents?.create) return;
    const host = root.querySelector('.imap-hud-top');
    if (!host) return;
    liveEvents = window.TyrannyLiveEvents.create({
      host,
      rpc: (name, args) => getAuthClient().rpc(name, args),
      subscribe: liveEventsSubscribe,
      onProfile: openEventProfile,
    });
  }
  // Resolves once the opened map has drawn a new frame (3D) or immediately (2D), so a loading screen
  // can stay up exactly until the city is visible. Resolves false if iMap is closed meanwhile.
  let readyBaseline = 0;
  function whenReady(timeoutMs = 20000) {
    return new Promise((resolve) => {
      const started = Date.now();
      const check = () => {
        if (!state.open) { resolve(false); return; }
        if (!mode3d || !city3d) { resolve(true); return; }
        const rendered = city3d.stats()?.rendered || 0;
        if (rendered > readyBaseline || Date.now() - started > timeoutMs) { if (rendered > readyBaseline) try { performance.mark('tyr:first-frame'); } catch { /* timing unavailable */ } resolve(true); return; }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });
  }
  function open() {
    if (state.open && root?.classList.contains('open')) return;   // already open: no second initialization
    try { performance.mark('tyr:imap-open'); } catch { /* timing unavailable */ }
    build();
    try { performance.mark('tyr:imap-built'); } catch { /* timing unavailable */ }
    root.classList.add('open');
    state.open = true;
    const fh = document.getElementById('floatingHome');
    if (fh) fh.style.display = 'none';
    try { window.TyrannyIMapReturn?.clear(); } catch { /* navigation helper not loaded */ }
    document.getElementById('home-screen')?.classList.add('hidden');
    if (mode3d && city3d) {
      readyBaseline = city3d.stats()?.rendered || 0;
      city3d.setSafeArea(safeArea3d());
      city3d.setPlayerSquare(currentSquare(), { animate: false });
      if (!city3d.open()) fallbackTo2D(city3d.state());  // fallback() normally fires first
      else city3d.restoreView?.();
    }
    if (!mode3d) {
      if (!state.positioned) { requestAnimationFrame(() => { fitNeighborhood(); state.positioned = true; syncAmbientNpcs(); }); }
      else { computeMinScale(); apply(); }
    }
    refreshHud();
    startLiveEvents();
    ensureTutorialParts();
    void tips?.load().then(() => { if (state.open && mode3d && city3d) city3d.setSafeArea(safeArea3d()); });
    scheduleTutorial();
    window.TyrannyWorldClock?.start();
    observePlayerHud();
    clearInterval(state.clockTimer);
    // One game minute = 10 real seconds.
    state.clockTimer = setInterval(() => { if (!document.hidden) refreshHud(); }, 10000);
    renderWalk();
    syncAmbientNpcs();
    syncVisiblePresenceSectors();
    void startWalk();
    try { void Promise.resolve(window.TyrannyBillboards?.start(root)).catch(() => {}); } catch { /* billboards are optional; placeholders stay */ }
    try { void board3d?.start(); } catch { /* placeholders stay */ }
  }
  function close() {
    if (!root) return;
    closeSheet();
    root.classList.remove('open');
    liveEvents?.destroy(); liveEvents = null;
    tutorialAutoToken++; tutorial?.stop();
    state.open = false;
    renderedPresenceKey = null; peerAvatarLayer?.replaceChildren();
    hudObserver?.disconnect();
    window.TyrannyWorldClock?.stop();
    document.querySelector('.imap-external-prompt')?.remove();
    syncAmbientNpcs();
    clearInterval(state.clockTimer);
    if (state.walkTicker) { clearInterval(state.walkTicker); state.walkTicker = null; }
    // Progress lives on the server; stop listening while iMap is closed.
    walk?.stop();
    buildingController?.stop();
    presence?.stop();
    stopEncounter();
    try { window.TyrannyBillboards?.stop(); } catch { /* not loaded */ }
    try { board3d?.stop(); } catch { /* ignore */ }
    if (pendingWalk3d) { clearTimeout(pendingWalk3d.timer); pendingWalk3d = null; }
    state.moving = false; state.arriving = false; clearTimeout(state.arrivalTimer); heldEncounterView = null;
    city3d?.close();                          // stops rendering and decorative animation; keeps the session cache
  }
  // Sign-out / memory pressure: free the 3D renderer's GPU and CPU resources (rebuilt on next open).
  function release3D(reason) {
    if (!city3d) return null;
    if (state.open) close();
    city3d.resetInputs();
    return city3d.release(reason || 'release');
  }
  // Resync when the tab returns or the connection comes back.
  document.addEventListener('visibilitychange', () => {
    syncAmbientNpcs();
    if (state.open && !document.hidden) { refreshHud(); if (walk) void walk.retryNow(); }
  });
  window.addEventListener('online', () => { if (state.open && walk) void walk.retryNow(); });

  return (window.TyrannyIMap = {
    open, close, whenReady, startTutorial, tutorialView: () => tutorial?.view() || null, tipsView: () => tips?.view() || null,
    openEventBoard: () => !!liveEvents?.openBoard(), isOpen: () => state.open, refresh: refreshHud, geometry: GEO, clock: CLOCK,
    openBuilding: (key) => { if (!GEO.LOCATIONS[key]) return false; open(); openLocation(key); return true; },
    walkView: () => ({ walkMode: state.walkMode, square: currentSquare(), ...(walk ? walk.view() : {}) }),
    encounterView: () => (encounter ? encounter.view() : null),
    // Building labels are dynamic and independent of the artwork.
    setLabel: (key, text) => { if (state.built) setLabelText(key, text); city3d?.setLandmarkName(key, text); },
    // 3D renderer status: { mode: '3d' | '2d', status, reason, stats } (diagnostics only).
    cameraView: () => city3d?.focusState?.() || null,
    renderer: () => ({ mode: state.renderer, status: city3d ? city3d.state() : null, reason: state.rendererReason, stats: city3d ? city3d.stats() : null }),
    release: (reason) => release3D(reason),
    // Debugging: which artwork loaded and which slots are still on vector fallback.
    assets: {
      status: () => ({ ...assetStatus }),
      slots: () => SLOTS.map((s) => ({ id: s.id, kind: s.kind, arch: s.arch, x: s.x, y: s.y, width: s.w, height: s.h, z: s.z })),
      validate: (m) => ASSETS.validate(m ?? window.TyrannyIMapAssets),
    },
    // For a future server-synchronised clock: pass (serverNowMs - Date.now()).
    setServerTimeOffset: (ms) => { state.serverOffsetMs = Number(ms) || 0; if (root) refreshClock(); },
  });
})();
