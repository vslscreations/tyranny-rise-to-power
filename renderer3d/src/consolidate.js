// Draw-call consolidation for hand-built landmark parts.
// Landmarks are authored as individual meshes (signs, neon strips, billboard frames, washes) because
// that keeps the art code readable. Once built, this pass bakes every static one into a handful of
// merged meshes:
//   solid  – untextured standard materials → 1 mesh, per-vertex colour/roughness/metalness/emission
//   decal  – canvas-textured signs/logos   → packed into a sign atlas, 1 mesh per blend state
//   glow   – additive night washes/glows   → packed into a glow atlas, 1 mesh
// Day/night intensities move from per-material uniforms to per-vertex (day, night) pairs driven by a
// single shared uNight uniform, so the night switch is one uniform write instead of ~60.
// Meshes flagged userData.dynamic (animated, blinking, live content) are left untouched.
import * as THREE from 'three';
import { releaseAfterUpload } from './atlas.js';

export const NIGHT = { uNight: { value: 0 } };
const EMPTY = new THREE.Matrix4();

function nightPair(night, mat, prop, fallback) {
  const e = night.find((n) => n.mat === mat && n.prop === prop);
  return e ? [e.day, e.night] : [fallback, fallback];
}

function pack(images, maxW = 4096, pad = 8) {
  // shelf packer; scales everything down uniformly until it fits in maxW × maxW
  // Signs are authored at 1–1.5k px; 0.6× keeps about 1 texel per device pixel at the closest zoom
  // (5×) at the mobile DPR cap of 2, while cutting the sign-atlas memory by ~2.5×.
  for (let scale = 0.6; scale > 0.1; scale *= 0.8) {
    const items = images.map((img, i) => ({ i, w: Math.ceil(img.width * scale) + pad * 2, h: Math.ceil(img.height * scale) + pad * 2 })).sort((a, b) => b.h - a.h);
    let x = 0, y = 0, rowH = 0, ok = true; const pos = [];
    for (const it of items) {
      if (it.w > maxW) { ok = false; break; }
      if (x + it.w > maxW) { x = 0; y += rowH; rowH = 0; }
      pos[it.i] = { x: x + pad, y: y + pad, w: it.w - pad * 2, h: it.h - pad * 2 }; x += it.w; rowH = Math.max(rowH, it.h);
    }
    const H = y + rowH;
    if (ok && H <= maxW) {
      // WebGL2 mipmaps non-power-of-two textures, so the atlas is only as large as its content
      const W = Math.min(maxW, Math.ceil(Math.max(...pos.map((p) => p.x + p.w + pad)) / 4) * 4);
      const Hp = Math.ceil(H / 4) * 4;
      const c = document.createElement('canvas'); c.width = W; c.height = Hp; const g = c.getContext('2d');
      images.forEach((img, i) => { const p = pos[i]; g.drawImage(img, p.x, p.y, p.w, p.h); });
      // uv rect (u0, v0, du, dv) with v measured from the bottom (flipY upload)
      const rects = pos.map((p) => [(p.x + 0.5) / W, (Hp - p.y - p.h + 0.5) / Hp, (p.w - 1) / W, (p.h - 1) / Hp]);
      return { canvas: c, rects };
    }
  }
  throw new Error('sign atlas overflow');
}

// Flatten one mesh into plain arrays in world space.
function bake(mesh) {
  let g = mesh.geometry.clone();
  if (g.index) g = g.toNonIndexed();
  if (!g.attributes.normal) g.computeVertexNormals();
  g.applyMatrix4(mesh.matrixWorld);
  // mirrored transforms flip winding; keep front faces
  if (mesh.matrixWorld.determinant() < 0) { const p = g.attributes.position.array, n = g.attributes.normal.array, u = g.attributes.uv?.array; for (let i = 0; i < p.length / 9; i++) for (const arr of [p, n]) for (let k = 0; k < 3; k++) { const t = arr[i * 9 + 3 + k]; arr[i * 9 + 3 + k] = arr[i * 9 + 6 + k]; arr[i * 9 + 6 + k] = t; } if (u) for (let i = 0; i < u.length / 6; i++) for (let k = 0; k < 2; k++) { const t = u[i * 6 + 2 + k]; u[i * 6 + 2 + k] = u[i * 6 + 4 + k]; u[i * 6 + 4 + k] = t; } }
  return g;
}

