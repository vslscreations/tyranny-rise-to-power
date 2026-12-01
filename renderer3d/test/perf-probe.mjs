// Measurement only (no assertions, no visual change): where does frame time go on this machine?
// node renderer3d/test/perf-probe.mjs  → prints a table and writes perf-probe.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './harness.mjs';
process.chdir(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
fs.mkdirSync('dist', { recursive: true });
fs.copyFileSync('../imap/imap-city-renderer.js', 'dist/imap-city-renderer.js');
fs.copyFileSync('test/test.html', 'dist/test.html');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
async function measure(label, view, opts, setup = '') {
  const b = await launch({ root: 'dist', ...view });
  await b.goto('test.html');
  const r = JSON.parse(await b.ev(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const t0 = performance.now();
    window.city = TyrannyCityRenderer.create({ container: document.getElementById('a'), ...${JSON.stringify(opts)} });
    city.open(); const c = city._core();
    let f = 0; await new Promise((res) => { const tick = () => { if (++f >= 4) res(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
    const firstFramesMs = performance.now() - t0;
    ${setup}
    await sleep(2500); const s0 = city.stats(), w0 = performance.now(); await sleep(5000);
    const s = city.stats(), secs = (performance.now() - w0) / 1000;
    return JSON.stringify({ fps: +((s.rendered - s0.rendered) / secs).toFixed(1), cpuMs: s.cpuMs, calls: s.calls, triangles: s.triangles, dpr: s.dpr, programs: s.programs, buildMs: c.buildMs, firstFramesMs: Math.round(firstFramesMs) });
  })()`));
  rows.push({ label, ...r }); console.log(label.padEnd(44), JSON.stringify(r)); b.close();
}
const phone = { width: 390, height: 844, dpr: 2, mobile: true };
await measure('phone 390x844, adaptive (default)', phone, {});
await measure('phone, fixed dpr 2', phone, { adaptiveResolution: false, maxPixelRatio: 2 });
await measure('phone, fixed dpr 1  (fill-rate test)', phone, { adaptiveResolution: false, maxPixelRatio: 1 });
await measure('phone, dpr 1, zoomed in (geometry test)', phone, { adaptiveResolution: false, maxPixelRatio: 1 }, 'city.zoomBy(2.5); await sleep(800);');
await measure('desktop 1280x800 dpr 1', { width: 1280, height: 800, dpr: 1, mobile: false }, {});
fs.writeFileSync('perf-probe.json', JSON.stringify({ date: new Date().toISOString(), rows }, null, 2));
