// Procedural texture library. Every surface is generated at load time on canvas: no third-party
// artwork, no licensing questions, ~1.5 MB of GPU textures in total. Each facade style produces a
// matching set: colour (sRGB), normal (from a height field), roughness and a night emissive map,
// all tiling seamlessly so one texture set can dress any number of buildings.
import * as THREE from 'three';
import { mulberry32 } from './rng.js';

const MAX_ANISO = { v: 4 };
// Applied to textures created from now on and to any already generated (e.g. pre-generated while idle,
// before the renderer knew the GPU's limit), so pre-generation never changes how the city looks.
export function setAnisotropy(n) {
  MAX_ANISO.v = n;
  forEachTexture([LIB, PARTIAL], (t) => { if (t.anisotropy !== n) { t.anisotropy = n; t.needsUpdate = true; } });
}
function forEachTexture(roots, fn) {
  const seen = new Set();
  const walk = (o) => { if (!o || typeof o !== 'object' || seen.has(o)) return; seen.add(o); if (o.isTexture) { fn(o); return; } for (const v of Object.values(o)) walk(v); };
  for (const r of roots) walk(r);
}

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function ctx2d(c) { return c.getContext('2d', { willReadFrequently: true }); }

function tex(c, srgb, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = MAX_ANISO.v;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

const hex = (c) => new THREE.Color(c);
function shade(color, k) { const c = hex(color).multiplyScalar(k); return `#${c.getHexString()}`; }
function mix(a, b, t) { return `#${hex(a).lerp(hex(b), t).getHexString()}`; }

// Fine per-pixel noise on the colour canvas (grain, weathering).
function grain(g, w, h, amount, r, scale = 1) {
  const img = g.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * amount * scale;
    d[i] = Math.max(0, Math.min(255, d[i] + n)); d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n)); d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  g.putImageData(img, 0, 0);
}
// Soft blotches (weathering, staining) drawn as radial gradients.
function blotches(g, w, h, n, color, alpha, r, rMin, rMax) {
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, rad = rMin + r() * (rMax - rMin);
    for (const [ox, oy] of [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      gr.addColorStop(0, color.replace('A', String(alpha * (0.4 + r() * 0.6)))); gr.addColorStop(1, color.replace('A', '0'));
      g.fillStyle = gr; g.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    }
  }
}

// Height field (0..1 grey canvas) → tangent-space normal map.
function normalFromHeight(hc, strength) {
  const w = hc.width, h = hc.height;
  const src = ctx2d(hc).getImageData(0, 0, w, h).data;
  const out = canvas(w, h), og = ctx2d(out), img = og.createImageData(w, h), d = img.data;
  const H = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * strength, dy = (H(x, y + 1) - H(x, y - 1)) * strength;
    let nx = -dx, ny = dy, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = (y * w + x) * 4; d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  og.putImageData(img, 0, 0);
  return out;
}

/* ---------------------------------------------------------------------------------------------
 * Facade styles. One tile = cols bays × rows floors. Real-world size: cols*bay × rows*floor (m).
 * ------------------------------------------------------------------------------------------- */
