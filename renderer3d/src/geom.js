// Geometry batching. All static city geometry is appended to one builder per material and merged
// into a single mesh at the end, so the whole district renders in a few dozen draw calls.
import * as THREE from 'three';

export class Builder {
  constructor(atlas = false) { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = []; this.atlas = atlas; this.rect = []; this.par = []; this.mat = []; this.cur = null; }
  _ext(n) { if (!this.atlas) return; const c = this.cur || DEFAULT_CUR; for (let i = 0; i < n; i++) { this.rect.push(...c.rect); this.par.push(...c.par); this.mat.push(...c.mat); } }
  get count() { return this.pos.length / 3; }
  // Quad a→b→c→d counter-clockwise seen from the front. uv: [[u,v]×4]. color optional [r,g,b].
  quad(a, b, c, d, uv, color) {
    const n = new THREE.Vector3().subVectors(new THREE.Vector3(...b), new THREE.Vector3(...a))
      .cross(new THREE.Vector3().subVectors(new THREE.Vector3(...d), new THREE.Vector3(...a))).normalize();
    const base = this.count;
    for (const [p, t] of [[a, uv[0]], [b, uv[1]], [c, uv[2]], [d, uv[3]]]) {
      this.pos.push(p[0], p[1], p[2]); this.nor.push(n.x, n.y, n.z); this.uv.push(t[0], t[1]);
      const col = color || [1, 1, 1]; this.col.push(col[0], col[1], col[2]);
    }
    this._ext(4);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  // Axis-aligned box. uvMode 'world' maps UVs in metres / scale; faces: which faces to emit.
  box(x0, y0, z0, x1, y1, z1, { scale = 4, top = true, bottom = false, sides = true, color } = {}) {
    const s = scale;
    if (top) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [[x0 / s, -z1 / s], [x1 / s, -z1 / s], [x1 / s, -z0 / s], [x0 / s, -z0 / s]], color);
    if (bottom) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [[0, 0], [1, 0], [1, 1], [0, 1]], color);
    if (sides) {
      const hv = (y) => y / s;
      this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [[x0 / s, hv(y0)], [x1 / s, hv(y0)], [x1 / s, hv(y1)], [x0 / s, hv(y1)]], color); // south
      this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [[-x1 / s, hv(y0)], [-x0 / s, hv(y0)], [-x0 / s, hv(y1)], [-x1 / s, hv(y1)]], color); // north
      this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [[-z1 / s, hv(y0)], [-z0 / s, hv(y0)], [-z0 / s, hv(y1)], [-z1 / s, hv(y1)]], color); // east
      this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [[z0 / s, hv(y0)], [z1 / s, hv(y0)], [z1 / s, hv(y1)], [z0 / s, hv(y1)]], color); // west
    }
  }
  // Facade walls of a rectangular mass with UVs in tile units so windows land on whole floors/bays.
  walls(x0, z0, x1, z1, y0, y1, tileW, tileH, { u0 = 0, v0 = 0, yBase = y0, faces = 'nsew' } = {}) {
    const vA = (y0 - yBase) / tileH + v0, vB = (y1 - yBase) / tileH + v0;
    const W = (len, off) => [off / tileW + u0, (off + len) / tileW + u0];
    const wx = x1 - x0, wz = z1 - z0;
    let off = 0;
    const edge = (f, a, b, len) => { if (faces.includes(f)) { const [ua, ub] = W(len, off); this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], [[ua, vA], [ub, vA], [ub, vB], [ua, vB]]); } off += len; };
    edge('s', [x0, z1], [x1, z1], wx);
    edge('e', [x1, z1], [x1, z0], wz);
    edge('n', [x1, z0], [x0, z0], wx);
    edge('w', [x0, z0], [x0, z1], wz);
  }
  // Facade walls around a closed polygon (points [[x,z],...] counter-clockwise seen from above,
  // i.e. outward normals) with continuous tile UVs.
  wallsPoly(pts, y0, y1, tileW, tileH, { u0 = 0, v0 = 0, yBase = y0, color } = {}) {
    const vA = (y0 - yBase) / tileH + v0, vB = (y1 - yBase) / tileH + v0; let off = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const ua = off / tileW + u0, ub = (off + len) / tileW + u0; off += len;
      this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], [[ua, vA], [ub, vA], [ub, vB], [ua, vB]], color);
    }
  }
  // Horizontal polygon (roof / plaza) with world-space UVs.
  flatPoly(pts, y, scale = 4, color) {
    const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); g.translate(0, y, 0);
    const uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) / scale, uv.getY(k) / scale);
    this.geometry(g, color);
  }
  // Horizontal rectangle at height y with world-space UVs.
  flat(x0, z0, x1, z1, y, scale = 4, color) {
    const s = scale;
    this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [[x0 / s, -z1 / s], [x1 / s, -z1 / s], [x1 / s, -z0 / s], [x0 / s, -z0 / s]], color);
  }
  // Append an arbitrary BufferGeometry (already positioned) — used for cylinders, cones etc.
  geometry(g, color) {
    g = g.index ? g.toNonIndexed() : g;
    const p = g.attributes.position, n = g.attributes.normal, t = g.attributes.uv;
    const base = this.count;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i)); this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.uv.push(t ? t.getX(i) : 0, t ? t.getY(i) : 0);
      const col = color || [1, 1, 1]; this.col.push(col[0], col[1], col[2]);
      this.idx.push(base + i);
    }
    this._ext(p.count);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.atlas) {
      // compact per-vertex material data: 8 + 4 + 4 bytes instead of 44 (normalised integers)
      const n = this.count, rect = new Uint16Array(n * 4), par = new Uint8Array(n * 4), mat = new Uint8Array(n * 4);
      for (let i = 0; i < n * 4; i++) rect[i] = Math.round(Math.min(1, Math.max(0, this.rect[i])) * 65535);
      for (let i = 0; i < n; i++) { par[i * 4] = Math.round(this.par[i * 4] * 255); par[i * 4 + 1] = Math.round(Math.min(1, this.par[i * 4 + 1] / 8) * 255); par[i * 4 + 2] = Math.round(this.par[i * 4 + 2] * 255); par[i * 4 + 3] = Math.round(this.par[i * 4 + 3] * 255); for (let k = 0; k < 3; k++) mat[i * 4 + k] = Math.round(Math.min(1, Math.max(0, this.mat[i * 3 + k])) * 255); }
      g.setAttribute('aRect', new THREE.BufferAttribute(rect, 4, true)); g.setAttribute('aPar', new THREE.BufferAttribute(par, 4, true)); g.setAttribute('aMat', new THREE.BufferAttribute(mat, 4, true));
    }
    g.setIndex(this.idx.length > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : this.idx);
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

