// Adaptive resolution controller (pure: no DOM/GPU), so its behaviour is unit-tested.
// Down: proportional ('fast', every 1 s) or −0.25 every 2 s. Up: +0.25 only after 3 consecutive
// fast windows, never within 8 s of a resize, and never back to a level that proved too slow
// (ceiling) — so it cannot oscillate. At 1.0 and still slow for 4 s: one-way 'shadow' step-down.
export function createAdaptive({ mode = 'fast', dpr, maxDpr, shadowMapSize }) {
  let t = 0, acc = 0, n = 0, fastRuns = 0, lastResize = -1e9, ceiling = Infinity, slowAtFloor = 0, resizes = 0, sm = shadowMapSize;
  const win = mode === 'fast' ? 1 : 2;
  return {
    get dpr() { return dpr; }, get resizes() { return resizes; }, get shadowMapSize() { return sm; },
    step(realDt, frameMs, now) {
      t += realDt; acc += frameMs; n++;
      if (t < win) return null;
      const avg = acc / n; t = acc = n = 0;
      if (avg > 24) {
        fastRuns = 0;
        if (dpr > 1) {
          ceiling = Math.min(ceiling, dpr);
          dpr = mode === 'fast' ? Math.max(1, Math.round(dpr * Math.sqrt(22 / avg) * 4) / 4) : Math.max(1, dpr - 0.25);
          lastResize = now; resizes++; return { dpr };
        }
        if ((slowAtFloor += win) >= 4 && sm > 1024) { sm = 1024; return { shadowMapSize: sm }; }
        return null;
      }
      slowAtFloor = 0;
      if (avg >= 13) { fastRuns = 0; return null; }
      const max = Math.min(maxDpr, ceiling - 0.25);
      if (++fastRuns >= 3 && now - lastResize > 8000 && dpr + 0.25 <= max) { fastRuns = 0; dpr += 0.25; lastResize = now; resizes++; return { dpr }; }
      return null;
    },
  };
}