export const FACADES = {
  brickRed:    { kind: 'punched', bay: 3.0, floor: 3.2, cols: 8, rows: 8, wall: '#8a4a36', wallAlt: '#7a3f2e', mortar: '#a88e7c', brick: true, frame: '#e8e1d4', win: 0.46, winH: 0.58, lintel: '#c9bfae', sill: true, ac: 0.07, lit: 0.34, seed: 11 },
  brickBrown:  { kind: 'punched', bay: 3.0, floor: 3.2, cols: 8, rows: 8, wall: '#6e4a3a', wallAlt: '#5f3e31', mortar: '#9a8778', brick: true, frame: '#2b2a28', win: 0.44, winH: 0.6, lintel: '#b6ab98', sill: true, ac: 0.05, lit: 0.3, seed: 12 },
  brickTan:    { kind: 'punched', bay: 3.0, floor: 3.2, cols: 8, rows: 8, wall: '#b08b66', wallAlt: '#a07c58', mortar: '#cdbba3', brick: true, frame: '#3a3633', win: 0.5, winH: 0.6, lintel: '#e0d6c2', sill: true, ac: 0.06, lit: 0.36, seed: 13 },
  limestone:   { kind: 'punched', bay: 3.2, floor: 3.6, cols: 8, rows: 8, wall: '#cfc4ae', wallAlt: '#c2b69e', frame: '#4a4842', win: 0.5, winH: 0.62, lintel: '#ddd3bf', sill: true, piers: true, lit: 0.38, seed: 14 },
  greystone:   { kind: 'punched', bay: 3.2, floor: 3.6, cols: 8, rows: 8, wall: '#9b9a95', wallAlt: '#8d8c87', frame: '#2c2d2f', win: 0.56, winH: 0.62, lintel: '#b0afaa', sill: true, lit: 0.4, seed: 15 },
  concrete:    { kind: 'ribbon',  bay: 3.0, floor: 3.5, cols: 8, rows: 8, wall: '#b9b6ae', wallAlt: '#aaa79f', frame: '#3b3e42', lit: 0.42, seed: 16 },
  glassBlue:   { kind: 'curtain', bay: 1.6, floor: 3.8, cols: 12, rows: 8, glass: '#3e5b74', glassAlt: '#5a7a93', mullion: '#c7ccd1', spandrel: '#2c3e50', lit: 0.5, seed: 17 },
  glassGreen:  { kind: 'curtain', bay: 1.6, floor: 3.8, cols: 12, rows: 8, glass: '#3f6062', glassAlt: '#5c7f7f', mullion: '#9aa3a3', spandrel: '#2a3a3a', lit: 0.46, seed: 18 },
  glassDark:   { kind: 'curtain', bay: 1.6, floor: 3.8, cols: 12, rows: 8, glass: '#2a3138', glassAlt: '#46515c', mullion: '#20252a', spandrel: '#1a1e22', lit: 0.44, seed: 19 },
  presGlass:   { kind: 'curtain', bay: 1.8, floor: 4.0, cols: 12, rows: 8, glass: '#14171c', glassAlt: '#2b323c', mullion: '#c9a25c', spandrel: '#0d0f12', lit: 0.22, litCols: ['#ffd9a0', '#ffe6bd'], seed: 21 },
  techGlass:   { kind: 'curtain', bay: 2.0, floor: 4.0, cols: 10, rows: 8, glass: '#3b6c99', glassAlt: '#7aa6cc', mullion: '#eef1f4', spandrel: '#dfe4e8', lit: 0.6, litCols: ['#e8f2ff', '#fff6e6'], seed: 22 },
  moneyGlass:  { kind: 'curtain', bay: 2.0, floor: 4.0, cols: 10, rows: 8, glass: '#2c6447', glassAlt: '#4f8f68', mullion: '#d7c38a', spandrel: '#e7dec6', lit: 0.5, litCols: ['#fff1cf', '#e9ffe8'], seed: 23 },
  newsGlass:   { kind: 'curtain', bay: 2.0, floor: 3.9, cols: 10, rows: 8, glass: '#2f4f74', glassAlt: '#5f84ad', mullion: '#e9edf1', spandrel: '#203a5a', lit: 0.62, litCols: ['#eaf3ff', '#fff5e0'], seed: 24 },
  clubPanel:   { kind: 'curtain', bay: 2.4, floor: 4.4, cols: 8, rows: 6, glass: '#17141c', glassAlt: '#2a2433', mullion: '#2c2733', spandrel: '#0e0c12', lit: 0.35, litCols: ['#c58cff', '#ff9ad6'], seed: 25 },
  casino:      { kind: 'punched', bay: 3.0, floor: 3.8, cols: 8, rows: 8, wall: '#e8dcc4', wallAlt: '#ddcfb4', frame: '#6b1a1f', win: 0.6, winH: 0.66, lintel: '#c9a25c', sill: true, lit: 0.7, seed: 26 },
  tower:       { kind: 'deco',    bay: 2.4, floor: 3.8, cols: 10, rows: 8, wall: '#d8ccb2', wallAlt: '#cdbfa3', frame: '#2a2b2e', lit: 0.3, seed: 20 },
};

const PX_PER_M = 22; // texel density for facades (≈ 2 cm/texel at the closest zoom)

