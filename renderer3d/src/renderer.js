// Tyranny iMap — production 3D city renderer (v0.6).
//
// PRESENTATION ONLY. Every gameplay value (square, presence, time of day, billboard content, wallet,
// XP, occupancy, chat, encounters) is an input supplied by the existing game modules; the renderer
// never calls the network, never decides game state and never stores credentials.
//
// Structure
//   createCityRenderer(options)  → facade (one per page). Owns the window listeners, the frame loop,
//                                  the cached authoritative inputs and the lifecycle state machine.
//   buildCore(...)               → the GPU world (WebGLRenderer + scene) on one <canvas>. Disposable and
//                                  rebuildable: after a context loss, a release() or a teardown the
//                                  facade builds a fresh core and re-applies the cached inputs, so no
//                                  authoritative state is ever lost.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildCity, CUT } from './city.js';
import { buildDressing } from './dressing.js';
import { createAdaptive } from './adaptive.js';
import { buildLife } from './life.js';
import { setAnisotropy, textures, resetTextures } from './textures.js';
import { resetAtlas } from './atlas.js';
import { LANDMARKS, PAN_BOUNDS, SQUARES, ENCAMPMENT, nextSquare, SIDEWALK_Y, CAMERA, PROMENADE } from './layout.js';
import { NIGHT as NIGHT_UNIFORM } from './consolidate.js';

export const VERSION = '0.6.0';
export const SQUARE_COUNT = 40;
export const CORNERS = [4, 16, 24, 36];
const MIN_TEXTURE = 4096;                       // colour atlas is 3584 px wide

/* ============================== capability detection ============================== */
// WebGL2 with ≥ 4096 px textures. Uses a throw-away canvas and releases its context immediately.
export function detectSupport() {
  try {
    if (typeof document === 'undefined') return { ok: false, reason: 'no-dom' };
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
    if (!gl) return { ok: false, reason: 'no-webgl2' };
    const maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const lost = gl.isContextLost();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    if (lost) return { ok: false, reason: 'context-lost' };
    if (!(maxTexture >= MIN_TEXTURE)) return { ok: false, reason: 'max-texture-size', maxTexture };
    return { ok: true, maxTexture };
  } catch (e) { return { ok: false, reason: 'error', error: String(e && e.message || e) }; }
}

/* ===================================== styles ===================================== */
const CSS = `
.tcr-root{position:absolute;inset:0;overflow:hidden;touch-action:none;-webkit-user-select:none;user-select:none;contain:strict}
.tcr-root[hidden]{display:none}
.tcr-canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.tcr-lbl.peer i{display:block;width:9px;height:9px;margin:-4px 0 0 -4px;border-radius:50%;background:#7fd3ff;border:2px solid rgba(10,14,20,.85);box-shadow:0 0 6px rgba(127,211,255,.8)}
.tcr-labels{position:absolute;inset:0;pointer-events:none;color:#f4f1ea;font:13px -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",Roboto,system-ui,sans-serif}
.tcr-lbl{position:absolute;left:0;top:0;will-change:transform;transition:opacity .25s;white-space:nowrap}
.tcr-lbl.landmark .pin{position:relative;display:inline-flex;align-items:center;gap:6px;transform:translate(-50%,-100%);padding:4px 10px 4px 4px;border-radius:999px;background:rgba(14,18,26,.78);border:1px solid rgba(227,184,102,.55);box-shadow:0 6px 18px rgba(0,0,0,.35);pointer-events:auto;cursor:pointer}
.tcr-lbl.landmark i{font-style:normal;width:20px;height:20px;font-size:11px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(160deg,#e3b866,#c9963f);color:#201403}
.tcr-lbl.landmark b{font-size:11.5px;font-weight:650;letter-spacing:.02em}
.tcr-lbl.landmark .pin::after{content:"";position:absolute;left:50%;bottom:-6px;width:9px;height:9px;transform:translateX(-50%) rotate(45deg);background:rgba(14,18,26,.78);border-right:1px solid rgba(227,184,102,.55);border-bottom:1px solid rgba(227,184,102,.55)}
.tcr-lbl.landmark.compact .pin{padding:3px;gap:0}.tcr-lbl.landmark.compact b{display:none}.tcr-lbl.landmark.compact i{width:18px;height:18px;font-size:10px}
.tcr-lbl.landmark.compact .pin::after{bottom:-5px;width:7px;height:7px}
.tcr-lbl.you span{display:inline-block;transform:translate(-50%,-100%);font-size:10.5px;font-weight:800;padding:2px 8px;border-radius:999px;background:#e3b866;color:#241703;box-shadow:0 3px 10px rgba(0,0,0,.35)}
.tcr-ctl{position:absolute;right:10px;display:flex;flex-direction:column;gap:7px}
.tcr-ctl button{width:36px;height:36px;border-radius:50%;border:1px solid rgba(255,255,255,.12);background:rgba(16,21,29,.62);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);color:#f4f1ea;font:20px/1 system-ui,sans-serif;cursor:pointer;pointer-events:auto}
.tcr-dbg{position:absolute;left:10px;bottom:4px;font:10px ui-monospace,monospace;color:#fff;background:rgba(0,0,0,.5);padding:2px 5px;border-radius:4px;pointer-events:none}
`;
let cssInjected = false;
function injectCSS(doc) { if (cssInjected || doc.getElementById('tcr-css')) { cssInjected = true; return; } const s = doc.createElement('style'); s.id = 'tcr-css'; s.textContent = CSS; doc.head.appendChild(s); cssInjected = true; }

