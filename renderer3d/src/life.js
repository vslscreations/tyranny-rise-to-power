// Living city: traffic with signals, pedestrians, the player avatar and other citizens.
// Presentation only: the authoritative square number and presence list are inputs.
// Mobile budget: one instanced low-poly car mesh (~60 triangles) + one light mesh + one blob-shadow
// mesh; cars and pedestrians do not cast real shadows; anything outside the view is not updated.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { textures } from './textures.js';
import { mulberry32, pick, range } from './rng.js';
import { SIDEWALK_Y, SQUARES, EXTENT, NS, EW, PROMENADE } from './layout.js';

const Y = SIDEWALK_Y;
function colored(g, hex) { g = g.index ? g.toNonIndexed() : g; const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k); if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2)); return g; }

// Instanced figures with two tints: vertices with aPart = 1 take instanceColor (clothing), aPart = 2
// take the per-instance aSkin colour, aPart = 0 keep their vertex colour (shoes, hair).
function tintedMaterial(params) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, ...params });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aPart; attribute vec3 aSkin;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb = color.rgb * (aPart < 0.5 ? vec3(1.0) : aPart < 1.5 ? instanceColor.rgb : aSkin);');
  };
  m.customProgramCacheKey = () => 'tinted';
  return m;
}
const part = (g, v) => { g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1)); return g; };

const L = 4.4, WD = 1.82;
function carGeometry() {   // white body (tinted per instance), dark glass and wheels
  return mergeGeometries([
    colored(new THREE.BoxGeometry(L, 0.74, WD).translate(0, 0.7, 0), '#ffffff'),
    colored(new THREE.BoxGeometry(L * 0.5, 0.55, WD * 0.9).translate(-0.25, 1.34, 0), '#1c2229'),
    colored(new THREE.BoxGeometry(L * 0.46, 0.05, WD * 0.86).translate(-0.25, 1.64, 0), '#ffffff'),
    ...[[1.4, 1], [-1.4, 1], [1.4, -1], [-1.4, -1]].map(([x, s]) => colored(new THREE.BoxGeometry(0.62, 0.62, 0.22).translate(x, 0.33, s * (WD / 2 - 0.08)), '#121314')),
  ]);
}
function carLightsGeometry() {
  const q = (x, y, z, w, h, col, rotY) => colored(new THREE.PlaneGeometry(w, h).rotateY(rotY).translate(x, y, z), col);
  const flat = (x, z, w, d, col) => colored(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, 0.05, z), col);
  return mergeGeometries([q(L / 2 + 0.02, 0.75, 0, 1.9, 0.9, '#fff2d2', Math.PI / 2), q(-L / 2 - 0.02, 0.8, 0, 1.7, 0.7, '#ff2a1a', -Math.PI / 2), flat(L / 2 + 5, 0, 10, 5.5, '#ffe4b8'), flat(-L / 2 - 1.2, 0, 2.6, 2.4, '#7a120c')]);
}

