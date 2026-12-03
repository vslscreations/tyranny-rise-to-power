// World texture atlas: every facade style, storefronts, roofs, ground surfaces and solid material
// swatches (gold, water, trim…) packed into three atlases so almost the entire static city renders
// with ONE material (one draw call per spatial chunk instead of ~25).
//   colour atlas      RGB = albedo (sRGB), full resolution
//   normal atlas      RGB = tangent normal, A = roughness           (half resolution)
//   emissive atlas    RGB = night emission (pre-scaled), A = metalness (half resolution)
// Tiles repeat inside their cell via a shader that wraps UVs with fract() and samples with
// textureGrad (correct mip selection, clamped so mips never bleed across the 16 px gutters).
import * as THREE from 'three';
import { textures, FACADES, ATLAS_TEXTURE_KEYS, textureMeta, installTextureMeta } from './textures.js';
import { readAtlasCache, writeAtlasCache } from './atlas-cache.js';

export const MAX_EMISSIVE = 1.2;          // material emissiveIntensity at night; cells store value / MAX
const CELL = 512, GUT = 16, INNER = CELL - 2 * GUT, COLS = 7;

export function releaseAfterUpload(t) {
  const im = t.image; t.userData.size = [im.width, im.height];
  t.onUpdate = () => { if (im instanceof HTMLCanvasElement) { im.width = 1; im.height = 1; } else if (im && im.data) im.data = null; else im?.close?.(); t.onUpdate = null; };
}
function packedTex(out, hw, hh) {
  const t = new THREE.DataTexture(out, hw, hh, THREE.RGBAFormat); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true; return t;
}
function colorTexture(img, bitmap = false) {
  const t = bitmap ? new THREE.Texture(img) : new THREE.CanvasTexture(img);
  if (bitmap) { t.flipY = false; t.needsUpdate = true; }   // ImageBitmap: decoded pre-flipped
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
}
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
// Draw a tile into a cell with wrapped gutters so filtering at the cell edge sees the tile's own texels.
function drawTile(g, src, cx, cy, size, gut, inner) {
  g.save(); g.beginPath(); g.rect(cx, cy, size, size); g.clip();
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) g.drawImage(src, cx + gut + dx * inner, cy + gut + dy * inner, inner, inner);
  g.restore();
}
const solid = (hex) => { const c = canvas(4, 4), g = c.getContext('2d'); g.fillStyle = hex; g.fillRect(0, 0, 4, 4); return c; };
const grey = (v) => solid(`rgb(${v},${v},${v})`);
const FLAT_N = solid('#8080ff');