function makeFacade(key) {
  const s = FACADES[key];
  const r = mulberry32(s.seed * 7919);
  const bw = Math.round(s.bay * PX_PER_M), fh = Math.round(s.floor * PX_PER_M);
  const W = bw * s.cols, H = fh * s.rows;
  const C = canvas(W, H), Hm = canvas(W, H), R = canvas(W, H), E = canvas(W, H);
  const c = ctx2d(C), h = ctx2d(Hm), ro = ctx2d(R), e = ctx2d(E);
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);

  const litColors = ['#f2b76e', '#f6c98a', '#e9a95f', '#ffd9a0', '#cdd9f0', '#b8c8e6'];
  const litFloor = Array.from({ length: s.rows }, () => r());

  if (s.kind === 'curtain') {
    // Glass curtain wall: vertical mullions every bay, spandrel band per floor.
    const sp = Math.round(fh * 0.24);
    for (let fy = 0; fy < s.rows; fy++) for (let bx = 0; bx < s.cols; bx++) {
      const x = bx * bw, y = fy * fh;
      const t = r();
      const gr = c.createLinearGradient(x, y, x, y + fh);
      gr.addColorStop(0, mix(s.glassAlt, '#dfe9f2', 0.18 * t)); gr.addColorStop(1, mix(s.glass, s.glassAlt, t * 0.4));
      c.fillStyle = gr; c.fillRect(x, y, bw, fh - sp);
      c.fillStyle = shade(s.spandrel, 0.9 + r() * 0.2); c.fillRect(x, y + fh - sp, bw, sp);
      // interior hints: blinds / ceilings
      if (r() < 0.45) { c.fillStyle = 'rgba(230,232,235,0.18)'; c.fillRect(x + 2, y + 2, bw - 4, Math.round((fh - sp) * (0.2 + r() * 0.5))); }
      h.fillStyle = '#555'; h.fillRect(x, y, bw, fh - sp); h.fillStyle = '#7a7a7a'; h.fillRect(x, y + fh - sp, bw, sp);
      ro.fillStyle = '#1a1a1a'; ro.fillRect(x, y, bw, fh - sp); ro.fillStyle = '#5a5a5a'; ro.fillRect(x, y + fh - sp, bw, sp);
      const floorOn = litFloor[fy] < s.lit;
      if (floorOn && r() < 0.88) {
        const col = s.litCols ? s.litCols[Math.floor(r() * s.litCols.length)] : r() < 0.75 ? '#fff4dc' : '#dce8ff';
        const eg = e.createLinearGradient(x, y, x, y + fh - sp);
        eg.addColorStop(0, col); eg.addColorStop(1, shade(col, 0.55));
        e.fillStyle = eg; e.fillRect(x + 1, y + 1, bw - 2, fh - sp - 2);
      }
    }
    // mullions
    c.fillStyle = s.mullion; h.fillStyle = '#c8c8c8'; ro.fillStyle = '#6a6a6a';
    for (let bx = 0; bx <= s.cols; bx++) { const x = bx * bw - 1; c.fillRect(x, 0, 3, H); h.fillRect(x, 0, 3, H); ro.fillRect(x, 0, 3, H); e.fillStyle = '#000'; e.fillRect(x, 0, 3, H); }
    for (let fy = 0; fy <= s.rows; fy++) { const y = fy * fh - 1; c.fillRect(0, y, W, 3); h.fillRect(0, y, W, 3); ro.fillRect(0, y, W, 3); e.fillRect(0, y, W, 3); }
    grain(c, W, H, 10, r);
  } else {
    // Masonry / concrete wall.
    c.fillStyle = s.wall; c.fillRect(0, 0, W, H);
    h.fillStyle = '#cfcfcf'; h.fillRect(0, 0, W, H);
    ro.fillStyle = '#e0e0e0'; ro.fillRect(0, 0, W, H);
    if (s.brick) {
      const bh = Math.max(2, Math.round(0.075 * PX_PER_M * 1.6)), blen = Math.round(0.24 * PX_PER_M * 2);
      for (let y = 0, row = 0; y < H; y += bh, row++) {
        const off = row % 2 ? blen / 2 : 0;
        for (let x = -blen; x < W + blen; x += blen) {
          c.fillStyle = mix(s.wall, s.wallAlt, r()); c.fillRect(x + off, y, blen - 1, bh - 1);
        }
        c.fillStyle = s.mortar; c.globalAlpha = 0.35; c.fillRect(0, y + bh - 1, W, 1); c.globalAlpha = 1;
      }
    } else {
      // stone coursing
      const course = Math.round(0.6 * PX_PER_M);
      for (let y = 0; y < H; y += course) { c.fillStyle = mix(s.wall, s.wallAlt, r() * 0.8); c.fillRect(0, y, W, course - 1); c.fillStyle = shade(s.wall, 0.86); c.globalAlpha = 0.35; c.fillRect(0, y + course - 1, W, 1); c.globalAlpha = 1; h.fillStyle = '#b8b8b8'; h.fillRect(0, y + course - 1, W, 1); }
    }
    blotches(c, W, H, 18, 'rgba(40,30,20,A)', 0.09, r, 20, 90);

    if (s.kind === 'ribbon') {
      // continuous horizontal window bands
      for (let fy = 0; fy < s.rows; fy++) {
        const y = fy * fh, wy = y + Math.round(fh * 0.3), wh = Math.round(fh * 0.5);
        const gr = c.createLinearGradient(0, wy, 0, wy + wh); gr.addColorStop(0, '#5d6c78'); gr.addColorStop(1, '#2f3a44');
        c.fillStyle = gr; c.fillRect(0, wy, W, wh);
        h.fillStyle = '#4a4a4a'; h.fillRect(0, wy, W, wh); ro.fillStyle = '#202020'; ro.fillRect(0, wy, W, wh);
        c.fillStyle = s.frame; for (let x = 0; x < W; x += Math.round(bw / 2)) c.fillRect(x, wy, 2, wh);
        c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(0, wy - 2, W, 2);
        for (let bx = 0; bx < s.cols * 2; bx++) {
          if (litFloor[fy] < s.lit && r() < 0.8) { e.fillStyle = r() < 0.7 ? '#ffeccc' : '#dfe9ff'; e.fillRect(bx * bw / 2 + 2, wy + 2, bw / 2 - 3, wh - 4); }
        }
        if (r() < 0.5) { c.fillStyle = 'rgba(235,235,230,0.25)'; c.fillRect(0, wy, W * r(), Math.round(wh * 0.4)); }
      }
    } else {
      // punched windows (+ piers for deco/limestone)
      const ww = Math.round(bw * (s.win || 0.5)), wh = Math.round(fh * (s.winH || 0.6));
      for (let fy = 0; fy < s.rows; fy++) for (let bx = 0; bx < s.cols; bx++) {
        const x = bx * bw + Math.round((bw - ww) / 2), y = fy * fh + Math.round(fh * 0.22);
        if (s.kind === 'deco') {
          // vertical piers: windows nearly fill the bay; spandrels dark metal
          const dw = Math.round(bw * 0.62), dx = bx * bw + Math.round((bw - dw) / 2);
          c.fillStyle = '#3a3d42'; c.fillRect(dx, fy * fh, dw, fh);
          const gr = c.createLinearGradient(dx, y, dx, y + wh); gr.addColorStop(0, '#6f8191'); gr.addColorStop(1, '#2e3a46');
          c.fillStyle = gr; c.fillRect(dx + 1, fy * fh + Math.round(fh * 0.12), dw - 2, Math.round(fh * 0.7));
          c.fillStyle = '#b39b6a'; c.fillRect(dx, fy * fh + Math.round(fh * 0.86), dw, 2); // bronze spandrel line
          h.fillStyle = '#3c3c3c'; h.fillRect(dx, fy * fh, dw, fh);
          ro.fillStyle = '#262626'; ro.fillRect(dx, fy * fh, dw, fh);
          if (litFloor[fy] < s.lit + 0.1 && r() < 0.55) { e.fillStyle = r() < 0.8 ? '#e9b877' : '#f5d9a8'; e.fillRect(dx + 2, fy * fh + Math.round(fh * 0.14), dw - 4, Math.round(fh * 0.66)); }
          continue;
        }
        // recess shadow + frame
        c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(x - 1, y - 1, ww + 2, wh + 2);
        c.fillStyle = s.frame; c.fillRect(x, y, ww, wh);
        const gx = x + 2, gy = y + 2, gw = ww - 4, gh = wh - 4;
        const gr = c.createLinearGradient(gx, gy, gx, gy + gh);
        const sky = r();
        gr.addColorStop(0, mix('#7d8f9e', '#a9b8c3', sky)); gr.addColorStop(1, mix('#28313a', '#3c4954', sky));
        c.fillStyle = gr; c.fillRect(gx, gy, gw, gh);
        c.fillStyle = s.frame; c.fillRect(gx, gy + Math.round(gh * 0.48), gw, 2); c.fillRect(gx + Math.round(gw / 2) - 1, gy, 2, gh); // muntins
        // curtains / blinds variation
        const cv = r();
        if (cv < 0.35) { c.fillStyle = `rgba(${200 + r() * 40},${190 + r() * 40},${170 + r() * 40},0.55)`; c.fillRect(gx, gy, gw, Math.round(gh * (0.25 + r() * 0.5))); }
        else if (cv < 0.5) { c.fillStyle = 'rgba(240,236,226,0.4)'; c.fillRect(gx, gy, Math.round(gw * 0.3), gh); c.fillRect(gx + gw - Math.round(gw * 0.3), gy, Math.round(gw * 0.3), gh); }
        if (s.lintel) { c.fillStyle = s.lintel; c.fillRect(x - 3, y - 4, ww + 6, 4); h.fillStyle = '#e6e6e6'; h.fillRect(x - 3, y - 4, ww + 6, 4); }
        if (s.sill) { c.fillStyle = s.lintel || '#ccc'; c.fillRect(x - 2, y + wh, ww + 4, 3); h.fillStyle = '#f2f2f2'; h.fillRect(x - 2, y + wh, ww + 4, 3); c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x - 2, y + wh + 3, ww + 4, 2); }
        // window air-conditioner units (residential)
        if (s.ac && r() < s.ac) { c.fillStyle = '#d9d6cf'; c.fillRect(gx + 2, gy + gh - 9, gw * 0.45, 8); h.fillStyle = '#ffffff'; h.fillRect(gx + 2, gy + gh - 9, gw * 0.45, 8); }
        h.fillStyle = '#3a3a3a'; h.fillRect(gx, gy, gw, gh);
        ro.fillStyle = '#202020'; ro.fillRect(gx, gy, gw, gh);
        if (litFloor[fy] < s.lit + 0.15 && r() < 0.62) {
          const col = litColors[Math.floor(r() * litColors.length)];
          const eg = e.createLinearGradient(gx, gy, gx, gy + gh); eg.addColorStop(0, col); eg.addColorStop(1, shade(col, 0.6));
          e.fillStyle = eg; e.fillRect(gx, gy, gw, gh);
          if (cv < 0.35) { e.fillStyle = shade(col, 0.45); e.fillRect(gx, gy, gw, Math.round(gh * 0.4)); }
        }
      }
      if (s.piers) {
        // pilasters every other bay
        for (let bx = 0; bx <= s.cols; bx += 2) { c.fillStyle = 'rgba(255,255,255,0.07)'; c.fillRect(bx * bw - 3, 0, 6, H); h.fillStyle = '#e2e2e2'; h.fillRect(bx * bw - 3, 0, 6, H); }
      }
    }
    // belt course every 4 floors on masonry
    if (s.kind === 'punched') for (let fy = 0; fy < s.rows; fy += 4) { c.fillStyle = s.lintel || shade(s.wall, 1.1); c.fillRect(0, fy * fh, W, 3); h.fillStyle = '#efefef'; h.fillRect(0, fy * fh, W, 3); }
    // vertical rain streaks
    for (let i = 0; i < 40; i++) { const x = r() * W; c.fillStyle = 'rgba(30,25,20,0.05)'; c.fillRect(x, 0, 1 + r() * 3, H); }
    grain(c, W, H, 12, r);
  }
  return {
    key, tileW: s.cols * s.bay, tileH: s.rows * s.floor, floor: s.floor, bay: s.bay,
    map: tex(C, true), normalMap: tex(normalFromHeight(Hm, s.kind === 'curtain' ? 2.2 : 3.2), false),
    roughnessMap: tex(R, false), emissiveMap: tex(E, true),
  };
}