class Acc {
  constructor() { this.a = {}; }
  push(name, size, values, n) { (this.a[name] ||= { size, data: [] }); const d = this.a[name].data; if (values.length === size) for (let i = 0; i < n; i++) d.push(...values); else d.push(...values); }
  geometry() { const g = new THREE.BufferGeometry(); for (const [k, { size, data }] of Object.entries(this.a)) g.setAttribute(k, new THREE.Float32BufferAttribute(data, size)); g.computeBoundingSphere(); g.computeBoundingBox(); return g; }
  get count() { return this.a.position ? this.a.position.data.length / 3 : 0; }
}

const lin = (c) => [c.r, c.g, c.b];

export function consolidate(root, night, { castShadow = true } = {}) {
  root.updateMatrixWorld(true);
  const solid = [], decal = [], glow = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.userData.dynamic) return;
    for (let p = o.parent; p && p !== root; p = p.parent) if (p.userData.dynamic) return;
    const m = o.material; if (Array.isArray(m)) return;
    if (m.isMeshStandardMaterial && !m.map && !m.emissiveMap && !m.normalMap && !m.transparent) solid.push(o);
    else if (m.isMeshStandardMaterial && m.map && (!m.emissiveMap || m.emissiveMap === m.map) && m.map.image instanceof HTMLCanvasElement && m.map.wrapS !== THREE.RepeatWrapping && !m.normalMap) {
      const uv = o.geometry.attributes.uv; let ok = !!uv; if (ok) for (let i = 0; i < uv.count; i++) { const u = uv.getX(i), v = uv.getY(i); if (u < -0.001 || u > 1.001 || v < -0.001 || v > 1.001) { ok = false; break; } }
      if (ok) decal.push(o);
    } else if (m.isMeshBasicMaterial && m.blending === THREE.AdditiveBlending && m.map && m.map.image instanceof HTMLCanvasElement && !m.vertexColors) glow.push(o);
  });
  const consumed = new Set(), out = [];

  /* ---- solid ---- */
  if (solid.length) {
    const A = new Acc();
    for (const o of solid) {
      const m = o.material, g = bake(o), n = g.attributes.position.count;
      A.push('position', 3, g.attributes.position.array, n); A.push('normal', 3, g.attributes.normal.array, n);
      A.push('color', 3, lin(m.color), n); A.push('aRM', 2, [m.roughness, m.metalness], n);
      A.push('aEm', 3, lin(m.emissive), n); A.push('aDN', 2, nightPair(night, m, 'emissiveIntensity', m.emissiveIntensity), n);
      consumed.add(o); g.dispose();
    }
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 1.1 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = NIGHT.uNight;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aRM; attribute vec3 aEm; attribute vec2 aDN; varying vec2 vRM; varying vec3 vEm; varying vec2 vDN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM; vEm = aEm; vDN = aDN;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight; varying vec2 vRM; varying vec3 vEm; varying vec2 vDN;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vEm * mix(vDN.x, vDN.y, uNight);');
    };
    mat.customProgramCacheKey = () => 'lmSolid';
    const me = new THREE.Mesh(A.geometry(), mat); me.name = 'landmarkSolid'; me.castShadow = castShadow; me.receiveShadow = true; out.push(me);
  }

  /* ---- decal (sign atlas) ---- */
  const texList = [], texIndex = new Map();
  const texOf = (t) => { if (!texIndex.has(t)) { texIndex.set(t, texList.length); texList.push(t); } return texIndex.get(t); };
  for (const o of decal) texOf(o.material.map);
  for (const o of glow) texOf(o.material.map);
  let atlas = null;
  if (texList.length) {
    atlas = pack(texList.map((t) => t.image));
    const tex = new THREE.CanvasTexture(atlas.canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.minFilter = THREE.LinearMipmapLinearFilter;
    atlas.texture = tex; releaseAfterUpload(tex);
  }
  const groups = new Map();
  for (const o of decal) {
    const m = o.material, key = `${m.transparent}|${m.side}|${m.polygonOffset ? m.polygonOffsetFactor : 0}|${m.depthWrite}`;
    if (!groups.has(key)) groups.set(key, { proto: m, list: [] });
    groups.get(key).list.push(o);
  }
  for (const [key, { proto, list }] of groups) {
    const A = new Acc();
    for (const o of list) {
      const m = o.material, g = bake(o), n = g.attributes.position.count, rc = atlas.rects[texIndex.get(m.map)], uv = g.attributes.uv.array, ruv = new Float32Array(uv.length);
      for (let i = 0; i < n; i++) { ruv[i * 2] = rc[0] + uv[i * 2] * rc[2]; ruv[i * 2 + 1] = rc[1] + uv[i * 2 + 1] * rc[3]; }
      A.push('position', 3, g.attributes.position.array, n); A.push('normal', 3, g.attributes.normal.array, n); A.push('uv', 2, ruv, n);
      A.push('color', 3, lin(m.color), n); A.push('aRM', 2, [m.roughness, m.metalness], n);
      A.push('aDN', 2, m.emissiveMap ? nightPair(night, m, 'emissiveIntensity', m.emissiveIntensity) : [0, 0], n);
      consumed.add(o); g.dispose();
    }
    const mat = new THREE.MeshStandardMaterial({ map: atlas.texture, emissiveMap: atlas.texture, emissive: 0xffffff, emissiveIntensity: 1, vertexColors: true, transparent: proto.transparent, alphaTest: proto.transparent ? 0.02 : 0, side: proto.side, depthWrite: proto.depthWrite, polygonOffset: proto.polygonOffset, polygonOffsetFactor: proto.polygonOffsetFactor, polygonOffsetUnits: proto.polygonOffsetUnits });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = NIGHT.uNight;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aRM; attribute vec2 aDN; varying vec2 vRM; varying vec2 vDN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM; vDN = aDN;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight; varying vec2 vRM; varying vec2 vDN;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= mix(vDN.x, vDN.y, uNight);');
    };
    mat.customProgramCacheKey = () => 'lmDecal';
    const me = new THREE.Mesh(A.geometry(), mat); me.name = `landmarkSigns:${key}`; me.renderOrder = proto.transparent ? 1 : 0; out.push(me);
  }

  /* ---- glow ---- */
  if (glow.length) {
    const A = new Acc();
    for (const o of glow) {
      const m = o.material, g = bake(o), n = g.attributes.position.count, rc = atlas.rects[texIndex.get(m.map)], uv = g.attributes.uv.array, ruv = new Float32Array(uv.length);
      for (let i = 0; i < n; i++) { ruv[i * 2] = rc[0] + uv[i * 2] * rc[2]; ruv[i * 2 + 1] = rc[1] + uv[i * 2 + 1] * rc[3]; }
      A.push('position', 3, g.attributes.position.array, n); A.push('uv', 2, ruv, n); A.push('color', 3, lin(m.color), n);
      A.push('aDN', 2, nightPair(night, m, 'opacity', m.opacity), n);
      consumed.add(o); g.dispose();
    }
    const mat = new THREE.MeshBasicMaterial({ map: atlas.texture, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = NIGHT.uNight;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aDN; varying vec2 vDN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvDN = aDN;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight; varying vec2 vDN;')
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse, mix(vDN.x, vDN.y, uNight) );');
    };
    mat.customProgramCacheKey = () => 'lmGlow';
    const me = new THREE.Mesh(A.geometry(), mat); me.name = 'landmarkGlow'; me.renderOrder = 2; out.push(me);
  }

  // remove consumed meshes, their night entries and GPU resources
  const mats = new Set(), texs = new Set();
  for (const o of consumed) { o.parent.remove(o); o.geometry.dispose(); mats.add(o.material); }
  for (const m of mats) { if (m.map) texs.add(m.map); if (m.emissiveMap) texs.add(m.emissiveMap); m.dispose(); }
  // textures still referenced by a kept mesh stay alive
  root.traverse((o) => { if (o.material) for (const k of ['map', 'emissiveMap']) texs.delete(o.material[k]); });
  for (const t of texs) t.dispose();
  for (let i = night.length - 1; i >= 0; i--) if (mats.has(night[i].mat)) night.splice(i, 1);
  // drop empty groups left behind
  const empties = []; root.traverse((o) => { if (o.isGroup && o !== root && o.children.length === 0) empties.push(o); });
  for (const e of empties) e.parent?.remove(e);
  for (const me of out) { me.matrixAutoUpdate = false; root.add(me); }
  if (!night.some((n) => n.mat === NIGHT.uNight)) night.push({ mat: NIGHT.uNight, prop: 'value', day: 0, night: 1 });
  return { meshes: out, merged: consumed.size, atlasSize: atlas ? [atlas.canvas.width, atlas.canvas.height] : null };
}
