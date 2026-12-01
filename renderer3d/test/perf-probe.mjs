// Measurement only: each optional optimisation measured on its own under the same conditions
// (phone viewport 390×844, same camera, same clock), then combined. No assertions.
//   node renderer3d/test/perf-probe.mjs            → table + perf-probe.json + perf-shots/*.png
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './harness.mjs';
process.chdir(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
fs.mkdirSync('dist', { recursive: true }); fs.mkdirSync('perf-shots', { recursive: true });
fs.copyFileSync('../imap/imap-city-renderer.js', 'dist/imap-city-renderer.js');
fs.copyFileSync('test/test.html', 'dist/test.html');
const rows = [];
const PHONE = { width: 390, height: 844, dpr: 2, mobile: true };
const FIXED = (r) => ({ adaptiveResolution: false, maxPixelRatio: r });

async function measure(label, opts, { view = PHONE, seconds = 6, adaptive = false, shot = null } = {}) {
  const b = await launch({ root: 'dist', ...view });
  await b.goto('test.html');
  const r = JSON.parse(await b.ev(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const t0 = performance.now();
    window.city = TyrannyCityRenderer.create({ container: document.getElementById('a'), darkness: 0, ...${JSON.stringify(opts)} });
    city.open();
    const r0 = () => city.stats().rendered;
    while (r0() < 4 && performance.now() - t0 < 120000) await sleep(5);
    const firstFramesMs = Math.round(performance.now() - t0);
    const out = { firstFramesMs, buildMs: city._core().buildMs };
    if (${adaptive}) {
      // adaptive: average frame rate over the first 15 s after the first frames, and where dpr settles
      const a0 = r0(), w0 = performance.now(), trace = [];
      for (let i = 0; i < 15; i++) { await sleep(1000); trace.push(city.stats().dpr); }
      out.fps15 = +((r0() - a0) / ((performance.now() - w0) / 1000)).toFixed(1); out.dprTrace = trace.join(' ');
    }
    await sleep(2000);
    const s0 = city.stats(), w1 = performance.now(); await sleep(${seconds * 1000});
    const s = city.stats();
    Object.assign(out, { resizes: s.resizes, shadowMapSize: s.shadowMapSize, fps: +((s.rendered - s0.rendered) / ((performance.now() - w1) / 1000)).toFixed(1), dpr: s.dpr, calls: s.calls, triangles: s.triangles, cpuMs: s.cpuMs, programs: s.programs });
    return JSON.stringify(out);
  })()`));
  if (shot) await b.screenshot(path.join('perf-shots', shot));
  rows.push({ label, opts, ...r });
  console.log(label.padEnd(46), JSON.stringify(r));
  b.close();
}

const LEGACY = { adaptiveMode: 'step', treeLod: false, shadowMapSize: 2048, initialPixelRatio: 2 };
const mode = process.argv[2] || 'final';
if (mode === 'final') {
  console.log('— final configuration (defaults) vs the pre-optimisation baseline —');
  await measure('A  baseline: legacy settings, fixed dpr 2', { ...LEGACY, ...FIXED(2) }, { shot: 'A-baseline.png' });
  await measure('F  FINAL defaults (no precompile)', {}, { adaptive: true, shot: 'F-final.png' });
  await measure('P  FINAL + precompile', { precompile: true }, { adaptive: true });
  await measure('D0 desktop 1280×800, legacy (adaptive step, 4096 shadows)', { adaptiveMode: 'step', treeLod: false }, { adaptive: true, view: { width: 1280, height: 800, dpr: 1, mobile: false } });
  await measure('D1 desktop 1280×800, FINAL defaults', {}, { adaptive: true, view: { width: 1280, height: 800, dpr: 1, mobile: false }, shot: 'D1-desktop-final.png' });
  await measure('A2 baseline again (thermal drift check)', { ...LEGACY, ...FIXED(2) });
}
fs.writeFileSync('perf-probe.json', JSON.stringify({ date: new Date().toISOString(), rows }, null, 2));
console.log('\nScreenshots: renderer3d/perf-shots/ (A-baseline vs F-final)');
