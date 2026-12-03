'use strict';
// Persistent atlas cache: every storage failure must degrade to "no cache" (normal generation).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'renderer3d', 'src', 'atlas-cache.js')).href);

function fakeIdb({ openError = false, record, putFails = false } = {}) {
  const store = new Map(record ? [['world', record]] : []);
  return {
    open() {
      const r = {};
      setTimeout(() => {
        if (openError) { r.error = new Error('denied'); r.onerror?.(); return; }
        r.result = {
          close() {},
          transaction() {
            const tx = {};
            tx.objectStore = () => ({
              get(id) { const q = {}; setTimeout(() => { q.result = store.get(id); q.onsuccess?.(); }); return q; },
              put(v, id) { setTimeout(() => { if (putFails) { tx.error = new Error('QuotaExceededError'); tx.onabort?.(); } else { store.set(id, v); tx.oncomplete?.(); } }); },
            });
            return tx;
          },
        };
        r.onsuccess?.();
      });
      return r;
    },
    store,
  };
}

test('no IndexedDB / no ImageBitmap: read misses and write reports false', async () => {
  const { readAtlasCache, writeAtlasCache } = await load();
  delete globalThis.indexedDB;
  assert.equal(await readAtlasCache(), null);
  assert.equal(await writeAtlasCache({ color: Promise.resolve(new Blob(['x'])) }), false);
});

test('storage errors, stale keys and a full disk all fall back without throwing', async () => {
  const { readAtlasCache, writeAtlasCache, CACHE_KEY } = await load();
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
  globalThis.indexedDB = fakeIdb({ openError: true });
  assert.equal(await readAtlasCache(), null);
  globalThis.indexedDB = fakeIdb({ record: { key: 'old-artwork', color: new Blob(['x']), W: 1, H: 1, hw: 1, hh: 1, normal: new Uint8Array(4), emis: new Uint8Array(4) } });
  assert.equal(await readAtlasCache(), null, 'a record from other artwork is ignored');
  globalThis.indexedDB = fakeIdb({ putFails: true });
  assert.equal(await writeAtlasCache({ color: Promise.resolve(new Blob(['x'])) }), false, 'quota errors are swallowed');
  const ok = fakeIdb();
  globalThis.indexedDB = ok;
  assert.equal(await writeAtlasCache({ color: Promise.resolve(new Blob(['x'])), W: 1, H: 1, hw: 1, hh: 1, normal: new Uint8Array(4), emis: new Uint8Array(4) }), true);
  assert.equal(ok.store.size, 1, 'one record only: a new version replaces the old one');
  assert.equal(ok.store.get('world').key, CACHE_KEY);
  assert.ok((await readAtlasCache())?.bitmap, 'current-version record is reused');
  delete globalThis.indexedDB; delete globalThis.createImageBitmap;
});