// Built in steps so the idle-time prewarm can spread the ~0.4 s of canvas work over idle slices;
// buildAtlas() runs the same steps back to back. Identical output either way.
function* atlasSteps() {
  const T = textures();
  const cells = [];
  const add = (key, { color, normal = FLAT_N, rough = 1, roughMap = null, metal = 0, emissive = null, emissiveScale = 1 }) => cells.push({ key, color, normal, rough, roughMap, metal, emissive, emissiveScale });
  const SPECIAL_NIGHT = { tower: 0.55, presGlass: 0.42, techGlass: 0.85, moneyGlass: 0.8, newsGlass: 0.85, clubPanel: 1.1, casino: 0.95 };
  for (const [k, set] of Object.entries(T.facades)) {
    const glass = FACADES[k].kind === 'curtain';
    add(`f_${k}`, { color: set.map.image, normal: set.normalMap.image, roughMap: set.roughnessMap.image, metal: glass ? 0.35 : 0, emissive: set.emissiveMap.image, emissiveScale: (SPECIAL_NIGHT[k] ?? (glass ? 0.62 : 0.7)) / MAX_EMISSIVE });
  }
  const sf = T.storefront; add('storefront', { color: sf.map.image, normal: sf.normalMap.image, roughMap: sf.roughnessMap.image, emissive: sf.emissiveMap.image, emissiveScale: 1.05 / MAX_EMISSIVE });
  add('roofLight', { color: T.roofLight.map.image, rough: 0.95 }); add('roofDark', { color: T.roofDark.map.image, rough: 0.95 }); add('roofTar', { color: T.roofTar.map.image, rough: 0.95 });
  add('asphalt', { color: T.asphalt.map.image, rough: 0.92 });
  add('sidewalk', { color: T.sidewalk.map.image, normal: T.sidewalk.normalMap.image, rough: 0.9 });
  add('promenade', { color: T.promenade.map.image, normal: T.promenade.normalMap.image, rough: 0.88 });
  add('plaza', { color: T.plaza.map.image, rough: 0.75 });
  add('grass', { color: T.grass.map.image, rough: 1 }); add('dirt', { color: T.dirt.map.image, rough: 1 });
  add('white', { color: solid('#ffffff'), rough: 1 });                                          // vertex-coloured trim/metal/hedge/paint
  add('gold', { color: solid('#c9a25c'), rough: 0.3, metal: 1, emissive: solid('#6b4a1a'), emissiveScale: 0.55 / MAX_EMISSIVE });
  add('water', { color: solid('#3f6f86'), rough: 0.05, metal: 0.2, emissive: solid('#1a3a50'), emissiveScale: 0.9 / MAX_EMISSIVE });
  add('violet', { color: solid('#7b5cc4'), rough: 0.35, metal: 0.3, emissive: solid('#4a2c8a'), emissiveScale: 0.9 / MAX_EMISSIVE });
  add('lampHead', { color: solid('#777777'), rough: 0.5, emissive: solid('#ffd9a0'), emissiveScale: 1 });

  const rows = Math.ceil(cells.length / COLS), W = COLS * CELL, H = rows * CELL;
  const C = canvas(W, H), cg = C.getContext('2d');
  const hw = W / 2, hh = H / 2, hc = CELL / 2, hg = GUT / 2, hi = INNER / 2;
  const N = canvas(hw, hh), ng = N.getContext('2d'), R = canvas(hw, hh), rg = R.getContext('2d');
  const E = canvas(hw, hh), eg = E.getContext('2d'), M = canvas(hw, hh), mg = M.getContext('2d');
  eg.fillStyle = '#000'; eg.fillRect(0, 0, hw, hh);
  const rects = {}, info = {};
  for (let i = 0; i < cells.length; i++) {
    if (i % 4 === 0) yield;
    const c = cells[i];
    const col = i % COLS, row = Math.floor(i / COLS), x = col * CELL, y = row * CELL;
    drawTile(cg, c.color, x, y, CELL, GUT, INNER);
    drawTile(ng, c.normal, x / 2, y / 2, hc, hg, hi);
    drawTile(rg, c.roughMap || grey(Math.round(c.rough * 255)), x / 2, y / 2, hc, hg, hi);
    if (c.roughMap) { rg.save(); rg.globalCompositeOperation = 'multiply'; rg.fillStyle = `rgb(${c.rough * 255},${c.rough * 255},${c.rough * 255})`; rg.fillRect(x / 2, y / 2, hc, hc); rg.restore(); }
    mg.fillStyle = `rgb(${Math.round(c.metal * 255)},0,0)`; mg.fillRect(x / 2, y / 2, hc, hc);
    if (c.emissive) { eg.save(); eg.globalAlpha = 1; drawTile(eg, c.emissive, x / 2, y / 2, hc, hg, hi); if (c.emissiveScale < 1) { eg.globalCompositeOperation = 'multiply'; const s = Math.round(Math.pow(c.emissiveScale, 1 / 2.2) * 255); /* sRGB cell: scale in linear light */ eg.fillStyle = `rgb(${s},${s},${s})`; eg.fillRect(x / 2, y / 2, hc, hc); } eg.restore(); }
    // UV rect of the inner tile (v measured from the bottom, matching flipY uploads)
    rects[c.key] = [(x + GUT) / W, (H - (y + GUT + INNER)) / H, INNER / W, INNER / H];
    // detail = has a normal / roughness texture; other cells skip that fetch and use constants
    info[c.key] = { rough: c.rough, metal: c.metal, detail: c.normal !== FLAT_N || !!c.roughMap, emissive: !!c.emissive };
  }
  yield;
  // pack (normal RGB + roughness A) and (emission RGB + metalness A) without canvas premultiply loss
  const pack = (rgbC, aC) => {
    const a = rgbC.getContext('2d').getImageData(0, 0, hw, hh).data, b = aC.getContext('2d').getImageData(0, 0, hw, hh).data, out = new Uint8Array(hw * hh * 4);
    for (let y = 0; y < hh; y++) { const sy = (hh - 1 - y) * hw * 4, dy = y * hw * 4; for (let x = 0; x < hw * 4; x += 4) { out[dy + x] = a[sy + x]; out[dy + x + 1] = a[sy + x + 1]; out[dy + x + 2] = a[sy + x + 2]; out[dy + x + 3] = b[sy + x]; } }
    return packedTex(out, hw, hh);
  };
  const colorTex = colorTexture(C);
  const normalTex = pack(N, R);
  yield;
  const emisTex = pack(E, M); emisTex.colorSpace = THREE.SRGBColorSpace;
  const bytes = W * H * 4 * 1.33 + 2 * hw * hh * 4 * 1.33;
  // what the persistent cache needs (taken before the GPU upload frees the CPU copies)
  const meta = Object.fromEntries(ATLAS_TEXTURE_KEYS.map((k) => [k, textureMeta(k)]));
  const source = { C, normal: normalTex.image.data, emis: emisTex.image.data, W, H, hw, hh, meta };
  // once uploaded, drop the CPU copies (≈ 54 MB of canvas/array memory); GPU copies stay
  for (const t of [colorTex, normalTex, emisTex]) releaseAfterUpload(t);
  // the per-style canvases are no longer needed on the GPU; release their textures
  for (const set of [...Object.values(T.facades), T.storefront]) for (const t of [set.map, set.normalMap, set.roughnessMap, set.emissiveMap]) if (t) { t.dispose(); t.image = null; }   // CPU canvases too
  return { colorTex, normalTex, emisTex, rects, info, size: [W, H], bytes, source };
}
function fromCache(c) {
  const colorTex = colorTexture(c.bitmap, true), normalTex = packedTex(c.normal, c.hw, c.hh), emisTex = packedTex(c.emis, c.hw, c.hh);
  emisTex.colorSpace = THREE.SRGBColorSpace;
  for (const t of [colorTex, normalTex, emisTex]) releaseAfterUpload(t);
  return { colorTex, normalTex, emisTex, rects: c.rects, info: c.info, size: [c.W, c.H], bytes: c.W * c.H * 4 * 1.33 + 2 * c.hw * c.hh * 4 * 1.33, cached: true };
}
// Snapshot a freshly generated atlas for the persistent cache. toBlob() copies the canvas now and
// encodes off the main thread; the write itself waits until the page is idle.
function saveLater(a) {
  const s = a.source; delete a.source;
  if (!s || typeof s.C.toBlob !== 'function' || !globalThis.indexedDB) return;
  const color = new Promise((resolve) => { try { s.C.toBlob(resolve, 'image/png'); } catch { resolve(null); } });
  const rec = { color, normal: s.normal, emis: s.emis, W: s.W, H: s.H, hw: s.hw, hh: s.hh, rects: a.rects, info: a.info, meta: s.meta };
  const idle = globalThis.requestIdleCallback || ((f) => setTimeout(f, 3000));
  idle(() => { void writeAtlasCache(rec); }, { timeout: 10000 });
}
function runSteps(it) { for (;;) { const r = it.next(); if (r.done) return r.value; } }
export function buildAtlas() { return runSteps(atlasSteps()); }