/* ===================================== core ===================================== */
// Builds the GPU world on `canvas`. Throws if WebGL cannot be created. Everything it registers is
// on its own canvas / label elements, so dispose() leaves no listeners behind.
function buildCore(canvas, labelLayer, cfg0, st, emit) {
  let cfg = cfg0;
  const quality = cfg.quality || (Math.min(screen.width, screen.height) < 500 ? 'mobile' : 'high');
  // Final performance configuration (measured; see IMAP_3D_INTEGRATION.md). Explicit options win.
  cfg = { adaptiveMode: 'fast', treeLod: true, ...(quality === 'mobile' ? { initialPixelRatio: 1.25, shadowMapSize: 1024 } : {}), ...cfg };
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!cfg.preserveDrawingBuffer });
  const DPR_CAP = cfg.maxPixelRatio || (quality === 'mobile' ? 2 : 2.5);
  // Optional starting resolution (adaptive resolution then raises or lowers it).
  let dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP, cfg.initialPixelRatio || Infinity);
  renderer.setPixelRatio(dpr);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
  setAnisotropy(Math.min(8, renderer.capabilities.getMaxAnisotropy()));

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  {
    const envScene = new THREE.Scene(), g = new THREE.SphereGeometry(50, 32, 16), cols = [], p = g.attributes.position, c = new THREE.Color();
    for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 50; if (y > 0) c.set(0xdfe8f0).lerp(new THREE.Color(0x6f95c4), Math.pow(y, 0.6)); else c.set(0x8d8a84).lerp(new THREE.Color(0x3a3833), Math.min(1, -y * 3)); cols.push(c.r, c.g, c.b); }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const sky = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })); envScene.add(sky);
    const sb = new THREE.Mesh(new THREE.SphereGeometry(4, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 5.6, 5) })); sb.position.set(-0.62, 0.78, 0.42).multiplyScalar(44); envScene.add(sb);
    scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    for (const m of [sky, sb]) { m.geometry.dispose(); m.material.dispose(); }
  }

  /* ---- camera ---- */
  const VIEW_H = 190;
  const AZIMUTH = THREE.MathUtils.degToRad(CAMERA.azimuthDeg), ELEVATION = THREE.MathUtils.degToRad(CAMERA.elevationDeg), DIST = 700;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2600);
  const camDir = new THREE.Vector3(Math.sin(AZIMUTH) * Math.cos(ELEVATION), Math.sin(ELEVATION), Math.cos(AZIMUTH) * Math.cos(ELEVATION));
  const controls = new OrbitControls(camera, canvas);
  controls.enableRotate = false; controls.screenSpacePanning = false; controls.enableDamping = true; controls.dampingFactor = 0.12;
  controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
  controls.minZoom = 0.36; controls.maxZoom = 5; controls.zoomToCursor = true;
  const size = { w: 1, h: 1 };
  function placeCamera(target, zoom) { controls.target.copy(target); camera.position.copy(target).addScaledVector(camDir, DIST); if (zoom) camera.zoom = zoom; camera.lookAt(target); camera.updateProjectionMatrix(); controls.update(); }
  function resize() {
    const r = canvas.parentElement.getBoundingClientRect(); size.w = Math.max(1, Math.round(r.width)); size.h = Math.max(1, Math.round(r.height));
    const a = size.w / size.h; renderer.setSize(size.w, size.h, false);
    camera.left = (-VIEW_H * a) / 2; camera.right = (VIEW_H * a) / 2; camera.top = VIEW_H / 2; camera.bottom = -VIEW_H / 2; camera.updateProjectionMatrix();
  }
  const onChange = () => { const t = controls.target, b = PAN_BOUNDS; const cx = THREE.MathUtils.clamp(t.x, b.x0, b.x1), cz = THREE.MathUtils.clamp(t.z, b.z0, b.z1); if (cx !== t.x || cz !== t.z || t.y !== 0) { const d = new THREE.Vector3(cx - t.x, -t.y, cz - t.z); t.add(d); camera.position.add(d); } };
  controls.addEventListener('change', onChange);

  /* ---- lighting ---- */
  const sunDir = new THREE.Vector3(-0.62, 0.78, 0.42).normalize();
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.5); sun.castShadow = true;
  let SM = cfg.shadowMapSize || (quality === 'mobile' ? 2048 : 4096); sun.shadow.mapSize.set(SM, SM);
  const sc = sun.shadow.camera; sc.near = 10; sc.far = 1200; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xcfdcec, 0x4f473c, 0.62); scene.add(hemi);

  /* ---- world ---- */
  const world = new THREE.Group(); scene.add(world);
  const t0 = performance.now();
  const city = buildCity(world);
  const dressing = buildDressing(world, city);
  const life = buildLife(world, city, { presence: [], startSquare: st.square });
  {
    const T = textures(); const m = new THREE.MeshBasicMaterial({ map: T.pool, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 });
    city.night.push({ mat: m, prop: 'opacity', day: 0, night: 0.75 });
    const R = ENCAMPMENT, geos = [[0.2, 0.45], [0.5, 0.62], [0.78, 0.4], [0.35, 0.8], [0.66, 0.85]].map(([fx, fz]) => new THREE.PlaneGeometry(7, 7).rotateX(-Math.PI / 2).translate(R.x0 + (R.x1 - R.x0) * fx, 0.22, R.z0 + (R.z1 - R.z0) * fz));
    const p = new THREE.Mesh(mergeGeometries(geos), m); p.renderOrder = 2; world.add(p); for (const g of geos) g.dispose();
  }
  const routeLights = [];
  {
    const n = Object.keys(SQUARES).length, W = 1.1, y = SIDEWALK_Y + 0.045, geos = [];
    for (let i = 1; i <= n; i++) {
      const a = SQUARES[i].p, b = SQUARES[nextSquare(i)].p, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!len) continue;
      geos.push(new THREE.PlaneGeometry(W, len + W).rotateX(-Math.PI / 2).rotateY(Math.atan2(b[0] - a[0], b[1] - a[1])).translate((a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2));
    }
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xffc35c, transparent: true, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false, toneMapped: false, fog: false, opacity: 0 });
    const strip = new THREE.Mesh(mergeGeometries(geos), stripMat); strip.renderOrder = 2; strip.name = 'route-night-strip'; world.add(strip); for (const g of geos) g.dispose();
    city.night.push({ mat: stripMat, prop: 'opacity', day: 0, night: 0.8 }); routeLights.push(strip);
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 31); gr.addColorStop(0, 'rgba(255,214,140,1)'); gr.addColorStop(0.35, 'rgba(255,196,107,0.55)'); gr.addColorStop(1, 'rgba(255,196,107,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const glowTex = new THREE.CanvasTexture(c); glowTex.colorSpace = THREE.SRGBColorSpace;
    const glowMat = new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false, opacity: 0 });
    const glows = new THREE.InstancedMesh(new THREE.PlaneGeometry(5.2, 5.2).rotateX(-Math.PI / 2), glowMat, n); glows.renderOrder = 2; glows.name = 'route-night-glows'; glows.frustumCulled = false;
    const m = new THREE.Matrix4();
    for (let i = 1; i <= n; i++) { const p = SQUARES[i].p; glows.setMatrixAt(i - 1, m.makeTranslation(p[0], y + 0.002, p[1])); }
    glows.instanceMatrix.needsUpdate = true; world.add(glows);
    city.night.push({ mat: glowMat, prop: 'opacity', day: 0, night: 0.75 }); routeLights.push(glows);
  }
  const buildMs = Math.round(performance.now() - t0);
  // Optional: compile every material's program before the first frame. With
  // KHR_parallel_shader_compile the driver compiles off the main thread; frames are skipped (not
  // drawn) until it finishes instead of stalling on the first draws.
  let compiling = false;
  if (cfg.precompile && typeof renderer.compileAsync === 'function') {
    compiling = true;
    renderer.compileAsync(scene, camera).catch(() => {}).finally(() => { compiling = false; });
  }
  const nightList = [...city.night, ...dressing.night, ...life.night];
  const updaters = [...city.landmarks.update, ...dressing.update, ...life.update];
  const proxyGeo = [], proxies = [];
  const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
  for (const [key, lm] of Object.entries(LANDMARKS)) {
    const h = lm.hit, g = new THREE.BoxGeometry(h.x1 - h.x0, h.h, h.z1 - h.z0), m = new THREE.Mesh(g, proxyMat); proxyGeo.push(g);
    m.position.set((h.x0 + h.x1) / 2, (h.y0 || 0) + h.h / 2, (h.z0 + h.z1) / 2); if (lm.billboard) m.rotation.y = lm.billboard.rotY; m.userData.key = key; m.visible = false; world.add(m); proxies.push(m);
  }

  /* ---- day / night ---- */
  const DAY = { sun: new THREE.Color(0xfff1dc), sunI: 2.5, sky: new THREE.Color(0xcfdcec), ground: new THREE.Color(0x4f473c), hemiI: 0.62, bg: new THREE.Color(0xb7c4cf), env: 0.42, exp: 0.95 };
  const NGT = { sun: new THREE.Color(0x8ea6ff), sunI: 0.38, sky: new THREE.Color(0x2a3a66), ground: new THREE.Color(0x0d0f16), hemiI: 0.55, bg: new THREE.Color(0x0b1120), env: 0.22, exp: 1.15 };
  const WARM = new THREE.Color(0xffa060);
  scene.background = DAY.bg.clone(); scene.fog = new THREE.Fog(DAY.bg.clone(), 760, 1400);
  let shadowDirty = true, appliedDark = -1;
  function applyDarkness(d) {
    if (d === appliedDark) return; appliedDark = d;
    const k = THREE.MathUtils.smoothstep(d, 0, 1);
    sun.color.copy(DAY.sun).lerp(NGT.sun, k); sun.intensity = THREE.MathUtils.lerp(DAY.sunI, NGT.sunI, k);
    hemi.color.copy(DAY.sky).lerp(NGT.sky, k); hemi.groundColor.copy(DAY.ground).lerp(NGT.ground, k); hemi.intensity = THREE.MathUtils.lerp(DAY.hemiI, NGT.hemiI, k);
    scene.background.copy(DAY.bg).lerp(NGT.bg, k); scene.fog.color.copy(scene.background);
    scene.environmentIntensity = THREE.MathUtils.lerp(DAY.env, NGT.env, k); renderer.toneMappingExposure = THREE.MathUtils.lerp(DAY.exp, NGT.exp, k);
    const warm = Math.max(0, 1 - Math.abs(d - 0.5) * 3.2); sun.color.lerp(WARM, warm * 0.6);
    const on = THREE.MathUtils.smoothstep(d, 0.35, 0.8);
    for (const n of nightList) n.mat[n.prop] = THREE.MathUtils.lerp(n.day, n.night, on);
    shadowDirty = true;
  }

  /* ---- labels (DOM, presentation) ---- */
  const labelEls = [];
  const mkLabel = (cls, html) => { const el = labelLayer.ownerDocument.createElement('div'); el.className = `tcr-lbl ${cls}`; el.innerHTML = html; labelLayer.appendChild(el); labelEls.push(el); return el; };
  const esc = (t) => String(t).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const labels = cfg.labels === false ? [] : Object.entries(LANDMARKS).map(([key, lm]) => {
    const el = mkLabel('landmark', `<span class="pin"><i>${lm.iconSvg || esc(lm.icon || '')}</i><b></b></span>`);
    el.dataset.key = key; el.querySelector('b').textContent = st.labelText[key] ?? lm.name;
    el.querySelector('.pin').addEventListener('click', (e) => { e.stopPropagation(); emit('landmarkTap', key, 'label'); });
    return { key, lm, el };
  });
  const youLabel = cfg.labels === false ? null : mkLabel('you', '<span></span>');
  const peerLabels = cfg.labels === false ? [] : Array.from({ length: 8 }, () => { const el = mkLabel('peer', '<i></i>'); el.style.opacity = '0'; el.setAttribute('aria-hidden', 'true'); return el; });
  if (youLabel) youLabel.querySelector('span').textContent = st.youText;
  const v = new THREE.Vector3();
  function project(p, el, show = true) {
    v.set(p[0], p[1], p[2]).project(camera);
    const x = (v.x * 0.5 + 0.5) * size.w, y = (-v.y * 0.5 + 0.5) * size.h;
    const vis = show && v.z < 1 && x > -80 && x < size.w + 80 && y > -40 && y < size.h + 40;
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; el.style.opacity = vis ? '' : '0';
  }

  /* ---- tapping ---- */
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let down = null;
  const onDown = (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; st.follow = false; };
  const onUp = (e) => {
    if (!down) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t; down = null;
    if (moved > 8 || dt > 450) return;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(proxies, false)[0];
    emit(hit ? 'landmarkTap' : 'backgroundTap', hit ? hit.object.userData.key : null, 'scene');
  };
  canvas.addEventListener('pointerdown', onDown); canvas.addEventListener('pointerup', onUp);

  /* ---- home view: the whole loop inside the HUD-free area ---- */
  const home = { target: new THREE.Vector3(), zoom: 1 };
  function computeHome() {
    const SAFE = st.safeArea, P = PROMENADE, m = 1.5;
    const prevT = controls.target.clone(), prevZ = camera.zoom;
    placeCamera(new THREE.Vector3(0, 0, 0), 1); camera.updateMatrixWorld();
    const pts = [[P.x0 - m, P.z0 - m], [P.x1 + m, P.z0 - m], [P.x1 + m, P.z1 + m], [P.x0 - m, P.z1 + m]].map(([x, z]) => new THREE.Vector3(x, SIDEWALK_Y, z).applyMatrix4(camera.matrixWorldInverse));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const W = size.w, H = size.h, availW = Math.max(40, W - 2 * SAFE.side), availH = Math.max(40, H - SAFE.top - SAFE.bottom);
    const zx = (availW * (camera.right - camera.left)) / (W * (Math.max(...xs) - Math.min(...xs)));
    const zy = (availH * (camera.top - camera.bottom)) / (H * (Math.max(...ys) - Math.min(...ys)));
    const zoom = Math.min(zx, zy), ppu = (W * zoom) / (camera.right - camera.left);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2 + (SAFE.top - SAFE.bottom) / 2 / ppu;
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const t = new THREE.Vector3().addScaledVector(right, cx).addScaledVector(up, cy);
    t.addScaledVector(camDir, -t.y / camDir.y);
    home.target.copy(t); home.zoom = zoom; controls.minZoom = zoom;
    placeCamera(prevT, Math.max(zoom, prevZ));
  }
  // Camera target that shows world point p at the centre of the usable (HUD-free) viewport.
  const focusUp = new THREE.Vector3();
  function focusTarget(p, out = new THREE.Vector3()) {
    camera.updateMatrixWorld();
    const ppu = (size.w * camera.zoom) / (camera.right - camera.left);
    const dy = ((st.safeArea.top || 0) - (st.safeArea.bottom || 0)) / 2 / ppu;   // usable centre sits this far below screen centre
    focusUp.setFromMatrixColumn(camera.matrixWorld, 1);
    out.set(p.x, p.y, p.z).addScaledVector(focusUp, dy);
    return out.addScaledVector(camDir, -out.y / camDir.y);
  }
  const focused = () => camera.zoom > home.zoom * 1.015;
  // A hidden container (iMap closed) measures 0×0: keep the last real layout and the citizen's zoom.
  function layout() { const r = canvas.parentElement.getBoundingClientRect(); if (r.width < 40 || r.height < 40) return; resize(); computeHome(); shadowDirty = true; }
  resize(); computeHome();
  if (st.camera) placeCamera(new THREE.Vector3(st.camera.x, 0, st.camera.z), Math.max(home.zoom, st.camera.zoom)); else placeCamera(home.target, home.zoom);

  /* ---- authoritative inputs ---- */
  applyDarkness(st.darkness);
  life.setPresence(st.presence);
  life.setPlayerVisible(st.playerVisible);

  /* ---- per-frame ---- */
  const lastShadow = { x: 1e9, z: 1e9, zoom: 0 };
  let treeLo = false, elapsed = 6, frameMs = 16, cpuMs = 0, lastFrame = 0, frames = 0, fps = 0, fpsT = 0, sectorT = 1, rendered = 0, shadowRenders = 0;
  let homing = false;
  let lastSectors = '';
  const pxPerM = () => (size.h / VIEW_H) * camera.zoom;
  function viewRect() {
    const hw = (camera.right - camera.left) / 2 / camera.zoom, hh = (camera.top - camera.bottom) / 2 / camera.zoom / Math.sin(ELEVATION);
    const c = Math.cos(AZIMUTH), s = Math.sin(AZIMUTH), t = controls.target;
    const ex = Math.abs(hw * c) + Math.abs(hh * s), ez = Math.abs(hw * s) + Math.abs(hh * c);
    return { x0: t.x - ex, x1: t.x + ex, z0: t.z - ez, z1: t.z + ez };
  }
  // Same rule as imap.js visiblePresenceSectors(): sector = floor((square − 1) / 5) for every square
  // whose position is inside the viewport. Only decides which sectors the EXISTING presence module
  // subscribes to; who may be seen is still decided by imap-presence and the server.
  function visibleSectors() {
    const out = new Set();
    for (const [n, s] of Object.entries(SQUARES)) { v.set(s.p[0], SIDEWALK_Y, s.p[1]).project(camera); const x = (v.x * 0.5 + 0.5) * size.w, y = (-v.y * 0.5 + 0.5) * size.h; if (x >= 0 && x <= size.w && y >= 0 && y <= size.h) out.add(Math.floor((Number(n) - 1) / 5)); }
    return [...out].sort((a, b) => a - b);
  }
  const adaptive = createAdaptive({ mode: cfg.adaptiveMode, dpr, maxDpr: Math.min(window.devicePixelRatio || 1, DPR_CAP), shadowMapSize: SM });
  function adapt(realDt) {
    const a = adaptive.step(realDt, frameMs, performance.now());
    if (!a) return;
    if (a.dpr) { dpr = a.dpr; renderer.setPixelRatio(dpr); }
    if (a.shadowMapSize) { SM = a.shadowMapSize; sun.shadow.mapSize.set(SM, SM); sun.shadow.map?.dispose(); sun.shadow.map = null; renderer.shadowMap.needsUpdate = true; shadowDirty = true; }
  }
  function tick(now) {
    if (compiling) return;
    // dt (≤ 50 ms) drives decorative simulation; realDt (≤ 1 s) is wall-clock time for anything
    // tied to gameplay presentation (player walk, camera follow, lighting) so a slow device shows
    // the same durations instead of stretching them frame by frame.
    const realDt = lastFrame ? Math.min(1, Math.max(0, (now - lastFrame) / 1000)) : 1 / 60;
    const dt = Math.min(0.05, realDt); lastFrame = now;
    const cpu0 = performance.now(); elapsed += dt;
    // darkness eases towards the authoritative target (CLOCK.darkness is already smooth)
    const cur = appliedDark < 0 ? st.darkness : appliedDark;
    if (Math.abs(st.darkness - cur) > 0.0005) applyDarkness(st.snapDarkness ? st.darkness : cur + Math.sign(st.darkness - cur) * Math.min(Math.abs(st.darkness - cur), realDt / 1.4));
    st.snapDarkness = false;
    const view = viewRect();
    for (const u of updaters) u(elapsed, dt, view, realDt);   // view-limited; nothing runs while closed or hidden
    // Follow stays on (citizen centred at every zoom level) until the citizen pans/pinches the map or
    // asks for the overview; zooming in or Recenter turns it back on.
    if (st.follow && !homing && focused()) { const d = focusTarget(life.player.group.position).sub(controls.target).multiplyScalar(Math.min(1, realDt * 4)); controls.target.add(d); camera.position.add(d); }
    if (homing) {
      const k = Math.min(1, realDt * 4); const d = home.target.clone().sub(controls.target).multiplyScalar(k);
      controls.target.add(d); camera.position.add(d); camera.zoom += (home.zoom - camera.zoom) * k; camera.updateProjectionMatrix();
      if (d.length() < 0.05 && Math.abs(camera.zoom - home.zoom) < 0.002) { homing = false; camera.zoom = home.zoom; camera.updateProjectionMatrix(); }
    } else if (!st.follow && camera.zoom <= home.zoom * 1.015) {
      const d = home.target.clone().sub(controls.target).multiplyScalar(Math.min(1, dt * 3)); controls.target.add(d); camera.position.add(d);
    }
    controls.update();
    const tg = controls.target, ext = Math.min(380, Math.max(120, 230 / camera.zoom));
    if (shadowDirty || Math.hypot(tg.x - lastShadow.x, tg.z - lastShadow.z) > ext * 0.15 || Math.abs(camera.zoom - lastShadow.zoom) / camera.zoom > 0.12) {
      sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.updateProjectionMatrix();
      sun.position.copy(tg).addScaledVector(sunDir, 600); sun.target.position.copy(tg); sun.target.updateMatrixWorld();
      renderer.shadowMap.needsUpdate = true; lastShadow.x = tg.x; lastShadow.z = tg.z; lastShadow.zoom = camera.zoom; shadowDirty = false; shadowRenders++;
    }
    const pp = life.player.group.position; v.set(pp.x, pp.y + 1, pp.z).applyMatrix4(camera.matrixWorldInverse);
    CUT.uCut.value.set(v.x, v.y, v.z, 1); CUT.uCutR.value = 7;
    for (const g of dressing.glows) g.mat.size = g.meters * pxPerM() * renderer.getPixelRatio() * 2.2;
    for (const [key, s] of Object.entries(city.landmarks.screens)) if (st.screenDirty[key]) { st.screenDirty[key] = false; s.texture.needsUpdate = true; }
    cpuMs = cpuMs * 0.9 + (performance.now() - cpu0) * 0.1;
    renderer.render(scene, camera); rendered++;
    const compact = camera.zoom < home.zoom * 1.6;
    if (cfg.treeLod && compact !== treeLo) { treeLo = compact; for (const t of dressing.treeLods) t.mesh.geometry = compact ? t.lo : t.hi; }
    for (const L of labels) { const c = compact || !!L.lm.billboard; L.el.classList.toggle('compact', c); const p = L.lm.label; project(compact && !L.lm.billboard ? [p[0], p[1] + 16, p[2]] : p, L.el, true); }
    { const s = Math.max(1, 1.6 / camera.zoom * 0.5); life.ring.scale.setScalar(s); }
    if (youLabel) project([pp.x, 2.7, pp.z], youLabel, st.playerVisible);
    if (peerLabels.length) {
      const near = life.others.length > peerLabels.length
        ? [...life.others].sort((a, b) => Math.hypot(a.group.position.x - pp.x, a.group.position.z - pp.z) - Math.hypot(b.group.position.x - pp.x, b.group.position.z - pp.z))
        : life.others;
      peerLabels.forEach((el, i) => { const o = near[i]; if (o) { const q = o.group.position; project([q.x, 2.35, q.z], el, true); } else el.style.opacity = '0'; });
    }
    st.camera = { x: controls.target.x, z: controls.target.z, zoom: camera.zoom };
    // visible-sector cadence is wall-clock so the presence subscription does not lag on slow frames
    sectorT += realDt; if (sectorT > 0.25) { sectorT = 0; const sv = visibleSectors(), key = sv.join(','); if (key !== lastSectors) { lastSectors = key; emit('visibleSectors', sv); } }
    frameMs = frameMs * 0.9 + realDt * 1000 * 0.1;
    if (cfg.adaptiveResolution !== false) adapt(realDt);
    frames++; fpsT += realDt; if (fpsT > 0.5) { fps = Math.round(frames / fpsT); frames = 0; fpsT = 0; }
  }

  function setPlayerSquare(n, animate) {
    const w = life.state.walking;
    if (w && w.to === n) return 'walking';                  // already animating to the confirmed square
    if (w) { life.teleport(w.to); emit('walkComplete', w.to); } // a newer confirmation: finish the old step instantly
    if (n === life.state.square) return 'unchanged';
    if (animate && n === nextSquare(life.state.square)) {
      st.follow = true;
      life.step(n, (sq) => emit('walkComplete', sq));
      return 'walking';
    }
    life.teleport(n); return 'snapped';
  }
  function stats() {
    return { resizes: adaptive.resizes, shadowMapSize: SM, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, programs: renderer.info.programs?.length, fps, frameMs: +frameMs.toFixed(1), cpuMs: +cpuMs.toFixed(2), dpr, quality, shadowRenders, rendered, buildMs, phases: city.phases, ...life.stats(), ...dressing.counts, buildings: city.buildingsInfo.length, routeLights: routeLights.map((m) => ({ name: m.name, opacity: +m.material.opacity.toFixed(2), visible: m.visible, inScene: !!m.parent?.parent })) };
  }
  function dispose(contextLost) {
    canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointerup', onUp);
    controls.removeEventListener('change', onChange); controls.dispose();
    for (const el of labelEls) el.remove();
    const geos = new Set(proxyGeo), mats = new Set([proxyMat]), texs = new Set();
    for (const t of dressing.treeLods) geos.add(t.hi).add(t.lo);   // the inactive LOD is not in the scene
    scene.traverse((o) => {
      if (o.geometry) geos.add(o.geometry);
      if (o.material) for (const m of [].concat(o.material)) { mats.add(m); for (const val of Object.values(m)) if (val && val.isTexture) texs.add(val); }
      if (o.isInstancedMesh) o.dispose();
    });
    for (const t of [city.atlas.colorTex, city.atlas.normalTex, city.atlas.emisTex, scene.environment]) if (t) texs.add(t);
    for (const s of Object.values(city.landmarks.screens)) texs.add(s.texture);
    for (const g of geos) g.dispose(); for (const m of mats) m.dispose(); for (const t of texs) t.dispose();
    pmrem.dispose(); sun.shadow.map?.dispose(); sun.dispose(); hemi.dispose();
    scene.clear();
    resetTextures(); resetAtlas();
    renderer.renderLists.dispose(); renderer.dispose();
    if (!contextLost) renderer.forceContextLoss();
    return { geometries: geos.size, materials: mats.size, textures: texs.size };
  }

  return {
    renderer, scene, camera, controls, city, life, buildMs,
    tick, layout, setPlayerSquare, stats, dispose, applyDarkness, visibleSectors,
    setPresence: (list) => life.setPresence(list),
    playerSquare: () => life.state.square, walking: () => !!life.state.walking,
    screens: city.landmarks.screens,
    setLabelText: (key, text) => { const L = labels.find((x) => x.key === key); if (L) L.el.querySelector('b').textContent = text; },
    setPlayerVisible: (v) => life.setPlayerVisible(v),
    setYouText: (t) => { if (youLabel) youLabel.querySelector('span').textContent = t; },
    home: () => { st.follow = false; homing = true; }, homeNow: () => { homing = false; placeCamera(home.target, home.zoom); }, homeInfo: () => ({ zoom: home.zoom, target: home.target.toArray() }),
    zoomBy: (f) => {
      homing = false;
      camera.zoom = THREE.MathUtils.clamp(camera.zoom * f, controls.minZoom, controls.maxZoom); camera.updateProjectionMatrix();
      if (f > 1) st.follow = true;                          // zooming in centres the citizen
      if (!focused()) { st.follow = false; homing = true; }  // fully zoomed out: the whole-city overview
      controls.update();
    },
    // Reopening iMap: zoomed in → the remembered zoom, centred on the citizen's authoritative square;
    // zoomed out (or nothing remembered) → the whole-city overview. Never an unrelated location.
    restoreView: () => {
      homing = false; life.state.walking && life.teleport(life.state.walking.to);
      if (focused()) { st.follow = true; placeCamera(focusTarget(life.player.group.position), camera.zoom); }
      else { st.follow = false; placeCamera(home.target, home.zoom); }
      return focused() ? 'focused' : 'overview';
    },
    focusState: () => {
      const q = life.player.group.position; v.set(q.x, q.y + 0.9, q.z).project(camera);   // body centre
      return { focused: focused(), follow: !!st.follow, zoom: +camera.zoom.toFixed(3), homeZoom: +home.zoom.toFixed(3),
        player: { x: Math.round((v.x * 0.5 + 0.5) * size.w), y: Math.round((-v.y * 0.5 + 0.5) * size.h) },
        usableCentre: { x: Math.round(size.w / 2), y: Math.round((st.safeArea.top + size.h - st.safeArea.bottom) / 2) } };
    },
    view: (x, z, zoom) => placeCamera(new THREE.Vector3(x, 0, z), Math.max(home.zoom, zoom || camera.zoom)),
    recenter: () => { homing = false; st.follow = true; if (!focused()) { camera.zoom = Math.min(controls.maxZoom, home.zoom * 2.2); camera.updateProjectionMatrix(); } },
    // Screen rectangle (canvas px) of the nearest visible other citizen, or null (tutorial highlight).
    peerRect: () => {
      const pp = life.player.group.position; let best = null, bd = Infinity;
      for (const o of life.others) { const d = Math.hypot(o.group.position.x - pp.x, o.group.position.z - pp.z); if (d < bd) { const q = o.group.position; v.set(q.x, q.y + 0.9, q.z).project(camera); const x = (v.x * 0.5 + 0.5) * size.w, y = (-v.y * 0.5 + 0.5) * size.h; if (v.z < 1 && x > 8 && x < size.w - 8 && y > 8 && y < size.h - 8) { bd = d; best = { x, y }; } } }
      if (!best) return null;
      const h = Math.max(18, pxPerM() * 2.1), w = Math.max(12, h * 0.55);
      return { left: best.x - w / 2, top: best.y - h / 2, width: w, height: h };
    },
    renderNow: () => { lastFrame = 0; tick(performance.now()); },
  };
}

