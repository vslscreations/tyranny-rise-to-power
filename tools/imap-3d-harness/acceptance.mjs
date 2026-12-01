// TEST-ONLY: drives the integrated iMap (real imap.js + 3D bundle + real iMap SQL in PGlite) in
// headless Chrome (SwiftShader). Usage: node tools/imap-3d-harness/acceptance.mjs [outDir]
// Requires the harness server (node tools/imap-3d-harness/server.cjs) on PORT (default 8799).
import fs from 'node:fs';
import path from 'node:path';
import { launch } from '../../renderer3d/test/harness.mjs';

const PORT = Number(process.env.PORT || 8799);
const OUT = path.resolve(process.argv[2] || 'tools/imap-3d-harness/out');
fs.mkdirSync(OUT, { recursive: true });
const UA = '10000000-0000-0000-0000-00000000000a', UB = '10000000-0000-0000-0000-00000000000b', UC = '10000000-0000-0000-0000-00000000000c';
const results = [], perf = {};
const record = (group, name, ok, detail = '') => {
  const d = typeof detail === 'string' ? detail : JSON.stringify(detail);
  results.push({ group, name, ok: !!ok, detail: d });
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${group}] ${name}${d ? ' — ' + d.slice(0, 300) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const admin = async (sql, params) => (await fetch(`http://127.0.0.1:${PORT}/admin`, { method: 'POST', body: JSON.stringify({ sql, params }) })).json();
const rpcAs = async (user, name, args = {}) => (await fetch(`http://127.0.0.1:${PORT}/rpc`, { method: 'POST', body: JSON.stringify({ user, name, args }) })).json();

const HELP = `
window.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
window.until = async (fn, ms = 30000) => { const t = performance.now(); while (performance.now() - t < ms) { try { if (await fn()) return true; } catch {} await sleep(50); } return false; };
window.R = () => TyrannyIMap.renderer();
window.S = () => (R().stats || {});
window.act = (a) => { const b = document.querySelector('[data-imap-action="' + a + '"]'); if (!b) return false; b.click(); return true; };
window.labelEl = (text) => [...document.querySelectorAll('.tcr-labels .tcr-lbl')].find((e) => e.querySelector('b')?.textContent.trim() === text);
window.pinCenter = (text) => { const p = labelEl(text)?.querySelector('.pin'); if (!p) return null; const r = p.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
window.tapCanvas = (x, y) => { const cv = document.querySelector('.imap-3d canvas'); const o = { bubbles: true, clientX: x, clientY: y, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0 }; cv.dispatchEvent(new PointerEvent('pointerdown', o)); cv.dispatchEvent(new PointerEvent('pointerup', o)); };
window.sheetText = () => { const s = document.querySelector('.imap-sheet.open'); return s ? s.textContent.replace(/\\s+/g, ' ').trim() : ''; };
window.offsetFor = (target) => { const C = TyrannyIMap.clock, want = target ? [21, 23] : [11, 13]; for (let m = 0; m < 240 * 60000; m += 60000) { const gt = C.gameTime(Date.now(), m), h = gt.minutes / 60; if (h >= want[0] && h < want[1] && Math.abs(C.darkness(gt.minutes) - target) < 0.01) return m; } return 0; };  // game noon / 9–11 PM
`;

async function page(query = '', opts = {}) {
  const b = await launch({ root: '.', ...opts });
  const t0 = Date.now();
  await b.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/${query}` });
  const tl = Date.now(); while (!(await b.ev('document.readyState === "complete"').catch(() => false)) && Date.now() - tl < 30000) await sleep(100);
  await b.ev(HELP);
  await b.ev('window.harnessReady');
  const mode = await b.ev('TyrannyIMap.renderer().mode');
  if (mode === '3d') await b.ev("until(() => R().status === 'running', 60000)");
  b.loadMs = Date.now() - t0;
  return b;
}
const shot = async (b, name) => { await b.screenshot(path.join(OUT, name)); };
const click = async (b, x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
const touch = async (b, x, y) => { await b.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await sleep(60); await b.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
const stepServer = async (user, n) => { for (let i = 0; i < n; i++) { const st = (await rpcAs(user, 'imap_get_walk_state')).data; await rpcAs(user, 'imap_take_step', { p_request_id: crypto.randomUUID(), p_expected_version: st.version, p_expected_walk_day: st.walk_day }); } return (await rpcAs(user, 'imap_get_walk_state')).data; };

// ---------------------------------------------------------------- 1. signed-out preview, 40 squares
{
  const b = await page('');
  const r = await b.ev('R()');
  record('init', '3D renderer is the default on a WebGL2 device', r.mode === '3d' && r.status === 'running', r);
  record('init', '2D SVG stage hidden in 3D mode; one canvas', await b.ev("getComputedStyle(document.querySelector('.imap-stage')).display === 'none' && document.querySelectorAll('.imap-3d canvas').length === 1"));
  perf.firstOpenMs = b.loadMs;
  record('init', 'preview avatar shown at the preview square', await b.ev('S().playerVisible === true && S().playerSquare === TyrannyIMap.walkView().square'), await b.ev('[S().playerSquare, TyrannyIMap.walkView()]'));
  record('naming', 'nightclub label reads "Club Tyranny"', await b.ev("!!labelEl('Club Tyranny') && !labelEl('Nightclub')"));
  await b.ev("TyrannyIMap.setServerTimeOffset(offsetFor(0))"); await sleep(3500);
  await shot(b, 'mobile-day-preview.png');
  // Walk all 40 squares (rapid presses: renderer must follow every confirmed square in order).
  const seen = [];
  const t0 = Date.now();
  for (let i = 0; i < 40; i++) {
    await b.ev("until(() => { const s = document.querySelector('[data-imap-action=step]'); return s && !s.disabled; }, 10000)");
    const before = await b.ev('TyrannyIMap.walkView().square');
    await b.ev("act('step')");
    await b.ev(`until(() => TyrannyIMap.walkView().square !== ${before}, 10000)`);
    seen.push(await b.ev('TyrannyIMap.walkView().square'));
  }
  await b.ev("until(() => S().playerSquare === TyrannyIMap.walkView().square && S().playerWalkingTo === null, 120000)");
  const v = await b.ev('[TyrannyIMap.walkView(), S().playerSquare]');
  const expected = Array.from({ length: 40 }, (_, i) => ((i + 1) % 40) + 1);
  record('walk', 'preview: 40 steps visit squares 2…40 then 1 (lap)', JSON.stringify(seen) === JSON.stringify(expected), { seen: seen.join(','), final: v });
  record('walk', 'preview: renderer ends on the authoritative square', v[1] === v[0].square && v[0].square === 1, v);
  perf.fortyStepWallMs = Date.now() - t0;
  // Camera HUD buttons
  const cam0 = await b.ev('R().stats.calls');
  for (const a of ['zoomin', 'zoomin', 'zoomout', 'home', 'recenter']) record('camera', `HUD ${a} button works in 3D`, await b.ev(`act('${a}')`));
  await sleep(800);
  record('camera', 'camera buttons leave the renderer running', (await b.ev('R().status')) === 'running', { calls: cam0 });
  // Landmark interaction → existing location sheet
  await b.ev("act('home')"); await sleep(1200);
  const pin = await b.ev("pinCenter('Club Tyranny')");
  await click(b, pin[0], pin[1]); await sleep(800);
  const txt = await b.ev('sheetText()');
  record('landmarks', 'tapping the Club Tyranny marker opens its location sheet', /Club Tyranny/.test(txt), { pin, sheet: txt.slice(0, 120) });
  await shot(b, 'mobile-landmark-sheet.png');
  await b.ev("document.querySelector('.imap-sheet.open [data-imap-action=closesheet], .imap-sheet.open [data-imap-action=close-sheet]')?.click()");
  await b.ev("until(() => !document.querySelector('.imap-sheet.open'), 3000)");
  if (await b.ev("!!document.querySelector('.imap-sheet.open')")) { const p2 = await b.ev("pinCenter('Store')"); await touch(b, p2[0], 120); await sleep(600); }
  const sheetGone = !(await b.ev("!!document.querySelector('.imap-sheet.open')"));
  const mt = await b.ev("pinCenter('MoneyTree')");
  await touch(b, mt[0], mt[1] + 26); await sleep(900);
  const txt2 = await b.ev('sheetText()');
  record('landmarks', 'touching the MoneyTree building (canvas raycast) opens its sheet', /MoneyTree/.test(txt2), { at: [mt[0], mt[1] + 26], sheet: txt2.slice(0, 100), sheetClosedBefore: sheetGone });
  await b.ev("document.querySelector('.imap-sheet.open [data-imap-action=closesheet], .imap-sheet.open [data-imap-action=close-sheet]')?.click()");
  // Every landmark label is present and tappable
  const names = await b.ev('Object.values(TyrannyIMap.geometry.LOCATIONS).map((l) => l.name)');
  const missing = await b.ev(`${JSON.stringify(names)}.filter((n) => !labelEl(n))`);
  record('landmarks', 'all 12 landmark names are shown in 3D', missing.length === 0, { missing });
  // Night
  await b.ev("TyrannyIMap.setServerTimeOffset(offsetFor(1))"); await sleep(6000);
  await shot(b, 'mobile-night-preview.png');
  perf.nightClock = await b.ev("document.querySelector('[data-imap=time]').textContent");
  record('daynight', 'night lighting follows the game clock (is-night class + renderer running)', await b.ev("document.querySelector('.imap-overlay').classList.contains('is-night') && R().status === 'running'"));
  // Steady-state performance (SwiftShader software GPU — not a device figure)
  await b.ev("act('home')"); await sleep(2000);
  perf.mobileIdle = await b.ev('(async () => { await sleep(3000); const s = S(); return { fps: s.fps, frameMs: s.frameMs, cpuMs: s.cpuMs, calls: s.calls, triangles: s.triangles, textures: s.textures, geometries: s.geometries, programs: s.programs, dpr: s.dpr, quality: s.quality, buildMs: s.buildMs }; })()');
  const m = await b.send('Performance.enable').then(() => b.send('Performance.getMetrics'));
  perf.jsHeapMB = +((m.result.metrics.find((x) => x.name === 'JSHeapUsedSize')?.value || 0) / 1048576).toFixed(1);
  // Repeated open/close
  const times = [];
  for (let i = 0; i < 10; i++) {
    await b.ev('TyrannyIMap.close()'); await sleep(150);
    const t = await b.ev("(async () => { const t = performance.now(); TyrannyIMap.open(); await until(() => R().status === 'running', 20000); await until(() => S().rendered > 0); return performance.now() - t; })()");
    times.push(Math.round(t));
  }
  perf.reopenMs = times;
  record('lifecycle', '10× close/open: one canvas, running, no errors', await b.ev("document.querySelectorAll('.imap-3d canvas').length === 1 && document.querySelectorAll('.imap-3d').length === 1 && R().status === 'running'"), { reopenMs: times });
  const closed = await b.ev("(async () => { TyrannyIMap.close(); await sleep(400); const a = S().rendered; await sleep(1000); return [R().status, a, S().rendered]; })()");
  record('lifecycle', 'closing iMap stops the render loop', closed[0] !== 'running' && closed[1] === closed[2], closed);
  // Sign-out release
  const rel = await b.ev("(async () => { TyrannyIMap.release('logout'); await sleep(300); return [R().status, document.querySelectorAll('.imap-3d canvas').length]; })()");
  record('lifecycle', 'release("logout") frees the GPU renderer (canvas removed)', rel[0] === 'released' && rel[1] === 0, rel);
  const re = await b.ev("(async () => { TyrannyIMap.open(); await until(() => R().status === 'running', 30000); return [R().status, document.querySelectorAll('.imap-3d canvas').length, S().playerSquare, TyrannyIMap.walkView().square]; })()");
  record('lifecycle', 'reopening after release rebuilds at the authoritative square', re[0] === 'running' && re[1] === 1 && re[2] === re[3], re);
  // Context loss + recovery
  const cl = await b.ev("(async () => { const gl = document.querySelector('.imap-3d canvas').getContext('webgl2'); const ext = gl.getExtension('WEBGL_lose_context'); ext.loseContext(); await sleep(300); const lost = R().status; ext.restoreContext(); const ok = await until(() => R().status === 'running', 30000); return [lost, R().status, ok, R().mode, document.querySelectorAll('.imap-3d canvas').length]; })()");
  record('resilience', 'WebGL context loss → recovers to running 3D', cl[1] === 'running' && cl[3] === '3d', cl);
  const errs = b.logs.filter((l) => /^EXC|^error/.test(l) && !/imap_get_billboards|imap_get_world_clock|imap_building_summary|imap_get_catalog|Failed to load resource|404/.test(l));
  record('isolation', 'no uncaught errors (preview page)', errs.length === 0, errs.slice(0, 5).join(' | '));
  b.close();
}

// ---------------------------------------------------------------- 2. signed-in citizen A (server-authoritative)
// Walking tests run with encounters off (an open encounter blocks walking by design); section 3 turns them on.
await admin('UPDATE public.imap_encounter_settings SET encounters_enabled = false');
{
  const b = await page(`?user=${UA}`, { dpr: 1 });
  await b.ev("until(() => TyrannyIMap.walkView().walkMode === 'live' && TyrannyIMap.walkView().state, 20000)");
  const v0 = await b.ev('[TyrannyIMap.walkView().square, S().playerSquare, S().playerVisible]');
  record('auth', 'signed-in: avatar placed at the server square', v0[0] === v0[1] && v0[2] === true, v0);
  // Live steps: renderer moves only after the server confirms.
  const steps = [];
  for (let i = 0; i < 5; i++) {
    await b.ev("until(() => TyrannyIMap.walkView().canStep, 10000)");
    const before = await b.ev('TyrannyIMap.walkView().state.version');
    await b.ev("act('step')");
    await b.ev(`until(() => TyrannyIMap.walkView().state.version > ${before}, 10000)`);
    steps.push(await b.ev('TyrannyIMap.walkView().square'));
  }
  await b.ev("until(() => S().playerWalkingTo === null && S().playerSquare === TyrannyIMap.walkView().square, 120000)");
  const server = (await rpcAs(UA, 'imap_get_walk_state')).data;
  record('walk', 'live: 5 server-confirmed steps, renderer = server square', server.current_square === 6 && (await b.ev('S().playerSquare')) === 6, { steps, server: server.current_square });
  const net = await b.ev("rpcLog.filter((x) => x.name === 'imap_take_step')");
  perf.stepRpc = { count: net.length, avgMs: Math.round(net.reduce((a, x) => a + x.ms, 0) / net.length), bytesOut: net[0]?.bytesOut, bytesIn: net[0]?.bytesIn };
  // Rejected (business) step: renderer must not move.
  await b.ev("H.failNext = { name: 'imap_take_step', code: '22023', times: 1 }");
  await b.ev("until(() => TyrannyIMap.walkView().canStep, 10000)"); await b.ev("act('step')"); await sleep(2500);
  const rej = await b.ev('[TyrannyIMap.walkView().square, S().playerSquare, S().playerWalkingTo, TyrannyIMap.walkView().mode]');
  record('walk', 'rejected step: avatar stays on the server square', rej[0] === 6 && rej[1] === 6 && rej[2] === null, rej);
  // Existing walk-controller rule: a rejected step makes walking unavailable until iMap is reopened.
  await b.ev("TyrannyIMap.close(); TyrannyIMap.open()");
  // Lost response (network): retried with the same request id, then confirmed once.
  await b.ev('TyrannyIMap.refresh(); rpcLog.length = 0');
  await b.ev("until(() => TyrannyIMap.walkView().canStep, 15000)");
  await b.ev("H.failNext = { name: 'imap_take_step', code: 'NETWORK', times: 1 }");
  await b.ev("act('step')");
  await b.ev("until(() => TyrannyIMap.walkView().square === 7, 30000)");
  await b.ev("until(() => S().playerSquare === 7 && S().playerWalkingTo === null, 90000)");
  const srv2 = (await rpcAs(UA, 'imap_get_walk_state')).data;
  record('walk', 'lost response → retry → exactly one step (server square 7, renderer 7)', srv2.current_square === 7 && srv2.steps_today === 6 && (await b.ev('S().playerSquare')) === 7, { server: srv2.current_square, steps: srv2.steps_today });
  // Multiplayer: citizens B and C join and stand on squares 7 and 9.
  const ws = [(await stepServer(UB, 6)).current_square, (await stepServer(UC, 8)).current_square];
  for (const u of [UB, UC]) await rpcAs(u, 'imap_presence_join');
  await b.ev("act('zoomout')"); await sleep(300); await b.ev("act('home')");
  const okCrowd = await b.ev('until(() => S().citizens >= 2, 40000)');
  const crowd = await b.ev('[S().citizens, TyrannyIMap.renderer().stats.citizens]');
  record('multiplayer', 'other citizens from the presence snapshot appear in 3D', okCrowd, { crowd, walkState: ws });
  // A citizen leaving is delivered by the real presence batch (pg_cron flush → realtime broadcast).
  const sessC = (await admin("SELECT session_id FROM public.imap_presence_sessions s JOIN public.citizens c ON c.id = s.citizen_id WHERE c.auth_user_id = $1 AND s.ended_at IS NULL ORDER BY s.started_at DESC LIMIT 1", [UC]))[0]?.session_id;
  if (sessC) await rpcAs(UC, 'imap_presence_leave', { p_session_id: sessC });
  const left = await b.ev('until(() => S().citizens === 1, 40000)');
  record('multiplayer', 'a citizen leaving is removed live via the presence batch broadcast', left, { session: !!sessC, citizens: await b.ev('S().citizens') });
  await stepServer(UC, 0);
  await rpcAs(UC, 'imap_presence_join');
  await b.ev('until(() => S().citizens === 2, 40000)');
  await b.ev("TyrannyIMap.setServerTimeOffset(offsetFor(1))"); await sleep(6000);
  await shot(b, 'mobile-night-signed-in.png');
  await b.ev("TyrannyIMap.setServerTimeOffset(offsetFor(0))"); await sleep(6000);
  await shot(b, 'mobile-day-signed-in.png');
  const pres = await b.ev("rpcLog.filter((x) => /presence/.test(x.name)).map((x) => [x.name, x.bytesIn])");
  perf.presenceRpc = pres.slice(0, 8);
  // Reload persistence
  await b.send('Page.reload'); await sleep(1500);
  const tl = Date.now(); while (!(await b.ev('!!window.harnessReady').catch(() => false)) && Date.now() - tl < 20000) await sleep(100);
  await b.ev(HELP); await b.ev('window.harnessReady');
  await b.ev("until(() => R().status === 'running' && TyrannyIMap.walkView().state, 60000)");
  await b.ev("until(() => S().playerSquare === 7, 10000)");
  record('walk', 'reload: avatar restored at the persisted server square (no replayed walk)', (await b.ev('S().playerSquare')) === 7 && (await b.ev('S().playerWalkingTo')) === null, await b.ev('[S().playerSquare, TyrannyIMap.walkView().square]'));
  // Sign-out: preview replaces the citizen's view; their square/crowd are not shown.
  await b.ev("TyrannyIMap.close(); TyrannyIMap.release('logout'); H.setUser(null); TyrannyIMap.open()");
  await b.ev("until(() => TyrannyIMap.walkView().walkMode === 'preview' && R().status === 'running', 30000)");
  const so = await b.ev('[TyrannyIMap.walkView().walkMode, TyrannyIMap.walkView().square, S().playerSquare, S().citizens]');
  record('auth', 'sign-out: preview mode, previous citizen view and crowd cleared', so[0] === 'preview' && so[2] === so[1] && so[3] === 0, so);
  b.close();
}

// ---------------------------------------------------------------- 3. encounter presentation over the 3D city
{
  // Local fixture settings: encounters enabled at a 50% trigger rate with TEST fixture content.
  await admin('UPDATE public.imap_encounter_settings SET encounters_enabled = true, trigger_rate_bp = 5000');
  const b = await page(`?user=${UB}`, { dpr: 1 });
  await b.ev("until(() => TyrannyIMap.walkView().walkMode === 'live' && TyrannyIMap.walkView().state, 20000)");
  let enc = null;
  for (let i = 0; i < 12 && !enc; i++) {
    await b.ev("until(() => TyrannyIMap.walkView().canStep || TyrannyIMap.encounterView()?.encounter, 10000)");
    enc = await b.ev('TyrannyIMap.encounterView()?.encounter ? true : null');
    if (enc) break;
    await b.ev("act('step')"); await sleep(2200);
    enc = await b.ev('(TyrannyIMap.encounterView() && (TyrannyIMap.encounterView().encounter || TyrannyIMap.encounterView().state?.encounter)) ? true : null');
  }
  const ev = await b.ev('JSON.stringify(TyrannyIMap.encounterView() || {}).slice(0, 200)');
  const visible = await b.ev("(() => { const e = document.querySelector('.imap-enc:not([hidden]) .imap-enc-card'); if (!e) return null; const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(40, r.height / 2)); return { w: r.width, h: r.height, onTop: !!top && !top.closest('.imap-3d') }; })()");
  record('encounters', 'an encounter offered by the server is presented above the 3D city', !!enc && visible?.onTop, { view: ev, visible });
  if (enc) await shot(b, 'mobile-encounter.png');
  b.close();
}

// ---------------------------------------------------------------- 4. desktop viewport
{
  const b = await page('', { width: 1280, height: 800, dpr: 1, mobile: false });
  await b.ev("TyrannyIMap.setServerTimeOffset(offsetFor(0))"); await sleep(3000);
  await shot(b, 'desktop-day.png');
  perf.desktopIdle = await b.ev('(async () => { await sleep(2500); const s = S(); return { fps: s.fps, frameMs: s.frameMs, calls: s.calls, triangles: s.triangles, dpr: s.dpr }; })()');
  await b.ev("TyrannyIMap.setServerTimeOffset(offsetFor(1))"); await sleep(6000);
  await shot(b, 'desktop-night.png');
  record('viewport', 'desktop 1280×800 renders in 3D', (await b.ev('R().mode')) === '3d');
  b.close();
}

// ---------------------------------------------------------------- 5. compatibility fallback (WebGL2 unavailable)
{
  const b = await page('', { flags: ['--disable-webgl2', '--disable-es3-apis'] });
  const r = await b.ev('R()');
  const svgVisible = await b.ev("getComputedStyle(document.querySelector('.imap-stage')).display !== 'none' && !document.querySelector('.imap-3d')");
  record('fallback', 'no WebGL2 → the existing 2D map opens automatically', r.mode === '2d' && svgVisible, r);
  await b.ev("act('step')"); await sleep(1500);
  record('fallback', '2D map still walks in preview', (await b.ev('TyrannyIMap.walkView().square')) === 2);
  await shot(b, 'mobile-fallback-2d.png');
  b.close();
}
{
  const b = await page('?imap2d');
  record('fallback', '?imap2d opt-out forces the 2D map', (await b.ev('R().mode')) === '2d' && (await b.ev('R().reason')) === 'disabled');
  b.close();
}

const failed = results.filter((r) => !r.ok);
fs.writeFileSync(path.join(OUT, 'acceptance-results.json'), JSON.stringify({ date: new Date().toISOString(), passed: results.length - failed.length, failed: failed.length, results, perf }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log(JSON.stringify(perf, null, 1));
process.exit(failed.length ? 1 : 0);
