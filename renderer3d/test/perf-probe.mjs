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
    Object.assign(out, { fps: +((s.rendered - s0.rendered) / ((performance.now() - w1) / 1000)).toFixed(1), dpr: s.dpr, calls: s.calls, triangles: s.triangles, cpuMs: s.cpuMs, programs: s.programs });
    return JSON.stringify(out);
  })()`));
  if (shot) await b.screenshot(path.join('perf-shots', shot));
  rows.push({ label, opts, ...r });
  console.log(label.padEnd(46), JSON.stringify(r));
  b.close();
}

const LOD = { treeLod: true }, SM1K = { shadowMapSize: 1024 }, PRE = { precompile: true };
console.log('— steady state, fixed resolution (each change alone) —');
await measure('A  baseline, fixed dpr 2', FIXED(2), { shot: 'A-baseline-dpr2.png' });
await measure('B  baseline, fixed dpr 1.5', FIXED(1.5));
await measure('C  baseline, fixed dpr 1', FIXED(1), { shot: 'C-baseline-dpr1.png' });
await measure('D  tree LOD, fixed dpr 2', { ...FIXED(2), ...LOD }, { shot: 'D-treelod-dpr2.png' });
await measure('E  shadow map 1024, fixed dpr 2', { ...FIXED(2), ...SM1K }, { shot: 'E-shadow1024-dpr2.png' });
console.log('— first frames (each alone) —');
await measure('F  precompile, fixed dpr 2', { ...FIXED(2), ...PRE });
console.log('— adaptive resolution (15 s after first frames) —');
await measure('G  adaptive (current: −0.25 every 2 s from 2)', {}, { adaptive: true });
await measure('H  adaptive fast (proportional, every 1 s)', { adaptiveMode: 'fast' }, { adaptive: true });
await measure('I  adaptive, start at 1.25', { initialPixelRatio: 1.25 }, { adaptive: true });
await measure('J  adaptive fast, start at 1.25', { adaptiveMode: 'fast', initialPixelRatio: 1.25 }, { adaptive: true });
console.log('— combined —');
await measure('K  all: LOD + 1024 + precompile + fast + 1.25', { ...LOD, ...SM1K, ...PRE, adaptiveMode: 'fast', initialPixelRatio: 1.25 }, { adaptive: true, shot: 'K-combined.png' });
await measure('L  all, desktop 1280×800', { ...LOD, ...SM1K, ...PRE, adaptiveMode: 'fast' }, { adaptive: true, view: { width: 1280, height: 800, dpr: 1, mobile: false } });
console.log('— drift control —');
await measure('A2 baseline again, fixed dpr 2 (thermal drift check)', FIXED(2));
fs.writeFileSync('perf-probe.json', JSON.stringify({ date: new Date().toISOString(), rows }, null, 2));
console.log('\nScreenshots for visual comparison: renderer3d/perf-shots/ (A vs D = tree LOD, A vs E = shadow map)');
