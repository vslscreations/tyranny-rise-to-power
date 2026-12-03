// Persistent cache of the generated world atlas (IndexedDB). The atlas and the procedural textures it
// is drawn from are deterministic, so a returning device can reuse the previous result instead of
// spending ~1–2 s of canvas work on every first open. The key is a hash of textures.js, atlas.js and
// the three.js version (injected at build time), so any change to the artwork invalidates the cache.
// Holds only static artwork: no account, session or game data. Any failure means "no cache".
/* global __ATLAS_CACHE_KEY__ */
export const CACHE_KEY = typeof __ATLAS_CACHE_KEY__ === 'string' ? __ATLAS_CACHE_KEY__ : 'dev';
const DB = 'tyranny-city-cache', STORE = 'atlas', ID = 'world';

function openDb() {
  return new Promise((resolve, reject) => {
    const idb = globalThis.indexedDB;
    if (!idb) { reject(new Error('no indexedDB')); return; }
    const r = idb.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('blocked'));
  });
}
function req(r) { return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }

/** Resolves to { bitmap, normal, emis, W, H, hw, hh, rects, info, meta } or null (miss / unsupported / error). */
export async function readAtlasCache() {
  let db = null;
  try {
    if (typeof createImageBitmap !== 'function') return null;
    db = await openDb();
    const rec = await req(db.transaction(STORE, 'readonly').objectStore(STORE).get(ID));
    if (!rec || rec.key !== CACHE_KEY || !(rec.color instanceof Blob)) return null;
    if (rec.normal?.length !== rec.hw * rec.hh * 4 || rec.emis?.length !== rec.hw * rec.hh * 4) return null;
    // decoded off the main thread; flipped here because WebGL ignores UNPACK_FLIP_Y for ImageBitmaps
    const bitmap = await createImageBitmap(rec.color, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    if (bitmap.width !== rec.W || bitmap.height !== rec.H) { bitmap.close?.(); return null; }
    return { ...rec, bitmap };
  } catch { return null; } finally { try { db?.close(); } catch { /* closed */ } }
}

/** Stores a freshly generated atlas (best effort, after the city is on screen). */
export async function writeAtlasCache(rec) {
  let db = null;
  try {
    const color = await rec.color;                      // PNG of the colour atlas (lossless, opaque)
    if (!(color instanceof Blob)) return false;
    db = await openDb();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ ...rec, color, key: CACHE_KEY }, ID);
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
    return true;
  } catch { return false; } finally { try { db?.close(); } catch { /* closed */ } }
}