/* Ground-floor storefronts: 4 m bays, 4.6 m tall. Big glass, doors, sign band, warm interiors. */
function makeStorefront() {
  const r = mulberry32(4242);
  const bay = 4, fl = 4.6, cols = 8, ppm = PX_PER_M;
  const bw = bay * ppm, W = bw * cols, H = Math.round(fl * ppm);
  const C = canvas(W, H), Hm = canvas(W, H), R = canvas(W, H), E = canvas(W, H);
  const c = ctx2d(C), h = ctx2d(Hm), ro = ctx2d(R), e = ctx2d(E);
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
  h.fillStyle = '#c8c8c8'; h.fillRect(0, 0, W, H); ro.fillStyle = '#cfcfcf'; ro.fillRect(0, 0, W, H);
  const signColors = ['#24323f', '#5a1f1f', '#1f3a2c', '#3c2f1e', '#2b2b2b', '#463b5c', '#0f3b4f', '#6b4a1b'];
  const shopTint = ['#ffe0b0', '#fff3dd', '#ffd8a8', '#e9f1ff', '#ffe9c9'];
  for (let i = 0; i < cols; i++) {
    const x = i * bw;
    const pier = '#3a3734';
    c.fillStyle = r() < 0.5 ? '#d2c7b3' : '#4a4643'; c.fillRect(x, 0, bw, H);
    const signH = Math.round(H * 0.17);
    const sc = signColors[Math.floor(r() * signColors.length)];
    c.fillStyle = sc; c.fillRect(x + 6, 4, bw - 12, signH);
    // abstract lettering (no real brands)
    c.fillStyle = 'rgba(240,230,210,0.85)';
    let lx = x + 14 + r() * 10; const ly = 4 + signH * 0.35, lh = signH * 0.32;
    const n = 4 + Math.floor(r() * 6);
    for (let k = 0; k < n; k++) { const lw = 4 + r() * 6; c.fillRect(lx, ly, lw, lh); lx += lw + 3; if (lx > x + bw - 16) break; }
    e.fillStyle = shade('#fff0d0', 0.55 + r() * 0.3); e.fillRect(x + 6, 4, bw - 12, signH);
    // glazing
    const gy = signH + 10, gh = H - gy - 6;
    c.fillStyle = pier; c.fillRect(x + 4, gy - 3, bw - 8, gh + 6);
    const gr = c.createLinearGradient(0, gy, 0, gy + gh); gr.addColorStop(0, '#9aa9b3'); gr.addColorStop(0.5, '#4a565e'); gr.addColorStop(1, '#2a3036');
    c.fillStyle = gr; c.fillRect(x + 7, gy, bw - 14, gh);
    // displays inside
    for (let k = 0; k < 5; k++) { c.fillStyle = `hsla(${r() * 360},30%,${40 + r() * 30}%,0.5)`; c.fillRect(x + 10 + r() * (bw - 30), gy + gh * (0.45 + r() * 0.3), 6 + r() * 12, 6 + r() * 14); }
    // door
    const dx = x + (r() < 0.5 ? 10 : bw - 34);
    c.fillStyle = '#1e2226'; c.fillRect(dx, gy + gh * 0.25, 22, gh * 0.75);
    c.fillStyle = '#c9a45c'; c.fillRect(dx + 15, gy + gh * 0.6, 2, 8);
    // mullions
    c.fillStyle = pier; c.fillRect(x + bw / 2 - 1, gy, 2, gh);
    h.fillStyle = '#3c3c3c'; h.fillRect(x + 7, gy, bw - 14, gh); ro.fillStyle = '#1a1a1a'; ro.fillRect(x + 7, gy, bw - 14, gh);
    const tint = shopTint[Math.floor(r() * shopTint.length)];
    const eg = e.createLinearGradient(0, gy, 0, gy + gh); eg.addColorStop(0, tint); eg.addColorStop(1, shade(tint, 0.7));
    e.fillStyle = eg; e.fillRect(x + 7, gy, bw - 14, gh);
    e.fillStyle = '#000'; e.fillRect(x + bw / 2 - 1, gy, 2, gh);
  }
  grain(c, W, H, 10, r);
  return { key: 'storefront', tileW: cols * bay, tileH: fl, floor: fl, bay, map: tex(C, true), normalMap: tex(normalFromHeight(Hm, 2.5), false), roughnessMap: tex(R, false), emissiveMap: tex(E, true) };
}

