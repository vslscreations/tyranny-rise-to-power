// The twelve approved iMap destinations, built procedurally. Each has its own architecture,
// materials, signage and night lighting so it is recognisable without a floating label.
// Live content (billboard screens) is drawn at runtime, never baked into geometry.
import * as THREE from 'three';
import { cyl, cone, sphere } from './geom.js';
import { drawPresidentScreen, drawCommunityScreen } from './billboard-screens.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32, range, pick } from './rng.js';
import { SIDEWALK_Y, LANDMARKS, CAMERA } from './layout.js';
const AZ = THREE.MathUtils.degToRad(CAMERA.azimuthDeg);

const Y = SIDEWALK_Y;
const rgb = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const Q = [[0, 0], [1, 0], [1, 1], [0, 1]];

/* ---------------------------- canvas signage ---------------------------- */
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const SERIF = 'Georgia, "Times New Roman", serif';
function star(g, x, y, R, r) { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r : R; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.closePath(); g.fill(); }
function rrect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

export function buildLandmarks(B, T, ctx) {
  const { nightOf, root } = ctx;
  const out = { trees: [], update: [], screens: {}, flags: [], beacons: [] };
  const r = mulberry32(777);
  const tb = () => B.get('trim'), mb = () => B.get('metal'), gb = () => B.get('gold'), fab = () => B.get('fabric');
  const site = (k) => LANDMARKS[k].site;
  const atSite = (k) => { const s = site(k) || LANDMARKS[k].hit; B.at((s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2); };
  const walls = (style, x0, z0, x1, z1, y0, y1, o = {}) => { const set = T.facades[style]; B.get(`f_${style}`).walls(x0, z0, x1, z1, y0, y1, set.tileW, set.tileH, { yBase: o.yBase ?? y0, u0: o.u0 || 0, v0: o.v0 || 0, faces: o.faces || 'nsew' }); };
  const wallsPoly = (style, pts, y0, y1, o = {}) => { const set = T.facades[style]; B.get(`f_${style}`).wallsPoly(pts, y0, y1, set.tileW, set.tileH, { yBase: o.yBase ?? y0 }); };
  const roof = (kind, x0, z0, x1, z1, y) => B.get(kind).flat(x0, z0, x1, z1, y + 0.03, 16);
  const box = (b, x0, y0, z0, x1, y1, z1, col) => b.box(x0, y0, z0, x1, y1, z1, col ? { color: rgb(col) } : {});
  const ao = (x0, z0, x1, z1, e = 2) => B.get('ao').quad([x0 - e, Y + 0.012, z1 + e], [x1 + e, Y + 0.012, z1 + e], [x1 + e, Y + 0.012, z0 - e], [x0 - e, Y + 0.012, z0 - e], Q);
  const plaza = (x0, z0, x1, z1) => B.get('plaza').flat(x0, z0, x1, z1, Y + 0.008, T.plaza.tile);
  const lawn = (x0, z0, x1, z1, y = Y + 0.01) => B.get('grass').flat(x0, z0, x1, z1, y, T.grass.tile);
  const hedgeRow = (x0, z, x1, col = '#3f5a2e') => { for (let x = x0; x < x1; x += 1.3) B.get('hedge').geometry(sphere(x, Y + 0.55, z, 0.62, 1), rgb(col)); };
  const planter = (x0, z0, x1, z1, col = '#d6ccb5') => { box(tb(), x0, Y, z0, x1, Y + 0.6, z1, col); lawn(x0 + 0.25, z0 + 0.25, x1 - 0.25, z1 - 0.25, Y + 0.62); };

  // Signs: planes with a canvas texture; emissive by night (and a little by day for LED signs).
  function sign(tex, w, h, pos, rotY = 0, { day = 0.05, night = 1.2, transparent = true, side = THREE.FrontSide, tilt = 0 } = {}) {
    const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: day, transparent, roughness: 0.5, side, alphaTest: transparent ? 0.02 : 0 });
    nightOf(m, 'emissiveIntensity', day, night);
    const me = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); me.position.set(...pos); me.rotation.set(tilt, rotY, 0);
    root.add(me); return me;
  }
  // Flat rooftop / ground logo oriented so it reads upright from the gameplay camera.
  function roofLogo(tex, x, y, z, w, h, { day = 0.12, night = 1.0 } = {}) {
    const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: day, transparent: true, alphaTest: 0.02, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    nightOf(m, 'emissiveIntensity', day, night);
    const me = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); me.rotation.order = 'YXZ'; me.rotation.set(-Math.PI / 2, AZ, 0); me.position.set(x, y, z); root.add(me); return me;
  }
  // Upright brand sign standing on a roof, turned to face the gameplay camera.
  function crownSign(tex, x, y, z, w, h, opts = {}) {
    const me = sign(tex, w, h, [x, y + h / 2 + 0.6, z], AZ, { side: THREE.DoubleSide, ...opts });
    for (const dx of [-w * 0.35, w * 0.35]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.8 + h * 0.15, 0.18), new THREE.MeshStandardMaterial({ color: 0x2a2c30 })); leg.position.set(x + Math.cos(AZ) * dx, y + 0.4, z - Math.sin(AZ) * dx); root.add(leg); }
    return me;
  }
  const wordmark = (text, { w = 1024, h = 220, bg, fg = '#ffffff', font = FONT, weight = 800, size = 130, stroke, icon, radius = 30, track = 4, glow } = {}) => canvasTex(w, h, (g, W, H) => {
    if (bg) { rrect(g, 4, 4, W - 8, H - 8, radius); g.fillStyle = bg; g.fill(); if (stroke) { g.lineWidth = 10; g.strokeStyle = stroke; g.stroke(); } }
    let x = W / 2; if (icon) { icon(g, H); x = W / 2 + H * 0.35; }
    g.fillStyle = fg; g.font = `${weight} ${size}px ${font}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.letterSpacing = `${track}px`;
    if (glow) { g.shadowColor = glow; g.shadowBlur = 26; }
    g.fillText(text, x, H / 2 + 6);
  });
  // Additive floodlight wash on a facade (night only).
  const washTex = canvasTex(8, 256, (g, w, h) => { const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, 'rgba(255,205,140,0.9)'); gr.addColorStop(0.35, 'rgba(255,200,140,0.35)'); gr.addColorStop(1, 'rgba(255,200,140,0.05)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  const washTexCool = canvasTex(8, 256, (g, w, h) => { const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, 'rgba(160,110,255,0.9)'); gr.addColorStop(0.4, 'rgba(140,90,255,0.3)'); gr.addColorStop(1, 'rgba(120,80,255,0.02)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  function wash(a, b, y0, y1, cool = false, strength = 0.45) {
    const m = new THREE.MeshBasicMaterial({ map: cool ? washTexCool : washTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, side: THREE.DoubleSide });
    nightOf(m, 'opacity', 0, strength);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y1, a[1]], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const me = new THREE.Mesh(g, m); me.renderOrder = 2; root.add(me);
  }
  // Emissive neon / LED strips (vertical or horizontal boxes) with a day/night intensity.
  const neonMats = {};
  function neon(color, x0, y0, z0, x1, y1, z1, day = 0.25, night = 2.2) {
    const key = `${color}_${day}_${night}`;
    if (!neonMats[key]) { neonMats[key] = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: color, emissiveIntensity: day }); nightOf(neonMats[key], 'emissiveIntensity', day, night); }
    const me = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), neonMats[key]); me.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); root.add(me); return me;
  }
  const flagTex = canvasTex(192, 120, (g, W, H) => { g.fillStyle = '#121a2e'; g.fillRect(0, 0, W, H); g.fillStyle = '#c9a25c'; g.fillRect(0, H * 0.42, W, H * 0.16); g.fillStyle = '#7a1f24'; g.fillRect(0, 0, W * 0.08, H); g.fillStyle = '#e4c27a'; star(g, W * 0.32, H * 0.5, 22, 9); });
  const flagMat = new THREE.MeshStandardMaterial({ map: flagTex, side: THREE.DoubleSide, roughness: 0.8 });
  const addFlag = (x, y, z, w = 2.2, h = 1.4) => { const fg = new THREE.PlaneGeometry(w, h, 8, 3); fg.translate(w / 2, -h / 2, 0); const f = new THREE.Mesh(fg, flagMat); f.userData.dynamic = true; f.position.set(x + 0.1, y, z); root.add(f); out.flags.push({ mesh: f, base: fg.attributes.position.array.slice(), w }); };
  const flagpole = (x, z, h = 12, ybase = Y) => { mb().geometry(cyl(x, ybase, z, 0.06, 0.1, h, 6), rgb('#d9d6cf')); addFlag(x, ybase + h - 0.3, z); };

  /* ======================= Presidential Tower (townhall) ======================= */
  {
    atSite('townhall');
    const cx = -12;
    const seal = canvasTex(256, 256, (g, W) => { g.translate(W / 2, W / 2); g.fillStyle = '#121a2e'; g.beginPath(); g.arc(0, 0, 120, 0, 7); g.fill(); g.strokeStyle = '#d8b56a'; g.lineWidth = 9; g.beginPath(); g.arc(0, 0, 114, 0, 7); g.stroke(); g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 96, 0, 7); g.stroke(); g.fillStyle = '#e4c27a'; star(g, 0, 0, 62, 26); for (const sd of [-1, 1]) for (let i = 0; i < 9; i++) { const a = Math.PI / 2 + sd * (0.35 + i * 0.2); g.save(); g.rotate(a); g.translate(80, 0); g.rotate(sd * 0.6); g.fillStyle = '#c9a65e'; g.beginPath(); g.ellipse(0, 0, 9, 4, 0, 0, 7); g.fill(); g.restore(); } });
    plaza(-40, -62, 16, -36); lawn(-40, -100, -35, -62); lawn(11, -100, 16, -62);
    for (const z of [-94, -82, -70]) { out.trees.push({ x: -37.5, z, s: 0.95, kind: 1 }, { x: 13.5, z, s: 0.95, kind: 1 }); }
    // podium: black granite with a two-storey gold-framed glass lobby
    const pod = [-34, -96, 10, -62], podTop = Y + 14;
    walls('presGlass', pod[0], pod[1], pod[2], pod[3], Y, Y + 9);
    box(tb(), pod[0] - 0.2, Y + 9, pod[1] - 0.2, pod[2] + 0.2, podTop, pod[3] + 0.2, '#16181c');
    box(gb(), pod[0] - 0.3, podTop - 0.5, pod[1] - 0.3, pod[2] + 0.3, podTop, pod[3] + 0.3);
    box(gb(), pod[0] - 0.25, Y + 9, pod[1] - 0.25, pod[2] + 0.25, Y + 9.35, pod[3] + 0.25);
    roof('roofDark', pod[0], pod[1], pod[2], pod[3], podTop);
    // grand entrance: gold canopy on black columns, steps and a red carpet
    box(gb(), cx - 11, Y + 6.2, -62, cx + 11, Y + 6.8, -54.5);
    box(tb(), cx - 10.6, Y + 6.8, -61.5, cx + 10.6, Y + 7.0, -55, '#16181c');
    for (const dx of [-9.5, -3.2, 3.2, 9.5]) { box(tb(), cx + dx - 0.45, Y, -55.6, cx + dx + 0.45, Y + 6.2, -54.7, '#121417'); box(gb(), cx + dx - 0.55, Y + 5.6, -55.7, cx + dx + 0.55, Y + 6.2, -54.6); }
    box(tb(), cx - 12, Y, -54.5, cx + 12, Y + 0.45, -50.5, '#202226'); box(tb(), cx - 12, Y, -50.5, cx + 12, Y + 0.25, -48.5, '#202226');
    fab().quad([cx - 2, Y + 0.47, -50.5], [cx + 2, Y + 0.47, -50.5], [cx + 2, Y + 0.47, -62], [cx - 2, Y + 0.47, -62], Q, rgb('#8f1d24'));
    fab().quad([cx - 2, Y + 0.02, -36], [cx + 2, Y + 0.02, -36], [cx + 2, Y + 0.27, -48.5], [cx - 2, Y + 0.27, -48.5], Q, rgb('#8f1d24'));
    // shaft: black glass with gold mullions, gold fins and bands
    const s1 = [-30, -92, 6, -66], s1b = podTop, s1t = Y + 78;
    walls('presGlass', s1[0], s1[1], s1[2], s1[3], s1b, s1t, { yBase: Y });
    for (const [x, z] of [[s1[0], s1[3]], [s1[2], s1[3]], [s1[0], s1[1]], [s1[2], s1[1]]]) box(gb(), x - 0.55, s1b, z - 0.55, x + 0.55, s1t + 2.5, z + 0.55);
    for (const x of [cx - 6, cx + 6]) box(gb(), x - 0.3, s1b, s1[3] - 0.5, x + 0.3, s1t, s1[3]);
    for (let y = s1b + 16; y < s1t - 4; y += 16) box(gb(), s1[0] - 0.15, y, s1[1] - 0.15, s1[2] + 0.15, y + 0.45, s1[3] + 0.15);
    box(gb(), s1[0] - 0.6, s1t, s1[1] - 0.6, s1[2] + 0.6, s1t + 0.9, s1[3] + 0.6); roof('roofDark', s1[0], s1[1], s1[2], s1[3], s1t + 0.9);
    const s2 = [-26, -89, 2, -69], s2t = Y + 92;
    walls('presGlass', s2[0], s2[1], s2[2], s2[3], s1t + 0.9, s2t, { yBase: Y });
    for (const [x, z] of [[s2[0], s2[3]], [s2[2], s2[3]], [s2[0], s2[1]], [s2[2], s2[1]]]) box(gb(), x - 0.45, s1t + 0.9, z - 0.45, x + 0.45, s2t + 1.8, z + 0.45);
    box(gb(), s2[0] - 0.5, s2t, s2[1] - 0.5, s2[2] + 0.5, s2t + 0.7, s2[3] + 0.5);
    B.get('plaza').flat(s2[0], s2[1], s2[2], s2[3], s2t + 0.73, 6);
    // PRESIDENTIAL PENTHOUSE: double-height glass top floor in a gold frame, warm chandelier-lit
    // interior visible day and night, infinity-pool terrace facing the city, gold LED crown.
    const ph = [-25, -88, 1, -74.5], py0 = s2t + 0.7, py1 = py0 + 8.2;
    for (let x = ph[0]; x <= ph[2] + 0.01; x += (ph[2] - ph[0]) / 8) { box(gb(), x - 0.14, py0, ph[3] - 0.14, x + 0.14, py1, ph[3] + 0.14); box(gb(), x - 0.14, py0, ph[1] - 0.14, x + 0.14, py1, ph[1] + 0.14); }
    for (let z = ph[1]; z <= ph[3] + 0.01; z += (ph[3] - ph[1]) / 5) { box(gb(), ph[0] - 0.14, py0, z - 0.14, ph[0] + 0.14, py1, z + 0.14); box(gb(), ph[2] - 0.14, py0, z - 0.14, ph[2] + 0.14, py1, z + 0.14); }
    box(gb(), ph[0], py0 + 4.0, ph[3] - 0.12, ph[2], py0 + 4.25, ph[3] + 0.12);                       // mezzanine line
    box(gb(), ph[0] - 1.4, py1, ph[1] - 1.4, ph[2] + 1.4, py1 + 0.7, ph[3] + 1.4);                      // crown slab
    neon(0xffcf7a, ph[0] - 1.45, py1 + 0.05, ph[3] + 1.35, ph[2] + 1.45, py1 + 0.25, ph[3] + 1.5, 0.5, 3.2);
    neon(0xffcf7a, ph[2] + 1.35, py1 + 0.05, ph[1] - 1.45, ph[2] + 1.5, py1 + 0.25, ph[3] + 1.45, 0.5, 3.2);
    const rail = (x0, z0, x1, z1) => box(gb(), x0, py0 + 1.0, z0, x1, py0 + 1.1, z1);
    rail(s2[0], s2[3] - 0.1, s2[2], s2[3]); rail(s2[0], s2[1], s2[2], s2[1] + 0.1); rail(s2[0], s2[1], s2[0] + 0.1, s2[3]); rail(s2[2] - 0.1, s2[1], s2[2], s2[3]);
    for (let x = s2[0]; x <= s2[2]; x += 1.6) box(gb(), x - 0.04, py0, s2[3] - 0.08, x + 0.04, py0 + 1.1, s2[3]);
    // terrace: infinity pool, loungers, planters
    box(tb(), -22, py0, -73, -2, py0 + 0.35, -70, '#e8e0d0');
    B.get('water').flat(-21.6, -72.7, -2.4, -70.3, py0 + 0.37, 4);
    for (let x = -24; x <= -18; x += 2.2) box(tb(), x - 0.4, py0, -74.3, x + 0.4, py0 + 0.35, -73.4, '#f4efe6');
    for (let x = 0; x <= 2; x += 2.2) box(tb(), x - 0.4, py0, -73.2, x + 0.4, py0 + 0.35, -70.3, '#f4efe6');
    for (const x of [-25.2, 1.2]) { box(tb(), x - 0.6, py0, -71.2, x + 0.6, py0 + 0.8, -70, '#16181c'); B.get('hedge').geometry(sphere(x, py0 + 1.25, -70.6, 0.6, 1), rgb('#3f6a32')); }
    const phTex = canvasTex(1024, 320, (g, W, H) => {
      const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#8a6430'); gr.addColorStop(0.45, '#ffd28a'); gr.addColorStop(1, '#fff2d6'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(80,52,22,0.55)'; g.fillRect(0, H * 0.47, W, 10);                                        // mezzanine slab
      for (let i = 0; i < 7; i++) { const x = 70 + i * 140; g.fillStyle = 'rgba(70,45,20,0.45)'; g.fillRect(x, H * 0.52, 46, H * 0.48); g.fillRect(x - 20, H * 0.82, 86, 14); }   // furniture
      for (let i = 0; i < 4; i++) { const x = 130 + i * 250; g.fillStyle = 'rgba(60,40,18,0.5)'; g.fillRect(x, H * 0.08, 70, H * 0.36); }                              // upper-level shelving
      for (let i = 0; i < 5; i++) { const x = 100 + i * 205, y = H * 0.28; const cg = g.createRadialGradient(x, y, 2, x, y, 70); cg.addColorStop(0, 'rgba(255,255,240,1)'); cg.addColorStop(0.25, 'rgba(255,230,170,0.9)'); cg.addColorStop(1, 'rgba(255,210,140,0)'); g.fillStyle = cg; g.fillRect(x - 70, y - 70, 140, 140); }   // chandeliers
    });
    const phMat = new THREE.MeshStandardMaterial({ color: 0x241c12, roughness: 0.05, metalness: 0.35, envMapIntensity: 1.2, emissive: 0xffffff, emissiveMap: phTex, emissiveIntensity: 0.55 });
    nightOf(phMat, 'emissiveIntensity', 0.55, 2.4);
    const phMesh = new THREE.Mesh(new THREE.BoxGeometry(ph[2] - ph[0], py1 - py0, ph[3] - ph[1]), phMat); phMesh.position.set((ph[0] + ph[2]) / 2, (py0 + py1) / 2, (ph[1] + ph[3]) / 2); phMesh.castShadow = true; root.add(phMesh);
    // warm glow spilling onto the terrace and pool at night
    wash([ph[0], ph[3] + 0.2], [ph[2], ph[3] + 0.2], py0, py1, false, 0.5);
    // helipad
    const heli = canvasTex(256, 256, (g, W) => { g.fillStyle = '#23262b'; g.beginPath(); g.arc(W / 2, W / 2, W / 2 - 2, 0, 7); g.fill(); g.strokeStyle = '#e4c27a'; g.lineWidth = 10; g.beginPath(); g.arc(W / 2, W / 2, W / 2 - 22, 0, 7); g.stroke(); g.fillStyle = '#e8e4da'; g.font = `800 120px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('H', W / 2, W / 2 + 6); });
    const hp = new THREE.Mesh(new THREE.CircleGeometry(5.2, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: heli, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 })); hp.position.set(-12, py1 + 0.72, -81); root.add(hp);
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; out.beacons.push(neon(0xffc870, -12 + Math.cos(a) * 5.6 - 0.12, py1 + 0.7, -81 + Math.sin(a) * 5.6 - 0.12, -12 + Math.cos(a) * 5.6 + 0.12, py1 + 0.9, -81 + Math.sin(a) * 5.6 + 0.12, 0.4, 3)); }
    flagpole(3.2, -76, 9, py1 + 0.7);
    // signage: gold letters on the black band, banners, seal
    const presSign = canvasTex(1536, 128, (g, W, H) => { g.fillStyle = '#e2bd6e'; g.font = `700 86px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.letterSpacing = '22px'; g.fillText('PRESIDENTIAL TOWER', W / 2, H / 2 + 4); });
    sign(presSign, 36, 3, [cx, Y + 11.6, pod[3] + 0.25], 0, { day: 0.15, night: 1.6 });
    sign(seal, 6.4, 6.4, [cx, s1b + 9, s1[3] + 0.08], 0, { day: 0.1, night: 0.9 });
    const banner = canvasTex(64, 256, (g, W, H) => { g.fillStyle = '#16213a'; g.fillRect(0, 0, W, H); g.fillStyle = '#c9a25c'; g.fillRect(0, 0, W, 8); g.fillRect(0, H - 8, W, 8); g.fillStyle = '#e4c27a'; star(g, W / 2, H * 0.3, 20, 8); });
    for (const x of [pod[0] + 3, pod[0] + 7, pod[2] - 7, pod[2] - 3]) sign(banner, 2, 7.5, [x, Y + 4.6, pod[3] + 0.12], 0, { day: 0, night: 0.4, transparent: false });
    for (const x of [cx - 8, cx, cx + 8]) flagpole(x, -40, 13);
    // forecourt: inlaid gold presidential seal (reads from the gameplay camera), black planters
    roofLogo(seal, cx, Y + 0.04, -43, 11, 11, { day: 0.25, night: 1.1 });
    for (const x0 of [-39, 7]) { box(tb(), x0, Y, -60, x0 + 8, Y + 0.6, -56, '#16181c'); lawn(x0 + 0.3, -59.7, x0 + 7.7, -56.3, Y + 0.62); }
    ao(pod[0], pod[1], pod[2], pod[3], 2.4);
    // night: floodlit black-and-gold facade
    wash([s1[0], s1[3] + 0.06], [s1[2], s1[3] + 0.06], s1b, s1t, false, 0.35); wash([s1[2] + 0.06, s1[3]], [s1[2] + 0.06, s1[1]], s1b, s1t, false, 0.3);
    wash([pod[0], pod[3] + 0.06], [pod[2], pod[3] + 0.06], Y, podTop, false, 0.5);
    out.towerTop = [-12, py1 + 10, -79];
  }

  /* ============================ Stock Exchange ============================ */
  {
    atSite('stocks');
    const S = site('stocks'); plaza(S.x0, -20, S.x1, S.z1);
    const b = [-80, -58, -55, -27], top = Y + 19;
    walls('limestone', b[0], b[1], b[2], b[3], Y + 1.6, top);
    box(tb(), b[0] - 0.4, Y, b[1] - 0.4, b[2] + 0.4, Y + 1.6, b[3] + 0.4, '#cfc4ae');
    box(tb(), b[0] - 0.6, top, b[1] - 0.6, b[2] + 0.6, top + 1.4, b[3] + 0.6, '#ddd3bf');
    B.get('trim').flat(b[0], b[1], b[2], b[3], top + 1.43, 4, rgb('#5f8f7f'));   // green copper patina roof
    crownSign(wordmark('STOCK EXCHANGE', { w: 1536, h: 200, bg: '#1d2b26', fg: '#e8cf8a', font: SERIF, weight: 700, size: 104, stroke: '#c9a25c', track: 14 }), -67.5, top + 1.45, -30, 22, 2.9, { day: 0.15, night: 1.2 });
    // glass skylight vault over the trading floor
    const vault = new THREE.CylinderGeometry(5, 5, 18, 12, 1, false, 0, Math.PI); vault.rotateZ(Math.PI / 2); vault.rotateY(Math.PI / 2); vault.translate(-67.5, top + 1.4, -42.5);
    B.get('f_glassDark').geometry(vault);
    // portico: stylobate, steps, eight columns, entablature, pediment
    const px0 = -81, px1 = -54, pz0 = -27, pz1 = -19.5;
    box(tb(), px0, Y, pz0, px1, Y + 1.6, pz1, '#d6ccb5');
    for (let k = 0; k < 4; k++) box(tb(), px0 + 1 + k * 0.2, Y, pz1, px1 - 1 - k * 0.2, Y + 1.6 - k * 0.4, pz1 + 1.0 + k * 1.0, '#d9cfb9');
    for (let i = 0; i < 8; i++) { const x = px0 + 2 + i * ((px1 - px0 - 4) / 7); box(tb(), x - 0.9, Y + 1.6, -21.4, x + 0.9, Y + 2.1, -19.8, '#c9bfa8'); tb().geometry(cyl(x, Y + 2.1, -20.6, 0.62, 0.7, 12.2, 14), rgb('#e2d9c6')); box(tb(), x - 0.95, Y + 14.3, -21.5, x + 0.95, Y + 14.8, -19.7, '#c9bfa8'); }
    box(tb(), px0 - 0.4, Y + 14.8, pz0 - 0.5, px1 + 0.4, Y + 17.6, pz1 + 0.2, '#e2d9c6');
    const ped = new THREE.Shape(); ped.moveTo(px0 - 0.6, 0); ped.lineTo(px1 + 0.6, 0); ped.lineTo((px0 + px1) / 2, 5.2); ped.lineTo(px0 - 0.6, 0);
    const pg = new THREE.ExtrudeGeometry(ped, { depth: 8.2, bevelEnabled: false }); pg.translate(0, Y + 17.6, pz0 - 0.4); tb().geometry(pg, rgb('#e6ddca'));
    const fr = canvasTex(1536, 128, (g, W, H) => { g.fillStyle = '#5b5345'; g.font = `700 80px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.letterSpacing = '24px'; g.fillText('STOCK EXCHANGE', W / 2, H / 2 + 4); });
    sign(fr, 22, 1.9, [(px0 + px1) / 2, Y + 16.2, pz1 + 0.23], 0, { day: 0, night: 0.25 });
    const medal = canvasTex(256, 256, (g, W) => { g.translate(W / 2, W / 2); g.fillStyle = '#c9a25c'; g.beginPath(); g.arc(0, 0, 110, 0, 7); g.fill(); g.fillStyle = '#e8ddc4'; g.beginPath(); g.arc(0, 0, 92, 0, 7); g.fill(); g.strokeStyle = '#8a6b3c'; g.lineWidth = 12; g.lineJoin = 'round'; g.beginPath(); g.moveTo(-60, 40); g.lineTo(-20, 0); g.lineTo(10, 22); g.lineTo(60, -38); g.stroke(); g.fillStyle = '#8a6b3c'; g.beginPath(); g.moveTo(66, -46); g.lineTo(36, -40); g.lineTo(58, -18); g.fill(); });
    sign(medal, 3.2, 3.2, [(px0 + px1) / 2, Y + 19.8, pz1 + 0.35], 0, { day: 0.05, night: 0.7 });
    // LED ticker across the doors (placeholder text; markets are not open yet)
    const tick = document.createElement('canvas'); tick.width = 2048; tick.height = 64;
    { const g = tick.getContext('2d'); g.fillStyle = '#05080a'; g.fillRect(0, 0, 2048, 64); g.font = `700 38px ui-monospace, Menlo, monospace`; g.textBaseline = 'middle'; const items = [['MARKET OPENS SOON', '#e4c27a'], ['▲ TYR 0.00', '#3ddc84'], ['▼ CIV 0.00', '#ff5a52'], ['▲ GOV 0.00', '#3ddc84'], ['TRADING LOCKED', '#e4c27a']]; let x = 20; for (let k = 0; k < 3; k++) for (const [t, col] of items) { g.fillStyle = col; g.fillText(t, x, 34); x += g.measureText(t).width + 60; } }
    const tickTex = new THREE.CanvasTexture(tick); tickTex.colorSpace = THREE.SRGBColorSpace; tickTex.wrapS = THREE.RepeatWrapping; tickTex.repeat.set(0.45, 1);
    sign(tickTex, 20, 0.85, [(px0 + px1) / 2, Y + 9.6, b[3] + 0.06], 0, { day: 0.9, night: 1.3, transparent: false });
    out.update.push((t) => { tickTex.offset.x = (t * 0.03) % 1; });
    for (const x of [-79, -56]) out.trees.push({ x, z: -15.5, s: 0.85, kind: 1 });
    ao(b[0], b[1], b[2], b[3]);
    wash([px0, pz1 + 0.3], [px1, pz1 + 0.3], Y, Y + 22, false, 0.45);
  }

  /* ============================== Apartments ============================== */
  {
    atSite('apartments');
    const a = [-80, -116, -55, -94], top = Y + 7 * 3.2 + 0.3;
    lawn(-83, -120, -52, -88);
    walls('brickRed', a[0], a[1], a[2], a[3], Y, top);
    const wing = [-80, -94, -70, -80]; walls('brickRed', wing[0], wing[1], wing[2], wing[3], Y, Y + 5 * 3.2, { u0: 0.25 });
    box(tb(), a[0] - 0.5, top, a[1] - 0.5, a[2] + 0.5, top + 0.9, a[3] + 0.5, '#cfc6b4'); roof('roofTar', a[0], a[1], a[2], a[3], top + 0.9);
    box(tb(), wing[0] - 0.4, Y + 16, wing[1], wing[2] + 0.4, Y + 16.7, wing[3] + 0.4, '#cfc6b4'); roof('roofTar', wing[0], wing[1], wing[2], wing[3], Y + 16.7);
    // balconies with railings on the south face (east bay)
    for (let f = 1; f < 7; f++) for (const x of [-68, -62.5, -57.5]) { const y = Y + f * 3.2; box(tb(), x - 1.7, y - 0.15, a[3], x + 1.7, y, a[3] + 1.3, '#bdb4a2'); box(mb(), x - 1.7, y, a[3] + 1.25, x + 1.7, y + 1.0, a[3] + 1.32, '#2a2c2f'); }
    // water tower + entrance canopy + sign
    const wx = -74, wz = -110, ry = top + 0.9;
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(tb(), wx + dx * 1.2 - 0.09, ry, wz + dz * 1.2 - 0.09, wx + dx * 1.2 + 0.09, ry + 2.6, wz + dz * 1.2 + 0.09, '#3b3530');
    tb().geometry(cyl(wx, ry + 2.6, wz, 1.7, 1.75, 3.6, 12), rgb('#7b5b3f')); tb().geometry(cone(wx, ry + 6.2, wz, 1.9, 1.3, 12, 0), rgb('#4f4134'));
    box(tb(), -66, Y + 3.4, a[3], -59, Y + 3.7, a[3] + 2.6, '#25402f');
    for (const x of [-65.6, -59.4]) box(mb(), x - 0.06, Y, a[3] + 2.4, x + 0.06, Y + 3.4, a[3] + 2.55, '#2a2c2f');
    const ap = canvasTex(512, 96, (g, W, H) => { g.fillStyle = '#25402f'; g.fillRect(0, 0, W, H); g.fillStyle = '#e8dcc0'; g.font = `600 52px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.letterSpacing = '8px'; g.fillText('APARTMENTS', W / 2, H / 2 + 3); });
    sign(ap, 6.4, 1.2, [-62.5, Y + 4.4, a[3] + 2.62], 0, { day: 0.05, night: 0.9, transparent: false });
    crownSign(wordmark('APARTMENTS', { w: 1280, h: 200, fg: '#f2e7c9', font: SERIF, weight: 700, size: 150, track: 16, glow: '#ffcf80' }), -62, top + 0.9, -96, 18, 2.8, { day: 0.05, night: 1.3 });
    ao(a[0], a[1], a[2], a[3]); ao(wing[0], wing[1], wing[2], wing[3]);
  }

  /* =============================== Fakebook =============================== */
  {
    atSite('fakebook');
    const S = site('fakebook'); plaza(S.x0, -32, S.x1, S.z1);
    const t = [54, -60, 86, -34], top = Y + 13 * 4.0;
    walls('techGlass', t[0], t[1], t[2], t[3], Y + 4.5, top, { yBase: Y + 4.5 });
    walls('techGlass', t[0] + 3, t[1] + 3, t[2] - 3, t[3] - 3, Y, Y + 4.5, { yBase: Y });
    // white exoskeleton frame
    const W = '#f1f3f5';
    for (const [x, z] of [[t[0], t[3]], [t[2], t[3]], [t[0], t[1]], [t[2], t[1]]]) box(tb(), x - 0.7, Y, z - 0.7, x + 0.7, top + 1.4, z + 0.7, W);
    for (let y = Y + 4.5; y <= top; y += 16) box(tb(), t[0] - 0.5, y - 0.5, t[1] - 0.5, t[2] + 0.5, y + 0.3, t[3] + 0.5, W);
    box(tb(), t[0] - 0.8, top, t[1] - 0.8, t[2] + 0.8, top + 1.4, t[3] + 0.8, W);
    // rooftop garden terrace
    B.get('trim').flat(t[0], t[1], t[2], t[3], top + 1.42, 4, rgb('#2f6fe0'));
    for (const [x, z] of [[57, -57], [83, -37]]) out.trees.push({ x, z, s: 0.7, kind: 1, y: top + 1.4 });
    box(mb(), t[0] + 0.8, top + 1.4, t[3] - 0.9, t[2] - 0.8, top + 2.5, t[3] - 0.8, '#cfe3ef');
    // low glass pavilion with a cantilevered white roof
    walls('techGlass', 58, -32, 82, -22, Y, Y + 6.5, { yBase: Y });
    box(tb(), 55, Y + 6.5, -34, 85, Y + 7.3, -19, W); roof('roofLight', 55, -34, 85, -19, Y + 7.3);
    for (const x of [56, 84]) box(tb(), x - 0.3, Y, -19.8, x + 0.3, Y + 6.5, -19.2, W);
    // brand sign (generic chat-bubble mark; the game's own name)
    const fb = canvasTex(1024, 220, (g, Wc, Hc) => { rrect(g, 0, 0, Wc, Hc, 40); g.fillStyle = '#2f6fe0'; g.fill(); g.fillStyle = '#ffffff'; rrect(g, 46, 46, 128, 104, 30); g.fill(); g.beginPath(); g.moveTo(80, 140); g.lineTo(70, 182); g.lineTo(118, 146); g.fill(); g.fillStyle = '#2f6fe0'; for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(84 + i * 26, 98, 9, 0, 7); g.fill(); } g.fillStyle = '#ffffff'; g.font = `700 128px ${FONT}`; g.textBaseline = 'middle'; g.fillText('Fakebook', 216, Hc / 2 + 6); });
    sign(fb, 20, 4.3, [70, Y + 9.6, -18.95], 0, { day: 0.4, night: 1.4, transparent: true });
    roofLogo(fb, 70, top + 1.46, -47, 27, 5.8, { day: 0.3, night: 1.3 });
    sign(fb, 12, 2.6, [86.85, top - 4, -47], Math.PI / 2, { day: 0.35, night: 1.4 });
    for (const x of [50, 90]) for (const z of [-28, -18]) out.trees.push({ x, z, s: 0.8, kind: 1 });
    ao(t[0], t[1], t[2], t[3]);
  }

  /* =============================== Local News =============================== */
  {
    atSite('localnews');
    const S = site('localnews'); plaza(S.x0, -90, S.x1, S.z1);
    const n = [52, -122, 86, -90], top = Y + 10 * 3.9;
    walls('newsGlass', n[0], n[1], n[2], n[3], Y, top, { yBase: Y });
    const W = '#eef1f4';
    for (const [x, z] of [[n[0], n[3]], [n[2], n[3]], [n[0], n[1]], [n[2], n[1]]]) box(tb(), x - 0.6, Y, z - 0.6, x + 0.6, top + 1.2, z + 0.6, W);
    box(tb(), n[0] - 0.7, top, n[1] - 0.7, n[2] + 0.7, top + 1.2, n[3] + 0.7, W); roof('roofDark', n[0], n[1], n[2], n[3], top + 1.2);
    // red LED news ticker wrapping the second floor
    const tick = document.createElement('canvas'); tick.width = 2048; tick.height = 64;
    { const g = tick.getContext('2d'); g.fillStyle = '#7a0d10'; g.fillRect(0, 0, 2048, 64); g.fillStyle = '#ffffff'; g.font = `800 40px ${FONT}`; g.textBaseline = 'middle'; let x = 20; for (let k = 0; k < 4; k++) for (const t of ['LOCAL NEWS', '•', 'CITY HALL UPDATE AT 6', '•', 'WEATHER: CLEAR TONIGHT', '•', 'ELECTION COVERAGE ALL WEEK', '•']) { g.fillText(t, x, 34); x += g.measureText(t).width + 26; } }
    const tt = new THREE.CanvasTexture(tick); tt.colorSpace = THREE.SRGBColorSpace; tt.wrapS = THREE.RepeatWrapping; tt.repeat.set(0.5, 1);
    sign(tt, n[2] - n[0], 1.3, [(n[0] + n[2]) / 2, Y + 8.6, n[3] + 0.08], 0, { day: 1.0, night: 1.5, transparent: false });
    const tt2 = tt.clone(); tt2.needsUpdate = true; sign(tt2, n[3] - n[1], 1.3, [n[2] + 0.08, Y + 8.6, (n[1] + n[3]) / 2], Math.PI / 2, { day: 1.0, night: 1.5, transparent: false });
    out.update.push((t) => { tt.offset.x = (t * 0.04) % 1; tt2.offset.x = (t * 0.04 + 0.3) % 1; });
    const ln = canvasTex(1024, 200, (g, Wc, Hc) => { rrect(g, 0, 0, Wc, Hc, 22); g.fillStyle = '#163a66'; g.fill(); g.fillStyle = '#d9272e'; g.fillRect(0, Hc - 30, Wc, 30); g.fillStyle = '#ffffff'; rrect(g, 34, 34, 120, 110, 14); g.fill(); g.fillStyle = '#163a66'; for (let i = 0; i < 4; i++) g.fillRect(52, 56 + i * 20, 84, 8); g.fillStyle = '#ffffff'; g.font = `800 104px ${FONT}`; g.textBaseline = 'middle'; g.letterSpacing = '6px'; g.fillText('LOCAL NEWS', 186, 92); });
    sign(ln, 20, 3.9, [69, top - 3.5, n[3] + 0.09], 0, { day: 0.35, night: 1.4 });
    roofLogo(ln, 64, top + 1.25, -109, 22, 4.3, { day: 0.3, night: 1.2 });
    // broadcast mast + satellite dishes on the roof
    const ry = top + 1.2, mx = 79, mz = -114;
    for (let y = ry; y < ry + 26; y += 2) { const w = 1.4 - (y - ry) * 0.035; for (const [dx, dz] of [[-w, -w], [w, -w], [-w, w], [w, w]]) mb().box(mx + dx - 0.06, y, mz + dz - 0.06, mx + dx + 0.06, y + 2, mz + dz + 0.06, { color: rgb('#c9ccd0') }); mb().box(mx - w, y + 1.9, mz - w, mx + w, y + 2, mz + w, { color: rgb('#c9ccd0') }); }
    out.beacons.push(neon(0xff2a1a, mx - 0.25, ry + 26, mz - 0.25, mx + 0.25, ry + 26.6, mz + 0.25, 0.6, 4));
    for (const [x, z, s] of [[84, -98, 1.8], [84, -105, 1.4], [76, -96, 1.3]]) { const g = new THREE.SphereGeometry(s, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2.4); g.rotateX(-0.9); g.translate(x, ry + s * 0.9 + 0.8, z); mb().geometry(g, rgb('#e6e8ea')); mb().box(x - 0.15, ry, z - 0.15, x + 0.15, ry + 1.2, z + 0.15, { color: rgb('#8d9194') }); }
    ao(n[0], n[1], n[2], n[3]);
  }

  /* ================================ Lucky 7 ================================ */
  {
    atSite('lucky7');
    const S = site('lucky7'); plaza(S.x0, 44, S.x1, S.z1);
    // octagonal stepped massing (chamfered corners), cream walls with red & gold bands
    const oct = (x0, z0, x1, z1, c) => [[x0 + c, z1], [x1 - c, z1], [x1, z1 - c], [x1, z0 + c], [x1 - c, z0], [x0 + c, z0], [x0, z0 + c], [x0, z1 - c]];
    const tiers = [[-80, 16, -40, 44, 5, Y, Y + 15.2], [-77, 19, -43, 41, 4.5, Y + 16.4, Y + 26], [-72.5, 22, -47.5, 38, 3.5, Y + 27.2, Y + 33]];
    tiers.forEach(([x0, z0, x1, z1, c, y0, y1], i) => {
      const pts = oct(x0, z0, x1, z1, c);
      wallsPoly('casino', pts, y0, y1, { yBase: Y });
      B.get('trim').flatPoly(oct(x0 - 0.5, z0 - 0.5, x1 + 0.5, z1 + 0.5, c + 0.2), y1 + 0.6, 4, rgb('#8f1d24'));
      const band = B.get('trim'); const o = oct(x0 - 0.5, z0 - 0.5, x1 + 0.5, z1 + 0.5, c + 0.2);
      band.wallsPoly(o, y1, y1 + 0.6, 4, 4, { color: rgb('#8f1d24') });
      B.get('gold').wallsPoly(oct(x0 - 0.6, z0 - 0.6, x1 + 0.6, z1 + 0.6, c + 0.25), y1 + 0.6, y1 + 1.0, 4, 4);
      B.get('roofDark').flatPoly(oct(x0, z0, x1, z1, c), y1 + 1.02, 16);
    });
    // grand canopy with marquee, gold columns, red carpet, steps
    const cx = -60, fz = 44;
    box(tb(), cx - 13, Y + 5.6, fz, cx + 13, Y + 6.6, fz + 7, '#8f1d24'); box(gb(), cx - 13.2, Y + 6.6, fz - 0.1, cx + 13.2, Y + 7.0, fz + 7.2);
    for (const dx of [-12, -6, 6, 12]) { box(gb(), cx + dx - 0.35, Y, fz + 6.3, cx + dx + 0.35, Y + 5.6, fz + 7.0); }
    box(tb(), cx - 10, Y, fz + 7, cx + 10, Y + 0.35, fz + 10, '#d8ccb4');
    fab().quad([cx - 2.2, Y + 0.37, fz + 10], [cx + 2.2, Y + 0.37, fz + 10], [cx + 2.2, Y + 0.37, fz], [cx - 2.2, Y + 0.37, fz], Q, rgb('#9b1b24'));
    fab().quad([cx - 2.2, Y + 0.02, S.z1], [cx + 2.2, Y + 0.02, S.z1], [cx + 2.2, Y + 0.02, fz + 10], [cx - 2.2, Y + 0.02, fz + 10], Q, rgb('#9b1b24'));
    const marquee = canvasTex(1024, 300, (g, W, H) => {
      rrect(g, 6, 6, W - 12, H - 12, 40); const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#b0141f'); gr.addColorStop(1, '#6d0a12'); g.fillStyle = gr; g.fill();
      g.lineWidth = 14; g.strokeStyle = '#e4bf6a'; g.stroke();
      for (let i = 0; i < 46; i++) { const x = 30 + i * ((W - 60) / 45); for (const y of [26, H - 26]) { g.fillStyle = '#fff1c4'; g.beginPath(); g.arc(x, y, 6, 0, 7); g.fill(); } }
      g.fillStyle = '#ffe3a0'; g.font = `900 150px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.shadowColor = '#ffb84a'; g.shadowBlur = 18; g.fillText('LUCKY 7', W / 2, H / 2 + 8);
    });
    sign(marquee, 17, 5, [cx, Y + 9.6, fz + 6.2], 0, { day: 0.55, night: 1.7, tilt: -0.12 });
    const wheel = canvasTex(256, 256, (g, W) => { g.translate(W / 2, W / 2); g.fillStyle = '#c9a25c'; g.beginPath(); g.arc(0, 0, 124, 0, 7); g.fill(); for (let i = 0; i < 18; i++) { g.fillStyle = i % 2 ? '#111' : '#b0141f'; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 108, (i / 18) * Math.PI * 2, ((i + 1) / 18) * Math.PI * 2); g.fill(); } g.fillStyle = '#2f7a3a'; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 108, 0, Math.PI / 9); g.fill(); g.fillStyle = '#c9a25c'; g.beginPath(); g.arc(0, 0, 52, 0, 7); g.fill(); g.fillStyle = '#7a1018'; g.font = `900 64px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('7', 0, 4); });
    const wh = sign(wheel, 6.2, 6.2, [cx, Y + 15.4, fz + 5.2], 0, { day: 0.35, night: 1.4 });
    wh.userData.dynamic = true; out.update.push((t) => { wh.rotation.z = t * 0.25; });
    // vertical blade sign on the corner
    const blade = canvasTex(128, 640, (g, W, H) => { g.fillStyle = '#7a0d16'; g.fillRect(0, 0, W, H); g.strokeStyle = '#e4bf6a'; g.lineWidth = 10; g.strokeRect(5, 5, W - 10, H - 10); g.fillStyle = '#ffe3a0'; g.font = `900 92px ${SERIF}`; g.textAlign = 'center'; [...'CASINO'].forEach((ch, i) => g.fillText(ch, W / 2, 110 + i * 92)); });
    sign(blade, 2.2, 11, [-39.2, Y + 15, 39], Math.PI / 2, { day: 0.4, night: 1.6, side: THREE.DoubleSide, transparent: false });
    // bulb lines tracing each tier (night sparkle)
    for (const [x0, z0, x1, z1, , , y1] of tiers) neon(0xffd27a, x0 + 4, y1 + 1.0, z1 + 0.45, x1 - 4, y1 + 1.12, z1 + 0.55, 0.3, 2.6);
    for (const [x, z] of [[-80, 56], [-40, 56], [-80, 47], [-40, 47]]) out.trees.push({ x, z, s: 0.9, kind: 1, color: '#5f8a3e' });
    tb().geometry(cyl(-72, Y, 53.5, 2.4, 2.6, 0.6, 24), rgb('#d8ccb4')); gb().geometry(cyl(-72, Y + 0.6, 53.5, 0.25, 0.4, 2.4, 10)); gb().geometry(sphere(-72, Y + 3.1, 53.5, 0.55, 1));
    for (const [x0, x1] of [[-80, -66], [-54, -40]]) { box(tb(), x0, Y, 52, x1, Y + 0.5, 55, '#d8ccb4'); for (let x = x0 + 0.8; x < x1; x += 0.9) B.get('hedge').geometry(sphere(x, Y + 0.75, 53.5, 0.42, 0), rgb(r() < 0.5 ? '#b3242c' : '#d8b24a')); }
    ao(-80, 16, -40, 44);
    const seven = canvasTex(512, 512, (g, W) => { g.translate(W / 2, W / 2); g.fillStyle = '#c9a25c'; g.beginPath(); g.arc(0, 0, 250, 0, 7); g.fill(); g.fillStyle = '#9b111c'; g.beginPath(); g.arc(0, 0, 222, 0, 7); g.fill(); for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; g.fillStyle = '#ffe9b0'; g.beginPath(); g.arc(Math.cos(a) * 236, Math.sin(a) * 236, 8, 0, 7); g.fill(); } g.fillStyle = '#ffd36e'; g.font = `900 330px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('7', 0, 20); });
    roofLogo(seven, -60, Y + 34.08, 30, 13, 13, { day: 0.3, night: 1.5 });
    crownSign(marquee, -60, Y + 27.2, 39.5, 15, 4.4, { day: 0.55, night: 1.7 });
    wash([-75, 44.6], [-45, 44.6], Y, Y + 16, false, 0.5);
  }

  /* ============================== Club Tyranny ============================== */
  {
    atSite('nightclub');
    const S = site('nightclub'); plaza(S.x0, 118, S.x1, S.z1);
    const c = [-80, 86, -54, 116], top = Y + 3 * 4.4;
    walls('clubPanel', c[0], c[1], c[2], c[3], Y, top, { yBase: Y });
    box(tb(), c[0] - 0.3, top, c[1] - 0.3, c[2] + 0.3, top + 0.6, c[3] + 0.3, '#151319');
    // glass lounge on the roof, glowing violet at night
    const lg = [-76, 92, -58, 110], ly0 = top + 0.6, ly1 = ly0 + 4.6;
    const lMat = new THREE.MeshStandardMaterial({ color: 0x15121b, roughness: 0.08, metalness: 0.5, envMapIntensity: 1.4, emissive: 0x9a4dff, emissiveIntensity: 0.08 });
    nightOf(lMat, 'emissiveIntensity', 0.08, 0.9);
    const lounge = new THREE.Mesh(new THREE.BoxGeometry(lg[2] - lg[0], ly1 - ly0, lg[3] - lg[1]), lMat); lounge.position.set((lg[0] + lg[2]) / 2, (ly0 + ly1) / 2, (lg[1] + lg[3]) / 2); lounge.castShadow = true; root.add(lounge);
    box(tb(), lg[0] - 1, ly1, lg[1] - 1, lg[2] + 1, ly1 + 0.5, lg[3] + 1, '#141217'); roof('roofDark', lg[0] - 1, lg[1] - 1, lg[2] + 1, lg[3] + 1, ly1 + 0.5);
    roof('roofDark', c[0], c[1], c[2], c[3], top + 0.6);
    box(mb(), c[0] + 0.3, top + 0.6, c[3] - 0.4, c[2] - 0.3, top + 1.7, c[3] - 0.3, '#2c2733');
    // controlled neon: vertical violet / cyan strips, one horizontal line
    for (const [x, col] of [[c[0] + 0.2, 0xb04dff], [c[0] + 8.6, 0x2fd3ff], [c[2] - 8.6, 0x2fd3ff], [c[2] - 0.2, 0xb04dff]]) neon(col, x - 0.12, Y + 1, c[3] + 0.05, x + 0.12, top - 0.5, c[3] + 0.3, 0.35, 2.4);
    neon(0xb04dff, c[0] + 0.2, top - 0.2, c[3] + 0.05, c[2] - 0.2, top, c[3] + 0.3, 0.3, 2.0);
    for (const z of [c[1] + 2, c[3] - 2]) neon(0xb04dff, c[2] + 0.05, Y + 1, z - 0.12, c[2] + 0.3, top - 0.5, z + 0.12, 0.35, 2.4);
    // entrance canopy, sign, red carpet, velvet ropes
    const ex = -67;
    box(tb(), ex - 7, Y + 4.2, c[3], ex + 7, Y + 4.8, c[3] + 4.5, '#141217'); neon(0xb04dff, ex - 7, Y + 4.15, c[3] + 4.45, ex + 7, Y + 4.25, c[3] + 4.6, 0.3, 2.6);
    const cl = canvasTex(1024, 180, (g, W, H) => { g.fillStyle = 'rgba(0,0,0,0)'; g.clearRect(0, 0, W, H); g.font = `800 112px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.letterSpacing = '14px'; g.shadowColor = '#c27bff'; g.shadowBlur = 28; g.fillStyle = '#f4dcff'; g.fillText('CLUB TYRANNY', W / 2, H / 2 + 6); g.shadowBlur = 0; g.strokeStyle = '#b04dff'; g.lineWidth = 3; g.strokeText('CLUB TYRANNY', W / 2, H / 2 + 6); });
    sign(cl, 18, 3.1, [ex, Y + 6.8, c[3] + 0.2], 0, { day: 0.45, night: 1.9 });
    crownSign(cl, -67, top + 0.6, 113, 22, 3.8, { day: 0.5, night: 2.2 });
    const ct = canvasTex(512, 512, (g, W) => { g.translate(W / 2, W / 2); g.strokeStyle = '#b04dff'; g.lineWidth = 26; g.shadowColor = '#c27bff'; g.shadowBlur = 30; g.beginPath(); g.arc(0, 0, 220, 0, 7); g.stroke(); g.strokeStyle = '#2fd3ff'; g.lineWidth = 10; g.beginPath(); g.arc(0, 0, 180, 0, 7); g.stroke(); g.fillStyle = '#f4dcff'; g.font = `900 210px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('CT', 0, 14); });
    roofLogo(ct, (lg[0] + lg[2]) / 2, ly1 + 0.56, (lg[1] + lg[3]) / 2, 14, 14, { day: 0.35, night: 1.8 });
    fab().quad([ex - 1.6, Y + 0.02, c[3] + 9], [ex + 1.6, Y + 0.02, c[3] + 9], [ex + 1.6, Y + 0.02, c[3]], [ex - 1.6, Y + 0.02, c[3]], Q, rgb('#8f1d24'));
    for (const z of [c[3] + 1.5, c[3] + 4, c[3] + 6.5]) for (const dx of [-2.4, 2.4]) { gb().geometry(cyl(ex + dx, Y, z, 0.06, 0.12, 1.0, 6)); }
    for (const dx of [-2.4, 2.4]) box(fab(), ex + dx - 0.03, Y + 0.75, c[3] + 1.5, ex + dx + 0.03, Y + 0.82, c[3] + 6.5, '#7a0d2a');
    for (const [x, z] of [[-81, 124], [-53, 124]]) out.trees.push({ x, z, s: 0.8, kind: 1 });
    ao(c[0], c[1], c[2], c[3]);
    wash([c[0], c[3] + 0.4], [c[2], c[3] + 0.4], Y, top, true, 0.4);
  }

  /* ============================== Community Park ============================== */
  {
    atSite('park');
    const P = site('park'), cx = (P.x0 + P.x1) / 2, cz = (P.z0 + P.z1) / 2;
    lawn(P.x0, P.z0, P.x1, P.z1);
    // curving paths: ring around the fountain + four arcs to the edges
    const path = (pts, w) => { const pb = B.get('plaza'); for (let i = 1; i < pts.length; i++) { const [ax, az] = pts[i - 1], [bx, bz] = pts[i]; const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz), nx = (-dz / l) * w / 2, nz = (dx / l) * w / 2; pb.quad([ax - nx, Y + 0.02, az - nz], [bx - nx, Y + 0.02, bz - nz], [bx + nx, Y + 0.02, bz + nz], [ax + nx, Y + 0.02, az + nz], [[ax / 6, az / 6], [bx / 6, bz / 6], [bx / 6 + 0.5, bz / 6], [ax / 6 + 0.5, az / 6]]); } };
    const ring = []; for (let k = 0; k <= 40; k++) { const a = (k / 40) * Math.PI * 2; ring.push([cx + Math.cos(a) * 11, cz + Math.sin(a) * 11]); }
    path(ring, 3.2);
    const curve = (a, b, bend) => { const pts = []; for (let k = 0; k <= 16; k++) { const t = k / 16, mx = (a[0] + b[0]) / 2 + bend[0], mz = (a[1] + b[1]) / 2 + bend[1]; pts.push([(1 - t) * (1 - t) * a[0] + 2 * (1 - t) * t * mx + t * t * b[0], (1 - t) * (1 - t) * a[1] + 2 * (1 - t) * t * mz + t * t * b[1]]); } return pts; };
    path(curve([cx - 7.8, cz + 7.8], [P.x0 + 4, P.z1], [-6, -2]), 2.8); path(curve([cx + 7.8, cz + 7.8], [P.x1 - 6, P.z1], [8, 0]), 2.8);
    path(curve([cx - 7.8, cz - 7.8], [P.x0, P.z0 + 6], [0, -6]), 2.8); path(curve([cx + 7.8, cz - 7.8], [P.x1, P.z0 + 10], [2, -8]), 2.8);
    path(curve([cx, cz - 11], [cx + 4, P.z0], [-6, 0]), 2.6);
    // fountain: basin, water, tiered bowls
    const wtr = B.get('water');
    tb().geometry(cyl(cx, Y, cz, 6.4, 6.6, 0.75, 32), rgb('#cfc6b4')); wtr.flatPoly(Array.from({ length: 32 }, (_, k) => [cx + Math.cos((k / 32) * Math.PI * 2) * 5.9, cz - Math.sin((k / 32) * Math.PI * 2) * 5.9]), Y + 0.79, 6);
    tb().geometry(cyl(cx, Y + 0.6, cz, 0.6, 0.8, 2.2, 12), rgb('#d6ccb5')); tb().geometry(cyl(cx, Y + 2.6, cz, 2.4, 1.2, 0.45, 20), rgb('#d6ccb5'));
    tb().geometry(cyl(cx, Y + 3.0, cz, 0.35, 0.45, 1.4, 10), rgb('#d6ccb5')); tb().geometry(cyl(cx, Y + 4.3, cz, 1.2, 0.6, 0.3, 16), rgb('#d6ccb5'));
    const spray = new THREE.Mesh(new THREE.ConeGeometry(1.1, 2.6, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xdff2ff, transparent: true, opacity: 0.35, depthWrite: false }));
    spray.position.set(cx, Y + 3.6, cz); spray.rotation.x = Math.PI; root.add(spray);
    out.update.push((t) => { spray.scale.y = 0.9 + Math.sin(t * 6) * 0.08; });
    // flower beds and hedges
    const beds = [[cx - 20, cz - 18], [cx + 20, cz - 18], [cx - 22, cz + 16], [cx + 20, cz + 18], [cx - 8, cz + 24], [cx + 12, cz - 26]];
    const flowers = ['#c2384a', '#e58aa8', '#f2e6d8', '#e7b93c', '#8f5ab8'];
    beds.forEach(([x, z], i) => { B.get('dirt').flatPoly(Array.from({ length: 16 }, (_, k) => [x + Math.cos((k / 16) * Math.PI * 2) * 3.2, z - Math.sin((k / 16) * Math.PI * 2) * 2.2]), Y + 0.03, 3); for (let k = 0; k < 14; k++) { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 2.6; B.get('hedge').geometry(sphere(x + Math.cos(a) * d, Y + 0.3, z + Math.sin(a) * d * 0.7, 0.3 + r() * 0.15, 0), rgb(flowers[(i + k) % flowers.length])); } });
    for (let x = P.x0 + 1; x < P.x1 - 1; x += 1.3) { if (Math.abs(x - (P.x0 + 4)) < 2.5 || Math.abs(x - (P.x1 - 6)) < 2.5) continue; B.get('hedge').geometry(sphere(x, Y + 0.5, P.z1 - 0.8, 0.6, 1), rgb('#3f5a2e')); }
    // playground (recreational feature): frame, slide, swings, soft surface
    const px = P.x1 - 14, pz = P.z0 + 12;
    B.get('dirt').flat(px - 6, pz - 5, px + 6, pz + 5, Y + 0.02, 3);
    box(tb(), px - 2, Y, pz - 1.5, px + 1, Y + 2.2, pz + 1.5, '#b04a3a'); box(tb(), px - 2.2, Y + 2.2, pz - 1.7, px + 1.2, Y + 2.5, pz + 1.7, '#2f5d8a');
    const sl = new THREE.BoxGeometry(0.9, 0.1, 4); sl.rotateX(0.5); sl.translate(px - 0.5, Y + 1.1, pz + 3.3); tb().geometry(sl, rgb('#e2b23a'));
    for (const x of [px + 3, px + 5.5]) box(mb(), x - 0.05, Y, pz - 1.6, x + 0.05, Y + 2.4, pz - 1.5, '#3a3d42'); box(mb(), px + 3, Y + 2.35, pz - 1.6, px + 5.5, Y + 2.45, pz - 1.5, '#3a3d42');
    // benches around the fountain
    for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + 0.3, x = cx + Math.cos(a) * 13.6, z = cz + Math.sin(a) * 13.6; const g = new THREE.BoxGeometry(2, 0.08, 0.6); g.rotateY(-a + Math.PI / 2); g.translate(x, Y + 0.45, z); mb().geometry(g, rgb('#4a3a2a')); }
    // trees: oaks and blossom trees
    const tspots = [[P.x0 + 5, P.z0 + 6, 0], [P.x0 + 14, P.z0 + 4, 0], [P.x0 + 6, cz - 6, 0], [P.x0 + 4, cz + 12, 0], [P.x0 + 16, P.z1 - 8, 2], [cx - 18, cz - 4, 2], [cx + 18, cz - 4, 3], [cx + 24, cz + 6, 0],
      [P.x1 - 5, P.z0 + 26, 0], [P.x1 - 4, cz + 14, 2], [P.x1 - 12, P.z1 - 9, 0], [cx + 6, P.z1 - 10, 3], [cx - 14, cz + 26, 0], [cx + 2, P.z0 + 6, 2], [cx - 8, P.z0 + 14, 3], [P.x1 - 24, P.z0 + 5, 0]];
    for (const [x, z, k] of tspots) out.trees.push({ x, z, s: 1.05 + r() * 0.3, kind: k === 0 ? 0 : 1, color: k === 2 ? '#f0a8c0' : k === 3 ? '#f4efe6' : undefined });
  }

  /* =============================== MoneyTree =============================== */
  {
    atSite('moneytree');
    const S = site('moneytree'); plaza(S.x0, 48, S.x1, S.z1);
    const m = [52, 18, 86, 48], top = Y + 9 * 4.0;
    walls('moneyGlass', m[0], m[1], m[2], m[3], Y + 5, top, { yBase: Y + 5 });
    // cream stone base and corner piers, gold bands
    const cream = '#e7dec6';
    box(tb(), m[0], Y, m[1], m[2], Y + 5, m[3], cream);
    for (const [x, z] of [[m[0], m[3]], [m[2], m[3]], [m[0], m[1]], [m[2], m[1]]]) box(tb(), x - 1.2, Y, z - 1.2, x + 1.2, top + 1.6, z + 1.2, cream);
    box(gb(), m[0] - 0.4, Y + 5, m[1] - 0.4, m[2] + 0.4, Y + 5.5, m[3] + 0.4);
    box(tb(), m[0] - 0.9, top, m[1] - 0.9, m[2] + 0.9, top + 1.6, m[3] + 0.9, cream); box(gb(), m[0] - 1.0, top + 1.6, m[1] - 1.0, m[2] + 1.0, top + 1.95, m[3] + 1.0);
    // grand entrance portal
    box(tb(), 63, Y, m[3], 75, Y + 8.5, m[3] + 1.2, cream);
    box(mb(), 65.5, Y, m[3] + 1.21, 72.5, Y + 4.8, m[3] + 1.25, '#1b2a22');
    box(gb(), 65.2, Y + 4.8, m[3] + 1.1, 72.8, Y + 5.1, m[3] + 1.35);
    for (let k = 0; k < 3; k++) box(tb(), 62 - k * 0.6, Y, m[3] + 1.2 + k * 0.9, 76 + k * 0.6, Y + 0.45 - k * 0.15, m[3] + 2.1 + k * 0.9, '#d8ceb6');
    // gold medallion with tree, and wordmark
    const med = canvasTex(256, 256, (g, W) => { g.translate(W / 2, W / 2); const gr = g.createRadialGradient(-30, -30, 10, 0, 0, 124); gr.addColorStop(0, '#f6dc8f'); gr.addColorStop(1, '#b88a36'); g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 124, 0, 7); g.fill(); g.fillStyle = '#1f5a3a'; g.beginPath(); g.arc(0, 0, 100, 0, 7); g.fill(); g.fillStyle = '#e8c66e'; g.fillRect(-9, 10, 18, 52); for (const [x, y, rr] of [[0, -30, 44], [-36, -6, 32], [36, -6, 32], [-20, -52, 26], [20, -52, 26]]) { g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill(); } g.fillStyle = '#1f5a3a'; g.font = `800 40px ${SERIF}`; g.textAlign = 'center'; g.fillText('$', 0, -18); });
    sign(med, 7, 7, [69, Y + 13.5, m[3] + 0.1], 0, { day: 0.2, night: 1.2 });
    const mt = canvasTex(1024, 160, (g, W, H) => { rrect(g, 0, 0, W, H, 20); g.fillStyle = '#1f4f35'; g.fill(); g.strokeStyle = '#d7b860'; g.lineWidth = 8; g.stroke(); g.fillStyle = '#f2d78a'; g.font = `700 104px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('MoneyTree', W / 2, H / 2 + 4); });
    sign(mt, 11, 1.7, [69, Y + 9.6, m[3] + 1.26], 0, { day: 0.2, night: 1.3 });
    // roof garden with one great tree (the brand's signature)
    lawn(m[0] + 1, m[1] + 1, m[2] - 1, m[3] - 1, top + 1.97);
    for (let x = m[0] + 1.5; x < m[2] - 1; x += 1.3) { B.get('hedge').geometry(sphere(x, top + 2.4, m[3] - 1.6, 0.55, 1), rgb('#3f6a32')); B.get('hedge').geometry(sphere(x, top + 2.4, m[1] + 1.6, 0.55, 1), rgb('#3f6a32')); }
    out.trees.push({ x: 69, z: 33, s: 2.4, kind: 0, y: top + 1.97, color: '#6fa04a' });
    const ringT = canvasTex(512, 512, (g, W) => { g.translate(W / 2, W / 2); g.strokeStyle = '#d7b860'; g.lineWidth = 34; g.beginPath(); g.arc(0, 0, 220, 0, 7); g.stroke(); g.lineWidth = 8; g.beginPath(); g.arc(0, 0, 176, 0, 7); g.stroke(); });
    roofLogo(ringT, 69, top + 2.0, 33, 24, 24, { day: 0.25, night: 1.2 });
    crownSign(mt, 69, top + 1.95, m[3] - 1.2, 18, 2.8, { day: 0.3, night: 1.4 });
    for (const [x, z] of [[58, 24], [80, 42]]) out.trees.push({ x, z, s: 0.9, kind: 1, y: top + 1.97 });
    for (const x of [51, 87]) out.trees.push({ x, z: 53, s: 0.85, kind: 1 });
    ao(m[0], m[1], m[2], m[3]);
    wash([m[0], m[3] + 1.3], [m[2], m[3] + 1.3], Y, top, false, 0.4);
  }

  /* ============================ Store + Community Billboard ============================ */
  {
    atSite('store');
    const S = site('store'); plaza(S.x0, 124, S.x1, S.z1);
    const s = [52, 94, 88, 124], top = Y + 9.4;
    walls('limestone', s[0], s[1], s[2], s[3], Y + 4.8, top, { yBase: Y + 4.8 });
    B.get('storefront').walls(s[0], s[1], s[2], s[3], Y, Y + 4.8, T.storefront.tileW, T.storefront.tileH, { faces: 'se' });
    B.get('f_limestone').walls(s[0], s[1], s[2], s[3], Y, Y + 4.8, T.facades.limestone.tileW, T.facades.limestone.tileH, { faces: 'nw' });
    box(tb(), s[0] - 0.4, top, s[1] - 0.4, s[2] + 0.4, top + 1.1, s[3] + 0.4, '#e8dfcc'); roof('roofLight', s[0], s[1], s[2], s[3], top + 1.1);
    box(tb(), s[0] - 0.3, Y + 4.8, s[1] - 0.3, s[2] + 0.3, Y + 5.25, s[3] + 0.3, '#e8dfcc');
    // red-and-white striped awnings along the front
    const stripe = canvasTex(256, 64, (g, W, H) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#f4f0e8' : '#c0242d'; g.fillRect(i * 32, 0, 32, H); } g.fillStyle = 'rgba(0,0,0,0.15)'; g.fillRect(0, H - 8, W, 8); });
    stripe.wrapS = THREE.RepeatWrapping;
    const awnMat = new THREE.MeshStandardMaterial({ map: stripe, roughness: 0.9, side: THREE.DoubleSide });
    for (const [x0, x1] of [[53, 66], [72, 87]]) { const g = new THREE.PlaneGeometry(x1 - x0, 2.2); const uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setX(k, uv.getX(k) * (x1 - x0) / 3); g.rotateX(-0.55); const a = new THREE.Mesh(g, awnMat); a.position.set((x0 + x1) / 2, Y + 3.7, s[3] + 0.95); a.castShadow = true; root.add(a); }
    const st = canvasTex(768, 220, (g, W, H) => { rrect(g, 0, 0, W, H, 30); g.fillStyle = '#c0242d'; g.fill(); g.strokeStyle = '#f4f0e8'; g.lineWidth = 10; g.stroke(); g.fillStyle = '#ffffff'; g.lineWidth = 12; g.strokeStyle = '#ffffff'; g.beginPath(); g.moveTo(60, 70); g.lineTo(92, 70); g.lineTo(116, 140); g.lineTo(190, 140); g.lineTo(206, 92); g.lineTo(104, 92); g.stroke(); g.beginPath(); g.arc(122, 164, 12, 0, 7); g.fill(); g.beginPath(); g.arc(180, 164, 12, 0, 7); g.fill(); g.font = `800 130px ${FONT}`; g.textBaseline = 'middle'; g.letterSpacing = '10px'; g.fillText('STORE', 246, H / 2 + 6); });
    sign(st, 13, 3.7, [70, Y + 7.45, s[3] + 0.08], 0, { day: 0.35, night: 1.5 });
    for (const x of [51, 89]) out.trees.push({ x, z: 131, s: 0.8, kind: 1 });
    for (const x0 of [55, 75]) planter(x0, 129, x0 + 10, 131);
    ao(s[0], s[1], s[2], s[3]);
  }

  /* ===================== Rooftop billboards (Presidential Tower, Store) ===================== */
  // Mounted on the tower's first setback and on the Store roof, large and turned toward the
  // gameplay camera. The screens show live content (Phase 9 billboard data); nothing is baked in.
  for (const key of ['presboard', 'commboard']) {
    const bb = LANDMARKS[key].billboard, pres = key === 'presboard';
    B.at(bb.x, bb.z);
    const g = new THREE.Group(); g.position.set(bb.x, bb.base, bb.z); g.rotation.y = bb.rotY; root.add(g);
    const steel = new THREE.MeshStandardMaterial({ color: pres ? 0x16181c : 0x2b2733, roughness: 0.5, metalness: 0.6 });
    const trimM = new THREE.MeshStandardMaterial({ color: pres ? 0xc9a25c : 0x7b5cc4, roughness: 0.35, metalness: pres ? 1 : 0.3, emissive: pres ? 0x6b4a1a : 0x4a2c8a, emissiveIntensity: 0 });
    nightOf(trimM, 'emissiveIntensity', 0, pres ? 0.6 : 0.9);
    const add = (geo, mat, x, y, z) => { const me = new THREE.Mesh(geo, mat); me.position.set(x, y, z); me.castShadow = true; g.add(me); return me; };
    for (const dx of [-bb.w * 0.28, bb.w * 0.28]) { add(new THREE.BoxGeometry(1.0, bb.lift, 1.0), steel, dx, bb.lift / 2, -0.6); add(new THREE.BoxGeometry(2.2, 0.5, 2.2), steel, dx, 0.25, -0.6); }
    add(new THREE.BoxGeometry(bb.w + 1.2, bb.h + 1.2, 0.5), steel, 0, bb.lift + bb.h / 2, -0.35);
    add(new THREE.BoxGeometry(bb.w + 1.4, 0.35, 0.65), trimM, 0, bb.lift + bb.h + 0.75, -0.3); add(new THREE.BoxGeometry(bb.w + 1.4, 0.35, 0.65), trimM, 0, bb.lift - 0.75, -0.3);
    add(new THREE.BoxGeometry(bb.w, 0.12, 1.4), steel, 0, bb.lift - 1.3, 0.4);
    if (false) { const crest = canvasTex(256, 128, (c2, Wc, Hc) => { c2.fillStyle = '#c9a25c'; c2.beginPath(); c2.arc(Wc / 2, Hc, 120, Math.PI, 0); c2.fill(); c2.fillStyle = '#121a2e'; c2.beginPath(); c2.arc(Wc / 2, Hc, 104, Math.PI, 0); c2.fill(); c2.fillStyle = '#e4c27a'; star(c2, Wc / 2, Hc * 0.62, 34, 14); }); const cm = new THREE.MeshStandardMaterial({ map: crest, transparent: true, emissive: 0xffffff, emissiveMap: crest, emissiveIntensity: 0.2 }); nightOf(cm, 'emissiveIntensity', 0.2, 1.1); const cr = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 3.2), cm); cr.position.set(0, bb.lift + bb.h + 2.6, -0.1); g.add(cr); }
    const c = document.createElement('canvas'); c.width = 1280; c.height = Math.round(1280 * bb.h / bb.w);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const mat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.95 }); nightOf(mat, 'emissiveIntensity', 0.95, 1.05);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(bb.w, bb.h), mat); scr.position.set(0, bb.lift + bb.h / 2, -0.08); g.add(scr);
    // uplight pool on the ground in front at night
    const up = new THREE.MeshBasicMaterial({ map: canvasTex(64, 64, (c2, Wc) => { const gr = c2.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,220,170,0.8)'); gr.addColorStop(1, 'rgba(255,220,170,0)'); c2.fillStyle = gr; c2.fillRect(0, 0, Wc, Wc); }), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 });
    nightOf(up, 'opacity', 0, 0.55); const glowP = new THREE.Mesh(new THREE.PlaneGeometry(bb.w + 4, bb.h + 4), up); glowP.position.set(0, bb.lift + bb.h / 2, -0.25); g.add(glowP);
    for (const dx of [-bb.w / 3, 0, bb.w / 3]) { const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 0.5), trimM); lamp.position.set(dx, bb.lift - 0.9, 1.1); g.add(lamp); }
    // Placeholder state = the existing 2D placeholders; live content arrives through the billboard adapter.
    out.screens[key] = { canvas: c, texture: tex };
    if (pres) drawPresidentScreen(c, null); else drawCommunityScreen(c, {}); tex.needsUpdate = true;
  }

  // v0.5: the blinking helipad beacons become one mesh (one draw, toggled as a unit); the steady
  // MoneyTree beacon is left for the static consolidation pass.
  root.updateMatrixWorld(true);
  const blinkers = out.beacons.filter((m) => m.position.y >= 100);
  out.beacons = [];
  if (blinkers.length) {
    const g = mergeGeometries(blinkers.map((m) => m.geometry.clone().applyMatrix4(m.matrixWorld)));
    const bm = new THREE.Mesh(g, blinkers[0].material); bm.userData.dynamic = true; root.add(bm); out.beacons.push(bm);
    for (const m of blinkers) { root.remove(m); m.geometry.dispose(); }
  }
  // all flags share one material: merge them into one mesh and wave the merged vertices on the CPU
  let flagWave = null;
  if (out.flags.length) {
    const geos = [], lx = [], kk = [];
    for (const f of out.flags) { const g = f.mesh.geometry.clone().applyMatrix4(f.mesh.matrixWorld); geos.push(g); for (let i = 0; i < g.attributes.position.count; i++) { lx.push(f.base[i * 3]); kk.push(f.base[i * 3] / f.w); } root.remove(f.mesh); f.mesh.geometry.dispose(); }
    const g = mergeGeometries(geos), fm = new THREE.Mesh(g, flagMat); fm.userData.dynamic = true; fm.frustumCulled = false; root.add(fm);
    flagWave = { pos: g.attributes.position, baseZ: Float32Array.from({ length: g.attributes.position.count }, (_, i) => g.attributes.position.getZ(i)), lx: Float32Array.from(lx), kk: Float32Array.from(kk) };
    out.flags = [fm];
  }
  out.update.push((t, dt, view) => {
    if (flagWave && (!view || view.flagsVisible !== false)) { const { pos, baseZ, lx, kk } = flagWave, a = pos.array; for (let i = 0; i < pos.count; i++) a[i * 3 + 2] = baseZ[i] + Math.sin(t * 3.2 - lx[i] * 1.6) * 0.3 * kk[i]; pos.needsUpdate = true; }
    const blink = Math.sin(t * 3) > 0.6; for (const bcn of out.beacons) bcn.visible = blink;
  });
  return out;
}
