const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createIMapLoader, IMAP_SCRIPTS } = require('../imap/imap-loader.js');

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
  assert.deepEqual(h.appended, IMAP_SCRIPTS.map((src) => `./${src}`));
  assert.ok(h.scripts.every((script) => script.async === false));
  assert.equal(h.openCount(), 1);
});

test('concurrent opens share one load and one open call', async () => {
  const h = harness();
  assert.deepEqual(await Promise.all([h.loader.open(), h.loader.open()]), [true, true]);
  assert.deepEqual(h.appended, IMAP_SCRIPTS.map((src) => `./${src}`));
  assert.equal(h.openCount(), 1);
});

test('a failed script can be retried without reloading successful dependencies', async () => {
  const failedScript = 'imap/imap-walk.js';
  const h = harness({ failOnce: failedScript });
  assert.equal(await h.loader.open(), false);
  assert.equal(h.openCount(), 0);
  assert.deepEqual(h.errors, [`Unable to load ${failedScript}`]);

  assert.equal(await h.loader.open(), true);
  assert.deepEqual(h.appended, [...IMAP_SCRIPTS, failedScript].map((src) => `./${src}`));
  assert.equal(h.openCount(), 1);
});

test('reopening iMap reuses loaded scripts', async () => {
  const h = harness();
  assert.equal(await h.loader.open(), true);
  assert.equal(await h.loader.open(), true);
  assert.deepEqual(h.appended, IMAP_SCRIPTS.map((src) => `./${src}`));
  assert.equal(h.openCount(), 2);
});

test('the page includes only the loader, not the iMap feature modules', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /<script defer src="\.\/imap\/imap-loader\.js"><\/script>/);
  for (const src of IMAP_SCRIPTS) {
    assert.doesNotMatch(html, new RegExp(`<script defer src="\\.\\/${src.replaceAll('/', '\\/')}"`));
  }
});