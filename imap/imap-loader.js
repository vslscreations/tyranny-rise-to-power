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

    function load() {
      if (!doc?.head) return Promise.reject(new Error('iMap script loader is unavailable.'));
      if (!loadPromise) {
        const optional = OPTIONAL_SCRIPTS.map((src) => loadScript(src).catch((error) => {
          try { target.console?.warn?.('iMap 3D renderer unavailable; the 2D map will be used.', error); } catch { /* ignore */ }
          return null;
        }));
        loadPromise = Promise.all([...optional, ...IMAP_SCRIPTS.map(loadScript)]).then(() => {
          if (typeof target.TyrannyIMap?.open !== 'function' && !options.openIMap) {
            throw new Error('iMap did not initialize after its scripts loaded.');
          }
          return true;
        }).catch((error) => {
          loadPromise = null;
          throw error;
        });
      }
      return loadPromise;
    }

    function open() {
      if (openPromise) return openPromise;
      openPromise = load().then(() => {
        openIMap();
        return true;
      }).catch((error) => {
        try { onError(error); } catch { /* a reporting failure must not block retry */ }
        return false;
      }).finally(() => { openPromise = null; });
      return openPromise;
    }

    return { open, load };
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { createIMapLoader, IMAP_SCRIPTS, OPTIONAL_SCRIPTS };
  }
  if (typeof window !== 'undefined' && window.document) {
    window.TyrannyIMapLoader = createIMapLoader({ window, document: window.document });
  }
})(typeof window !== 'undefined' ? window : globalThis);