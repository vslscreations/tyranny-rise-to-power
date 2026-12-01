// Generates the Basic Apartment artwork from the FROZEN iMap renderer bundle
// (imap/imap-city-renderer.js), so the Store, Asset Map and iMap show the same building.
// The renderer is not modified: this tool only frames its existing apartment building, clips away
// the buildings in front of it, and lays a small parking lot on the ground in the foreground.
//
//   node tools/asset-art/render-basic-apartment.mjs
//   → assets/asset-map/apartment-background.webp   (Asset Map backdrop, 1344×1200, empty stall)
//   → assets/asset-map/apartment-store.webp        (Store thumbnail, 1024×1024)
//   → tools/asset-art/out/*.png                    (lossless masters + iMap reference crop)
//   → tools/asset-art/out/stall.json               (stall position, for the vehicle layer CSS)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch } from '../../renderer3d/test/harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'tools/asset-art/out');
const SCRATCH = path.join(OUT, 'page');
fs.mkdirSync(SCRATCH, { recursive: true });
fs.copyFileSync(path.join(ROOT, 'imap/imap-city-renderer.js'), path.join(SCRATCH, 'imap-city-renderer.js'));
fs.writeFileSync(path.join(SCRATCH, 'index.html'), '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#0b1120;overflow:hidden}#a{position:fixed;inset:0}</style><div id="a"></div><script src="./imap-city-renderer.js"></script>');

// Shot settings (orthographic, like iMap). Stall is drawn in world space at STALL.
const DARK = 0.72;                       // early night: lit windows, readable brick (matches the old night backdrop)
const CAM = { az: Number(process.env.ART_AZ ?? 35), el: Number(process.env.ART_EL ?? 22), zoom: Number(process.env.ART_ZOOM ?? 4.0), tx: Number(process.env.ART_TX ?? -60), ty: Number(process.env.ART_TY ?? 9), tz: Number(process.env.ART_TZ ?? -90), east: Number(process.env.ART_EAST ?? -51), cut: Number(process.env.ART_CUT ?? -105) };
const VIEWS = {
  'asset-map': { tx: -62, ty: 12, tz: -74, zoom: Number(process.env.ART_ZOOM ?? 5.5) },   // building set back behind its lawn, resident bay in the middle band
  store: { tx: -66, ty: 13, tz: -100, zoom: 3.6 },                                         // square thumbnail: building + rooftop sign + resident bay
  reference: { tx: -67, ty: 11, tz: -103, zoom: 3.6 },                                    // iMap's own camera direction
};
const STALL = { x: Number(process.env.ART_SX ?? -59), z: Number(process.env.ART_SZ ?? -64), w: 3.0, l: 5.6 };  // backed-in bay, car faces the camera side (+z)