/* Roofs: membrane / gravel with seams and staining. Tile = 16 m. */
function makeRoof(seed, base, alt) {
  const r = mulberry32(seed), N = 256;
  const C = canvas(N, N), c = ctx2d(C);
  c.fillStyle = base; c.fillRect(0, 0, N, N);
  blotches(c, N, N, 30, 'rgba(0,0,0,A)', 0.12, r, 10, 50);
  blotches(c, N, N, 12, 'rgba(255,255,255,A)', 0.06, r, 10, 40);
  c.strokeStyle = alt; c.globalAlpha = 0.5; c.lineWidth = 1;
  for (let y = 0; y < N; y += 32) { c.beginPath(); c.moveTo(0, y + 0.5); c.lineTo(N, y + 0.5); c.stroke(); }
  c.globalAlpha = 1; grain(c, N, N, 26, r);
  return { map: tex(C, true), tile: 16 };
}

/* Asphalt: dark, slightly blue-grey, with patches and oil staining along lane centres. Tile 12 m. */
function makeAsphalt() {
  const r = mulberry32(777), N = 512;
  const C = canvas(N, N), c = ctx2d(C);
  c.fillStyle = '#3f4246'; c.fillRect(0, 0, N, N);
  blotches(c, N, N, 40, 'rgba(20,20,22,A)', 0.25, r, 10, 70);
  blotches(c, N, N, 20, 'rgba(110,110,112,A)', 0.08, r, 20, 60);
  // crack lines
  c.strokeStyle = 'rgba(20,20,20,0.45)'; c.lineWidth = 1;
  for (let i = 0; i < 14; i++) { let x = r() * N, y = r() * N; c.beginPath(); c.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (r() - 0.5) * 40; y += (r() - 0.5) * 40; c.lineTo(x, y); } c.stroke(); }
  // patch rectangles
  for (let i = 0; i < 4; i++) { c.fillStyle = `rgba(${55 + r() * 15},${57 + r() * 15},${60 + r() * 15},0.6)`; c.fillRect(r() * N, r() * N, 30 + r() * 60, 20 + r() * 40); }
  grain(c, N, N, 30, r);
  return { map: tex(C, true), tile: 12 };
}

