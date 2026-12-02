const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createIMapLoader, IMAP_SCRIPTS, OPTIONAL_SCRIPTS } = require('../imap/imap-loader.js');
// The optional 3D renderer is requested first so it executes before imap.js (async=false order).
const ALL_SCRIPTS = [...OPTIONAL_SCRIPTS, ...IMAP_SCRIPTS];

function harness({ failOnce } = {}) {
  const appended = [];
  const scripts = [];
  const errors = [];
  const root = {};
  let openCount = 0;
  let failed = false;
  const document = {
    createElement: () => { const script = { remove() {} }; scripts.push(script); return script; },
    head: {
      appendChild(script) {
        appended.push(script.src);
        queueMicrotask(() => {
          if (script.src === `./${failOnce}` && !failed) {
            failed = true;
            script.onerror();
            return;
          }
          if (script.src === './imap/imap.js') root.TyrannyIMap = { open: () => { openCount += 1; } };
          script.onload();
        });
      },
    },
  };
  const loader = createIMapLoader({
    window: root,
    document,
    openIMap: () => { openCount += 1; },
    onError: (error) => errors.push(error.message),
  });
  return { loader, appended, scripts, errors, openCount: () => openCount };
}

test('phone startup does not fetch iMap scripts; first open loads in dependency order', async () => {
  const h = harness();
  assert.deepEqual(h.appended, []);
  assert.equal(await h.loader.open(), true);
  assert.deepEqual(h.appended, ALL_SCRIPTS.map((src) => `./${src}`));
  assert.ok(h.scripts.every((script) => script.async === false));
  assert.equal(h.openCount(), 1);
});

test('concurrent opens share one load and one open call', async () => {
  const h = harness();
  assert.deepEqual(await Promise.all([h.loader.open(), h.loader.open()]), [true, true]);
  assert.deepEqual(h.appended, ALL_SCRIPTS.map((src) => `./${src}`));
  assert.equal(h.openCount(), 1);
});

test('a failed script can be retried without reloading successful dependencies', async () => {
  const failedScript = 'imap/imap-walk.js';
  const h = harness({ failOnce: failedScript });
  assert.equal(await h.loader.open(), false);
  assert.equal(h.openCount(), 0);
  assert.deepEqual(h.errors, [`Unable to load ${failedScript}`]);

  assert.equal(await h.loader.open(), true);
  assert.deepEqual(h.appended, [...ALL_SCRIPTS, failedScript].map((src) => `./${src}`));
  assert.equal(h.openCount(), 1);
});

test('reopening iMap reuses loaded scripts', async () => {
  const h = harness();
  assert.equal(await h.loader.open(), true);
  assert.equal(await h.loader.open(), true);
  assert.deepEqual(h.appended, ALL_SCRIPTS.map((src) => `./${src}`));
  assert.equal(h.openCount(), 2);
});

test('the page includes only the loader, not the iMap feature modules', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /<script defer src="\.\/imap\/imap-loader\.js"><\/script>/);
  for (const src of ALL_SCRIPTS) {
    assert.doesNotMatch(html, new RegExp(`<script defer src="\\.\\/${src.replaceAll('/', '\\/')}"`));
  }
});
test('the 3D renderer is optional: if it fails to load, iMap still opens (2D compatibility fallback)', async () => {
  const h = harness({ failOnce: OPTIONAL_SCRIPTS[0] });
  assert.equal(await h.loader.open(), true);
  assert.equal(h.openCount(), 1);
  assert.deepEqual(h.errors, []);
  assert.deepEqual(OPTIONAL_SCRIPTS, ['imap/imap-city-renderer.js']);
});

test('load reports measured progress from 0 to 1 and stops reporting after it settles', async () => {
  const h = harness();
  const seen = [];
  await h.loader.load((f) => seen.push(f));
  assert.equal(seen[0], 0);
  assert.equal(seen.at(-1), 1);
  assert.ok(seen.every((f, i) => i === 0 || f >= seen[i - 1]), 'progress never goes backwards');
  const count = seen.length;
  await h.loader.load();
  assert.equal(seen.length, count);
});

function preloadHarness({ navigator = {}, supported = true, storage = null } = {}) {
  const appended = [];
  const root = { navigator, setTimeout: (fn) => { queueMicrotask(fn); return 0; },
    localStorage: { getItem: () => storage }, document: { hidden: false } };
  const prewarmCalls = [];
  const document = {
    createElement: (tag) => ({ tag, setAttribute(k, v) { this[k] = v; }, remove() {} }),
    querySelector: () => null,
    head: {
      appendChild(node) {
        appended.push(node);
        if (node.tag !== 'script') return;
        queueMicrotask(() => {
          if (node.src === './imap/imap-city-renderer.js') {
            root.TyrannyCityRenderer = { isSupported: () => ({ ok: supported }),
              prewarm: async (wait) => { prewarmCalls.push(wait); return true; } };
          }
          node.onload();
        });
      },
    },
  };
  const loader = createIMapLoader({ window: root, document, openIMap() {} });
  return { loader, appended, prewarmCalls };
}

test('idle preload executes only the renderer, prefetches the rest, and prewarms textures once', async () => {
  const h = preloadHarness();
  const [a, b] = [h.loader.preload(), h.loader.preload()];
  assert.equal(a, b, 'one shared preload');
  assert.equal(await a, true);
  const executed = h.appended.filter((n) => n.tag === 'script').map((n) => n.src);
  assert.deepEqual(executed, ['./imap/imap-city-renderer.js']);
  const prefetched = h.appended.filter((n) => n.tag === 'link');
  assert.deepEqual(prefetched.map((n) => n['data-imap-prefetch']), IMAP_SCRIPTS);
  assert.ok(prefetched.every((n) => n.rel === 'prefetch' && n.as === 'script'));
  assert.equal(h.prewarmCalls.length, 1);
  assert.equal(h.loader.isLoaded(), false, 'iMap itself is not started by preloading');
});

test('preload is skipped on data saver, 2G, low-memory devices and forced 2D', async () => {
  for (const opts of [{ navigator: { connection: { saveData: true } } }, { navigator: { connection: { effectiveType: 'slow-2g' } } },
    { navigator: { deviceMemory: 2 } }, { storage: '2d' }]) {
    const h = preloadHarness(opts);
    assert.equal(await h.loader.preload(), false);
    assert.equal(h.appended.length, 0);
  }
});

test('preload does not prewarm when WebGL is unsupported', async () => {
  const h = preloadHarness({ supported: false });
  assert.equal(await h.loader.preload(), false);
  assert.equal(h.prewarmCalls.length, 0);
});
