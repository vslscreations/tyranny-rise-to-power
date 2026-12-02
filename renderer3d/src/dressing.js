// Instanced vegetation and street lamps, plus night lighting (lamp glows and light pools).
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { textures } from './textures.js';
import { mulberry32 } from './rng.js';
import { SIDEWALK_Y } from './layout.js';
import { NIGHT } from './consolidate.js';

const Y = SIDEWALK_Y;
const colorize = (g, hex) => { const c = new THREE.Color(hex); const n = g.attributes.position.count; const arr = new Float32Array(n * 3); for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(arr, 3)); return g; };
const clean = (g) => { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) n.deleteAttribute(k); if (!n.attributes.uv) n.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2)); return n; };
const NEAR = (t) => Math.abs(t.x) < 135 && t.z > -185 && t.z < 215;

export function buildDressing(root, city) {
  const T = textures();
  const out = { night: [], update: [], instanced: [], treeLods: [] };
  const nightOf = (mat, prop, day, nightV) => out.night.push({ mat, prop, day, night: nightV });
  const r = mulberry32(99);

  /* ---------- trees: two species × near/far LOD, instanced, vertex-coloured canopies ---------- */
  const kinds = [
    { trunkH: 3.2, blobs: [[0, 4.6, 0, 2.3], [1.2, 4.1, 0.6, 1.6], [-1.0, 4.3, -0.7, 1.7], [0.3, 5.6, -0.2, 1.6], [-0.4, 3.8, 1.1, 1.3]], col: ['#4f6b33', '#5d7a3a', '#3f5a2a'] },
    { trunkH: 2.6, blobs: [[0, 3.9, 0, 1.9], [0.9, 3.5, -0.6, 1.4], [-0.8, 3.6, 0.5, 1.4], [0, 4.9, 0, 1.3]], col: ['#62763a', '#6f8442', '#556a32'] },
  ];
  // v0.5: trunk and canopy are one instanced mesh per species × LOD (aLeaf = 1 marks canopy vertices,
  // which take the per-instance tint and the height gradient; trunks keep their bark colour).
  const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, envMapIntensity: 0.35 });
  leafMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vH; varying float vLeaf; attribute float aLeaf;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = position.y; vLeaf = aLeaf;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb = color.rgb * mix(vec3(1.0), instanceColor.rgb, aLeaf);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH; varying float vLeaf;').replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= mix(1.0, mix(0.62, 1.18, smoothstep(2.4, 6.2, vH)), vLeaf);');
  };
  const flag = (g, v) => { g.setAttribute('aLeaf', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1)); return g; };
  leafMat.customProgramCacheKey = () => 'leaf';
  const trees = city.furniture.trees;
  kinds.forEach((k0, ki) => [true, false].forEach((near) => {
    const list = trees.filter((t) => t.kind === ki && NEAR(t) === near);
    if (!list.length) return;
    const k = near ? { ...k0, blobs: k0.blobs.slice(0, 4) } : { ...k0, blobs: k0.blobs.slice(0, 2) };
    const treeGeo = (detail) => {
    const trunk = new THREE.CylinderGeometry(0.16, 0.26, k.trunkH + 1, detail ? 6 : 4); trunk.translate(0, (k.trunkH + 1) / 2, 0);
    const parts = k.blobs.map(([x, y, z, rad], i) => {
      let g = new THREE.IcosahedronGeometry(rad, detail); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g);
      const p = g.attributes.position;
      for (let v = 0; v < p.count; v++) { const n = 1 + Math.sin(p.getX(v) * 3.1 + p.getZ(v) * 2.3 + i) * 0.07; p.setXYZ(v, p.getX(v) * n, p.getY(v) * n * 0.9, p.getZ(v) * n); }
      g.computeVertexNormals(); g.translate(x, y, z);
      return clean(colorize(g, k.col[i % k.col.length]));
    });
    return mergeGeometries([flag(clean(colorize(trunk, '#4a3b2e')), 0), ...parts.map((g) => flag(g, 1))]);
    };
    const tree = treeGeo(near ? 1 : 0);
    const cm = new THREE.InstancedMesh(tree, leafMat, list.length);
    // Zoom LOD (optional): the same blobs at icosahedron detail 0 for the zoomed-out view, where a
    // near tree is only ~10–20 px across. Same silhouette, colours and shadow casting.
    if (near) out.treeLods.push({ mesh: cm, hi: tree, lo: treeGeo(0) });
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    list.forEach((t, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI * 2);
      m.compose(new THREE.Vector3(t.x, t.y ?? Y, t.z), q, new THREE.Vector3(t.s, t.s * (0.9 + r() * 0.25), t.s));
      cm.setMatrixAt(i, m);
      if (t.color) c.set(t.color).multiplyScalar(1.6); else c.setHSL(0.22 + (r() - 0.5) * 0.06, 0.3 + r() * 0.2, 0.78 + r() * 0.2);
      cm.setColorAt(i, c);
    });
    for (const im of [cm]) { im.castShadow = near; im.receiveShadow = true; im.computeBoundingSphere(); root.add(im); out.instanced.push(im); }
  }));

  /* ---------- street lamps ---------- */
  const lamps = city.furniture.lamps;
  const post = mergeGeometries([
    clean(colorize(new THREE.CylinderGeometry(0.09, 0.14, 8.2, 6).translate(0, 4.1, 0), '#24272a')),
    clean(colorize(new THREE.BoxGeometry(0.08, 0.08, 1.9).translate(0, 8.1, 0.95), '#24272a')),
    clean(colorize(new THREE.BoxGeometry(0.42, 0.16, 0.7).translate(0, 7.98, 1.85), '#1d1f22')),
  ]);
  // v0.5: post + glowing head in one instanced mesh; aGlow marks the head, lit by the shared uNight
  const glowAttr = (g, v) => { g.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1)); return g; };
  const lampGeo = mergeGeometries([glowAttr(post, 0), glowAttr(clean(colorize(new THREE.BoxGeometry(0.36, 0.05, 0.6).translate(0, 7.89, 1.85), '#777777')), 1)]);
  const postMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 });
  postMat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = NIGHT.uNight;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aGlow; varying float vGlow;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight; varying float vGlow;').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vec3(1.0, 0.70, 0.35) * 3.0 * uNight * vGlow;');
  };
  postMat.customProgramCacheKey = () => 'lampPost';
  const pm = new THREE.InstancedMesh(lampGeo, postMat, lamps.length);
  const heads = [];
  { const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    lamps.forEach((l, i) => { q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(l.dir[0], l.dir[1])); m.compose(new THREE.Vector3(l.x, Y, l.z), q, new THREE.Vector3(1, 1, 1)); pm.setMatrixAt(i, m); heads.push([l.x + l.dir[0] * 1.85, Y + 7.8, l.z + l.dir[1] * 1.85]); }); }
  pm.castShadow = true; for (const im of [pm]) { im.computeBoundingSphere(); root.add(im); out.instanced.push(im); }
  // light pools (one merged additive mesh) and glows (points sized per zoom)
  const poolMat = new THREE.MeshBasicMaterial({ map: T.pool, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  nightOf(poolMat, 'opacity', 0, 0.62);
  const pools = new THREE.Mesh(mergeGeometries(heads.map(([x, , z]) => new THREE.PlaneGeometry(9.5, 9.5).rotateX(-Math.PI / 2).translate(x, 0.2, z))), poolMat);
  pools.renderOrder = 2; pools.frustumCulled = false; root.add(pools);
  const glowGeo = new THREE.BufferGeometry(); glowGeo.setAttribute('position', new THREE.Float32BufferAttribute(heads.flat(), 3));
  const glowMat = new THREE.PointsMaterial({ map: T.glow, size: 24, sizeAttenuation: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
  nightOf(glowMat, 'opacity', 0, 0.9);
  const glows = new THREE.Points(glowGeo, glowMat); glows.renderOrder = 3; glows.frustumCulled = false; root.add(glows);
  out.glows = [{ mat: glowMat, meters: 2.2 }];
  out.counts = { trees: trees.length, lamps: lamps.length };
  return out;
}