export function buildLife(root, city, opts = {}) {
  const T = textures();
  const r = mulberry32(4711);
  const out = { night: [], update: [] };
  const nightOf = (mat, prop, day, nightV) => out.night.push({ mat, prop, day, night: nightV });

  /* ---------------- lanes (every street line, both directions) ---------------- */
  const lanes = [];
  const addLanes = (line, axis) => {
    const c = axis === 'x' ? line.z : line.x;
    const offs = line.w >= 16 ? [1.9, 5.5] : [1.9];
    const busy = line.ring || line.avenue || line.name === 'Capitol Way';
    const lo = axis === 'x' ? EXTENT.x0 + 8 : EXTENT.z0 + 8, hi = axis === 'x' ? EXTENT.x1 - 8 : EXTENT.z1 - 8;
    const crossing = (axis === 'x' ? NS.map((s) => [s.x, s.w]) : EW.map((s) => [s.z, s.w]));
    for (const o of offs) for (const dir of [1, -1]) {
      // right-hand traffic: +x uses the south half (z > c), +z uses the west half (x < c)
      const k = axis === 'x' ? c + o * dir : c - o * dir;
      const stops = crossing.map(([p, w]) => p - dir * (w / 2 + 5.2));
      lanes.push({ axis, c: k, dir, lo, hi, stops, group: axis === 'x' ? 'ew' : 'ns', density: busy ? 1 / 70 : 1 / 320 });
    }
  };
  EW.forEach((l) => addLanes(l, 'x')); NS.forEach((l) => addLanes(l, 'z'));
  const COLORS = ['#f2f2f0', '#c9ccd0', '#9a9ea3', '#2a2c30', '#1c1f24', '#2c3d5a', '#5b1e22', '#cdbd9c', '#36483a', '#6d7378', '#e9e7e1', '#d8b13a'];
  const cars = [];
  for (const lane of lanes) {
    const n = Math.max(lane.density > 0.01 ? 2 : 0, Math.round((lane.hi - lane.lo) * lane.density));
    for (let i = 0; i < n; i++) cars.push({ lane, s: lane.lo + ((i + r() * 0.6) / n) * (lane.hi - lane.lo), v: 8, vmax: range(r, 7.5, 10.5), color: pick(r, COLORS), size: r() < 0.25 ? [1.08, 1.25, 1.05] : r() < 0.4 ? [1.05, 1.1, 1.03] : [1, 1, 1] });
  }
  // parked cars along the kerbs of the ring road and the district streets
  const parked = [];
  const ringX = NS.filter((l) => l.ring).map((l) => l.x), ringZ = EW.filter((l) => l.ring).map((l) => l.z);
  for (const z of ringZ) for (let x = PROMENADE.x0 - 40; x < PROMENADE.x1 + 40; x += range(r, 6.5, 9)) { if (NS.some((l) => Math.abs(x - l.x) < l.w / 2 + 9)) continue; if (r() < 0.55) parked.push({ x, z: z + 5.1, h: 0 }); if (r() < 0.45) parked.push({ x, z: z - 5.1, h: Math.PI }); }
  for (const x of ringX) for (let z = PROMENADE.z0 - 40; z < PROMENADE.z1 + 40; z += range(r, 6.5, 9)) { if (EW.some((l) => Math.abs(z - l.z) < l.w / 2 + 9)) continue; if (r() < 0.5) parked.push({ x: x - 5.1, z, h: -Math.PI / 2 }); if (r() < 0.45) parked.push({ x: x + 5.1, z, h: Math.PI / 2 }); }

  const carMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.45, envMapIntensity: 1.0 });
  const lightMat = new THREE.MeshBasicMaterial({ map: T.pool, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, side: THREE.DoubleSide });
  nightOf(lightMat, 'opacity', 0, 1);
  const blobMat = new THREE.MeshBasicMaterial({ map: T.shadowBlob, transparent: true, depthWrite: false, opacity: 0.8 });
  const total = cars.length + parked.length;
  const im = new THREE.InstancedMesh(carGeometry(), carMat, total);
  const lm = new THREE.InstancedMesh(carLightsGeometry(), lightMat, cars.length);
  const bm = new THREE.InstancedMesh(new THREE.PlaneGeometry(L + 1.6, WD + 1.4).rotateX(-Math.PI / 2).translate(0, 0.03, 0), blobMat, total);
  im.receiveShadow = true; lm.renderOrder = 3; bm.renderOrder = 1;
  for (const m of [im, lm, bm]) { m.frustumCulled = false; root.add(m); }
  const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v3 = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
  parked.forEach((p, i) => { const k = cars.length + i; qq.setFromAxisAngle(up, p.h); m4.compose(v3.set(p.x, 0, p.z), qq, sc.set(1, 1, 1)); im.setMatrixAt(k, m4); bm.setMatrixAt(k, m4); im.setColorAt(k, col.set(pick(r, COLORS))); });
  cars.forEach((c, i) => im.setColorAt(i, col.set(c.color)));

  // Traffic signals: one global phase drives every intersection (no collisions at crossings).
  const CYCLE = 30;
  const phaseOf = (t) => { const u = t % CYCLE; return { ew: u < 12 ? 'green' : u < 14.5 ? 'amber' : 'red', ns: u >= 15 && u < 27 ? 'green' : u >= 27 && u < 29.5 ? 'amber' : 'red' }; };
  // signal masts at the district's internal crossings (visual)
  // v0.5: masts merged into one mesh; the 12 signal heads are one instanced mesh recoloured per phase
  const sigGeo = new THREE.SphereGeometry(0.12, 6, 4);
  const SIG = { red: new THREE.Color(0xff3b2f), amber: new THREE.Color(0xffb52e), green: new THREE.Color(0x3dff8a), off: new THREE.Color(0x1a1a1a) };
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x2a2d30, roughness: 0.5, metalness: 0.5 });
  const signals = [], mastGeos = [], heads = [];
  const cap = NS.find((l) => l.name === 'Capitol Way'), ave = EW.find((l) => l.avenue);
  for (const [sx, sz] of [[cap.x, ave.z]]) {
    for (const [dx, dz, axis] of [[-1, -1, 'ns'], [1, 1, 'ns'], [-1, 1, 'ew'], [1, -1, 'ew']]) {
      const x = sx + dx * (cap.w / 2 + 0.6), z = sz + dz * (ave.w / 2 + 0.6);
      mastGeos.push(new THREE.CylinderGeometry(0.12, 0.15, 6, 6).translate(x, Y + 3, z));
      const ex = axis === 'ew' ? x : x - dx * 4.5, ez = axis === 'ew' ? z - dz * 5 : z;
      mastGeos.push(new THREE.BoxGeometry(Math.abs(ex - x) + 0.14, 0.14, Math.abs(ez - z) + 0.14).translate((x + ex) / 2, Y + 5.95, (z + ez) / 2).toNonIndexed());
      const lamps = ['red', 'amber', 'green'].map((c, i) => { heads.push([ex, Y + 5.6 - i * 0.32, ez]); return { idx: heads.length - 1, c }; });
      signals.push({ axis, lamps });
    }
  }
  const masts = new THREE.Mesh(mergeGeometries(mastGeos.map((g) => (g.index ? g.toNonIndexed() : g))), poleMat); masts.castShadow = true; root.add(masts);
  const sigHeads = new THREE.InstancedMesh(sigGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }), heads.length);
  { const m4h = new THREE.Matrix4(); heads.forEach((h, i) => { sigHeads.setMatrixAt(i, m4h.makeTranslation(...h)); sigHeads.setColorAt(i, SIG.off); }); }
  sigHeads.computeBoundingSphere(); root.add(sigHeads);
  let lastPhase = '';

  /* ---------------- pedestrians (low poly, instanced) ---------------- */
  // one instanced mesh per pedestrian crowd: body tinted by instanceColor, head by aSkin
  const pedBody = mergeGeometries([part(colored(new THREE.BoxGeometry(0.3, 0.84, 0.2).translate(0, 0.42, 0), '#3a3c40'), 1), part(colored(new THREE.BoxGeometry(0.44, 0.62, 0.26).translate(0, 1.15, 0), '#ffffff'), 1), part(colored(new THREE.OctahedronGeometry(0.13, 0).translate(0, 1.6, 0), '#ffffff'), 2)]);
  const pedMat = tintedMaterial({ roughness: 0.8 });
  const peds = [];
  for (const Lp of city.furniture.peds) {
    const per = 2 * ((Lp.x1 - Lp.x0) + (Lp.z1 - Lp.z0)), n = Math.round(per / (Lp.district ? 22 : 30));
    for (let i = 0; i < n; i++) peds.push({ L: Lp, p: r() * per, v: (r() < 0.5 ? -1 : 1) * range(r, 1.1, 1.6), off: range(r, -Lp.m + 0.4, Lp.m - 0.4), ph: r() * 10, s: range(r, 0.92, 1.08) });
  }
  const CLOTH = ['#2b2f36', '#4a3b32', '#6b2d2d', '#2f4a63', '#7d7f84', '#c9c2b4', '#3d5a45', '#1d1d1f', '#8a6f4d', '#5c4b6b', '#b04a3a', '#d8d2c4'];
  const SKIN = ['#8d5a3b', '#c58c64', '#e0b08b', '#f1c9a5', '#6b4128', '#a8724e'];
  const pb = new THREE.InstancedMesh(pedBody, pedMat, peds.length);
  const pedSkin = new Float32Array(peds.length * 3);
  peds.forEach((p, i) => { pb.setColorAt(i, col.set(pick(r, CLOTH))); col.set(pick(r, SKIN)).toArray(pedSkin, i * 3); });
  pb.geometry.setAttribute('aSkin', new THREE.InstancedBufferAttribute(pedSkin, 3));
  pb.frustumCulled = false; root.add(pb);
  const pedPos = (Lp, p, off) => {
    const w = Lp.x1 - Lp.x0, d = Lp.z1 - Lp.z0, per = 2 * (w + d); p = ((p % per) + per) % per;
    if (p < w) return [Lp.x0 + p, Lp.z0 - off, 0];
    if ((p -= w) < d) return [Lp.x1 + off, Lp.z0 + p, 1];
    if ((p -= d) < w) return [Lp.x1 - p, Lp.z1 + off, 2];
    p -= w; return [Lp.x0 - off, Lp.z1 - p, 3];
  };

  /* ---------------- player + other citizens ---------------- */
  function makeCitizen(colors) {
    const gq = new THREE.Group(), mat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 });
    const legs = [-0.09, 0.09].map((x) => { const pv = new THREE.Group(); pv.position.set(x, 0.86, 0); pv.add(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.86, 0.17).translate(0, -0.43, 0), mat(colors.legs))); gq.add(pv); return pv; });
    gq.add(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.62, 0.25).translate(0, 1.17, 0), mat(colors.top)));
    const arms = [-0.27, 0.27].map((x) => { const pv = new THREE.Group(); pv.position.set(x, 1.44, 0); pv.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.6, 0.12).translate(0, -0.3, 0), mat(colors.top))); gq.add(pv); return pv; });
    gq.add(new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 8).translate(0, 1.62, 0), mat(colors.skin)));
    if (colors.hair) gq.add(new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.64, 0), mat(colors.hair)));
    return { group: gq, legs, arms };
  }
  const ringTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 64, 20, 64, 64, 62); gr.addColorStop(0, 'rgba(255,214,120,0)'); gr.addColorStop(0.62, 'rgba(255,214,120,0.0)'); gr.addColorStop(0.78, 'rgba(255,220,140,0.95)'); gr.addColorStop(0.86, 'rgba(255,214,120,0.35)'); gr.addColorStop(1, 'rgba(255,214,120,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const player = makeCitizen({ legs: '#23262b', top: '#1f3a5f', skin: '#c58c64', hair: '#2a1d16' });
  const ringMat = new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthWrite: false, opacity: 0.95 });
  const ring = new THREE.Mesh(new THREE.PlaneGeometry(3, 3).rotateX(-Math.PI / 2), ringMat); ring.position.y = Y + 0.03; ring.renderOrder = 4;
  const target = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthWrite: false, opacity: 0 })); target.position.y = Y + 0.03; target.renderOrder = 4;
  const blob = (s) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(s, s).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: T.shadowBlob, transparent: true, depthWrite: false })); m.position.y = Y + 0.02; m.renderOrder = 3; return m; };
  const pShadow = blob(1.2);
  root.add(player.group, ring, target, pShadow);
  const state = { square: opts.startSquare || 1, walking: null, onArrive: null };
  const facing = (n) => { const a = SQUARES[n].p, b = SQUARES[(n % 40) + 1].p; return Math.atan2(b[0] - a[0], b[1] - a[1]); };
  const setAt = (sq) => { const p = SQUARES[sq].p; player.group.position.set(p[0], Y, p[1]); player.group.rotation.y = facing(sq); };
  setAt(state.square);
  // Other citizens (multiplayer presence): one instanced figure mesh + one instanced blob shadow for
  // the whole crowd, regardless of how many people are online. Positions come from the server-side
  // presence list via setPresence(); each entry keeps a lightweight Object3D anchor for its label.
  const CROWD_MAX = Math.max(300, (opts.presence || []).length);   // matches imap.js: ≤ 6 per square, ≤ 300 shown
  const figGeo = mergeGeometries([
    ...[-0.09, 0.09].map((x) => part(colored(new THREE.BoxGeometry(0.14, 0.86, 0.17).translate(x, 0.43, 0), '#2b2d31'), 0)),
    part(colored(new THREE.BoxGeometry(0.44, 0.62, 0.25).translate(0, 1.17, 0), '#ffffff'), 1),
    ...[-0.27, 0.27].map((x) => part(colored(new THREE.BoxGeometry(0.1, 0.6, 0.12).translate(x, 1.14, 0), '#ffffff'), 1)),
    part(colored(new THREE.SphereGeometry(0.125, 8, 6).translate(0, 1.62, 0), '#ffffff'), 2),
    part(colored(new THREE.SphereGeometry(0.13, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.64, 0), '#2a2420'), 0),
  ]);
  const crowdSkin = new THREE.InstancedBufferAttribute(new Float32Array(CROWD_MAX * 3), 3); figGeo.setAttribute('aSkin', crowdSkin);
  const crowd = new THREE.InstancedMesh(figGeo, tintedMaterial({ roughness: 0.7 }), CROWD_MAX); crowd.castShadow = true; crowd.frustumCulled = false;
  const crowdBlobs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: T.shadowBlob, transparent: true, depthWrite: false }), CROWD_MAX);
  crowdBlobs.renderOrder = 3; crowdBlobs.frustumCulled = false;
  crowd.count = crowdBlobs.count = 0; crowd.setColorAt(0, col.set('#ffffff'));
  root.add(crowd, crowdBlobs);
  const others = [];
  // Accepts either demo entries ({ square, offset, color, name }) or imap-presence members
  // ({ presence_id, square, sector }). Members with no offset get a stable slot around their square
  // (sorted by presence_id, at most 6 per square, like the 2D renderer); colours derive from the id.
  const SLOTS = [[0.9, 1.1], [-1.1, 0.9], [1.2, -0.8], [-0.9, -1.2], [0.1, 1.7], [-0.2, -1.8]];
  const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const TOPS = ['#7aa2d6', '#c98d5a', '#9bb37c', '#b07ab8', '#d4b45c', '#6fb3b0', '#c46b6b', '#8a8fd6'];
  out.setPresence = (input) => {
    const bySq = new Map(), list = [];
    for (const o of [...(input || [])].filter((m) => SQUARES[m.square]).sort((a, b) => String(a.presence_id ?? a.name ?? '').localeCompare(String(b.presence_id ?? b.name ?? '')))) {
      const k = bySq.get(o.square) || 0; if (!o.offset && k >= SLOTS.length) continue; bySq.set(o.square, k + 1);
      const id = String(o.presence_id ?? o.name ?? k), h = hash(id);
      list.push({ ...o, offset: o.offset || SLOTS[k], color: o.color || TOPS[h % TOPS.length], skin: o.skin || SKIN[(h >>> 8) % SKIN.length], heading: o.heading ?? ((h % 628) / 100) });
    }
    const n = Math.min(list.length, CROWD_MAX); others.length = 0;
    for (let i = 0; i < n; i++) {
      const o = list[i], p = SQUARES[o.square].p, x = p[0] + (o.offset?.[0] || 0), z = p[1] + (o.offset?.[1] || 0), rot = o.heading;
      qq.setFromAxisAngle(up, rot); m4.compose(v3.set(x, Y, z), qq, sc.set(1, 1, 1)); crowd.setMatrixAt(i, m4);
      m4.compose(v3.set(x, Y + 0.02, z), qq.identity(), sc.set(1, 1, 1)); crowdBlobs.setMatrixAt(i, m4);
      crowd.setColorAt(i, col.set(o.color || '#8a8f99')); col.set(o.skin || SKIN[i % SKIN.length]).toArray(crowdSkin.array, i * 3);
      const anchor = new THREE.Object3D(); anchor.position.set(x, Y, z);
      others.push({ ...o, group: anchor });
    }
    crowd.count = crowdBlobs.count = n;
    crowd.instanceMatrix.needsUpdate = crowdBlobs.instanceMatrix.needsUpdate = true; crowd.instanceColor.needsUpdate = true; crowdSkin.needsUpdate = true;
    return others;
  };
  out.setPresence(opts.presence || []);
  out.step = (to, onArrive) => {
    if (state.walking) return false;
    const a = SQUARES[state.square].p, b = SQUARES[to].p, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // Brief, readable walk (≈1.1–2.2 s per square). Reduced motion: a short glide with no gait.
    const reduced = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    state.walking = { a, b, len, t: 0, dur: reduced ? 0.3 : Math.min(2.2, Math.max(1.1, len / 7)), to, reduced }; state.onArrive = onArrive;
    target.position.x = b[0]; target.position.z = b[1];
    return true;
  };
  out.teleport = (sq) => { state.square = sq; state.walking = null; setAt(sq); };
  out.player = player; out.state = state; out.others = others; out.ring = ring;
  // Hidden until the authoritative walking state has loaded (never show a position that is not this citizen's).
  out.setPlayerVisible = (v) => { player.group.visible = ring.visible = pShadow.visible = !!v; if (!v) target.material.opacity = 0; };

  /* ---------------- per-frame update (view-limited) ---------------- */
  out.update.push((t, dt, view, realDt = dt) => {
    const inView = (x, z, m = 20) => !view || (x > view.x0 - m && x < view.x1 + m && z > view.z0 - m && z < view.z1 + m);
    const ph0 = phaseOf(t);
    const pk = ph0.ew + ph0.ns; if (pk !== lastPhase) { lastPhase = pk; for (const s of signals) for (const { idx, c } of s.lamps) sigHeads.setColorAt(idx, c === ph0[s.axis] ? SIG[c] : SIG.off); sigHeads.instanceColor.needsUpdate = true; }
    // traffic: car-following + stop lines
    const byLane = new Map(); for (const c of cars) { if (!byLane.has(c.lane)) byLane.set(c.lane, []); byLane.get(c.lane).push(c); }
    for (const [lane, list] of byLane) {
      list.sort((a, b) => (b.s - a.s) * lane.dir);
      const green = ph0[lane.group] === 'green';
      list.forEach((car, idx) => {
        let limit = car.vmax;
        const ahead = idx > 0 ? list[idx - 1] : null;
        if (ahead) { const gap = (ahead.s - car.s) * lane.dir; if (gap > 0) limit = Math.min(limit, Math.max(0, (gap - 7) * 1.2)); }
        if (!green) for (const st of lane.stops) { const d = (st - car.s) * lane.dir; if (d > 0 && d < 24) { limit = Math.min(limit, Math.max(0, (d - 0.5) * 0.9)); break; } }
        car.v += Math.max(-9 * dt, Math.min(3 * dt, limit - car.v)); car.s += car.v * dt * lane.dir;
        if (car.s > lane.hi) car.s = lane.lo; if (car.s < lane.lo) car.s = lane.hi;
      });
    }
    let dirty = false;
    cars.forEach((car, i) => {
      const x = car.lane.axis === 'x' ? car.s : car.lane.c, z = car.lane.axis === 'x' ? car.lane.c : car.s;
      if (!inView(x, z)) return;
      const heading = car.lane.axis === 'x' ? (car.lane.dir > 0 ? 0 : Math.PI) : (car.lane.dir > 0 ? -Math.PI / 2 : Math.PI / 2);
      qq.setFromAxisAngle(up, heading); m4.compose(v3.set(x, 0, z), qq, sc.set(...car.size));
      im.setMatrixAt(i, m4); lm.setMatrixAt(i, m4); bm.setMatrixAt(i, m4); dirty = true;
    });
    if (dirty) { im.instanceMatrix.needsUpdate = true; lm.instanceMatrix.needsUpdate = true; bm.instanceMatrix.needsUpdate = true; }
    // pedestrians (only those in view)
    let pd = false;
    peds.forEach((p, i) => {
      p.p += p.v * dt;
      const [x, z, side] = pedPos(p.L, p.p, p.off);
      if (!inView(x, z, 6)) return;
      const ang = [0, -Math.PI / 2, Math.PI, Math.PI / 2][side] + (p.v < 0 ? Math.PI : 0);
      qq.setFromAxisAngle(up, ang + Math.PI / 2); m4.compose(v3.set(x, Y + Math.abs(Math.sin((t + p.ph) * 7)) * 0.035, z), qq, sc.setScalar(p.s));
      pb.setMatrixAt(i, m4); pd = true;
    });
    if (pd) pb.instanceMatrix.needsUpdate = true;
    // player walk (eased, along the promenade)
    const w = state.walking;
    if (w) {
      w.t += realDt; const k = Math.min(1, w.t / w.dur), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      player.group.position.set(w.a[0] + (w.b[0] - w.a[0]) * e, Y + Math.abs(Math.sin(w.t * 11)) * 0.05, w.a[1] + (w.b[1] - w.a[1]) * e);
      player.group.rotation.y = Math.atan2(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      const swing = w.reduced ? 0 : Math.sin(w.t * 11) * 0.6 * Math.min(1, k * 6, (1 - k) * 6);
      player.legs[0].rotation.x = swing; player.legs[1].rotation.x = -swing; player.arms[0].rotation.x = -swing * 0.8; player.arms[1].rotation.x = swing * 0.8;
      target.material.opacity = 0.75 * Math.min(1, k * 4) * (1 - Math.max(0, (k - 0.85) / 0.15));
      if (k >= 1) { state.square = w.to; state.walking = null; target.material.opacity = 0; for (const l of [...player.legs, ...player.arms]) l.rotation.x = 0; setAt(state.square); if (state.onArrive) state.onArrive(state.square); }
    }
    ring.position.x = pShadow.position.x = player.group.position.x; ring.position.z = pShadow.position.z = player.group.position.z;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.4); ringMat.opacity = 0.65 + pulse * 0.3;
  });
  out.stats = () => ({ movingCars: cars.length, parkedCars: parked.length, pedestrians: peds.length, carTriangles: 60, playerSquare: state.square, playerWalkingTo: state.walking ? state.walking.to : null, playerVisible: player.group.visible, citizens: others.length });
  return out;
}