/* Sidewalk: concrete slabs with expansion joints every 1.5 m, gum spots, staining. Tile 6 m. */
function makeSidewalk() {
  const r = mulberry32(31337), N = 512, slabs = 4, s = N / slabs;
  const C = canvas(N, N), c = ctx2d(C);
  for (let y = 0; y < slabs; y++) for (let x = 0; x < slabs; x++) { c.fillStyle = mix('#9d998f', '#ada99f', r()); c.fillRect(x * s, y * s, s, s); }
  blotches(c, N, N, 30, 'rgba(60,55,50,A)', 0.1, r, 8, 40);
  c.fillStyle = 'rgba(70,66,60,0.55)';
  for (let i = 0; i <= slabs; i++) { c.fillRect(i * s - 1, 0, 2, N); c.fillRect(0, i * s - 1, N, 2); }
  for (let i = 0; i < 90; i++) { c.fillStyle = `rgba(40,40,40,${0.2 + r() * 0.3})`; c.beginPath(); c.arc(r() * N, r() * N, 1 + r() * 1.5, 0, 7); c.fill(); }
  grain(c, N, N, 18, r);
  const Hm = canvas(N, N), h = ctx2d(Hm); h.fillStyle = '#d0d0d0'; h.fillRect(0, 0, N, N); h.fillStyle = '#707070';
  for (let i = 0; i <= slabs; i++) { h.fillRect(i * s - 1, 0, 2, N); h.fillRect(0, i * s - 1, N, 2); }
  return { map: tex(C, true), normalMap: tex(normalFromHeight(Hm, 2), false), tile: 6 };
}

/* Walking promenade: broom-finished light concrete, 1.5 m panels, saw-cut joints, a darker
   expansion band every 6 m (reads as a continuous, deliberate pedestrian route). Tile 6 m. */
function makePromenade() {
  const r = mulberry32(4040), N = 512, n = 4, s = N / n;
  const C = canvas(N, N), c = ctx2d(C);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { c.fillStyle = mix('#b5b1a7', '#c2beb4', r()); c.fillRect(x * s, y * s, s, s); }
  // broom texture
  c.globalAlpha = 0.08; for (let y = 0; y < N; y += 2) { c.fillStyle = r() < 0.5 ? '#000' : '#fff'; c.fillRect(0, y, N, 1); } c.globalAlpha = 1;
  blotches(c, N, N, 18, 'rgba(70,64,56,A)', 0.07, r, 10, 40);
  c.fillStyle = 'rgba(70,66,60,0.55)'; for (let i = 0; i <= n; i++) { c.fillRect(i * s - 1, 0, 2, N); c.fillRect(0, i * s - 1, N, 2); }
  c.fillStyle = 'rgba(95,90,82,0.55)'; c.fillRect(0, 0, 10, N);   // expansion band
  grain(c, N, N, 14, r);
  const Hm = canvas(N, N), h = ctx2d(Hm); h.fillStyle = '#d0d0d0'; h.fillRect(0, 0, N, N); h.fillStyle = '#6a6a6a';
  for (let i = 0; i <= n; i++) { h.fillRect(i * s - 1, 0, 2, N); h.fillRect(0, i * s - 1, N, 2); } h.fillRect(0, 0, 8, N);
  return { map: tex(C, true), normalMap: tex(normalFromHeight(Hm, 2.2), false), tile: 6 };
}

/* Plaza: large warm granite pavers with bands. Tile 8 m. */
function makePlaza() {
  const r = mulberry32(999), N = 512, n = 8, s = N / n;
  const C = canvas(N, N), c = ctx2d(C);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { c.fillStyle = mix('#aa9d86', '#b9ad97', r()); c.fillRect(x * s, y * s, s, s); }
  c.fillStyle = 'rgba(90,80,65,0.5)'; for (let i = 0; i <= n; i++) { c.fillRect(i * s - 1, 0, 2, N); c.fillRect(0, i * s - 1, N, 2); }
  c.fillStyle = 'rgba(120,96,70,0.35)'; c.fillRect(0, N / 2 - s / 4, N, s / 2);
  blotches(c, N, N, 16, 'rgba(60,50,40,A)', 0.08, r, 10, 40);
  grain(c, N, N, 14, r);
  return { map: tex(C, true), tile: 8 };
}