function releaseArray() { this.byteSize = this.array.byteLength; this.array = null; }
class AliasHandle {
  constructor(b, cur) { this.b = b; this.cur = cur; }
  get count() { return this.b.count; }
  quad(...a) { this.b.cur = this.cur; return this.b.quad(...a); }
  box(...a) { this.b.cur = this.cur; return this.b.box(...a); }
  walls(...a) { this.b.cur = this.cur; return this.b.walls(...a); }
  wallsPoly(...a) { this.b.cur = this.cur; return this.b.wallsPoly(...a); }
  flatPoly(...a) { this.b.cur = this.cur; return this.b.flatPoly(...a); }
  flat(...a) { this.b.cur = this.cur; return this.b.flat(...a); }
  geometry(...a) { this.b.cur = this.cur; return this.b.geometry(...a); }
}
const DEFAULT_CUR = { rect: [0, 0, 1, 1], par: [0, 1, 0, 0], mat: [1, 0, 0.5] };

// Registry. Real materials own their builders; "aliases" route a legacy material name (e.g.
// f_brickRed, roofTar, trim) to the shared ATLAS material with a per-vertex cell + parameters,
// so the whole static city collapses to one material. Geometry is merged per (material, region).
// Regions: the central district plus the 8 surrounding areas (3×3), so zoomed-in views cull
// everything off-screen while the home view needs only ~9 draws for all static geometry.
export function regionOf(x, z) { const cx = x < -112 ? 0 : x > 112 ? 2 : 1, cz = z < -160 ? 0 : z > 160 ? 2 : 1; return `${cx},${cz}`; }
export class Batches {
  constructor() { this.map = new Map(); this.alias = new Map(); this.chunk = 'g'; this.far = false; }
  add(key, material, opts = {}) { if (!this.map.has(key)) this.map.set(key, { material, opts, parts: new Map(), atlas: !!opts.atlas }); return this; }
  addAlias(key, target, cur, far = null) { this.alias.set(key, { target, cur, far }); return this; }
  at(x, z, far = false) { this.chunk = regionOf(x, z); this.far = far; return this; }
  global() { this.chunk = 'g'; this.far = false; return this; }
  part(key) {
    const e = this.map.get(key); if (!e) throw new Error(`Unknown batch ${key}`);
    const id = e.opts.global ? 'g' : this.chunk;
    if (!e.parts.has(id)) e.parts.set(id, new Builder(e.atlas));
    return e.parts.get(id);
  }
  get(key) {
    const al = this.alias.get(key);
    if (!al) return this.part(key);
    const b = this.part(this.far && al.far ? al.far : al.target);
    // a cached handle per (alias, builder): every call through it uses this alias's cell/params
    let h = b.handles?.get(key);
    if (!h) { h = new AliasHandle(b, al.cur); (b.handles ||= new Map()).set(key, h); }
    return h;
  }
  finish(parent) {
    const meshes = [];
    for (const [key, { material, opts, parts }] of this.map) for (const [id, builder] of parts) {
      if (!builder.count) continue;
      const mesh = new THREE.Mesh(builder.build(), material);
      mesh.name = `${key}@${id}`; mesh.castShadow = opts.cast !== false; mesh.receiveShadow = opts.receive !== false;
      mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      // static geometry: free the CPU copy once it is on the GPU (bounds are already computed)
      for (const a of Object.values(mesh.geometry.attributes)) a.onUpload(releaseArray);
      mesh.geometry.index?.onUpload(releaseArray);
      mesh.frustumCulled = id !== 'g';
      if (opts.renderOrder) mesh.renderOrder = opts.renderOrder;
      parent.add(mesh); meshes.push(mesh);
    }
    // drop every builder's JS arrays: closures elsewhere may keep this registry alive
    for (const e of this.map.values()) e.parts.clear();
    this.alias.clear();
    return meshes;
  }
}

// Pre-positioned primitive helpers (return geometry translated into place).
export function cyl(x, y, z, rTop, rBot, h, seg = 10, open = false) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open); g.translate(x, y + h / 2, z); return g;
}
export function cone(x, y, z, r, h, seg = 4, rot = Math.PI / 4) {
  const g = new THREE.ConeGeometry(r, h, seg); g.rotateY(rot); g.translate(x, y + h / 2, z); return g;
}
export function sphere(x, y, z, r, d = 1) { const g = new THREE.IcosahedronGeometry(r, d); g.translate(x, y, z); return g; }
export function boxG(x0, y0, z0, x1, y1, z1) { const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0); g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); return g; }
