// Builds the static city: ground, streets, blocks, ordinary buildings, promenade, encampment.
import * as THREE from 'three';
import { Batches, cyl, cone, sphere } from './geom.js';
import { textures, FACADES } from './textures.js';
import { mulberry32, range, pick } from './rng.js';
import { NS, EW, EXTENT, RESERVED, SIDEWALK_Y, PROMENADE, DISTRICT, ENCAMPMENT } from './layout.js';
import { buildLandmarks } from './landmarks.js';
import { consolidate } from './consolidate.js';
import { buildAtlas, atlasMaterial, MAX_EMISSIVE } from './atlas.js';

export const Y = SIDEWALK_Y;
export const rgb = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };

// Shared shader hook: ground-contact darkening + "x-ray" cutaway around the player so buildings
// never hide the avatar on the route (dithered discard of fragments in front of the player).
export const CUT = { uCut: { value: new THREE.Vector4(0, 0, -1e9, 0) }, uCutR: { value: 0.12 }, uAspect: { value: 1 } };
export function cityShader(m, { ao = 0.42, h = 7, cut = true } = {}) {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, CUT);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vAoY; varying vec3 vViewP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec4 aoW = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\naoW = instanceMatrix * aoW;\n#endif\nvAoY = (modelMatrix * aoW).y; vViewP = (viewMatrix * modelMatrix * aoW).xyz;');
    let fs = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vAoY; varying vec3 vViewP; uniform vec4 uCut; uniform float uCutR; uniform float uAspect;')
      .replace('#include <map_fragment>', `#include <map_fragment>\n diffuseColor.rgb *= mix(${(1 - ao).toFixed(3)}, 1.0, smoothstep(0.1, ${h.toFixed(1)}, vAoY));`);
    if (cut) fs = fs.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      if (uCut.w > 0.5) {
        vec2 p = vViewP.xy - uCut.xy; float r = length(vec2(p.x, p.y));
        if (r < uCutR && vViewP.z > uCut.z + 2.0) {
          vec2 q = mod(floor(gl_FragCoord.xy), 4.0);
          float bayer = mod(q.x * 2.0 + q.y * 3.0, 4.0) / 4.0;
          float edge = smoothstep(uCutR, uCutR * 0.55, r);
          if (bayer < 0.82 * edge) discard;
        }
      }`);
    sh.fragmentShader = fs;
  };
  m.customProgramCacheKey = () => `city${ao}_${h}_${cut}`;
  return m;
}

export function buildCity(root, opts = {}) {
  const T = textures();
  const group = new THREE.Group(); group.name = 'city'; root.add(group);
  const B = new Batches();
  const night = [];
  const nightOf = (mat, prop, day, nightV) => { night.push({ mat, prop, day, night: nightV }); return mat; };

  /* ---------------- materials ---------------- */
  // v0.5: one atlas material for (almost) all static geometry. Each legacy material name becomes an
  // alias carrying its atlas cell + per-vertex parameters (AO strength/height, night-lit flag,
  // cutaway, roughness, metalness, reflection), so v0.4's look is kept while the city renders as a
  // handful of merged meshes. District buildings light their windows at night (lit = 1); buildings
  // outside the main district stay dark (lit = 0) so the night view focuses on the centre.
  const phases = {}; let tp = performance.now(); const phase = (k) => { const n = performance.now(); phases[k] = Math.round(n - tp); tp = n; };
  const atlas = buildAtlas(); phase('atlas');
  const aMat = atlasMaterial(atlas, CUT);
  nightOf(aMat, 'emissiveIntensity', 0, MAX_EMISSIVE);
  B.add('atlas', aMat, { atlas: true });                                  // casts shadows
  B.add('atlasFar', aMat, { cast: false, atlas: true });              // distant buildings: no shadow casting
  B.add('atlasGround', aMat, { cast: false, atlas: true });           // ground surfaces
  const cell = (k) => atlas.rects[k];
  const alias = (key, k, { ao = 0, h = 1, lit = 0, cut = 1, rough = 1, metal = 0, env = 0.5, ground = false } = {}) =>
    { const I = atlas.info[k]; B.addAlias(key, ground ? 'atlasGround' : 'atlas', { rect: cell(k), par: [ao, h, I.emissive ? lit : 0, cut], mat: [I.detail ? rough : rough * I.rough, metal + I.metal, I.detail ? 1 : 0] }, ground ? null : 'atlasFar'); }
  for (const k of Object.keys(T.facades)) {
    const glass = FACADES[k].kind === 'curtain', o = { ao: glass ? 0.25 : 0.4, h: 7, env: glass ? 1.1 : 0.55 };
    alias(`f_${k}`, `f_${k}`, { ...o, lit: 1 }); alias(`f_${k}_out`, `f_${k}`, { ...o, lit: 0 });
  }
  alias('storefront', 'storefront', { ao: 0.3, h: 3, lit: 1, env: 0.6 }); alias('storefront_out', 'storefront', { ao: 0.3, h: 3, lit: 0, env: 0.6 });
  for (const k of ['roofLight', 'roofDark', 'roofTar']) alias(k, k, { env: 0.3 });
  alias('trim', 'white', { ao: 0.35, h: 4, rough: 0.82, env: 0.4 });
  alias('metal', 'white', { ao: 0.2, h: 3, rough: 0.45, metal: 0.55, env: 0.8 });
  alias('gold', 'gold', { ao: 0.1, h: 2, lit: 1, env: 1.3 });
  alias('hedge', 'white', { rough: 0.9, cut: 0, env: 0.3 });
  alias('asphalt', 'asphalt', { cut: 0, env: 0.25, ground: true });
  alias('sidewalk', 'sidewalk', { cut: 0, env: 0.3, ground: true });
  alias('promenade', 'promenade', { cut: 0, env: 0.3, ground: true });
  alias('plaza', 'plaza', { cut: 0, env: 0.45, ground: true });
  alias('grass', 'grass', { cut: 0, env: 0.2, ground: true });
  alias('dirt', 'dirt', { cut: 0, env: 0.2, ground: true });
  alias('water', 'water', { lit: 1, cut: 0, env: 1.4, ground: true });
  // kept as their own materials: road paint (polygon offset over asphalt), ground-contact decals
  // (transparent), chain-link (alpha-tested, double-sided) and fabric (double-sided)
  B.add('paint', new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, envMapIntensity: 0.3 }), { cast: false, global: true });
  B.add('ao', new THREE.MeshBasicMaterial({ map: T.softRect, color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), { cast: false, receive: false, renderOrder: 1, global: true });
  B.add('chain', new THREE.MeshStandardMaterial({ map: T.chain, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.6 }), { global: true });
  B.add('fabric', cityShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide, envMapIntensity: 0.2 }), { ao: 0.3, h: 1.5, cut: false }), { global: true });
  const mats = { atlas: aMat };
  const sf = T.storefront;

  /* ---------------- ground ---------------- */
  B.global();
  B.get('asphalt').flat(EXTENT.x0, EXTENT.z0, EXTENT.x1, EXTENT.z1, 0, T.asphalt.tile);

  const xs = [{ x: EXTENT.x0, w: 0, walk: 0, edge: true }, ...NS, { x: EXTENT.x1, w: 0, walk: 0, edge: true }];
  const zs = [{ z: EXTENT.z0, w: 0, walk: 0, edge: true }, ...EW, { z: EXTENT.z1, w: 0, walk: 0, edge: true }];
  const PW = 6; // promenade width
  const blocks = [];
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
    const L = xs[i], R = xs[i + 1], N = zs[j], S = zs[j + 1];
    const slab = { x0: L.x + L.w / 2, x1: R.x - R.w / 2, z0: N.z + N.w / 2, z1: S.z - S.w / 2 };
    const cx = (slab.x0 + slab.x1) / 2, cz = (slab.z0 + slab.z1) / 2;
    const district = cx > PROMENADE.x0 && cx < PROMENADE.x1 && cz > PROMENADE.z0 && cz < PROMENADE.z1;
    const wk = (line) => (district && line.ring ? PW : line.walk);
    const walks = { w: wk(L), e: wk(R), n: wk(N), s: wk(S) };
    const inner = { x0: slab.x0 + walks.w, x1: slab.x1 - walks.e, z0: slab.z0 + walks.n, z1: slab.z1 - walks.s };
    const dist = Math.hypot(cx, cz);
    blocks.push({ slab, inner, district, near: district || dist < 330, walks, lines: { w: L, e: R, n: N, s: S }, edges: { w: L.edge, e: R.edge, n: N.edge, s: S.edge }, id: `${i},${j}` });
  }

  // Raised slabs (sidewalk) with rounded corners; square corners where the promenade continues
  // across an internal street (continuous footway).
  for (const b of blocks) {
    const { x0, x1, z0, z1 } = b.slab, r = 2.6;
    const sq = (v, h) => b.edges[v] || b.edges[h] || (b.district && (b.lines[v].ring !== b.lines[h].ring));
    const rNE = sq('e', 'n') ? 0.01 : r, rNW = sq('w', 'n') ? 0.01 : r, rSE = sq('e', 's') ? 0.01 : r, rSW = sq('w', 's') ? 0.01 : r;
    const sh = new THREE.Shape();
    sh.moveTo(x0 + rSW, -z1); sh.lineTo(x1 - rSE, -z1); sh.absarc(x1 - rSE, -z1 + rSE, rSE, -Math.PI / 2, 0, false);
    sh.lineTo(x1, -z0 - rNE); sh.absarc(x1 - rNE, -z0 - rNE, rNE, 0, Math.PI / 2, false);
    sh.lineTo(x0 + rNW, -z0); sh.absarc(x0 + rNW, -z0 - rNW, rNW, Math.PI / 2, Math.PI, false);
    sh.lineTo(x0, -z1 + rSW); sh.absarc(x0 + rSW, -z1 + rSW, rSW, Math.PI, Math.PI * 1.5, false);
    const g = new THREE.ExtrudeGeometry(sh, { depth: Y, bevelEnabled: false, curveSegments: 5 });
    g.rotateX(-Math.PI / 2);
    const uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) / T.sidewalk.tile, uv.getY(k) / T.sidewalk.tile);
    B.global().get('sidewalk').geometry(g);
    const c = rgb('#a9a69e'), cw = 0.3, yy = Y + 0.004, tb = B.get('trim');
    const strip = (ax0, az0, ax1, az1) => tb.box(ax0, Y - 0.002, az0, ax1, yy, az1, { color: c, sides: false });
    if (!b.edges.s) strip(x0 + r, z1 - cw, x1 - r, z1);
    if (!b.edges.n) strip(x0 + r, z0, x1 - r, z0 + cw);
    if (!b.edges.w) strip(x0, z0 + r, x0 + cw, z1 - r);
    if (!b.edges.e) strip(x1 - cw, z0 + r, x1, z1 - r);
  }
  // Promenade surface (the walking route) + continuous footways across Liberty Ave and Capitol Way.
  {
    const P = PROMENADE, D = DISTRICT, pb = B.global().get('promenade'), sw = B.get('sidewalk'), y = Y + 0.006;
    const strips = [[P.x0, P.z0, P.x1, D.z0], [P.x0, D.z1, P.x1, P.z1], [P.x0, D.z0, D.x0, D.z1], [D.x1, D.z0, P.x1, D.z1]];
    for (const [a, b2, c2, d] of strips) pb.flat(a, b2, c2, d, y, T.promenade.tile);
    const band = B.global().get('paint'), gc = rgb('#6f6a62'), e = 0.45, yb = Y + 0.009;
    for (const [x0, z0, x1, z1] of [[P.x0, P.z0, P.x1, P.z0 + e], [P.x0, P.z1 - e, P.x1, P.z1], [P.x0, P.z0, P.x0 + e, P.z1], [P.x1 - e, P.z0, P.x1, P.z1],
      [D.x0, D.z0 - e, D.x1, D.z0], [D.x0, D.z1, D.x1, D.z1 + e], [D.x0 - e, D.z0, D.x0, D.z1], [D.x1, D.z0, D.x1 + e, D.z1]]) band.flat(x0, z0, x1, z1, yb, 1, gc);
    // Heritage-trail inlay: a continuous brick-red band with brass edges down the centre of the
    // promenade (like a city "freedom trail"). It makes the loop legible from the home view
    // without numbers or tiles.
    const RX = (P.x1 - P.x0) / 2 - 3, RZ = (P.z1 - P.z0) / 2 - 3, hw = 0.8, br = 0.14, red = rgb('#8a3a2c'), brass = rgb('#c4a15a'), yt = Y + 0.011;
    const runs = [[-RX - hw, -RZ - hw, RX + hw, -RZ + hw], [-RX - hw, RZ - hw, RX + hw, RZ + hw], [-RX - hw, -RZ + hw, -RX + hw, RZ - hw], [RX - hw, -RZ + hw, RX + hw, RZ - hw]];
    for (const [x0, z0, x1, z1] of runs) {
      band.flat(x0, z0, x1, z1, yt, 1, red);
      const horiz = x1 - x0 > z1 - z0;
      if (horiz) { band.flat(x0, z0 - br, x1, z0, yt, 1, brass); band.flat(x0, z1, x1, z1 + br, yt, 1, brass); }
      else { band.flat(x0 - br, z0, x0, z1, yt, 1, brass); band.flat(x1, z0, x1 + br, z1, yt, 1, brass); }
    }
    const avenue = EW.find((l) => l.avenue), cap = NS.find((l) => l.name === 'Capitol Way');
    const footways = [[P.x0, avenue.z - avenue.w / 2, D.x0, avenue.z + avenue.w / 2], [D.x1, avenue.z - avenue.w / 2, P.x1, avenue.z + avenue.w / 2],
      [cap.x - cap.w / 2, P.z0, cap.x + cap.w / 2, D.z0], [cap.x - cap.w / 2, D.z1, cap.x + cap.w / 2, P.z1]];
    for (const [a, b2, c2, d] of footways) sw.box(a, 0, b2, c2, Y, d, { scale: T.sidewalk.tile, sides: true });
  }

  /* ---------------- road markings ---------------- */
  const paint = () => B.global().get('paint');
  const WHITE = rgb('#e8e6df'), YELLOW = rgb('#d9b342'), py = 0.012;
  const mark = (x0, z0, x1, z1, col) => paint().flat(x0, z0, x1, z1, py, 1, col);
  const crossX = NS.map((s) => [s.x - s.w / 2, s.x + s.w / 2]);
  const crossZ = EW.map((s) => [s.z - s.w / 2, s.z + s.w / 2]);
  const segments = (lo, hi, cuts) => { const out = []; let a = lo; for (const [c0, c1] of cuts) { if (c1 < lo || c0 > hi) continue; out.push([a, c0]); a = c1; } out.push([a, hi]); return out.filter(([p, q]) => q - p > 2); };
  const dashes = (a, b, len, gap, fn) => { for (let t = a + 1.5; t + len < b - 1.5; t += len + gap) fn(t, t + len); };
  for (const s of EW) {
    const half = s.w / 2;
    for (const [a, b] of segments(EXTENT.x0, EXTENT.x1, crossX)) {
      const A = a + 5, Bq = b - 5;
      if (s.avenue) {
        mark(A, s.z - 0.28, Bq, s.z - 0.13, YELLOW); mark(A, s.z + 0.13, Bq, s.z + 0.28, YELLOW);
        for (const lz of [-3.6, 3.6]) dashes(A, Bq, 3, 6, (p, q) => mark(p, s.z + lz - 0.08, q, s.z + lz + 0.08, WHITE));
      } else {
        mark(A, s.z - 0.24, Bq, s.z - 0.1, YELLOW); mark(A, s.z + 0.1, Bq, s.z + 0.24, YELLOW);
        for (const lz of [-half + 2.6, half - 2.6]) mark(A, s.z + lz - 0.06, Bq, s.z + lz + 0.06, WHITE);
      }
      if (a > EXTENT.x0 + 1) mark(a + 4.2, s.z, a + 4.6, s.z + half - 0.3, WHITE);
      if (b < EXTENT.x1 - 1) mark(b - 4.6, s.z - half + 0.3, b - 4.2, s.z, WHITE);
    }
  }
  for (const s of NS) {
    const half = s.w / 2;
    for (const [a, b] of segments(EXTENT.z0, EXTENT.z1, crossZ)) {
      const A = a + 5, Bq = b - 5;
      mark(s.x - 0.24, A, s.x - 0.1, Bq, YELLOW); mark(s.x + 0.1, A, s.x + 0.24, Bq, YELLOW);
      for (const lx of [-half + 2.6, half - 2.6]) mark(s.x + lx - 0.06, A, s.x + lx + 0.06, Bq, WHITE);
      if (a > EXTENT.z0 + 1) mark(s.x - half + 0.3, a + 4.2, s.x, a + 4.6, WHITE);
      if (b < EXTENT.z1 - 1) mark(s.x, b - 4.6, s.x + half - 0.3, b - 4.2, WHITE);
    }
  }
  // Zebra crosswalks; none where the promenade footway already crosses (continuous footway).
  const footwayAt = (x, z) => x > PROMENADE.x0 - 1 && x < PROMENADE.x1 + 1 && z > PROMENADE.z0 - 1 && z < PROMENADE.z1 + 1 && !(x > DISTRICT.x0 && x < DISTRICT.x1 && z > DISTRICT.z0 && z < DISTRICT.z1);
  for (const sx of NS) for (const sz of EW) {
    const hx = sx.w / 2, hz = sz.w / 2;
    for (const zc of [sz.z - hz - 2.3, sz.z + hz + 2.3]) { if (footwayAt(sx.x, zc)) continue; for (let x = sx.x - hx + 0.6; x < sx.x + hx - 0.5; x += 1.1) mark(x, zc - 1.6, x + 0.55, zc + 1.6, WHITE); }
    for (const xc of [sx.x - hx - 2.3, sx.x + hx + 2.3]) { if (footwayAt(xc, sz.z)) continue; for (let z = sz.z - hz + 0.6; z < sz.z + hz - 0.5; z += 1.1) mark(xc - 1.6, z, xc + 1.6, z + 0.55, WHITE); }
  }

  phase('ground+markings');
  /* ---------------- ordinary buildings ---------------- */
  const buildingsInfo = [];
  const PAL = { awning: ['#1f3b2d', '#5b1e22', '#1e2b45', '#2a2a2a', '#7a5b33', '#3b2b4a', '#26474a'], hvac: ['#a3a5a7', '#8e9194', '#b4b4b0'] };
  const overlapsReserved = (l) => RESERVED.some((r) => l.x0 < r.x1 - 0.5 && l.x1 > r.x0 + 0.5 && l.z0 < r.z1 - 0.5 && l.z1 > r.z0 + 0.5);

  function lotsFor(b, r) {
    const { x0, x1, z0, z1 } = b.inner, W = x1 - x0, D = z1 - z0;
    if (W < 8 || D < 8) return [];
    const maxDz = Math.min(26, D / 2 - 2), maxDx = Math.min(26, W / 2 - 2);
    const lots = [];
    const run = (a, bnd, fn, wMin, wMax) => { let p = a; while (p < bnd - 0.1) { let w = range(r, wMin, wMax); if (bnd - (p + w) < wMin) w = bnd - p; fn(p, p + w); p += w; } };
    const wMin = b.near ? 9 : 14, wMax = b.near ? 19 : 32;
    run(x0, x1, (a, c) => lots.push({ x0: a, x1: c, z0: z1 - range(r, maxDz * 0.65, maxDz), z1, front: 's' }), wMin, wMax);
    run(x0, x1, (a, c) => lots.push({ x0: a, x1: c, z0, z1: z0 + range(r, maxDz * 0.65, maxDz), front: 'n' }), wMin, wMax);
    if (D - 2 * maxDz > 6) {
      run(z0 + maxDz, z1 - maxDz, (a, c) => lots.push({ x0, x1: x0 + range(r, maxDx * 0.6, maxDx), z0: a, z1: c, front: 'w' }), wMin, wMax);
      run(z0 + maxDz, z1 - maxDz, (a, c) => lots.push({ x0: x1 - range(r, maxDx * 0.6, maxDx), x1, z0: a, z1: c, front: 'e' }), wMin, wMax);
    }
    const ix0 = x0 + maxDx + 3, ix1 = x1 - maxDx - 3, iz0 = z0 + maxDz + 3, iz1 = z1 - maxDz - 3;
    if (ix1 - ix0 > 10 && iz1 - iz0 > 8) {
      const n = Math.max(1, Math.round((ix1 - ix0) / 30)), step = (ix1 - ix0) / n;
      for (let k = 0; k < n; k++) if (r() < 0.85) lots.push({ x0: ix0 + k * step + 1.5, x1: ix0 + (k + 1) * step - 1.5, z0: iz0 + 1, z1: iz1 - 1, front: 'interior' });
    }
    return lots.filter((l) => !overlapsReserved(l) && l.x1 - l.x0 > 4 && l.z1 - l.z0 > 4);
  }
  const faceDef = (l, f) => f === 's' ? { a: [l.x0, l.z1], b: [l.x1, l.z1], n: [0, 1] } : f === 'n' ? { a: [l.x1, l.z0], b: [l.x0, l.z0], n: [0, -1] } : f === 'e' ? { a: [l.x1, l.z1], b: [l.x1, l.z0], n: [1, 0] } : { a: [l.x0, l.z0], b: [l.x0, l.z1], n: [-1, 0] };

  function rooftop(r, x0, z0, x1, z1, y, styleKey, detail) {
    const F = FACADES[styleKey], w = x1 - x0, d = z1 - z0, area = w * d, tb = B.get('trim');
    const pc = rgb(F.kind === 'curtain' ? '#3a3f45' : new THREE.Color(F.wall).multiplyScalar(0.92).getStyle());
    const t = 0.28, ph = F.kind === 'curtain' ? 1.2 : 0.9;
    tb.box(x0, y, z0, x1, y + ph, z0 + t, { color: pc }); tb.box(x0, y, z1 - t, x1, y + ph, z1, { color: pc });
    tb.box(x0, y, z0 + t, x0 + t, y + ph, z1 - t, { color: pc }); tb.box(x1 - t, y, z0 + t, x1, y + ph, z1 - t, { color: pc });
    if (area < 40 || !detail) return;
    const n = Math.min(4, 1 + Math.floor(area / 180));
    for (let k = 0; k < n; k++) {
      const bw = range(r, 1.4, Math.min(3.6, w * 0.35)), bd = range(r, 1.2, Math.min(3, d * 0.35)), bh = range(r, 0.9, 1.8);
      const cx = range(r, x0 + 1 + bw / 2, x1 - 1 - bw / 2), cz = range(r, z0 + 1 + bd / 2, z1 - 1 - bd / 2);
      tb.box(cx - bw / 2, y, cz - bd / 2, cx + bw / 2, y + bh, cz + bd / 2, { color: rgb(pick(r, PAL.hvac)) });
    }
    if (r() < 0.5) { const sx = range(r, x0 + 2, x1 - 5), sz = range(r, z0 + 2, z1 - 5); tb.box(sx, y, sz, sx + 3, y + 2.6, sz + 3, { color: pc }); }
    if (F.brick && area > 120 && r() < 0.5) {
      const cx = range(r, x0 + 3, x1 - 3), cz = range(r, z0 + 3, z1 - 3);
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) tb.box(cx + dx * 1.1 - 0.08, y, cz + dz * 1.1 - 0.08, cx + dx * 1.1 + 0.08, y + 2.4, cz + dz * 1.1 + 0.08, { color: rgb('#3b3530') });
      tb.geometry(cyl(cx, y + 2.4, cz, 1.55, 1.6, 3.4, 10), rgb('#7b5b3f'));
      tb.geometry(cone(cx, y + 5.8, cz, 1.75, 1.2, 10, 0), rgb('#4f4134'));
    }
  }

  function building(l, r, { detail, floors, style, storefront, outside }) {
    const F = FACADES[style], set = T.facades[style];
    const fb = B.get(outside ? `f_${style}_out` : `f_${style}`), tb = B.get('trim'), sfKey = outside ? 'storefront_out' : 'storefront';
    const u0 = Math.floor(r() * F.cols) / F.cols, v0 = Math.floor(r() * F.rows) / F.rows;
    let y = Y;
    const shopFaces = storefront ? (l.front === 'interior' ? '' : l.front) : '';
    const groundH = storefront ? 4.6 : 0;
    if (storefront) {
      B.get(sfKey).walls(l.x0, l.z0, l.x1, l.z1, y, y + groundH, sf.tileW, sf.tileH, { u0: Math.floor(r() * 8) / 8, faces: shopFaces });
      fb.walls(l.x0, l.z0, l.x1, l.z1, y, y + groundH, set.tileW, set.tileH, { u0, v0, yBase: y + groundH, faces: 'nsew'.replace(shopFaces, '') });
      tb.box(l.x0 - 0.2, y + groundH, l.z0 - 0.2, l.x1 + 0.2, y + groundH + 0.45, l.z1 + 0.2, { color: rgb(F.kind === 'curtain' ? '#2d3238' : '#d8d0c0') });
      if (detail) {
        const fd = faceDef(l, l.front), len = Math.hypot(fd.b[0] - fd.a[0], fd.b[1] - fd.a[1]);
        const tx = (fd.b[0] - fd.a[0]) / len, tz = (fd.b[1] - fd.a[1]) / len, fab = B.get('fabric');
        for (let s = 0; s + 4 <= len + 0.01; s += 4) {
          if (r() > 0.45) continue;
          const c = rgb(pick(r, PAL.awning)), p0 = s + 0.4, p1 = s + 3.6, out = 1.4;
          const A = [fd.a[0] + tx * p0, fd.a[1] + tz * p0], Bp = [fd.a[0] + tx * p1, fd.a[1] + tz * p1];
          const yTop = y + 3.55, yBot = y + 2.85;
          fab.quad([A[0] + fd.n[0] * out, yBot, A[1] + fd.n[1] * out], [Bp[0] + fd.n[0] * out, yBot, Bp[1] + fd.n[1] * out], [Bp[0], yTop, Bp[1]], [A[0], yTop, A[1]], [[0, 0], [1, 0], [1, 1], [0, 1]], c);
        }
      }
      y += groundH;
    }
    const H = floors * F.floor;
    let top = y + H, mx0 = l.x0, mx1 = l.x1, mz0 = l.z0, mz1 = l.z1;
    if (H > 34 && r() < 0.65) {
      const H1 = Math.round((H * range(r, 0.55, 0.75)) / F.floor) * F.floor;
      fb.walls(l.x0, l.z0, l.x1, l.z1, y, y + H1, set.tileW, set.tileH, { u0, v0, yBase: y });
      tb.box(l.x0 - 0.35, y + H1, l.z0 - 0.35, l.x1 + 0.35, y + H1 + 0.6, l.z1 + 0.35, { color: rgb(F.kind === 'curtain' ? '#3b4046' : '#d2c9b6') });
      B.get(F.kind === 'curtain' ? 'roofDark' : 'roofLight').flat(l.x0, l.z0, l.x1, l.z1, y + H1 + 0.63, 16);
      const s = Math.min(range(r, 2, 4), (l.x1 - l.x0) / 4, (l.z1 - l.z0) / 4);
      mx0 = l.x0 + s; mx1 = l.x1 - s; mz0 = l.z0 + s; mz1 = l.z1 - s;
      fb.walls(mx0, mz0, mx1, mz1, y + H1 + 0.6, top, set.tileW, set.tileH, { u0, v0, yBase: y });
    } else fb.walls(l.x0, l.z0, l.x1, l.z1, y, top, set.tileW, set.tileH, { u0, v0, yBase: y });
    if (F.kind !== 'curtain') { tb.box(mx0 - 0.45, top - 0.1, mz0 - 0.45, mx1 + 0.45, top + 0.7, mz1 + 0.45, { color: rgb(F.brick ? '#cfc6b4' : '#d9d1bf') }); top += 0.7; }
    B.get(r() < 0.1 ? 'grass' : F.kind === 'curtain' ? 'roofDark' : pick(r, F.brick ? ['roofTar', 'roofTar', 'roofDark', 'roofLight'] : ['roofLight', 'roofTar', 'roofDark'])).flat(mx0, mz0, mx1, mz1, top + 0.03, 16);
    rooftop(r, mx0, mz0, mx1, mz1, top, style, detail || r() < 0.3);
    if (detail && F.brick && l.front !== 'interior' && r() < 0.35) {
      const fd = faceDef(l, l.front), len = Math.hypot(fd.b[0] - fd.a[0], fd.b[1] - fd.a[1]);
      if (len > 8) {
        const tx = (fd.b[0] - fd.a[0]) / len, tz = (fd.b[1] - fd.a[1]) / len, p = range(r, 2, len - 6.5), mb = B.get('metal');
        const a = [fd.a[0] + tx * p, fd.a[1] + tz * p], b2 = [fd.a[0] + tx * (p + 4.5), fd.a[1] + tz * (p + 4.5)], dc = rgb('#26282b');
        for (let k = 1; k < floors; k++) {
          const yy = y + k * F.floor - 0.1, ox = fd.n[0] * 1.1, oz = fd.n[1] * 1.1;
          mb.box(Math.min(a[0], b2[0], a[0] + ox), yy, Math.min(a[1], b2[1], a[1] + oz), Math.max(a[0], b2[0], b2[0] + ox), yy + 0.08, Math.max(a[1], b2[1], b2[1] + oz), { color: dc });
        }
      }
    }
    const e = 1.6;
    B.get('ao').quad([l.x0 - e, Y + 0.01, l.z1 + e], [l.x1 + e, Y + 0.01, l.z1 + e], [l.x1 + e, Y + 0.01, l.z0 - e], [l.x0 - e, Y + 0.01, l.z0 - e], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    buildingsInfo.push({ ...l, top, style });
  }

  const STYLES = {
    district: ['limestone', 'greystone', 'brickBrown', 'brickRed', 'brickTan', 'concrete', 'limestone', 'greystone'],
    side: ['brickRed', 'brickBrown', 'brickTan', 'limestone', 'greystone', 'concrete'],
    tall: ['glassBlue', 'glassGreen', 'glassDark', 'limestone', 'greystone', 'concrete'],
  };
  const overlap = (a, b2, m = 1.2) => a.x0 < b2.x1 + m && a.x1 > b2.x0 - m && a.z0 < b2.z1 + m && a.z1 > b2.z0 - m;
  function infill(b, r, lots) {
    // Pack ordinary buildings into the free space left between landmarks and frontage lots, on a
    // jittered 13–17 m grid with 2.5 m service alleys, so the core reads as a dense downtown.
    const { x0, x1, z0, z1 } = b.inner, out = [];
    for (let x = x0; x < x1 - 6; ) {
      const w = Math.min(range(r, 12, 17), x1 - x);
      for (let z = z0; z < z1 - 6; ) {
        const d = Math.min(range(r, 12, 17), z1 - z);
        const l = { x0: x + 1.25, x1: x + w - 1.25, z0: z + 1.25, z1: z + d - 1.25 };
        // snap to the block edge so street fronts stay continuous
        if (l.x0 - x0 < 2) l.x0 = x0; if (x1 - l.x1 < 2) l.x1 = x1; if (l.z0 - z0 < 2) l.z0 = z0; if (z1 - l.z1 < 2) l.z1 = z1;
        const fr = l.z1 >= z1 - 0.01 ? 's' : l.z0 <= z0 + 0.01 ? 'n' : l.x1 >= x1 - 0.01 ? 'e' : l.x0 <= x0 + 0.01 ? 'w' : 'interior';
        if (l.x1 - l.x0 > 6 && l.z1 - l.z0 > 6 && !overlapsReserved(l) && !lots.some((o) => overlap(o, l)) && !out.some((o) => overlap(o, l, 0.2))) out.push({ ...l, front: fr, infill: true });
        z += d;
      }
      x += w;
    }
    return out;
  }
  for (const b of blocks) {
    const r = mulberry32(1000 + blocks.indexOf(b) * 97);
    const cx = (b.slab.x0 + b.slab.x1) / 2, cz = (b.slab.z0 + b.slab.z1) / 2;
    const base = lotsFor(b, r);
    const all = b.district ? [...base, ...infill(b, r, base)] : base;
    for (const l of all) {
      const lx = (l.x0 + l.x1) / 2, lz = (l.z0 + l.z1) / 2;
      B.at(lx, lz, !b.near);
      let floors, style;
      if (b.district) {
        // Ordinary buildings complement the landmarks: mid-rise, muted materials.
        floors = l.front === 'interior' ? 3 + Math.floor(r() * 3) : 4 + Math.floor(r() * 5);
        // keep the north and west promenade in view (camera looks north-west)
        if (l.z0 < DISTRICT.z0 + 30 || l.x0 < DISTRICT.x0 + 30) floors = Math.min(floors, 4);
        style = pick(r, STYLES.district);
      } else {
        const south = lz > PROMENADE.z1, east = lx > PROMENADE.x1, north = lz < PROMENADE.z0;
        if (south && lz < 290) floors = 2 + Math.floor(r() * 3);                       // between camera and route: low
        else if (east && lx < 230 && lz > -300) floors = 3 + Math.floor(r() * 4);
        else if (north && r() < 0.32) floors = 16 + Math.floor(r() * 18);             // skyline to the north
        else floors = 3 + Math.floor(r() * (north ? 9 : 6));
        style = floors > 12 ? pick(r, STYLES.tall) : pick(r, STYLES.side);
      }
      const storefront = l.front !== 'interior' && FACADES[style].kind !== 'curtain' && r() < (b.near ? 0.8 : 0.35);
      building(l, r, { detail: b.near, floors, style, storefront, outside: !b.district });
    }
  }

  phase('buildings');
  /* ---------------- greenways (landscaped buffers inside the promenade) ---------------- */
  const gw = [RESERVED.find((x) => x.id === 'greenway-north'), RESERVED.find((x) => x.id === 'greenway-west')];
  const greenTrees = [];
  for (const g of gw) {
    B.at((g.x0 + g.x1) / 2, (g.z0 + g.z1) / 2).get('grass').flat(g.x0, g.z0, g.x1, g.z1, Y + 0.008, T.grass.tile);
    const horiz = g.x1 - g.x0 > g.z1 - g.z0;
    if (horiz) { for (let x = g.x0 + 6; x < g.x1 - 4; x += 11) if (Math.abs(x - 35) > 8) greenTrees.push({ x, z: (g.z0 + g.z1) / 2 + (x % 2 ? 1 : -1), s: 1, kind: 0 }); }
    else { for (let z = g.z0 + 16; z < g.z1 - 4; z += 11) if (Math.abs(z) > 14) greenTrees.push({ x: (g.x0 + g.x1) / 2, z, s: 1, kind: 1 }); }
  }

  /* ---------------- landmarks + encampment ---------------- */
  const lm = buildLandmarks(B, T, { nightOf, mats, root: group });
  phase('landmarks'); const lmMerge = consolidate(group, night); phase('consolidate');
  buildEncampment(B, T, ENCAMPMENT);

  const furniture = placeFurniture(blocks, B);
  furniture.trees.push(...greenTrees, ...lm.trees);

  phase('encampment+furniture'); const meshes = B.finish(group); phase('merge+upload-prep');
  return { group, meshes, night, blocks, landmarks: lm, furniture, buildingsInfo, materials: mats, atlas, lmMerge, phases };
}

/* ================================== encampment ================================== */
function buildEncampment(B, T, R) {
  const Q = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const r = mulberry32(5150);
  B.at((R.x0 + R.x1) / 2, (R.z0 + R.z1) / 2);
  const fab = () => B.get('fabric'), tb = () => B.get('trim'), mb = () => B.get('metal');
  const W = R.x1 - R.x0, cx = (R.x0 + R.x1) / 2;
  B.get('dirt').flat(R.x0, R.z0 + 0.5, R.x1, R.z1, Y + 0.008, T.dirt.tile);
  // patchy grass and weeds
  for (let k = 0; k < 10; k++) { const x = range(r, R.x0 + 2, R.x1 - 6), z = range(r, R.z0 + 8, R.z1 - 4); B.get('grass').flat(x, z, x + range(r, 2, 5), z + range(r, 1.5, 3), Y + 0.012, T.grass.tile); }
  for (let x = R.x0 + 0.5; x < R.x1 - 0.5; x += 0.8 + r()) B.get('hedge').geometry(sphere(x, Y + 0.12, R.z1 - 0.5 - r() * 0.8, 0.22 + r() * 0.25, 0), [0.09 + r() * 0.04, 0.13 + r() * 0.05, 0.05]);
  // back wall: blank brick party wall of the building behind (gives the camp an edge)
  // chain-link fence on three sides, open towards the sidewalk in two places
  const chain = B.get('chain'), fz = R.z0 + 0.8, post = rgb('#8d9194');
  const fenceX = (x0, x1, z) => { chain.quad([x0, Y, z], [x1, Y, z], [x1, Y + 2.1, z], [x0, Y + 2.1, z], [[x0 / 1.2, 0], [x1 / 1.2, 0], [x1 / 1.2, 1.75], [x0 / 1.2, 1.75]]); for (let x = x0; x <= x1 + 0.01; x += 2.8) mb().box(x - 0.04, Y, z - 0.04, x + 0.04, Y + 2.2, z + 0.04, { color: post }); };
  const gaps = [[cx - 18, cx - 14], [cx + 8, cx + 12]];
  let a = R.x0 + 0.3; for (const [g0, g1] of gaps) { fenceX(a, g0, fz); a = g1; } fenceX(a, R.x1 - 0.3, fz);
  // tarps tied to the fence (privacy screens)
  for (const [x0, x1, c] of [[R.x0 + 1, R.x0 + 7, '#3f5873'], [cx - 6, cx - 1, '#6b6a5c'], [R.x1 - 8, R.x1 - 2, '#4b5a3f']]) fab().quad([x0, Y + 0.2, fz + 0.06], [x1, Y + 0.2, fz + 0.06], [x1, Y + 1.8, fz + 0.06], [x0, Y + 1.8, fz + 0.06], [[0, 0], [1, 0], [1, 1], [0, 1]], rgb(c));
  const cols = ['#2f6aa8', '#3f7a4a', '#c76a2a', '#a58a5a', '#5a6470', '#2c5d8f', '#6e8a3a', '#9a4a2e', '#4a6b7a', '#b8892e', '#3a4f6a'];
  const ridge = (x, z, rot, c, len = 2.3, w = 1.9, h = 1.25) => {
    const sh = new THREE.Shape(); sh.moveTo(-w / 2, 0); sh.lineTo(w / 2, 0); sh.lineTo(0, h); sh.lineTo(-w / 2, 0);
    const g = new THREE.ExtrudeGeometry(sh, { depth: len, bevelEnabled: false }); g.translate(0, 0, -len / 2); g.rotateY(rot); g.translate(x, Y, z); fab().geometry(g, c);
    const d = new THREE.Shape(); d.moveTo(-w * 0.22, 0); d.lineTo(w * 0.22, 0); d.lineTo(0, h * 0.62); d.lineTo(-w * 0.22, 0);
    const dg = new THREE.ShapeGeometry(d); dg.translate(0, 0, len / 2 + 0.02); dg.rotateY(rot); dg.translate(x, Y, z); fab().geometry(dg, rgb('#1d1f22'));
  };
  const dome = (x, z, rot, c, s = 1) => {
    const g = new THREE.CylinderGeometry(0.35 * s, 1.3 * s, 1.2 * s, 6, 1); g.rotateY(rot); g.translate(x, Y + 0.6 * s, z); fab().geometry(g, c);
    const fly = new THREE.ConeGeometry(0.5 * s, 0.25 * s, 6); fly.rotateY(rot); fly.translate(x, Y + 1.32 * s, z); fab().geometry(fly, c.map((v) => v * 0.8));
  };
  // three loose rows of shelters facing a shared lane, like a real encampment
  const spots = [];
  for (let row = 0; row < 3; row++) {
    const z = R.z0 + 9 + row * 8.5;
    for (let x = R.x0 + 4 + (row % 2) * 2.5; x < R.x1 - 3; x += 5.2 + r() * 1.6) { if (row === 1 && Math.abs(x - cx) < 4) continue; spots.push([x + (r() - 0.5), z + (r() - 0.5) * 1.5, (row === 1 ? Math.PI : 0) + (r() - 0.5) * 0.35]); }
  }
  spots.forEach(([x, z, rot], i) => { const c = rgb(cols[i % cols.length]); if (i % 3 === 1) dome(x, z, rot, c, 1.2 + r() * 0.25); else ridge(x, z, rot, c, 2.8 + r() * 0.5, 2.3 + r() * 0.4, 1.45 + r() * 0.25); });
  // two large blue tarp canopies over the shared lane (the camp's landmark silhouette)
  for (const [x0, x1] of [[R.x0 + 14, R.x0 + 26], [R.x1 - 30, R.x1 - 18]]) { const z0 = R.z0 + 13.5, z1 = R.z0 + 19.5, c = rgb('#2f63a6'); fab().quad([x0, Y + 2.9, z1], [x1, Y + 2.9, z1], [x1, Y + 3.6, (z0 + z1) / 2], [x0, Y + 3.6, (z0 + z1) / 2], Q, c); fab().quad([x0, Y + 3.6, (z0 + z1) / 2], [x1, Y + 3.6, (z0 + z1) / 2], [x1, Y + 2.9, z0], [x0, Y + 2.9, z0], Q, c.map((v) => v * 0.85)); for (const x of [x0, x1]) for (const z of [z0, z1]) mb().box(x - 0.05, Y, z - 0.05, x + 0.05, Y + 2.9, z + 0.05, { color: rgb('#6d6a64') }); }
  // tarp lean-tos and a pallet shack
  const lean = (x0, x1, z, hiY, loY, depth, c) => {
    fab().quad([x0, Y + loY, z + depth], [x1, Y + loY, z + depth], [x1, Y + hiY, z], [x0, Y + hiY, z], [[0, 0], [1, 0], [1, 1], [0, 1]], c);
    for (const x of [x0, x1]) mb().box(x - 0.035, Y, z + depth - 0.035, x + 0.035, Y + loY, z + depth + 0.035, { color: rgb('#6d6a64') });
  };
  lean(R.x0 + 2, R.x0 + 9, R.z1 - 3.5, 2.6, 1.6, -3.2, rgb('#4f6680'));
  lean(cx - 3, cx + 4, R.z1 - 3.5, 2.5, 1.5, -3.4, rgb('#6c7a5b'));
  lean(R.x1 - 10, R.x1 - 3, R.z1 - 3.5, 2.7, 1.6, -3, rgb('#7a4f3a'));
  const px = cx + 15, pz = R.z0 + 17;
  for (const [x0, z0, x1, z1] of [[px - 2, pz - 1.6, px + 2, pz - 1.45], [px - 2, pz - 1.6, px - 1.85, pz + 1.6], [px + 1.85, pz - 1.6, px + 2, pz + 1.6]]) tb().box(x0, Y, z0, x1, Y + 1.9, z1, { color: rgb('#8a7354') });
  fab().quad([px - 2.3, Y + 2.05, pz + 2], [px + 2.3, Y + 2.05, pz + 2], [px + 2.3, Y + 2.25, pz - 1.9], [px - 2.3, Y + 2.25, pz - 1.9], [[0, 0], [1, 0], [1, 1], [0, 1]], rgb('#5b6f86'));
  // laundry lines
  for (const [x0, x1, z] of [[cx - 12, cx - 4, R.z0 + 13.2], [cx + 4, cx + 11, R.z0 + 21.6]]) {
    for (const x of [x0, x1]) mb().box(x - 0.04, Y, z - 0.04, x + 0.04, Y + 2.0, z + 0.04, { color: rgb('#5c5a55') });
    mb().box(x0, Y + 1.95, z - 0.01, x1, Y + 1.97, z + 0.01, { color: rgb('#c8c4bb') });
    for (let x = x0 + 0.6; x < x1 - 0.5; x += 1.1) fab().quad([x, Y + 1.25, z], [x + 0.7, Y + 1.25, z], [x + 0.7, Y + 1.95, z], [x, Y + 1.95, z], [[0, 0], [1, 0], [1, 1], [0, 1]], rgb(pick(r, ['#9c4a3a', '#d8d2c4', '#3f5873', '#6b7a52', '#c9a45c'])));
  }
  // shopping carts filled with belongings
  for (let k = 0; k < 6; k++) {
    const x = range(r, R.x0 + 3, R.x1 - 3), z = range(r, R.z0 + 3.5, R.z1 - 5), ang = r() * Math.PI;
    const g = new THREE.BoxGeometry(0.95, 0.5, 0.6); g.translate(0, 0.78, 0); g.rotateY(ang); g.translate(x, Y, z); mb().geometry(g, rgb('#a3a9ae'));
    const f = new THREE.BoxGeometry(0.8, 0.4, 0.5); f.translate(0, 1.0, 0); f.rotateY(ang); f.translate(x, Y, z); tb().geometry(f, rgb(pick(r, ['#5b6b7a', '#7a6a55', '#4e5a4a', '#6d4b3f'])));
  }
  // belongings: crates, bags, coolers, mattresses, blankets, chairs, a cold barrel
  for (let k = 0; k < 26; k++) {
    const x = range(r, R.x0 + 1.5, R.x1 - 1.5), z = range(r, R.z0 + 3, R.z1 - 1.5), t = r();
    if (t < 0.3) { const s = range(r, 0.4, 0.75); tb().box(x - s / 2, Y, z - s / 2, x + s / 2, Y + s, z + s / 2, { color: rgb('#7b6243') }); }
    else if (t < 0.55) tb().box(x - 0.3, Y, z - 0.22, x + 0.3, Y + 0.48, z + 0.22, { color: rgb(pick(r, ['#22262b', '#1f2a36', '#2f2f2a'])) });
    else if (t < 0.65) tb().box(x - 0.35, Y, z - 0.22, x + 0.35, Y + 0.38, z + 0.22, { color: rgb(pick(r, ['#c9cdd2', '#3b6ea5', '#c0392b'])) });
    else if (t < 0.75) tb().box(x - 0.95, Y, z - 0.45, x + 0.95, Y + 0.2, z + 0.45, { color: rgb('#b9b2a2') });
    else if (t < 0.88) fab().quad([x - 0.9, Y + 0.03, z + 0.7], [x + 0.9, Y + 0.03, z + 0.7], [x + 0.9, Y + 0.03, z - 0.7], [x - 0.9, Y + 0.03, z - 0.7], [[0, 0], [1, 0], [1, 1], [0, 1]], rgb(pick(r, ['#7d4a3e', '#46607a', '#6d6a3e', '#8a6d9c'])));
    else { mb().box(x - 0.24, Y + 0.42, z - 0.24, x + 0.24, Y + 0.47, z + 0.24, { color: rgb('#384a5c') }); mb().box(x - 0.24, Y + 0.47, z + 0.19, x + 0.24, Y + 0.9, z + 0.24, { color: rgb('#384a5c') }); }
  }
  mb().geometry(cyl(cx + 2, Y, R.z0 + 17.5, 0.32, 0.32, 0.9, 10), rgb('#5a4636'));
  // trees shading the camp
  for (const [x, z] of spots) B.get('ao').quad([x - 1.8, Y + 0.02, z + 1.8], [x + 1.8, Y + 0.02, z + 1.8], [x + 1.8, Y + 0.02, z - 1.8], [x - 1.8, Y + 0.02, z - 1.8], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  B.global();
}

/* ================================ street furniture ================================ */
function placeFurniture(blocks, B) {
  const trees = [], lamps = [], peds = [], hydrants = [];
  const r = mulberry32(2718);
  const inPromenade = (x, z) => x > PROMENADE.x0 - 0.5 && x < PROMENADE.x1 + 0.5 && z > PROMENADE.z0 - 0.5 && z < PROMENADE.z1 + 0.5 && !(x > DISTRICT.x0 + 0.5 && x < DISTRICT.x1 - 0.5 && z > DISTRICT.z0 + 0.5 && z < DISTRICT.z1 - 0.5);
  const nearEnc = (x, z) => x > ENCAMPMENT.x0 - 2 && x < ENCAMPMENT.x1 + 2 && z > ENCAMPMENT.z0 - 6 && z < ENCAMPMENT.z0 + 1;
  for (const b of blocks) {
    const { slab, near } = b;
    if (!near && r() < 0.45) continue;
    const dTree = near ? 10 : 24, dLamp = near ? 26 : 40;
    const sides = [
      { a: [slab.x0, slab.z1], b: [slab.x1, slab.z1], n: [0, -1], walk: b.walks.s, edge: b.edges.s },
      { a: [slab.x0, slab.z0], b: [slab.x1, slab.z0], n: [0, 1], walk: b.walks.n, edge: b.edges.n },
      { a: [slab.x0, slab.z0], b: [slab.x0, slab.z1], n: [1, 0], walk: b.walks.w, edge: b.edges.w },
      { a: [slab.x1, slab.z0], b: [slab.x1, slab.z1], n: [-1, 0], walk: b.walks.e, edge: b.edges.e },
    ];
    for (const s of sides) {
      if (s.edge || !s.walk) continue;
      const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), tx = (s.b[0] - s.a[0]) / len, tz = (s.b[1] - s.a[1]) / len;
      const at = (t, off) => [s.a[0] + tx * t + s.n[0] * off, s.a[1] + tz * t + s.n[1] * off];
      // Everything sits in a 1.2 m furniture strip at the kerb; the promenade keeps a clear path.
      for (let t = 9 + r() * 3; t < len - 9; t += dTree + (r() - 0.5) * 2) {
        const [x, z] = at(t, 1.0);
        if (nearEnc(x, z)) continue;
        trees.push({ x, z, s: 0.8 + r() * 0.4, kind: r() < 0.5 ? 0 : 1 });
        if (near) B.at(x, z).get('dirt').flat(x - 0.6, z - 0.6, x + 0.6, z + 0.6, Y + 0.01, 2);
      }
      for (let t = 13; t < len - 8; t += dLamp) { const [x, z] = at(t + 4.5, 0.45); lamps.push({ x, z, dir: [-s.n[0], -s.n[1]] }); }
      if (near) for (let t = 20; t < len - 20; t += 50 + r() * 20) { const [x, z] = at(t, 0.6); if (!inPromenade(x, z)) hydrants.push({ x, z }); }
    }
    if (near && !b.edges.w && !b.edges.e && !b.edges.n && !b.edges.s) {
      const off = (k) => b.walks[k] * 0.5 + (b.district && b.lines[k].ring ? 1.2 : 0);
      peds.push({ x0: slab.x0 + off('w'), x1: slab.x1 - off('e'), z0: slab.z0 + off('n'), z1: slab.z1 - off('s'), m: 1.6, district: b.district });
    }
  }
  for (const h of hydrants) { const tb = B.at(h.x, h.z).get('trim'); tb.geometry(cyl(h.x, Y, h.z, 0.16, 0.2, 0.7, 6), rgb('#a8322b')); }
  B.global();
  return { trees, lamps, peds, signals: [] };
}