const SCENE = `(async (W, H, shot) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  window.city = TyrannyCityRenderer.create({ container: document.getElementById('a'), darkness: ${DARK}, preserveDrawingBuffer: true,
    adaptiveResolution: false, maxPixelRatio: 1, playerVisible: false, treeLod: false, shadowMapSize: 4096, controls: false });
  city.open(); await sleep(3500);
  const c = city._core(); c.controls.enabled = false; c.controls.maxZoom = 100; c.controls.minZoom = 0.1;
  document.querySelector('.tcr-labels').style.display = 'none';
  // constructors taken from the renderer's own objects (no second copy of three.js)
  let Mesh, Std; c.scene.traverse((o) => { if (!Mesh && o.isMesh && !o.isInstancedMesh) Mesh = o.constructor; if (!Std && o.material && o.material.type === 'MeshStandardMaterial') Std = o.material.constructor; });
  const V3 = c.camera.position.constructor;
  const anyGeo = c.scene.getObjectByName('atlasGround@g').geometry, Geo = anyGeo.constructor, Attr = anyGeo.attributes.position.constructor;
  let TexCtor = null; c.scene.traverse((o) => { const m = o.material; if (!TexCtor && m && m.map && m.map.isCanvasTexture) TexCtor = m.map.constructor; });
  const homeDir = c.camera.position.clone().sub(c.controls.target).normalize();   // iMap's own viewing direction
  // 1) clip buildings, trees and traffic in front of the apartment (ground layers stay)
  const hd = shot === 'reference' ? homeDir : null; const ha = ${CAM.az} * Math.PI / 180; let hx = Math.sin(ha), hz = Math.cos(ha);
  if (hd) { const n = Math.hypot(hd.x, hd.z); hx = hd.x / n; hz = hd.z / n; }
  const plane = { normal: new V3(-hx, 0, -hz), constant: ${CAM.cut} };
  const frontZ = { normal: new V3(0, 0, -1), constant: -79.9 };        // nothing in front of the wing's front wall
  const eastX = { normal: new V3(-1, 0, 0), constant: ${CAM.east} };     // no buildings east of the apartment block
  const westX = { normal: new V3(1, 0, 0), constant: 81.6 };             // …or poking out west of its wing
  if (${!process.env.NOCLIP}) { c.renderer.localClippingEnabled = true;
  // City tiles hold both blocks of the apartment (the 7-storey block and the 5-storey west wing) and
  // everything around it. Keep (wing: x ≤ −69.95) ∪ (main block: z ≤ −88.05) by drawing each tile twice,
  // once per region — each copy uses AND-ed planes only.
  const wingX = { normal: new V3(-1, 0, 0), constant: -69.95 }, lawnZ = { normal: new V3(0, 0, -1), constant: -88.05 };
  const tiles = [];
  c.scene.traverse((o) => {
    if (!(o.isMesh || o.isPoints) || !o.material || /^(atlasGround|paint)@/.test(o.name)) return;
    const tile = /^atlas(Far)?@\\d/.test(o.name), building = /^atlas(Far)?@/.test(o.name);
    if (tile) tiles.push(o);
    for (const m of [].concat(o.material)) { m.clippingPlanes = tile ? [plane, frontZ, eastX, westX, wingX] : building ? [plane, frontZ, eastX, westX] : [plane]; m.needsUpdate = true; }
  });
  // the twin shares geometry; its material is a shallow copy (same shader hooks and uniforms, its own id
  // and clipping planes) — Material.clone() would deep-copy uniforms the atlas shader shares.
  let twinId = 900000;
  const twinMat = (m) => { const k = Object.create(Object.getPrototypeOf(m)); Object.assign(k, m); Object.defineProperty(k, 'id', { value: twinId++ }); k.clippingPlanes = [plane, eastX, westX, lawnZ]; k.needsUpdate = true; return k; };
  for (const o of tiles) {
    const twin = new o.constructor(o.geometry, Array.isArray(o.material) ? o.material.map(twinMat) : twinMat(o.material));
    twin.name = o.name + ':main'; twin.receiveShadow = o.receiveShadow; twin.castShadow = false; twin.renderOrder = o.renderOrder; twin.frustumCulled = o.frustumCulled;
    twin.position.copy(o.position); twin.quaternion.copy(o.quaternion); twin.scale.copy(o.scale);
    o.parent.add(twin);
  }
  }
  if (${!process.env.NOLOT} && shot !== 'reference') {
  // 2) parking lot: asphalt, curb, one marked stall + neighbours, wheel stop, light pole
  const lot = { x0: -120, x1: 20, z0: -71.4, z1: 20 };   // the lot starts past the building's front lawn and sidewalk
  const S = ${JSON.stringify(STALL)};
  const cv = document.createElement('canvas'); cv.width = 2048; cv.height = Math.round(2048 * (lot.z1 - lot.z0) / (lot.x1 - lot.x0)); const g = cv.getContext('2d');
  const px = (x) => (x - lot.x0) / (lot.x1 - lot.x0) * cv.width, pz = (z) => (z - lot.z0) / (lot.z1 - lot.z0) * cv.height, m = cv.width / (lot.x1 - lot.x0);
  g.fillStyle = '#3d4148'; g.fillRect(0, 0, cv.width, cv.height);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 60000; i++) { const v = 52 + rnd() * 26; g.fillStyle = 'rgba(' + v + ',' + (v + 2) + ',' + (v + 7) + ',0.5)'; g.fillRect(rnd() * cv.width, rnd() * cv.height, 2, 2); }
  for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(25,27,31,0.16)'; g.beginPath(); g.ellipse(rnd() * cv.width, rnd() * cv.height, (0.4 + rnd()) * m, (0.2 + rnd() * 0.4) * m, rnd() * 3, 0, 7); g.fill(); }
  // (sidewalk and lawn are separate surfaces now; the lot begins at the curb)

  // warm light pool from the lot lamp
  const lampX = S.x + 7.5, lampZ = S.z - S.l / 2 - 1.8;
  const grd = g.createRadialGradient(px(lampX), pz(lampZ + 2.5), 0, px(lampX), pz(lampZ + 2.5), 13 * m); grd.addColorStop(0, 'rgba(255,214,150,.42)'); grd.addColorStop(1, 'rgba(255,214,150,0)'); g.fillStyle = grd; g.fillRect(0, 0, cv.width, cv.height);
  // stall row: 7 bays, the resident bay in the middle
  g.strokeStyle = '#ecE8dc'; g.lineWidth = 0.14 * m; g.lineCap = 'butt';
  for (let k = -4; k <= 3; k++) { const x = S.x - S.w / 2 + k * S.w; g.beginPath(); g.moveTo(px(x), pz(S.z - S.l / 2)); g.lineTo(px(x), pz(S.z + S.l / 2)); g.stroke(); }
  g.beginPath(); g.moveTo(px(S.x - S.w * 4.5), pz(S.z - S.l / 2)); g.lineTo(px(S.x + S.w * 3.5), pz(S.z - S.l / 2)); g.stroke();
  g.save(); g.translate(px(S.x), pz(S.z + S.l / 2 - 0.55)); g.fillStyle = '#e3bd57'; g.font = '700 ' + Math.round(0.55 * m) + 'px sans-serif'; g.textAlign = 'center'; g.fillText('RESIDENT', 0, 0); g.restore();
  // drive aisle centre line
  g.strokeStyle = 'rgba(236,232,220,.75)'; g.lineWidth = 0.12 * m; g.setLineDash([1.6 * m, 1.4 * m]); g.beginPath(); g.moveTo(0, pz(S.z + S.l / 2 + 3.4)); g.lineTo(cv.width, pz(S.z + S.l / 2 + 3.4)); g.stroke(); g.setLineDash([]);
  // second, empty row further out (keeps the lot believable at the edges of the frame)
  g.strokeStyle = 'rgba(236,232,220,.85)'; g.lineWidth = 0.14 * m;
  for (let k = -9; k <= 8; k++) { const x = S.x - S.w / 2 + k * S.w; g.beginPath(); g.moveTo(px(x), pz(S.z + S.l / 2 + 6.8)); g.lineTo(px(x), pz(S.z + S.l / 2 + 6.8 + S.l)); g.stroke(); }
  const tex = new TexCtor(cv); tex.colorSpace = 'srgb'; tex.anisotropy = 8;
  const quad = (x0, z0, x1, z1, y) => { const geo = new Geo(); geo.setAttribute('position', new Attr(new Float32Array([x0, y, z0, x1, y, z0, x0, y, z1, x1, y, z1]), 3)); geo.setAttribute('normal', new Attr(new Float32Array([0,1,0,0,1,0,0,1,0,0,1,0]), 3)); geo.setAttribute('uv', new Attr(new Float32Array([0,1, 1,1, 0,0, 1,0]), 2)); geo.setIndex([0, 2, 1, 1, 2, 3]); return geo; };
  const boxGeo = (x0, y0, z0, x1, y1, z1) => { const p = [], n = [], idx = []; const f = (a, b, cc, d, nx, ny, nz) => { const i = p.length / 3; p.push(...a, ...b, ...cc, ...d); for (let k = 0; k < 4; k++) n.push(nx, ny, nz); idx.push(i, i + 1, i + 2, i, i + 2, i + 3); };
    f([x0,y1,z0],[x0,y1,z1],[x1,y1,z1],[x1,y1,z0],0,1,0); f([x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],0,0,1); f([x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],0,0,-1);
    f([x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],-1,0,0); f([x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],1,0,0);
    const geo = new Geo(); geo.setAttribute('position', new Attr(new Float32Array(p), 3)); geo.setAttribute('normal', new Attr(new Float32Array(n), 3)); geo.setIndex(idx); return geo; };
  const add = (geo, mat) => { const m = new Mesh(geo, mat); m.receiveShadow = true; m.castShadow = true; c.scene.add(m); return m; };
  // night: the lot is lit by its own lamps, not by the (clipped) sun — emissive keeps it readable
  const asphalt = new Std({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.32, roughness: 0.92, metalness: 0 });
  { const lotMesh = add(quad(lot.x0, lot.z0, lot.x1, lot.z1, 0.07), asphalt); lotMesh.castShadow = false; lotMesh.receiveShadow = false; }
  { // the cleared block east of the apartment continues as plain asphalt
    const plain = new Std({ color: 0x3d4148, emissive: 0x3d4148, emissiveIntensity: 0.32, roughness: 0.95 });
    const m2 = add(quad(${CAM.east} + 0.6, -150, 20, lot.z0, 0.06), plain); m2.castShadow = false; m2.receiveShadow = false;
  }
  const concrete = new Std({ color: 0x9c968a, roughness: 0.9 });
  // Set-back: foundation planting + front lawn → public sidewalk → curb → parking lot. The building no
  // longer meets the asphalt; the wing keeps ~8.5 m and the main block ~22 m of frontage.
  const grassMat = new Std({ color: 0x4f6e3a, roughness: 1 });
  const lawnQ = add(quad(-82, -93.95, -50, -74.2, 0.17), grassMat); lawnQ.castShadow = false;
  const walkMat = new Std({ color: 0x8f8a80, emissive: 0x8f8a80, emissiveIntensity: 0.14, roughness: 0.9 });
  const sw = add(quad(-110, -74.2, 10, -71.6, 0.19), walkMat); sw.castShadow = false;                       // public sidewalk
  add(boxGeo(-110, 0, -71.75, 10, 0.24, -71.45), concrete);                                               // curb
  { const path = add(quad(-64.2, -93.95, -60.8, -74.2, 0.2), walkMat); path.castShadow = false; }          // entrance path
  { const hedge = new Std({ color: 0x2f4a26, roughness: 1 });                                              // low hedges along the walk
    for (const [x0, x1] of [[-81.5, -65.2], [-59.8, -50.5]]) add(boxGeo(x0, 0.17, -75.4, x1, 0.95, -74.6), hedge);
    for (const [x0, x1] of [[-79.5, -70.6], [-69.4, -65.4], [-59.6, -55.6]]) add(boxGeo(x0, 0.17, -79.6 + (x0 < -70 ? 0 : -13.9), x1, 0.75, -78.9 + (x0 < -70 ? 0 : -13.9)), hedge);   // foundation planting
  }
  // the entrance lawn (same colour as iMap's grass at night) between the façade and the sidewalk


  add(boxGeo(${STALL.x} - 0.9, 0.07, ${STALL.z} - ${STALL.l} / 2 + 0.25, ${STALL.x} + 0.9, 0.22, ${STALL.z} - ${STALL.l} / 2 + 0.55), new Std({ color: 0xc9b98f, roughness: 0.85 }));   // wheel stop
  const pole = new Std({ color: 0x2a2c2f, roughness: 0.6, metalness: 0.4 });
  { const lx = lampX, lz = lampZ;
    add(boxGeo(lx - 0.15, 0, lz - 0.15, lx + 0.15, 6.2, lz + 0.15), pole); add(boxGeo(lx - 1.75, 6.0, lz - 0.2, lx + 0.15, 6.25, lz + 0.2), pole);
    const lampHead = new Std({ color: 0xfff1d0, emissive: 0xffd9a0, emissiveIntensity: 2.2 }); add(boxGeo(lx - 1.75, 5.85, lz - 0.15, lx - 1.05, 6.0, lz + 0.15), lampHead).castShadow = false; }
  }
  c.renderer.shadowMap.needsUpdate = true;
  // 3) camera: front-quarter view of the entrance, lot in the foreground
  const V = ${JSON.stringify(VIEWS)}[shot];
  const T = c.controls.target; T.set(V.tx, V.ty, V.tz);
  if (shot === 'reference') c.camera.position.copy(T).addScaledVector(homeDir, 600);
  else { const d = 600, a = ${CAM.az} * Math.PI / 180, e = ${CAM.el} * Math.PI / 180; c.camera.position.set(T.x + d * Math.cos(e) * Math.sin(a), T.y + d * Math.sin(e), T.z + d * Math.cos(e) * Math.cos(a)); }
  c.camera.zoom = V.zoom; c.camera.lookAt(T); c.camera.updateProjectionMatrix();
  await sleep(3500);
  // stall centre and size in image fractions (for the vehicle layer)
  const proj = (x, y, z) => { const v = new V3(x, y, z).project(c.camera); return [(v.x + 1) / 2, (1 - v.y) / 2]; };
  const s = ${JSON.stringify(STALL)};
  const corners = [[s.x - s.w / 2, s.z - s.l / 2], [s.x + s.w / 2, s.z - s.l / 2], [s.x - s.w / 2, s.z + s.l / 2], [s.x + s.w / 2, s.z + s.l / 2]].map(([x, z]) => proj(x, 0, z));
  const car = [[s.x - 0.95, 0, s.z - 2.2], [s.x + 0.95, 1.5, s.z + 2.2]];   // 1.9 × 4.4 × 1.5 m sedan
  const cc = []; for (const x of [car[0][0], car[1][0]]) for (const y of [0, 1.5]) for (const z of [car[0][2], car[1][2]]) cc.push(proj(x, y, z));
  const bb = (pts) => ({ left: Math.min(...pts.map((p) => p[0])), right: Math.max(...pts.map((p) => p[0])), top: Math.min(...pts.map((p) => p[1])), bottom: Math.max(...pts.map((p) => p[1])) });
  return JSON.stringify({ stall: bb(corners), car: bb(cc) });
})`;

