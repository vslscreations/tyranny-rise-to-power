/*
 * iMap world clock — Phase 6 core (server-authoritative time sync).
 *
 * Keeps an estimate of server UTC time from the `imap_get_world_clock` RPC and hands the
 * renderer an offset (server − device) through the existing hook TyrannyIMap.setServerTimeOffset.
 * The renderer keeps drawing every second locally; nothing ticks over the network.
 *
 *  - Latency: each sample is anchored at the midpoint of its round trip; the first sync takes up
 *    to 3 samples and keeps the one with the lowest round-trip time.
 *  - Device clock: the anchor uses the monotonic clock (performance.now), so a wrong or changed
 *    device clock is corrected without a request (a cheap 5 s drift check re-derives the offset).
 *  - Resync: on start, page visible again, pageshow, network back online, Supabase sign-in, and
 *    every 15 minutes while visible (architecture §1.2). Single-flight; at most one request per 10 s
 *    unless forced. Failures keep the last good anchor and retry with backoff (5 s, 15 s, 60 s).
 *  - Timers: exactly one resync timeout and one drift interval while started; stop() clears all.
 *
 * Configuration boundary: the server returns the clock constants; if they ever differ from the
 * renderer's built-in CLOCK constants this module reports `configMismatch` (Phase 10 will make the
 * renderer read them). No game-day number is exposed for display (owner decision D2).
 */