function makeGrass() {
  const r = mulberry32(5150), N = 256;
  const C = canvas(N, N), c = ctx2d(C);
  c.fillStyle = '#56713b'; c.fillRect(0, 0, N, N);
  blotches(c, N, N, 40, 'rgba(110,140,60,A)', 0.25, r, 6, 30);
  blotches(c, N, N, 30, 'rgba(40,60,25,A)', 0.25, r, 6, 30);
  grain(c, N, N, 30, r);
  return { map: tex(C, true), tile: 6 };
}

function makeDirt() {
  const r = mulberry32(6061), N = 256;
  const C = canvas(N, N), c = ctx2d(C);
  c.fillStyle = '#6d6252'; c.fillRect(0, 0, N, N);
  blotches(c, N, N, 40, 'rgba(40,34,26,A)', 0.3, r, 6, 30);
  blotches(c, N, N, 20, 'rgba(150,140,120,A)', 0.15, r, 6, 20);
  grain(c, N, N, 34, r);
  return { map: tex(C, true), tile: 6 };
}

/* Soft radial gradient used for lamp glows, light pools and contact shadows. */
export function radialTexture(inner, outer = 'rgba(0,0,0,0)', size = 128, stops) {
  const C = canvas(size, size), c = ctx2d(C);
  const g = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  if (stops) stops.forEach(([o, col]) => g.addColorStop(o, col)); else { g.addColorStop(0, inner); g.addColorStop(1, outer); }
  c.fillStyle = g; c.fillRect(0, 0, size, size);
  const t = tex(C, true, false); return t;
}
/* Soft rectangle (contact shadow under buildings / AO skirt). */
export function softRectTexture() {
  const S = 128, C = canvas(S, S), c = ctx2d(C);
  c.fillStyle = '#000'; c.fillRect(0, 0, S, S);
  const img = c.getImageData(0, 0, S, S), d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const ex = Math.min(x, S - 1 - x) / (S * 0.5), ey = Math.min(y, S - 1 - y) / (S * 0.5);
    const a = Math.min(1, Math.min(ex, ey) * 2.2); const i = (y * S + x) * 4; d[i + 3] = Math.round(255 * Math.pow(a, 1.4));
  }
  c.putImageData(img, 0, 0);
  return tex(C, true, false);
}

/* Text/emblem canvases (signage, billboard, flag). Generic designs only, no real brands. */
export function makeSignTexture(lines, opts = {}) {
  const W = opts.w || 1024, H = opts.h || 160, C = canvas(W, H), c = ctx2d(C);
  c.fillStyle = opts.bg || 'rgba(0,0,0,0)'; c.fillRect(0, 0, W, H);
  c.fillStyle = opts.color || '#e9dcbc'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `${opts.weight || 600} ${opts.size || 78}px ${opts.font || 'Georgia, "Times New Roman", serif'}`;
  if (opts.tracking) c.letterSpacing = `${opts.tracking}px`;
  c.fillText(lines[0], W / 2, H / 2);
  const t = tex(C, true, false); return t;
}

export function makeSealTexture() {
  const S = 256, C = canvas(S, S), c = ctx2d(C);
  c.translate(S / 2, S / 2);
  const ring = (r, col, w) => { c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.lineWidth = w; c.strokeStyle = col; c.stroke(); };
  c.beginPath(); c.arc(0, 0, 120, 0, Math.PI * 2); c.fillStyle = '#1d2a44'; c.fill();
  ring(118, '#d8b56a', 8); ring(98, '#d8b56a', 3);
  // star
  c.fillStyle = '#e4c27a'; c.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? 26 : 62; c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
  c.closePath(); c.fill();
  // laurels: small leaves
  for (let side of [-1, 1]) for (let i = 0; i < 9; i++) { const a = Math.PI / 2 + side * (0.35 + i * 0.2); c.save(); c.rotate(a); c.translate(84, 0); c.rotate(side * 0.6); c.fillStyle = '#c9a65e'; c.beginPath(); c.ellipse(0, 0, 9, 4, 0, 0, Math.PI * 2); c.fill(); c.restore(); }
  return tex(C, true, false);
}

export function makeFlagTexture() {
  const W = 192, H = 120, C = canvas(W, H), c = ctx2d(C);
  c.fillStyle = '#1b2a4a'; c.fillRect(0, 0, W, H);
  c.fillStyle = '#b58a3c'; c.fillRect(0, H * 0.42, W, H * 0.16);
  c.fillStyle = '#7a1f24'; c.fillRect(0, 0, W * 0.08, H);
  c.fillStyle = '#e4c27a'; c.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? 9 : 22; c.lineTo(W * 0.32 + Math.cos(a) * rr, H * 0.5 + Math.sin(a) * rr); }
  c.closePath(); c.fill();
  return tex(C, true, false);
}