/* ===================================== facade ===================================== */
let ACTIVE = null;

/**
 * Create (or return) the page's city renderer.
 * options:
 *   container        HTMLElement to render into (required). The renderer appends one root element.
 *   startSquare      authoritative current square (default 1)
 *   darkness         0 = day … 1 = night (from CLOCK.darkness)
 *   safeArea         { top, bottom, side } CSS px kept clear by the host HUD (home framing)
 *   labels           true (landmark pins + "You") | false
 *   controls         true → built-in zoom/home/recenter buttons; false → host calls the API
 *   landmarkNames    { key: visibleName } overrides
 *   releaseOnClose   free GPU memory on close() instead of keeping the session cache
 *   releaseAfterHiddenMs  free GPU memory after the page has been hidden this long while closed (default 5 min)
 *   on               { landmarkTap(key, source), backgroundTap(), walkComplete(square), visibleSectors(list),
 *                      status(state, detail), fallback(reason) }
 */
export function createCityRenderer(options = {}) {
  if (ACTIVE && !ACTIVE.destroyed) {
    if (options.container && ACTIVE.container !== options.container) throw new Error('TyrannyCityRenderer: already mounted in another container; destroy() it first');
    return ACTIVE.api;
  }
  const container = options.container;
  if (!container || !container.ownerDocument) throw new Error('TyrannyCityRenderer: options.container is required');
  const doc = container.ownerDocument, win = doc.defaultView;
  const cfg = { ...options };
  const handlers = Object.assign({}, options.on);
  const lowMemory = (navigator.deviceMemory || 8) <= 2;
  const st = {
    square: SQUARES[options.startSquare] ? Number(options.startSquare) : 1,
    presence: [], darkness: clamp01(options.darkness ?? 0), snapDarkness: true,
    safeArea: { top: 132, bottom: 98, side: 10, ...(options.safeArea || {}) },
    labelText: { ...(options.landmarkNames || {}) }, youText: options.youText || 'You',
    camera: null, follow: false, screenDirty: {}, playerVisible: options.playerVisible !== false,
  };
  const self = { container, destroyed: false, api: null };
  injectCSS(doc);
  const root = doc.createElement('div'); root.className = 'tcr-root'; root.hidden = true;
  const labelLayer = doc.createElement('div'); labelLayer.className = 'tcr-labels';
  root.appendChild(labelLayer);
  let ctl = null, dbg = null;
  if (options.controls) {
    ctl = doc.createElement('div'); ctl.className = 'tcr-ctl'; ctl.style.bottom = `${(st.safeArea.bottom || 98) + 6}px`;
    for (const [k, t, a] of [['in', '+', 'Zoom in'], ['out', '−', 'Zoom out'], ['home', '⌂', 'Home view (whole walking route)'], ['me', '◎', 'Centre on me']]) {
      const b = doc.createElement('button'); b.type = 'button'; b.textContent = t; b.setAttribute('aria-label', a);
      b.addEventListener('click', () => { if (!core) return; if (k === 'in') core.zoomBy(1.35); else if (k === 'out') core.zoomBy(1 / 1.35); else if (k === 'home') core.home(); else core.recenter(); });
      ctl.appendChild(b);
    }
    root.appendChild(ctl);
  }
  if (options.debug) { dbg = doc.createElement('div'); dbg.className = 'tcr-dbg'; root.appendChild(dbg); }
  container.appendChild(root);

  let core = null, canvas = null, state = 'idle', open = false, rafId = 0, loopRunning = false, hiddenAt = 0, retries = 0, retryTimer = 0, releaseTimer = 0;
  const builders = new Set();        // billboard adapters etc.: redraw after every (re)build
  function emit(type, ...args) {
    const fn = handlers[type]; if (typeof fn === 'function') { try { fn(...args); } catch (e) { console.error('[TyrannyCityRenderer]', type, e); } }
  }
  function setState(s, detail) { if (state === s && !detail) return; state = s; emit('status', s, detail); }

  /* ---- frame loop: exactly one requestAnimationFrame chain ---- */
  function startLoop() { if (loopRunning || !core || !open || doc.hidden) return; loopRunning = true; rafId = win.requestAnimationFrame(loop); }
  function stopLoop() { loopRunning = false; if (rafId) win.cancelAnimationFrame(rafId); rafId = 0; }
  let fpsCapLast = 0;
  function loop(now) {
    if (!loopRunning) return;
    rafId = win.requestAnimationFrame(loop);
    if (cfg.fpsCap && now - fpsCapLast < 1000 / cfg.fpsCap - 2) return;
    fpsCapLast = now;
    try { core.tick(now); } catch (e) { console.error('[TyrannyCityRenderer] frame failed', e); stopLoop(); handleFailure('frame-error'); return; }
    if (dbg && (core.stats().rendered % 15 === 0)) { const s = core.stats(); dbg.textContent = `${s.fps} fps · ${s.calls} draws · ${(s.triangles / 1000).toFixed(0)}k tris · cpu ${s.cpuMs} ms · dpr ${s.dpr}`; }
  }

  /* ---- build / teardown ---- */
  function build() {
    if (core) return true;
    const sup = detectSupport();
    if (!sup.ok) { fallback(sup.reason); return false; }
    setState('building');
    canvas = doc.createElement('canvas'); canvas.className = 'tcr-canvas';
    root.insertBefore(canvas, labelLayer);
    canvas.addEventListener('webglcontextlost', onContextLost, false);
    canvas.addEventListener('webglcontextrestored', onContextRestored, false);
    try {
      const wasHidden = root.hidden; root.hidden = false;           // size must be measurable
      core = buildCore(canvas, labelLayer, cfg, st, emit);
      root.hidden = wasHidden && !open;
    } catch (e) {
      console.error('[TyrannyCityRenderer] build failed', e);
      removeCanvas(); core = null;
      fallback('build-failed'); return false;
    }
    if (cfg.preserveDrawingBuffer) core.renderer.domElement.dataset.shot = '1';
    for (const b of builders) { try { b(); } catch (e) { console.error(e); } }
    retries = 0;
    setState(open ? 'running' : 'suspended', { buildMs: core.buildMs });
    return true;
  }
  function removeCanvas() {
    if (!canvas) return;
    canvas.removeEventListener('webglcontextlost', onContextLost, false);
    canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
    canvas.remove(); canvas = null;
  }
  function teardown(contextLost = false) {
    stopLoop();
    let freed = null;
    if (core) { try { freed = core.dispose(contextLost); } catch (e) { console.error(e); } core = null; }
    removeCanvas();
    return freed;
  }
  function fallback(reason) {
    teardown(); setState('fallback', { reason }); emit('fallback', reason);
  }
  function handleFailure(reason) {
    teardown(true);
    if (retries >= 2) { fallback(reason); return; }
    retries++; setState('recovering', { reason, attempt: retries });
    clearTimeout(retryTimer);
    retryTimer = win.setTimeout(() => { if (self.destroyed) return; if (build() && open) { root.hidden = false; startLoop(); } }, 400 * retries);
  }

  /* ---- graphics context loss ---- */
  function onContextLost(e) {
    e.preventDefault();                       // allow the browser to restore the context
    stopLoop(); setState('context-lost');
    // GPU memory is gone; drop the CPU side and rebuild on a fresh canvas. All authoritative inputs
    // (square, presence, darkness, camera, billboard content) live in `st` and the adapters.
    win.setTimeout(() => { if (state === 'context-lost' && !self.destroyed) handleFailure('context-lost'); }, 0);
  }
  function onContextRestored() { /* handled by the rebuild above; nothing to re-upload on the old canvas */ }

  /* ---- page lifecycle ---- */
  const onVisibility = () => {
    if (doc.hidden) { stopLoop(); hiddenAt = Date.now(); scheduleHiddenRelease(); }
    else { clearTimeout(releaseTimer); hiddenAt = 0; if (open) { if (!core) { if (build()) startLoop(); } else startLoop(); } }
  };
  function scheduleHiddenRelease() {
    clearTimeout(releaseTimer);
    const ms = cfg.releaseAfterHiddenMs ?? 5 * 60 * 1000;
    if (ms >= 0 && !open) releaseTimer = win.setTimeout(() => { if (doc.hidden && !open) api.release('hidden'); }, ms);
  }
  const onPageHide = (e) => { stopLoop(); if (!e.persisted) api.release('pagehide'); };
  const onFreeze = () => { stopLoop(); if (!open) api.release('freeze'); };
  const onResize = () => { if (core) core.layout(); };
  let ro = null;
  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('pagehide', onPageHide);
  doc.addEventListener('freeze', onFreeze);
  win.addEventListener('resize', onResize);
  if (typeof win.ResizeObserver === 'function') { ro = new win.ResizeObserver(() => onResize()); ro.observe(container); }

  /* ---- public API ---- */
  const api = {
    version: VERSION,
    /** Show the city and start rendering. Builds on first use (or after a release); cached otherwise. */
    open() {
      if (self.destroyed) return false;
      open = true; clearTimeout(releaseTimer);
      if (!core && !build()) return false;
      root.hidden = false; core.layout(); startLoop(); setState('running');
      return true;
    },
    /** Hide the city and stop all rendering and decorative animation. Keeps the session cache unless releaseOnClose. */
    close() {
      if (self.destroyed) return;
      open = false; stopLoop(); root.hidden = true;
      if (cfg.releaseOnClose ?? lowMemory) api.release('close'); else if (core) setState('suspended');
      if (doc.hidden) scheduleHiddenRelease();
    },
    isOpen: () => open,
    state: () => state,
    /** Free all GPU and CPU city resources (logout, memory pressure). Inputs are kept; next open() rebuilds. */
    release(reason = 'manual') {
      if (!core) return null;
      const freed = teardown(false); setState('released', { reason, freed });
      return freed;
    },
    /** Same as release(); for hosts that receive a memory warning. */
    handleMemoryPressure() { if (!open) return api.release('memory-pressure'); return null; },
    /** Permanent teardown: releases resources and removes every listener and element. */
    destroy() {
      if (self.destroyed) return null;
      const freed = teardown(false);
      clearTimeout(retryTimer); clearTimeout(releaseTimer);
      doc.removeEventListener('visibilitychange', onVisibility); win.removeEventListener('pagehide', onPageHide);
      doc.removeEventListener('freeze', onFreeze); win.removeEventListener('resize', onResize); ro?.disconnect();
      builders.clear(); root.remove(); self.destroyed = true; ACTIVE = null; state = 'destroyed';
      for (const k of Object.keys(handlers)) delete handlers[k];
      return freed;
    },
    on(type, fn) { handlers[type] = fn; return api; },

    /* authoritative inputs (cached; re-applied after any rebuild) */
    setPlayerSquare(n, { animate = true } = {}) {
      n = Number(n); if (!SQUARES[n]) return 'invalid';
      st.square = n;
      return core ? core.setPlayerSquare(n, animate) : 'cached';
    },
    playerSquare: () => (core ? core.playerSquare() : st.square),
    /** Forget all cached gameplay inputs (sign-out / account switch). Visible names and safe area are kept. */
    resetInputs() { st.square = 1; st.presence = []; st.camera = null; st.follow = false; if (core) { core.setPresence([]); core.setPlayerSquare(1, false); } },
    setPresence(members) { st.presence = Array.isArray(members) ? members.slice(0, 1000) : []; if (core) core.setPresence(st.presence); },
    setDarkness(d, { immediate = false } = {}) { st.darkness = clamp01(d); if (immediate) st.snapDarkness = true; },
    setLandmarkName(key, text) { if (!LANDMARKS[key]) return false; st.labelText[key] = String(text); core?.setLabelText(key, String(text)); return true; },
    /** Show or hide the player's avatar (hidden until the authoritative walking state has loaded). */
    setPlayerVisible(v) { st.playerVisible = !!v; core?.setPlayerVisible(st.playerVisible); },
    setYouText(t) { st.youText = String(t); core?.setYouText(st.youText); },
    setSafeArea(area) { Object.assign(st.safeArea, area || {}); core?.layout(); },
    /** Billboard screens: draw into the canvas, then call billboardUpdated(key). */
    billboardCanvas: (key) => core?.screens[key]?.canvas || null,
    billboardUpdated(key) { st.screenDirty[key] = true; },
    /** Register a callback run after every (re)build (e.g. the billboard adapter redraws its screens). */
    onBuilt(fn) { builders.add(fn); if (core) fn(); return () => builders.delete(fn); },

    /* camera */
    home: () => core?.home(), zoomBy: (f) => core?.zoomBy(f), recenter: () => core?.recenter(),
    restoreView: () => core?.restoreView() || null, focusState: () => core?.focusState() || null, peerRect: () => core?.peerRect() || null,
    visibleSectors: () => (core ? core.visibleSectors() : []),

    /* read-only geometry + diagnostics */
    squares: () => Object.fromEntries(Object.entries(SQUARES).map(([n, s]) => [n, { x: s.p[0], z: s.p[1], corner: CORNERS.includes(Number(n)), start: !!s.start }])),
    landmarks: () => Object.keys(LANDMARKS),
    stats: () => (core ? core.stats() : null),
    _core: () => core,
    _debug: { listeners: () => ({ rafRunning: loopRunning }), st },
  };
  self.api = api;
  ACTIVE = self;
  // Expose the night uniform reset for rebuilds (module-level uniform shared by consolidated meshes)
  NIGHT_UNIFORM.uNight.value = 0;
  return api;
}

function clamp01(x) { x = Number(x); return Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0; }