(function (root) {
  'use strict';

  const RESYNC_MS = 15 * 60 * 1000;
  const MIN_GAP_MS = 10 * 1000;
  const DRIFT_CHECK_MS = 5000;
  const DRIFT_TOLERANCE_MS = 250;
  const MAX_RTT_MS = 10000;
  const BACKOFF_MS = [5000, 15000, 60000];
  const FIRST_SAMPLES = 3;

  function createWorldClock(opts = {}) {
    const env = {
      rpc: opts.rpc,                                        // async () => payload (throws on error)
      now: opts.now || (() => Date.now()),
      mono: opts.mono || (() => root.performance.now()),
      setTimeout: opts.setTimeout || root.setTimeout.bind(root),
      clearTimeout: opts.clearTimeout || root.clearTimeout.bind(root),
      setInterval: opts.setInterval || root.setInterval.bind(root),
      clearInterval: opts.clearInterval || root.clearInterval.bind(root),
      doc: opts.document || root.document || null,
      win: opts.window || (typeof root.addEventListener === 'function' ? root : null),
      onOffset: opts.onOffset || (() => {}),
      isActive: opts.isActive || (() => true),
      expected: opts.expected || null,                     // renderer constants to compare with the server
    };

    let anchor = null;        // { serverMs, mono, rtt, config }
    let pushedOffset = null;
    let inflight = null;
    let lastSyncAt = -Infinity;   // monotonic time of last successful sync
    let failures = 0;
    let started = false;
    let resyncTimer = null;
    let driftTimer = null;
    let status = 'idle';
    let configMismatch = false;
    let generation = 0;
    const listeners = [];

    const hidden = () => !!(env.doc && env.doc.hidden);

    function serverNow() { return anchor ? anchor.serverMs + (env.mono() - anchor.mono) : env.now(); }
    function offset() { return anchor ? Math.round(serverNow() - env.now()) : 0; }

    function pushOffset(force) {
      const o = offset();
      if (force || pushedOffset === null || Math.abs(o - pushedOffset) > DRIFT_TOLERANCE_MS) {
        pushedOffset = o;
        try { env.onOffset(o); } catch (e) { /* renderer not ready; next push retries */ }
      }
    }

    async function sample() {
      const t0 = env.mono();
      const p = await env.rpc();
      const t1 = env.mono();
      const rtt = t1 - t0;
      const ms = Number(p && p.server_now_ms);
      if (!Number.isFinite(ms)) throw new Error('Invalid world clock response');
      return { serverMs: ms, mono: t0 + rtt / 2, rtt, config: p };
    }

    function checkConfig(cfg) {
      const e = env.expected;
      if (!e) return false;
      return cfg.real_ms_per_game_day !== e.REAL_MS_PER_GAME_DAY || cfg.epoch_utc_ms !== e.EPOCH_UTC_MS
        || cfg.daylight_start_min !== e.DAYLIGHT_START * 60 || cfg.daylight_end_min !== e.DAYLIGHT_END * 60;
    }

    function schedule(ms) {
      if (resyncTimer) env.clearTimeout(resyncTimer);
      resyncTimer = started ? env.setTimeout(() => { resyncTimer = null; void sync({ force: true, reason: 'timer' }); }, ms) : null;
    }

    function sync({ force = false } = {}) {
      if (!started || !env.isActive()) return Promise.resolve(false);
      if (inflight) return inflight;
      if (!force && env.mono() - lastSyncAt < MIN_GAP_MS) return Promise.resolve(true);
      if (hidden()) { status = 'paused'; return Promise.resolve(false); }
      const current = generation;
      inflight = (async () => {
        status = 'syncing';
        try {
          const n = anchor ? 1 : FIRST_SAMPLES;
          let best = null;
          for (let i = 0; i < n; i++) {
            if (!started || current !== generation || !env.isActive()) return false;
            const s = await sample();
            if (s.rtt <= MAX_RTT_MS && (!best || s.rtt < best.rtt)) best = s;
          }
          if (!started || current !== generation) return false;
          if (!best) throw new Error('World clock round trip too slow');
          anchor = best;
          configMismatch = checkConfig(best.config);
          lastSyncAt = env.mono();
          failures = 0;
          status = 'synced';
          pushOffset(true);
          schedule(RESYNC_MS);
          return true;
        } catch (e) {
          if (current !== generation) return false;
          failures += 1;
          status = anchor ? 'stale' : 'unsynced';
          // Back off; after the last step fall back to the normal interval (visible/online/sign-in still resync).
          schedule(failures <= BACKOFF_MS.length ? BACKOFF_MS[failures - 1] : RESYNC_MS);
          return false;
        } finally {
          if (current === generation) inflight = null;
        }
      })();
      return inflight;
    }

    function on(target, type, fn) {
      if (!target) return;
      target.addEventListener(type, fn);
      listeners.push(() => target.removeEventListener(type, fn));
    }

    function start() {
      if (started) return api;
      started = true; generation++;
      on(env.doc, 'visibilitychange', () => { if (!hidden()) void sync({ reason: 'visible' }); });
      on(env.win, 'pageshow', () => void sync({ reason: 'pageshow' }));
      on(env.win, 'online', () => void sync({ force: true, reason: 'online' }));
      driftTimer = env.setInterval(() => { if (anchor && !hidden()) pushOffset(false); }, DRIFT_CHECK_MS);
      void sync({ force: true, reason: 'start' });
      return api;
    }

    function stop() {
      started = false; generation++; inflight = null;
      if (resyncTimer) { env.clearTimeout(resyncTimer); resyncTimer = null; }
      if (driftTimer) { env.clearInterval(driftTimer); driftTimer = null; }
      while (listeners.length) listeners.pop()();
      status = 'idle';
    }

    const api = {
      start, stop, sync: (o) => sync(Object.assign({ force: true }, o)),
      serverNow, offset,
      status: () => status,
      isSynced: () => !!anchor,
      configMismatch: () => configMismatch,
      config: () => (anchor ? anchor.config : null),
      _timers: () => ({ resync: !!resyncTimer, drift: !!driftTimer, listeners: listeners.length }),
    };
    return api;
  }

  if (typeof module === 'object' && module.exports) module.exports = { createWorldClock, RESYNC_MS, MIN_GAP_MS, DRIFT_CHECK_MS };
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // Browser wiring: one shared instance; starts after scripts load and restarts on sign-in.
  function boot() {
    const client = window.TYRANNY_SUPABASE;
    if (!client || typeof client.rpc !== 'function') return;
    let signedIn = false;
    const clock = createWorldClock({
      isActive: () => signedIn && !!window.TyrannyIMap?.isOpen(),
      rpc: async () => {
        const { data, error } = await client.rpc('imap_get_world_clock');
        if (error) throw error;
        return data;
      },
      expected: window.TyrannyIMap && window.TyrannyIMap.clock, // loaded before this file (script order)
      onOffset: (ms) => { if (window.TyrannyIMap && window.TyrannyIMap.setServerTimeOffset) window.TyrannyIMap.setServerTimeOffset(ms); },
    });
    window.TyrannyWorldClock = clock;
    if (window.TyrannyIMap?.isOpen()) clock.start();
    Promise.resolve(client.auth.getSession()).then(result => { signedIn = !!result?.data?.session?.user; if (signedIn && window.TyrannyIMap?.isOpen()) { clock.start(); void clock.sync(); } }).catch(() => {});
    try {
      client.auth.onAuthStateChange((event, session) => {
        signedIn = !!session?.user;
        if (!signedIn) { clock.stop(); return; }
        if (!window.TyrannyIMap?.isOpen()) return;
        clock.start();
        // Time stays valid after sign-out (the last anchor is kept); sign-in syncs if needed.
        if (event === 'SIGNED_IN' || (event === 'TOKEN_REFRESHED' && !clock.isSynced())) void clock.sync();
      });
    } catch (e) { /* auth listener unavailable; visibility/online resyncs still apply */ }
  }
  // Loaded with `defer` after imap/imap.js (index.html), so TyrannyIMap exists when this runs.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