async function render(name, W, H, shot) {
  const b = await launch({ root: SCRATCH, width: W, height: H, dpr: 1, mobile: false });
  await b.goto('index.html');
  const info = await b.ev(`${SCENE}(${W}, ${H}, ${JSON.stringify(shot)})`).catch((e) => { console.error("scene failed", e, b.logs.slice(-5)); return null; });
  const png = path.join(OUT, name + '.png');
  await b.screenshot(png);
  b.close();
  return { png, info: info && info !== 'ok' ? JSON.parse(info) : null };
}

const bg = await render('apartment-background', 1344, 1200, 'asset-map');
if (process.env.ONLY) { console.log(JSON.stringify(bg.info)); process.exit(0); }
const store = await render('apartment-store', 1024, 1024, 'store');
await render('imap-apartment-reference', 1200, 900, 'reference');
fs.writeFileSync(path.join(OUT, 'stall.json'), JSON.stringify({ assetMap: bg.info, store: store.info }, null, 2));
// WebP for the game (Pillow); keeps the PNG masters
execFileSync('python3', ['-c', `
from PIL import Image
Image.open(r'''${bg.png}''').convert('RGB').save(r'''${path.join(ROOT, 'assets/asset-map/apartment-background.webp')}''', 'WEBP', quality=86, method=6)
Image.open(r'''${store.png}''').convert('RGB').save(r'''${path.join(ROOT, 'assets/asset-map/apartment-store.webp')}''', 'WEBP', quality=86, method=6)
`]);
console.log(JSON.stringify({ assetMap: bg.info, store: store.info }, null, 1));
