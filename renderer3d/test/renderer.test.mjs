// Focused renderer checks: lifecycle, camera, interaction, presence, billboards, resilience,
// compatibility, performance budget. Runs the committed game bundle (imap/imap-city-renderer.js) in
// headless Chrome (SwiftShader). Usage: node test/renderer.test.mjs  → prints a table, writes
// test-results.json, exits 1 on any failure.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './harness.mjs';
let env = null;

// Serve the game's committed bundle (imap/imap-city-renderer.js) with the test page from a scratch dir.
process.chdir(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
fs.mkdirSync('dist', { recursive: true });
fs.copyFileSync('../imap/imap-city-renderer.js', 'dist/imap-city-renderer.js');
fs.copyFileSync('test/test.html', 'dist/test.html');
const results = [];
const record = (group, name, ok, detail = '') => { results.push({ group, name, ok: !!ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'}  [${group}] ${name}${detail ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`); };

// in-page helpers (string injected once per page)
const HELPERS = `
window.T = window.TyrannyCityRenderer;
window.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
window.until = async (fn, ms = 20000) => { const t = performance.now(); while (performance.now() - t < ms) { try { if (await fn()) return true; } catch {} await sleep(50); } try { return !!(await fn()); } catch { return false; } };
window.events = [];
window.mk = (opts = {}) => T.create({ container: document.getElementById('a'), releaseAfterHiddenMs: 300, on: {
  landmarkTap: (k, s) => events.push(['tap', k, s]), backgroundTap: () => events.push(['bg']), walkComplete: (n) => events.push(['walk', n]),
  visibleSectors: (v) => events.push(['sectors', v.join(',')]), status: (s, d) => events.push(['status', s, d && d.reason, performance.now()]), fallback: (r) => events.push(['fallback', r]) }, ...opts });
window.rendered = () => (window.city && city.stats() ? city.stats().rendered : 0);
window.lastStatus = () => events.filter((e) => e[0] === 'status').map((e) => e[1]);
window.projectKey = (key) => { const c = city._core(); const lm = c.city; const THREEv = c.camera.position.constructor; const h = { townhall: [-12, 40, -79], fakebook: [62, 20, -30] }[key]; const v = new THREEv(...h).project(c.camera); const r = c.renderer.domElement.getBoundingClientRect(); return [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height]; };
window.tapAt = (x, y, move = 0) => { const cv = city._core().renderer.domElement; const o = { bubbles: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch', isPrimary: true }; cv.dispatchEvent(new PointerEvent('pointerdown', o)); cv.dispatchEvent(new PointerEvent('pointerup', { ...o, clientX: x + move, clientY: y })); };
`;

async function page(opts) {
  const b = await launch({ root: 'dist', ...opts });
  await b.goto('test.html');
  await b.ev(HELPERS);
  return b;
}

/* ---------------- 1. compatibility: WebGL2 detection + automatic fallback ---------------- */
{
  const b = await page();
  const sup = await b.ev('JSON.stringify(T.isSupported())');
  record('compatibility', 'WebGL2 detected on a capable browser', JSON.parse(sup).ok, sup);
  const r = await b.ev(`(async () => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (t, ...a) { return t === 'webgl2' ? null : orig.call(this, t, ...a); };
    const s = T.isSupported();
    window.city = mk(); const opened = city.open();
    const res = { support: s, opened, state: city.state(), fallbackEvent: events.find((e) => e[0] === 'fallback'), canvases: document.querySelectorAll('#a canvas').length };
    HTMLCanvasElement.prototype.getContext = orig; city.destroy(); return JSON.stringify(res);
  })()`);
  const o = JSON.parse(r);
  record('compatibility', 'no WebGL2 → isSupported() false', !o.support.ok && o.support.reason === 'no-webgl2', o.support);
  record('compatibility', 'no WebGL2 → open() returns false, state "fallback", fallback(reason) emitted, no canvas', !o.opened && o.state === 'fallback' && o.fallbackEvent && o.canvases === 0, o);
  b.close();
}

/* ---------------- 2–9. main session ---------------- */
const b = await page();
try {
  // initialization + singleton guard
  let r = JSON.parse(await b.ev(`(async () => {
    const l0 = Object.fromEntries(__listeners);
    window.L0 = l0;
    window.city = mk({ startSquare: 1, darkness: 0 });
    const same = mk() === city;
    let threw = false; try { T.create({ container: document.getElementById('b') }); } catch { threw = true; }
    const t0 = performance.now(); const ok = city.open(); const buildMs = performance.now() - t0;
    await until(() => rendered() > 5);
    return JSON.stringify({ same, threw, ok, state: city.state(), buildMs: Math.round(buildMs), canvases: document.querySelectorAll('canvas.tcr-canvas').length });
  })()`));
  record('init', 'create() twice returns the same instance (no duplicate renderer)', r.same, r);
  record('init', 'create() for a second container is refused while mounted', r.threw);
  record('init', 'open() builds and runs (one canvas)', r.ok && r.state === 'running' && r.canvases === 1, r);

  // performance budget at the home view
  r = JSON.parse(await b.ev(`(async () => { city.setDarkness(0, { immediate: true }); await sleep(300); const d = city.stats(); city.setDarkness(1, { immediate: true }); await sleep(300); const n = city.stats(); city.setDarkness(0, { immediate: true }); await sleep(200); return JSON.stringify({ day: d.calls, night: n.calls, tris: d.triangles }); })()`));
  record('performance', 'home view ≤ 150 draw calls (day and night)', r.day <= 150 && r.night <= 150, r);

  // duplicate loop prevention
  r = JSON.parse(await b.ev(`(async () => {
    for (let i = 0; i < 5; i++) city.open();
    const f0 = rendered(), r0 = __raf; await sleep(1500); const f1 = rendered(), r1 = __raf;
    return JSON.stringify({ frames: f1 - f0, rafCalls: r1 - r0 });
  })()`));
  record('lifecycle', 'open() ×5 keeps exactly one frame loop (rAF calls ≈ frames)', r.rafCalls <= r.frames + 2, r);

  // close → no rendering; reopen uses the session cache
  r = JSON.parse(await b.ev(`(async () => {
    const core = city._core(); city.close(); const f0 = rendered(); await sleep(800); const f1 = rendered();
    const t = performance.now(); city.open(); const reopenMs = performance.now() - t; await until(() => rendered() > f1 + 2);
    return JSON.stringify({ framesWhileClosed: f1 - f0, sameCore: city._core() === core, reopenMs: +reopenMs.toFixed(1), hidden: document.querySelector('.tcr-root').hidden, state: city.state() });
  })()`));
  record('lifecycle', 'close() stops all rendering and animation', r.framesWhileClosed === 0, r);
  record('lifecycle', 'reopen reuses cached resources (no rebuild)', r.sameCore && r.reopenMs < 100 && r.state === 'running', r);

  // visibility (backgrounding) — emulate document.hidden
  r = JSON.parse(await b.ev(`(async () => {
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'));
    const f0 = rendered(); await sleep(700); const f1 = rendered();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange'));
    await until(() => rendered() > f1 + 2, 4000); const f2 = rendered();
    delete document.hidden;
    return JSON.stringify({ whileHidden: f1 - f0, resumed: f2 > f1 });
  })()`));
  record('lifecycle', 'backgrounded page renders nothing; resumes when visible', r.whileHidden === 0 && r.resumed, r);

  // test environment: which GPU and what frame rate this run actually had
  r = JSON.parse(await b.ev(`(async () => {
    const gl = document.createElement('canvas').getContext('webgl2'); const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = gl ? (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'none';
    const f0 = rendered(), t0 = performance.now(); await sleep(3000);
    return JSON.stringify({ gpu, fps: +((rendered() - f0) / ((performance.now() - t0) / 1000)).toFixed(1), buildMs: city._core()?.buildMs });
  })()`));
  console.log(`INFO  [environment] GPU ${r.gpu} · ${r.fps} fps at this viewport · build ${r.buildMs} ms — lifecycle/walk/presence checks below are frame-timed; below ~1 fps they cannot pass`);
  env = r;

  // walking: server-confirmed squares only
  r = JSON.parse(await b.ev(`(async () => {
    events.length = 0; const out = {};
    out.invalid = city.setPlayerSquare(41); out.same = city.setPlayerSquare(1);
    out.step = city.setPlayerSquare(2); await until(() => events.some((e) => e[0] === 'walk' && e[1] === 2), 90000);
    out.walk2 = events.some((e) => e[0] === 'walk' && e[1] === 2);
    out.jump = city.setPlayerSquare(10); out.sq10 = city.playerSquare();
    out.a = city.setPlayerSquare(11); out.b = city.setPlayerSquare(12);     // a newer confirmation arrives mid-walk
    await until(() => events.some((e) => e[0] === 'walk' && e[1] === 12), 120000);
    out.order = events.filter((e) => e[0] === 'walk').map((e) => e[1]).join(',');
    out.final = city.playerSquare();
    out.noAnimate = city.setPlayerSquare(13, { animate: false });
    return JSON.stringify(out);
  })()`));
  record('walking', 'invalid square rejected, same square is a no-op', r.invalid === 'invalid' && r.same === 'unchanged', r);
  record('walking', 'confirmed next square animates and reports walkComplete', r.step === 'walking' && r.walk2, r);
  record('walking', 'resync jump snaps without animation', r.jump === 'snapped' && r.sq10 === 10, r);
  record('walking', 'overlapping confirmations finish in order (11 then 12)', r.order.endsWith('11,12') && r.final === 12, r);
  record('walking', 'animate:false snaps', r.noAnimate === 'snapped');

  // walk duration is wall-clock based: a page held at ~5 fps must not stretch the walk
  r = JSON.parse(await b.ev(`(async () => {
    const timeAt = async (fps) => {
      let hog = true; const burn = () => { if (!hog) return; const t = performance.now(); while (performance.now() - t < 1000 / fps) {} requestAnimationFrame(burn); };
      if (fps) requestAnimationFrame(burn);
      const from = city.playerSquare(), to = from % 40 + 1; events.length = 0;
      const t0 = performance.now(); city.setPlayerSquare(to);
      await until(() => events.some((e) => e[0] === 'walk' && e[1] === to), 60000);
      hog = false; return (performance.now() - t0) / 1000;
    };
    city.setPlayerSquare(14, { animate: false }); await sleep(200);
    const normal = await timeAt(0); const slow = await timeAt(5);
    return JSON.stringify({ normal: +normal.toFixed(2), slow: +slow.toFixed(2) });
  })()`));
  record('walking', 'walk duration uses elapsed time (5 fps ≈ same duration as full speed)', r.slow < 7 && r.slow - r.normal < 1.5, r);

  // camera: home framing, zoom clamps, home reset
  r = JSON.parse(await b.ev(`(async () => {
    const c = city._core(); c.homeNow(); await sleep(200); const hz = c.homeInfo().zoom;
    city.zoomBy(0.01); const minZ = c.camera.zoom; city.zoomBy(1000); const maxZ = c.camera.zoom;
    c.view(60, 100, 3); city.home(); await until(() => Math.abs(c.camera.zoom - hz) < 0.003, 60000); const back = c.camera.zoom;
    const tg = c.controls.target.toArray().map((x) => +x.toFixed(1)), ht = c.homeInfo().target.map((x) => +x.toFixed(1));
    return JSON.stringify({ hz: +hz.toFixed(4), minZ: +minZ.toFixed(4), maxZ, back: +back.toFixed(4), tg, ht });
  })()`));
  record('camera', 'zoom-out clamps to the home framing', Math.abs(r.minZ - r.hz) < 1e-3, r);
  record('camera', 'zoom-in clamps to 5×', r.maxZ === 5, r);
  record('camera', 'home() returns to the default framing', Math.abs(r.back - r.hz) < 3e-3 && Math.hypot(r.tg[0] - r.ht[0], r.tg[2] - r.ht[2]) < 1, r);

  // camera-based presence sectors
  r = JSON.parse(await b.ev(`(async () => {
    const c = city._core(); c.homeNow(); await sleep(400); const homeS = city.visibleSectors();
    events.length = 0; c.view(-24, 144, 4); await sleep(1500); const zoomS = city.visibleSectors();
    const ev = events.filter((e) => e[0] === 'sectors').map((e) => e[1]);
    c.homeNow(); await sleep(300);
    return JSON.stringify({ homeS, zoomS, ev });
  })()`));
  record('presence', 'home view → all 8 sectors visible', r.homeS.length === 8, r.homeS);
  record('presence', 'zoomed at square 1 → only nearby sectors (includes sector 0), event emitted on change', r.zoomS.includes(0) && r.zoomS.length < 8 && r.ev.length > 0, r);

  // presence rendering limits (same as imap.js: ≤ 6 per square, ≤ 300)
  r = JSON.parse(await b.ev(`(async () => {
    const life = () => city._core().life;
    city.setPresence(Array.from({ length: 20 }, (_, i) => ({ presence_id: 'p' + i, square: 5, sector: 0 }))); const per = life().others.length;
    city.setPresence(Array.from({ length: 1000 }, (_, i) => ({ presence_id: 'q' + i, square: (i % 40) + 1, sector: Math.floor((i % 40) / 5) }))); const all = life().others.length;
    const ids1 = life().others.slice(0, 5).map((o) => o.presence_id + ':' + o.offset.join('/')).join(',');
    city.setPresence(Array.from({ length: 1000 }, (_, i) => ({ presence_id: 'q' + i, square: (i % 40) + 1, sector: Math.floor((i % 40) / 5) })).reverse());
    const ids2 = life().others.slice(0, 5).map((o) => o.presence_id + ':' + o.offset.join('/')).join(',');
    city.setPresence([]); const none = life().others.length;
    return JSON.stringify({ per, all, stable: ids1 === ids2, none });
  })()`));
  record('presence', '≤ 6 citizens drawn per square', r.per === 6, r);
  record('presence', '≤ 300 citizens drawn in total', r.all <= 300, r);
  record('presence', 'slots are stable regardless of input order', r.stable, r);
  record('presence', 'empty presence draws nobody (no demo citizens)', r.none === 0, r);

  // interaction
  r = JSON.parse(await b.ev(`(async () => {
    const c = city._core(); c.homeNow(); await sleep(300); events.length = 0;
    const [x, y] = projectKey('townhall'); tapAt(x, y); const tap = events.find((e) => e[0] === 'tap');
    events.length = 0; tapAt(x, y, 40); const drag = events.filter((e) => e[0] === 'tap' || e[0] === 'bg').length;
    events.length = 0; tapAt(5, 400); const bg = events.find((e) => e[0] === 'bg');
    events.length = 0; const pins = [...document.querySelectorAll('.tcr-lbl.landmark .pin')]; pins[0].click(); const lbl = events.find((e) => e[0] === 'tap');
    const names = [...document.querySelectorAll('.tcr-lbl.landmark b')].map((b) => b.textContent);
    city.setLandmarkName('store', 'Store ✓'); const renamed = [...document.querySelectorAll('.tcr-lbl.landmark b')].some((b) => b.textContent === 'Store ✓'); city.setLandmarkName('store', 'Store');
    return JSON.stringify({ tap, drag, bg: !!bg, lbl, club: names.includes('Club Tyranny'), renamed, count: pins.length });
  })()`));
  record('interaction', 'tap on a building → landmarkTap(key, "scene")', r.tap && r.tap[1] === 'townhall' && r.tap[2] === 'scene', r.tap);
  record('interaction', 'drag/pan is not a tap', r.drag === 0, r);
  record('interaction', 'tap on empty ground → backgroundTap', r.bg);
  record('interaction', 'tap on a label → landmarkTap(key, "label")', r.lbl && r.lbl[2] === 'label', r.lbl);
  record('interaction', 'nightclub label reads "Club Tyranny" (key stays "nightclub"); names can be set by the host', r.club && r.renamed, r);

  // billboard adapter (stand-in module with the real module's surface)
  r = JSON.parse(await b.ev(`(async () => {
    const calls = []; let mut = null;
    const mod = { wrap: undefined, data: null,
      async start(host) { calls.push('start'); mut = host; this.data = { president: { state: 'holder', name: 'Jane Q. Citizen' }, ad: { id: 'ad-1', kind: 'event', title: 'Block party', body: 'Saturday', image: null, imageNight: null, destination: { type: 'building', key: 'park' } } }; const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.setAttribute('data-live', '1'); host.querySelector('#imAdContent').appendChild(g); },
      stop() { calls.push('stop'); }, view() { return this.data || { ad: null, president: null }; }, activate(id) { calls.push('activate:' + id); return true; } };
    const updated = []; const ob = city.billboardUpdated; city.billboardUpdated = (k) => { updated.push(k); ob(k); };
    window.board = T.createBillboardAdapter({ renderer: city, billboards: mod });
    const stub = board._stub; const stubOk = !!stub.querySelector('#imPresContent .pres-line1') && !!stub.querySelector('#imAdContent');
    await board.start(); await sleep(100);
    const handled = board.tap('commboard'); const presTap = board.tap('presboard');
    mod.data.ad.destination = null; const noDest = board.tap('commboard');
    city.billboardUpdated = ob;
    return JSON.stringify({ stubOk, calls, updated: [...new Set(updated)], handled, presTap, noDest, netCalls: window.__net });
  })()`));
  record('billboards', 'adapter gives the existing module its two screen groups (same ids/placeholders)', r.stubOk, r);
  record('billboards', 'module content is repainted on both 3D screens', r.updated.includes('presboard') && r.updated.includes('commboard'), r.updated);
  record('billboards', 'tap with a destination → module.activate(adId) (module keeps its rules)', r.handled && r.calls.includes('activate:ad-1'), r.calls);
  record('billboards', 'presidential board / ad without destination → not handled (host shows landmark)', !r.presTap && !r.noDest);

  // graphics context loss → rebuild, state preserved, billboards repainted
  r = JSON.parse(await b.ev(`(async () => {
    city.setPlayerSquare(20, { animate: false }); city.setPresence([{ presence_id: 'x', square: 21, sector: 4 }]); city.setDarkness(1, { immediate: true }); await sleep(300);
    const core0 = city._core(); const canvas0 = core0.renderer.domElement;
    let upd = 0; const ob = city.billboardUpdated; city.billboardUpdated = (k) => { upd++; ob(k); };
    events.length = 0; const tLost = performance.now(); core0.renderer.getContext().getExtension('WEBGL_lose_context').loseContext();
    let tFrames = 0; const done = await until(() => { const r = city.state() === 'running' && city._core() && city._core() !== core0 && rendered() > 3; if (r && !tFrames) tFrames = performance.now(); return r; }, 120000);
    const at = (name) => { const e = events.find((x) => x[0] === 'status' && x[1] === name); return e ? Math.round(e[3] - tLost) : null; };
    const timing = { buildingMs: at('building'), runningMs: at('running'), fourFramesMs: tFrames ? Math.round(tFrames - tLost) : null, buildMs: city._core()?.buildMs };
    const ok = done && timing.fourFramesMs !== null && timing.fourFramesMs <= 30000;   // recovery budget unchanged: 30 s
    const core1 = city._core();
    const res = { ok, timing, statuses: lastStatus(), newCanvas: core1 && core1.renderer.domElement !== canvas0 && !canvas0.isConnected, square: city.playerSquare(), presence: core1 && core1.life.others.length, night: core1 && core1.scene.background.r < 0.1, billboardsRepainted: upd >= 2, canvases: document.querySelectorAll('canvas.tcr-canvas').length };
    city.billboardUpdated = ob; return JSON.stringify(res);
  })()`));
  record('resilience', 'context loss → automatic rebuild on a fresh canvas', r.ok && r.newCanvas && r.canvases === 1, r);
  record('resilience', 'authoritative inputs survive (square, presence, darkness)', r.square === 20 && r.presence === 1 && r.night, r);
  record('resilience', 'billboard content repainted after rebuild', r.billboardsRepainted, r);
  record('resilience', 'status sequence reported to the host', r.statuses.includes('context-lost') && r.statuses.includes('running'), r.statuses);

  // release (logout / memory pressure) and lazy rebuild
  r = JSON.parse(await b.ev(`(async () => {
    city.close(); const freed = city.release('logout'); const st = city.state(); const noCore = !city._core(); const canv = document.querySelectorAll('canvas.tcr-canvas').length;
    const t = performance.now(); city.open(); const rebuildMs = performance.now() - t; await until(() => rendered() > 3);
    const mp = (city.close(), city.handleMemoryPressure()); const st2 = city.state(); city.open(); await until(() => rendered() > 3);
    return JSON.stringify({ freed, st, noCore, canv, rebuildMs: Math.round(rebuildMs), square: city.playerSquare(), mp: !!mp, st2, state: city.state() });
  })()`));
  record('lifecycle', 'release() frees GPU/CPU resources and removes the canvas', r.st === 'released' && r.noCore && r.canv === 0 && r.freed && r.freed.textures > 0, r);
  record('lifecycle', 'open() after release rebuilds with the same inputs', r.state === 'running' && r.square === 20, r);
  record('lifecycle', 'handleMemoryPressure() releases while closed', r.mp && r.st2 === 'released', r);

  // hidden while closed → automatic release after releaseAfterHiddenMs
  r = JSON.parse(await b.ev(`(async () => {
    city.close(); Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'));
    await sleep(700); const st = city.state();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden;
    city.open(); await until(() => rendered() > 3); return JSON.stringify({ st, after: city.state() });
  })()`));
  record('lifecycle', 'hidden while closed → resources released automatically (low-memory policy)', r.st === 'released' && r.after === 'running', r);

  // failure during recovery → falls back to 2D
  r = JSON.parse(await b.ev(`(async () => {
    const orig = HTMLCanvasElement.prototype.getContext; const core0 = city._core();
    HTMLCanvasElement.prototype.getContext = function (t, ...a) { return t === 'webgl2' && this.className === '' ? null : orig.call(this, t, ...a); };
    events.length = 0; core0.renderer.getContext().getExtension('WEBGL_lose_context').loseContext();
    await until(() => city.state() === 'fallback', 15000);
    HTMLCanvasElement.prototype.getContext = orig;
    return JSON.stringify({ state: city.state(), fb: events.find((e) => e[0] === 'fallback'), canv: document.querySelectorAll('canvas.tcr-canvas').length });
  })()`));
  record('resilience', 'unrecoverable context → fallback(reason) for the 2D map, nothing left running', r.state === 'fallback' && r.fb && r.canv === 0, r);

  // sign-out: forget the previous account's inputs
  r = JSON.parse(await b.ev(`(async () => {
    const o = await until(() => city.state() !== 'fallback' || true); city.setPresence([{ presence_id: 'z', square: 3, sector: 0 }]); city.setPlayerSquare(7, { animate: false });
    city.resetInputs(); const st = city._debug.st;
    return JSON.stringify({ square: city.playerSquare(), cachedSquare: st.square, presence: st.presence.length });
  })()`));
  record('lifecycle', 'resetInputs() (sign-out) clears the cached square and presence', r.square === 1 && r.cachedSquare === 1 && r.presence === 0, r);

  // teardown: no leaked listeners, no network ever
  r = JSON.parse(await b.ev(`(async () => {
    board.destroy(); const freed = city.destroy(); const L1 = Object.fromEntries(__listeners);
    const leaks = Object.keys(L1).filter((k) => (L1[k] || 0) > (L0[k] || 0))   /* more removes than adds (OrbitControls) is not a leak */.map((k) => k + ':' + ((L1[k] || 0) - (L0[k] || 0)));
    const again = T.create({ container: document.getElementById('a') }); const fresh = again !== city; again.destroy();
    return JSON.stringify({ leaks, roots: document.querySelectorAll('.tcr-root').length, stubs: document.querySelectorAll('[data-tcr-billboard-stub]').length, net: window.__net, fresh, state: city.state() });
  })()`));
  record('teardown', 'destroy() removes every window/document listener it added', r.leaks.length === 0, r.leaks.join(' ') || 'none');
  record('teardown', 'destroy() removes all renderer and adapter DOM', r.roots === 0 && r.stubs === 0, r);
  record('teardown', 'a new renderer can be created after destroy()', r.fresh && r.state === 'destroyed', r);
  record('isolation', 'renderer made no network requests (fetch/XHR/WebSocket)', r.net === 0, r);
  const errs = b.logs.filter((l) => /^error|EXC/.test(l) && !/WebGL: CONTEXT_LOST_WEBGL|context lost|getContext/i.test(l));
  record('isolation', 'no uncaught errors in the page', errs.length === 0, errs.slice(0, 3).join(' | ') || 'none');
  // optional performance settings (off by default): tree LOD, shadow map size, precompile, adaptive
  r = JSON.parse(await b.ev(`(async () => {
    city.destroy(); window.city = mk({ treeLod: true, shadowMapSize: 1024, precompile: true, adaptiveMode: 'fast', initialPixelRatio: 1.25 }); city.open();
    const drew = await until(() => rendered() > 3, 60000);
    city.home(); await sleep(1500); const triHome = city.stats().triangles;
    city.zoomBy(3); await sleep(1500); const triZoom = city.stats().triangles;
    const c = city._core(); const lods = c.renderer.info.memory.geometries;
    city.home(); await sleep(800);
    return JSON.stringify({ drew, triHome, triZoom, dpr: city.stats().dpr, shadow: c.scene.children.length >= 0 && c.renderer.shadowMap.enabled, state: city.state() });
  })()`));
  record('performance', 'optional perf settings: draws, zoomed-out tree LOD lowers triangles, zooming restores detail', r.drew && r.triHome < r.triZoom && r.dpr <= 1.25 && r.state === 'running', r);

} catch (e) {
  record('harness', 'test run completed', false, String(e.stack || e));
} finally { b.close(); }

/* ---------------- production bundle content ---------------- */
{
  const prod = fs.readFileSync('dist/imap-city-renderer.js', 'utf8');
  const bad = ['DEMO_PRESENCE', 'M. Reyes', 'Test Citizen', 'steps left today', 'Liberty Avenue Street Fair', 'Town meeting', 'window.__proto', '__proto={', '__proto =', 'Demo ad', '1,250'].filter((s) => prod.includes(s));
  record('isolation', 'production bundle contains no demo balances, citizens, ads or gameplay controls', bad.length === 0, bad.join(', ') || 'clean');
  const net = ['fetch(', 'XMLHttpRequest', 'WebSocket(', 'supabase', '.rpc('].filter((s) => prod.includes(s));
  record('isolation', 'production bundle has no network / database code', net.length === 0, net.join(', ') || 'clean');
}

const failed = results.filter((x) => !x.ok);
fs.writeFileSync('test-results.json', JSON.stringify({ date: new Date().toISOString(), passed: results.length - failed.length, failed: failed.length, environment: env, results }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
