(function (root) {
  'use strict';

  const IMAP_SCRIPTS = [
    'imap/imap-catalog.js',
    'imap/imap-assets.js',
    'imap/imap-billboards.js',
    'imap/imap-walk.js',
    'imap/imap-presence.js',
    'imap/imap-buildings.js',
    'imap/imap-return.js',
    'imap/imap-encounter-assets.js',
    'imap/imap-rewards.js',
    'imap/imap-encounter.js',
    'imap/imap.js',
    'imap/imap-world-clock.js',
  ];
  // Optional: the 3D city renderer. Loaded before imap.js (async=false keeps execution order); if it
  // cannot load, iMap still opens with its 2D map (compatibility fallback).
  const OPTIONAL_SCRIPTS = ['imap/imap-city-renderer.js'];

  function createIMapLoader(options = {}) {
    const target = options.window || root;
    const doc = options.document || target.document;
    const openIMap = options.openIMap || (() => target.TyrannyIMap?.open());
    const onError = options.onError || ((error) => target.console?.error('Unable to load iMap.', error));
    const loaded = new Set();
    const pending = new Map();
    let loadPromise = null;
    let openPromise = null;

    function loadScript(src) {
      if (loaded.has(src)) return Promise.resolve();
      if (pending.has(src)) return pending.get(src);
      const promise = new Promise((resolve, reject) => {
        const script = doc.createElement('script');
        const resource = `./${src}`;
        script.src = typeof target.TyrannyVersionedAssetUrl === 'function' ? target.TyrannyVersionedAssetUrl(resource) : resource;
        script.async = false;
        script.onload = () => {
          loaded.add(src);
          pending.delete(src);
          resolve();
        };
        script.onerror = () => {
          script.remove?.();
          pending.delete(src);
          reject(new Error(`Unable to load ${src}`));
        };
        doc.head.appendChild(script);
      });
      pending.set(src, promise);
      return promise;
    }

    const progressListeners = new Set();
    function reportProgress() {
      const all = [...OPTIONAL_SCRIPTS, ...IMAP_SCRIPTS];
      const done = all.filter((src) => loaded.has(src)).length;
      for (const fn of progressListeners) { try { fn(done / all.length); } catch { /* listener errors never block loading */ } }
    }

    function load(onProgress) {
      if (!doc?.head) return Promise.reject(new Error('iMap script loader is unavailable.'));
      if (typeof onProgress === 'function') { progressListeners.add(onProgress); reportProgress(); }
      const settle = (value) => { if (onProgress) progressListeners.delete(onProgress); return value; };
      if (!loadPromise) {
        const track = (promise) => promise.then((value) => { reportProgress(); return value; });
        const optional = OPTIONAL_SCRIPTS.map((src) => track(loadScript(src)).catch((error) => {
          try { target.console?.warn?.('iMap 3D renderer unavailable; the 2D map will be used.', error); } catch { /* ignore */ }
          return null;
        }));
        loadPromise = Promise.all([...optional, ...IMAP_SCRIPTS.map((src) => track(loadScript(src)))]).then(() => {
          if (typeof target.TyrannyIMap?.open !== 'function' && !options.openIMap) {
            throw new Error('iMap did not initialize after its scripts loaded.');
          }
          return true;
        }).catch((error) => {
          loadPromise = null;
          throw error;
        });
      }
      return loadPromise.then(settle, (error) => { settle(); throw error; });
    }

    // Idle-time preparation after sign-in, so the first open does not wait for downloads or texture
    // generation. Never runs on data-saver / 2G connections or low-memory devices, never blocks input
    // (each step waits for idle time), and only executes the renderer bundle (no network or database
    // code); the other iMap scripts are only fetched into the HTTP cache.
    let preloadPromise = null;
    function idle(timeout = 2000) {
      return new Promise((resolve) => {
        if (typeof target.requestIdleCallback === 'function') target.requestIdleCallback(() => resolve(true), { timeout });
        else target.setTimeout(() => resolve(true), 50);
      });
    }
    function preloadAllowed() {
      const nav = target.navigator || {};
      const conn = nav.connection || {};
      if (conn.saveData) return false;
      if (/(^|-)2g$/.test(String(conn.effectiveType || ''))) return false;
      if ((nav.deviceMemory || 8) <= 2) return false;
      try { if (target.localStorage?.getItem('tyranny.imap.renderer') === '2d') return false; } catch { /* storage unavailable */ }
      return true;
    }
    function prefetch(src) {
      if (loaded.has(src) || pending.has(src) || doc.querySelector?.(`link[data-imap-prefetch="${src}"]`)) return;
      const link = doc.createElement('link');
      const resource = `./${src}`;
      link.rel = 'prefetch'; link.as = 'script';
      link.href = typeof target.TyrannyVersionedAssetUrl === 'function' ? target.TyrannyVersionedAssetUrl(resource) : resource;
      link.setAttribute('data-imap-prefetch', src);
      doc.head.appendChild(link);
    }
    function preload() {
      if (preloadPromise) return preloadPromise;
      if (!doc?.head || !preloadAllowed()) return Promise.resolve(false);
      let cancelled = false;
      preloadPromise = (async () => {
        await idle();
        for (const src of OPTIONAL_SCRIPTS) await loadScript(src).catch(() => null);
        reportProgress();
        IMAP_SCRIPTS.forEach(prefetch);
        const R = target.TyrannyCityRenderer;
        if (!R || typeof R.prewarm !== 'function') return false;
        let supported = false;
        try { supported = !!R.isSupported()?.ok; } catch { supported = false; }
        if (!supported) return false;
        return R.prewarm(() => (cancelled || target.document?.hidden ? Promise.resolve(!cancelled).then((go) => go && idle(4000)) : idle()));
      })().catch(() => false);
      preloadPromise.cancel = () => { cancelled = true; };
      return preloadPromise;
    }

    function open(onProgress) {
      if (openPromise) return openPromise;
      openPromise = load(onProgress).then(() => {
        openIMap();
        return true;
      }).catch((error) => {
        try { onError(error); } catch { /* a reporting failure must not block retry */ }
        return false;
      }).finally(() => { openPromise = null; });
      return openPromise;
    }

    return { open, load, preload, isLoaded: () => !!loadPromise && IMAP_SCRIPTS.every((src) => loaded.has(src)) };
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { createIMapLoader, IMAP_SCRIPTS, OPTIONAL_SCRIPTS };
  }
  if (typeof window !== 'undefined' && window.document) {
    window.TyrannyIMapLoader = createIMapLoader({ window, document: window.document });
  }
})(typeof window !== 'undefined' ? window : globalThis);