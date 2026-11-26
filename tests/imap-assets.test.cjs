const test = require('node:test');
const assert = require('node:assert/strict');
const { GEO, ASSETS } = require('../imap/imap.js');

// Load the real manifest file the browser uses.
global.window = {};
require('../imap/imap-assets.js');
const manifest = global.window.TyrannyIMapAssets;

test('shipped manifest is valid and lists every landmark, texture and prop', () => {
  assert.deepEqual(ASSETS.validate(manifest), []);
  assert.deepEqual(Object.keys(manifest.landmarks).sort(), Object.keys(GEO.LOCATIONS).sort());
  assert.deepEqual(Object.keys(manifest.textures).sort(), Object.keys(ASSETS.TEXTURES).sort());
  assert.deepEqual(Object.keys(manifest.props).sort(), Object.keys(ASSETS.PROPS).sort());
  assert.deepEqual(Object.keys(manifest.ordinary).sort(), [...ASSETS.ARCH_KEYS].sort());
});

test('shipped manifest has no artwork yet, so everything uses vector fallback', () => {
  Object.values(manifest.landmarks).forEach((e) => assert.equal(e.src, null));
  Object.values(manifest.ordinary).forEach((list) => assert.equal(list.length, 0));
});

test('landmark placement defaults to its city block, hotspot and label unchanged from Phase 1', () => {
  const r = ASSETS.resolveLandmark('store', null);
  const loc = GEO.LOCATIONS.store;
  assert.deepEqual([r.x, r.y, r.width, r.height], [loc.x, loc.y, loc.w, loc.h]);
  assert.equal(r.z, loc.y + loc.h);
  assert.deepEqual(r.hotspot, { x: loc.x - 4, y: loc.y - 4, width: loc.w + 8, height: loc.h + 8 });
  assert.deepEqual(r.label, { x: loc.x + loc.w / 2, y: loc.y + loc.h * 0.5 });
  assert.equal(r.screen, null);
});

test('landmark overrides: position, size, order, hotspot, label', () => {
  const r = ASSETS.resolveLandmark('townhall', { x: 610, y: 590, width: 180, height: 210, z: 5, hotspot: { x: 615, width: 170 }, label: { y: 700 } });
  assert.deepEqual([r.x, r.y, r.width, r.height, r.z], [610, 590, 180, 210, 5]);
  assert.equal(r.hotspot.x, 615); assert.equal(r.hotspot.width, 170);
  assert.equal(r.hotspot.y, GEO.LOCATIONS.townhall.y - 4); // unspecified fields keep defaults
  assert.equal(r.label.y, 700); assert.equal(r.label.x, GEO.LOCATIONS.townhall.x + 80);
});

test('bad override values are ignored', () => {
  const r = ASSETS.resolveLandmark('fakebook', { x: 'oops', width: NaN });
  assert.equal(r.x, GEO.LOCATIONS.fakebook.x);
  assert.equal(r.width, GEO.LOCATIONS.fakebook.w);
});

test('billboards have an independent screen rectangle', () => {
  const d = ASSETS.resolveLandmark('presboard', {});
  assert.deepEqual(d.screen, { x: 628, y: 863, width: 144, height: 98 });
  const o = ASSETS.resolveLandmark('commboard', { screen: { x: 630, y: 1360, width: 140, height: 90 } });
  assert.deepEqual(o.screen, { x: 630, y: 1360, width: 140, height: 90 });
});

test('unknown landmark key throws', () => {
  assert.throws(() => ASSETS.resolveLandmark('policestation', {}));
});

test('sprite picking: closest shape wins, variants rotate, invalid entries skipped', () => {
  const list = [
    { src: 'n.webp', width: 160, height: 544 },
    { src: 'w.webp', width: 400, height: 544 },
    { src: 'x.webp', width: 532, height: 544 },
    { src: 'w2.webp', width: 400, height: 544 },
    { src: '', width: 400, height: 544 },
    { src: 'bad.webp' },
  ];
  assert.equal(ASSETS.pickSprite(list, 40, 136).src, 'n.webp');
  assert.equal(ASSETS.pickSprite(list, 133, 136).src, 'x.webp');
  assert.equal(ASSETS.pickSprite(list, 100, 136, 0).src, 'w.webp');
  assert.equal(ASSETS.pickSprite(list, 100, 136, 1).src, 'w2.webp');
  assert.equal(ASSETS.pickSprite([], 100, 136), null);
  assert.equal(ASSETS.pickSprite(undefined, 100, 136), null);
});

test('validation catches typos and missing sprite sizes', () => {
  const problems = ASSETS.validate({
    landmarks: { policestation: { src: 'x.webp' }, store: { src: 42 } },
    ordinary: { castle: [], office: [{ src: 'o.webp' }] },
    textures: { gravel: { src: 'g.webp' } },
    props: { tree: { src: 't.webp' } },
  });
  assert.equal(problems.length, 6, problems.join('\n'));
});

test('file paths resolve against basePath; absolute and relative URLs are kept', () => {
  const m = { basePath: './imap/assets/' };
  assert.equal(ASSETS.url(m, 'landmarks/store.webp'), './imap/assets/landmarks/store.webp');
  assert.equal(ASSETS.url(m, 'https://cdn.example.com/a.webp'), 'https://cdn.example.com/a.webp');
  assert.equal(ASSETS.url(m, './other/a.webp'), './other/a.webp');
  assert.equal(ASSETS.url(m, null), null);
});