// Idle-time prewarm: one atlas prepared ahead of the first build, consumed by takeAtlas().
let PREBUILT = null, BUILDING = null;
// Persistent cache first: decoding happens off the main thread, so this is cheap even during sign-in.
// On a hit the atlas-only procedural textures are not generated at all (only their tile sizes are kept).
let CACHE_TRIED = null;
export function loadCachedAtlas() {
  if (PREBUILT) return Promise.resolve(true);
  return CACHE_TRIED || (CACHE_TRIED = readAtlasCache().then((c) => {
    if (!c || PREBUILT || BUILDING) { c?.bitmap?.close?.(); return !!PREBUILT; }
    if (!installTextureMeta(c.meta)) { c.bitmap.close?.(); return false; }
    PREBUILT = fromCache(c); return true;
  }));
}
export async function prewarmAtlas(wait) {
  if (PREBUILT) return true;
  const it = BUILDING || (BUILDING = atlasSteps());
  for (;;) {
    if ((await wait()) === false) return false;
    if (BUILDING !== it) return !!PREBUILT;            // taken or reset meanwhile
    const r = it.next();
    if (r.done) { PREBUILT = r.value; BUILDING = null; return true; }
  }
}
export function atlasReady() { return !!PREBUILT; }
// The build uses the prewarmed atlas when there is one (finishing a half-built one synchronously).
export function takeAtlas() {
  if (PREBUILT) { const a = PREBUILT; PREBUILT = null; if (a.source) saveLater(a); return a; }
  if (BUILDING) { const it = BUILDING; BUILDING = null; const a = runSteps(it); saveLater(a); return a; }
  const a = buildAtlas(); saveLater(a); return a;
}
// Dropped with the textures (teardown / context loss): the next build starts from scratch.
export function resetAtlas() {
  if (PREBUILT) for (const t of [PREBUILT.colorTex, PREBUILT.normalTex, PREBUILT.emisTex]) t.dispose();
  PREBUILT = null; BUILDING = null; CACHE_TRIED = null;
}

