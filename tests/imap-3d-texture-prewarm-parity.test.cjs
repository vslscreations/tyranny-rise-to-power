// Idle-time texture pre-generation (renderer3d prewarmTextures) must not change how the city looks.
// Every procedural texture is drawn on a 2D canvas; this test records each canvas's complete drawing
// transcript (every call, every argument, every property set, every pixel written with putImageData)
// and proves the textures produced by a normal first build and by prewarm-then-build are identical.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function installRecordingCanvas() {
  const hash = (v) => (ArrayBuffer.isView(v) ? 'px:' + createHash('sha1').update(Buffer.from(v.buffer, v.byteOffset, v.byteLength)).digest('hex') : v);
  // References are encoded by content (a drawn canvas by its transcript so far, a gradient by its
  // per-canvas sequence number), never by global creation order.
  const encode = (args) => JSON.stringify(args.map((a) => (a && a.__canvas ? 'canvas:' + createHash('sha1').update(`${a.width}x${a.height}\n${a.__log.join('\n')}`).digest('hex') : a && a.data ? hash(a.data) : a && typeof a === 'object' && a.__gradient ? `grad#${a.__gradient}` : hash(a))));
  function makeCanvas() {
    const canvas = { __log: [], width: 0, height: 0 };
    let nextGradient = 0;
    canvas.__canvas = true;
    const store = new Map();
    const ctx = new Proxy({}, {
      get(_, prop) {
        if (prop === 'canvas') return canvas;
        if (prop === 'getImageData' || prop === 'createImageData') {
          return (...args) => {
            const w = prop === 'getImageData' ? args[2] : args[0];
            const h = prop === 'getImageData' ? args[3] : args[1];
            canvas.__log.push(`${prop}${encode(args)}`);
            return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
          };
        }
        if (prop === 'createLinearGradient' || prop === 'createRadialGradient' || prop === 'createPattern') {
          return (...args) => {
            const g = { __gradient: ++nextGradient, addColorStop: (...s) => canvas.__log.push(`stop#${g.__gradient}${encode(s)}`) };
            canvas.__log.push(`${prop}#${g.__gradient}${encode(args)}`);
            return g;
          };
        }
        if (prop === 'measureText') return (t) => ({ width: String(t).length * 7 });
        if (store.has(prop)) return store.get(prop);
        return (...args) => { canvas.__log.push(`${String(prop)}${encode(args)}`); };
      },
      set(_, prop, value) { store.set(prop, value); canvas.__log.push(`set ${String(prop)}=${encode([value])}`); return true; },
    });
    canvas.getContext = () => ctx;
    return canvas;
  }
  globalThis.document = { createElement: (tag) => { if (tag !== 'canvas') throw new Error('unexpected element ' + tag); return makeCanvas(); } };
}

function transcript(lib) {
  const out = {};
  const walk = (key, value) => {
    if (!value || typeof value !== 'object') return;
    if (value.isTexture) {
      const img = value.image;
      out[key] = createHash('sha1').update(`${img.width}x${img.height}\n${img.__log.join('\n')}`).digest('hex')
        + `|wrap=${value.wrapS},${value.wrapT}|repeat=${value.repeat?.x},${value.repeat?.y}|cs=${value.colorSpace}|aniso=${value.anisotropy}|mip=${value.generateMipmaps}`;
      return;
    }
    for (const [k, v] of Object.entries(value)) walk(`${key}.${k}`, v);
  };
  walk('lib', lib);
  return out;
}

test('textures generated ahead of time are identical to textures generated during the first build', async () => {
  installRecordingCanvas();
  const mod = await import(pathToFileURL(path.join(__dirname, '../renderer3d/src/textures.js')).href);

  mod.setAnisotropy(8);
  const cold = transcript(mod.textures());
  assert.ok(Object.keys(cold).length >= 20, 'every procedural texture is covered');
  assert.ok(new Set(Object.values(cold)).size >= 20, 'transcripts distinguish different textures (the recorder is not trivially equal)');

  mod.resetTextures();
  // Prewarm in a different interleaving: half the pieces, then the build completes the rest.
  let turns = 0;
  await mod.prewarmTextures(async () => ++turns <= 9);
  assert.equal(mod.texturesReady(), false);
  const half = transcript(mod.textures());

  mod.resetTextures();
  mod.setAnisotropy(4);                       // pre-generated before the renderer knows the GPU limit…
  assert.equal(await mod.prewarmTextures(async () => true), true);
  assert.equal(mod.texturesReady(), true);
  mod.setAnisotropy(8);                       // …and the limit is then applied to what already exists.
  const full = transcript(mod.textures());

  assert.deepEqual(half, cold);
  assert.deepEqual(full, cold);
});

test('an atlas prepared ahead of time is identical to one built during the first build', async () => {
  installRecordingCanvas();
  const tex = await import(pathToFileURL(path.join(__dirname, '../renderer3d/src/textures.js')).href);
  const atl = await import(pathToFileURL(path.join(__dirname, '../renderer3d/src/atlas.js')).href);
  const digest = (a) => ({
    color: createHash('sha1').update(`${a.colorTex.image.width}x${a.colorTex.image.height}\n${a.colorTex.image.__log.join('\n')}`).digest('hex'),
    normal: createHash('sha1').update(Buffer.from(a.normalTex.image.data)).digest('hex'),
    emis: createHash('sha1').update(Buffer.from(a.emisTex.image.data)).digest('hex'),
    rects: JSON.stringify(a.rects), info: JSON.stringify(a.info), size: a.size.join('x'),
  });
  tex.resetTextures(); atl.resetAtlas();
  const direct = digest(atl.takeAtlas());

  tex.resetTextures(); atl.resetAtlas();
  await tex.prewarmTextures(async () => true);
  let turns = 0;
  assert.equal(await atl.prewarmAtlas(async () => ++turns <= 3), false);   // stopped half-way…
  assert.equal(atl.atlasReady(), false);
  const half = digest(atl.takeAtlas());                                       // …the build finishes it

  tex.resetTextures(); atl.resetAtlas();
  assert.equal(await atl.prewarmAtlas(async () => true), true);
  assert.equal(atl.atlasReady(), true);
  const full = digest(atl.takeAtlas());
  assert.equal(atl.atlasReady(), false, 'a prewarmed atlas is used once');

  assert.deepEqual(half, direct);
  assert.deepEqual(full, direct);
});
