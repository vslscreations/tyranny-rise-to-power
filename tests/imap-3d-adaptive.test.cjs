'use strict';
// Adaptive resolution controller: drops fast when slow, rises only with hysteresis, never oscillates.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const load = () => import(path.join(__dirname, '../renderer3d/src/adaptive.js'));
function run(a, seconds, frameMsAt, fps = 30) {   // frameMsAt(t, dpr) → frame time (ms)
  let now = 0; const log = [];
  for (let i = 0; i < seconds * fps; i++) { const dt = 1 / fps; now += dt * 1000; const r = a.step(dt, frameMsAt(now / 1000, a.dpr), now); if (r) log.push({ t: +(now / 1000).toFixed(1), ...r }); }
  return log;
}
test('slow device: drops to 1.0 within ~1 s, then halves the shadow map once', async () => {
  const { createAdaptive } = await load();
  const a = createAdaptive({ dpr: 2, maxDpr: 2, shadowMapSize: 2048 });
  const log = run(a, 20, () => 80);
  assert.equal(log[0].dpr, 1); assert.ok(log[0].t <= 1.1);
  assert.deepEqual(log.filter((x) => x.shadowMapSize).map((x) => x.shadowMapSize), [1024]);
  assert.equal(a.resizes, 1);
});
test('capable device: rises from 1.25 in 0.25 steps with ≥ 8 s between resizes, up to the device ratio', async () => {
  const { createAdaptive } = await load();
  const a = createAdaptive({ dpr: 1.25, maxDpr: 2, shadowMapSize: 1024 });
  const log = run(a, 60, () => 8, 60);
  assert.deepEqual(log.map((x) => x.dpr), [1.5, 1.75, 2]);
  for (let i = 1; i < log.length; i++) assert.ok(log[i].t - log[i - 1].t >= 8);
});
test('no oscillation: a level that proved too slow is never retried', async () => {
  const { createAdaptive } = await load();
  const a = createAdaptive({ dpr: 1.25, maxDpr: 2, shadowMapSize: 1024 });
  const log = run(a, 120, (t, dpr) => (dpr >= 1.75 ? 30 : 10), 60);   // 1.75 is too slow, 1.5 is fast
  assert.deepEqual(log.map((x) => x.dpr), [1.5, 1.75, 1.5]);
  assert.equal(a.dpr, 1.5); assert.equal(a.resizes, 3);
});
test('mid-range frame times (13–24 ms) cause no resizing at all', async () => {
  const { createAdaptive } = await load();
  const a = createAdaptive({ dpr: 1.25, maxDpr: 3, shadowMapSize: 1024 });
  assert.deepEqual(run(a, 60, () => 18), []);
});