// Atlas material: MeshStandardMaterial + per-vertex cell rect, material params, AO, cutaway.
//   aRect = (u0, v0, du, dv)          aPar = (aoStrength, aoHeight, lit, cutaway)
//   aMat  = (roughness, metalness, detail flag, –); all stored as normalised integers. Reflection strength follows
//   scene.environmentIntensity exactly as v0.4's materials did.
export function atlasMaterial(atlas, CUT) {
  const m = new THREE.MeshStandardMaterial({ map: atlas.colorTex, normalMap: atlas.normalTex, emissiveMap: atlas.emisTex, emissive: 0xffffff, emissiveIntensity: 0, roughness: 1, metalness: 0, vertexColors: true });
  m.normalScale.set(0.9, 0.9);
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, CUT);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aRect; attribute vec4 aPar; attribute vec4 aMat;\nvarying vec4 vRect; varying vec4 vPar; varying vec3 vMat; varying float vAoY; varying vec3 vViewP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRect = aRect; vPar = vec4(aPar.x, aPar.y * 8.0, aPar.zw); vMat = aMat.xyz;\nvec4 aoW = modelMatrix * vec4(transformed, 1.0); vAoY = aoW.y; vViewP = (viewMatrix * aoW).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec4 vRect; varying vec4 vPar; varying vec3 vMat; varying float vAoY; varying vec3 vViewP;
uniform vec4 uCut; uniform float uCutR;
vec2 gA, gDx, gDy;            // atlas coordinate + clamped gradients, computed once per fragment
void atlasSetup(vec2 uv) {
  gA = vRect.xy + fract(uv) * vRect.zw;
  gDx = dFdx(uv) * vRect.zw; gDy = dFdy(uv) * vRect.zw;
  // Cells are 512 px and power-of-two aligned, so box-filtered mips never mix neighbouring cells up
  // to level 5 (32 px footprint); clamp the footprint there so distant tiles still get proper mips.
  float lim = ${(32 / atlas.size[0]).toFixed(6)};
  gDx *= min(1.0, lim / max(length(gDx), 1e-7)); gDy *= min(1.0, lim / max(length(gDy), 1e-7));
}
vec4 atlasTex(sampler2D t) { return textureGrad(t, gA, gDx, gDy); }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  if (vPar.w > 0.5 && uCut.w > 0.5) {
    float r = length(vViewP.xy - uCut.xy);
    if (r < uCutR && vViewP.z > uCut.z + 2.0) {
      vec2 q = mod(floor(gl_FragCoord.xy), 4.0); float bayer = mod(q.x * 2.0 + q.y * 3.0, 4.0) / 4.0;
      if (bayer < 0.82 * smoothstep(uCutR, uCutR * 0.55, r)) discard;
    }
  }`)
      .replace('#include <map_fragment>', 'atlasSetup(vMapUv);\n' + THREE.ShaderChunk.map_fragment.replace('texture2D( map, vMapUv )', 'atlasTex( map )'))
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= mix(1.0 - vPar.x, 1.0, smoothstep(0.1, vPar.y, vAoY));')
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replaceAll('texture2D( normalMap, vNormalMapUv )', 'nrmTexel'))
      .replace('#include <roughnessmap_fragment>', 'vec4 nrmTexel = vMat.z > 0.5 ? atlasTex( normalMap ) : vec4(0.5, 0.5, 1.0, 1.0); float roughnessFactor = roughness * vMat.x * nrmTexel.a;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.y;')
      .replace('#include <emissivemap_fragment>', 'vec3 emisTexel = vec3(0.0);\n if (vPar.z > 0.0 && totalEmissiveRadiance.r > 0.0) emisTexel = atlasTex( emissiveMap ).rgb;   // fetched only for lit cells at night\n totalEmissiveRadiance *= emisTexel * vPar.z;');
  };
  m.customProgramCacheKey = () => 'cityAtlas';
  return m;
}