/* Fence (chain link) with alpha. */
function makeChainLink() {
  const S = 64, C = canvas(S, S), c = ctx2d(C);
  c.clearRect(0, 0, S, S); c.strokeStyle = 'rgba(170,175,178,0.9)'; c.lineWidth = 1.4;
  for (let i = -S; i < S * 2; i += 8) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i + S, S); c.stroke(); c.beginPath(); c.moveTo(i + S, 0); c.lineTo(i, S); c.stroke(); }
  return tex(C, true);
}

let LIB = null;
let PARTIAL = null;   // pieces generated ahead of time (prewarmTextures); assembled into LIB on first use
// Every procedural texture, in a fixed order. Each piece seeds its own PRNG, so generating them early,
// in steps, gives pixel-identical results to generating them all inside the first city build.
function steps() {
  return [
    ...Object.keys(FACADES).map((k) => [`facade:${k}`, () => makeFacade(k)]),
    ['storefront', makeStorefront],
    ['roofLight', () => makeRoof(101, '#8a8882', '#77756f')], ['roofDark', () => makeRoof(102, '#4e4e4d', '#424241')],
    ['roofTar', () => makeRoof(103, '#5f5a53', '#514d47')],
    ['asphalt', makeAsphalt], ['sidewalk', makeSidewalk], ['promenade', makePromenade], ['plaza', makePlaza],
    ['grass', makeGrass], ['dirt', makeDirt], ['chain', makeChainLink],
    ['glow', () => radialTexture(null, null, 128, [[0, 'rgba(255,236,200,1)'], [0.25, 'rgba(255,214,150,0.55)'], [1, 'rgba(255,200,120,0)']])],
    ['pool', () => radialTexture(null, null, 128, [[0, 'rgba(255,214,160,0.85)'], [0.5, 'rgba(255,190,120,0.28)'], [1, 'rgba(255,180,110,0)']])],
    ['cool', () => radialTexture(null, null, 128, [[0, 'rgba(220,235,255,0.9)'], [0.5, 'rgba(190,215,255,0.25)'], [1, 'rgba(180,210,255,0)']])],
    ['shadowBlob', () => radialTexture(null, null, 128, [[0, 'rgba(0,0,0,0.55)'], [0.6, 'rgba(0,0,0,0.25)'], [1, 'rgba(0,0,0,0)']])],
    ['softRect', softRectTexture], ['seal', makeSealTexture], ['flag', makeFlagTexture],
  ];
}
// Drop the cached procedural textures (after a teardown or context loss) so the next build regenerates them.
export function resetTextures() {
  forEachTexture([LIB, PARTIAL], (t) => t.dispose());
  LIB = null; PARTIAL = null;
}
export function textures() {
  if (LIB) return LIB;
  const part = PARTIAL || {};
  for (const [key, make] of steps()) if (!(key in part)) part[key] = make();
  const facades = {};
  for (const k of Object.keys(FACADES)) facades[k] = part[`facade:${k}`];
  const lib = { facades };
  for (const [key] of steps()) if (!key.startsWith('facade:')) lib[key] = part[key];
  LIB = lib; PARTIAL = null;
  return LIB;
}
/**
 * Generate the procedural textures ahead of the first city build, one piece per `wait()` turn.
 * `wait` resolves when the page is idle (resolve false to stop early). Pure 2D-canvas work: no WebGL,
 * no network. Returns true when everything is ready. Safe to call more than once or during a build.
 */
export async function prewarmTextures(wait) {
  if (LIB) return true;
  for (const [key, make] of steps()) {
    if (LIB) return true;
    if (PARTIAL && key in PARTIAL) continue;
    if ((await wait()) === false) return false;
    if (LIB) return true;
    PARTIAL = PARTIAL || {};
    if (!(key in PARTIAL)) PARTIAL[key] = make();
  }
  return true;
}
// Textures whose images are only drawn into the world atlas; everything else reads just their sizes.
export const ATLAS_TEXTURE_KEYS = [...Object.keys(FACADES).map((k) => `facade:${k}`), 'storefront', 'roofLight', 'roofDark', 'roofTar', 'asphalt', 'sidewalk', 'promenade', 'plaza', 'grass', 'dirt'];
const lookup = (k) => (LIB ? (k.startsWith('facade:') ? LIB.facades[k.slice(7)] : LIB[k]) : PARTIAL?.[k]);
/** The non-image fields of an atlas texture (tile sizes), as stored by the atlas cache. */
export function textureMeta(k) {
  const o = lookup(k) || {}, m = {};
  for (const [f, v] of Object.entries(o)) if (v === null || typeof v !== 'object') m[f] = v;
  return m;
}
/** Atlas cache hit: keep only the sizes of the atlas textures, so they are never generated. */
export function installTextureMeta(meta) {
  if (!meta || !ATLAS_TEXTURE_KEYS.every((k) => meta[k] && typeof meta[k] === 'object')) return false;
  if (LIB) return true;
  PARTIAL = PARTIAL || {};
  for (const k of ATLAS_TEXTURE_KEYS) { forEachTexture([PARTIAL[k]], (t) => t.dispose()); PARTIAL[k] = { ...meta[k] }; }
  return true;
}
export function texturesReady() { return !!LIB || (!!PARTIAL && steps().every(([k]) => k in PARTIAL)); }
