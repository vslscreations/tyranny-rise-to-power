const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { withBuildVersion } = require('../asset-version.js');
const { GEO, ASSETS, AMBIENT_NPCS } = require('../imap/imap.js');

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
  assert.deepEqual(Object.keys(manifest.decorations).sort(), ['homelessEncampment']);
  assert.deepEqual(Object.keys(manifest.ambientNpcs).sort(), ASSETS.AMBIENT_NPC_KEYS.slice().sort());
  assert.deepEqual(ASSETS.validate(manifest), []);
});

test('supplied Presidential Tower and encampment artwork is registered at approved bounds', () => {
  const tower = manifest.landmarks.townhall;
  assert.equal(tower.src, 'landmarks/presidential-tower.webp');
  assert.equal(tower.nightSrc, 'landmarks/presidential-tower-night.webp');
  assert.ok(fs.existsSync(path.resolve(__dirname, '../imap/assets', tower.src)));
  assert.equal(GEO.LOCATIONS.townhall.appId, 'voting');
  const resolvedTower = ASSETS.resolveLandmark('townhall', tower);
  const towerSite = GEO.LOCATIONS.townhall;
  assert.deepEqual([resolvedTower.x, resolvedTower.y, resolvedTower.width, resolvedTower.height],
    [towerSite.x, towerSite.y, towerSite.w, towerSite.h]);
  assert.equal(resolvedTower.hotspot.x, towerSite.x - 4);
  assert.equal(resolvedTower.hotspot.height, towerSite.h + 8);
  assert.equal(resolvedTower.label.x, towerSite.x + towerSite.w / 2);

  const camp = manifest.decorations.homelessEncampment;
  assert.equal(camp.src, 'decorations/homeless-encampment.webp');
  assert.deepEqual([camp.x, camp.y, camp.width, camp.height, camp.layer], [632, 222, 136, 133, 'props']);
  assert.ok(fs.existsSync(path.resolve(__dirname, '../imap/assets', camp.src)));
  for (const actor of AMBIENT_NPCS.ACTORS) {
    const poses = actor.route ? [actor.route.from, actor.route.to] : [actor.anchor];
    for (const pose of poses) {
      assert.ok(pose.x - AMBIENT_NPCS.FRAME.worldWidth / 2 >= camp.x, `${actor.id} left frame bound`);
      assert.ok(pose.x + AMBIENT_NPCS.FRAME.worldWidth / 2 <= camp.x + camp.width, `${actor.id} right frame bound`);
      assert.ok(pose.y - AMBIENT_NPCS.FRAME.worldHeight >= camp.y, `${actor.id} top frame bound`);
      assert.ok(pose.y <= camp.y + camp.height, `${actor.id} bottom frame bound`);
    }
  }
});

test('Batch 2A landmark art is registered without changing geometry or app mappings', () => {
  const expected = {
    lucky7: { src: 'landmarks/lucky7.webp', appId: 'lucky7' },
    fakebook: { src: 'landmarks/fakebook.webp', appId: 'social' },
    moneytree: { src: 'landmarks/moneytree.webp', appId: 'moneytree' },
    apartments: { src: 'landmarks/apartments.webp', appId: null },
    nightclub: { src: 'landmarks/nightclub.webp', appId: null },
    store: { src: 'landmarks/store.webp', appId: 'store' },
  };
  for (const [key, approved] of Object.entries(expected)) {
    const entry = manifest.landmarks[key];
    assert.equal(entry.src, approved.src, `${key} source`);
    assert.equal(entry.nightSrc, entry.src.replace('.webp', '-night.webp'), `${key} uses its pixel-aligned light overlay`);
    assert.deepEqual(Object.keys(entry).sort(), ['nightSrc', 'src'], `${key} keeps default rendering layer and overrides`);
    assert.ok(fs.existsSync(path.resolve(__dirname, '../imap/assets', entry.src)), `${key} file exists`);

    const location = GEO.LOCATIONS[key];
    const resolved = ASSETS.resolveLandmark(key, entry);
    const defaults = ASSETS.resolveLandmark(key, null);
    assert.equal(location.appId, approved.appId, `${key} app mapping`);
    assert.deepEqual([resolved.x, resolved.y, resolved.width, resolved.height], [location.x, location.y, location.w, location.h]);
    assert.equal(resolved.z, defaults.z);
    assert.deepEqual(resolved.hotspot, defaults.hotspot);
    assert.deepEqual(resolved.label, defaults.label);
  }
});

test('approved Batch 2B landmarks are registered without changing geometry or functionality', () => {
  const expected = {
    localnews: { file: 'landmarks/local-news.webp', appId: 'localnews' },
    park: { file: 'landmarks/community-park.webp', appId: null },
    stocks: { file: 'landmarks/stock-exchange.webp', appId: 'stockmarket' },
  };
  for (const [key, approved] of Object.entries(expected)) {
    const file = approved.file;
    const entry = manifest.landmarks[key];
    assert.equal(entry.src, file, `${key} source`);
    assert.equal(entry.nightSrc, entry.src.replace('.webp', '-night.webp'), `${key} uses its pixel-aligned light overlay`);
    assert.deepEqual(Object.keys(entry).sort(), ['nightSrc', 'src'], `${key} keeps default rendering bounds`);
    assert.ok(fs.existsSync(path.resolve(__dirname, '../imap/assets', file)), `${key} file exists`);

    const location = GEO.LOCATIONS[key];
    const resolved = ASSETS.resolveLandmark(key, entry);
    const defaults = ASSETS.resolveLandmark(key, null);
    assert.equal(location.appId, approved.appId);
    assert.deepEqual([resolved.x, resolved.y, resolved.width, resolved.height], [location.x, location.y, location.w, location.h]);
    assert.equal(resolved.z, defaults.z);
    assert.deepEqual(resolved.hotspot, defaults.hotspot);
    assert.deepEqual(resolved.label, defaults.label);
  }
});

test('approved props and textures are registered while billboard concepts remain deferred', () => {
  for (const [key, file] of Object.entries({
    treeA: 'props/tree-round.webp', treeB: 'props/tree-oak.webp', treeC: 'props/tree-small.webp',
    carH: 'props/car-horizontal.webp', carV: 'props/car-vertical.webp', lamp: 'props/streetlight.webp',
    bench: 'props/bench.webp', hvac: 'props/rooftop-hvac.webp', tank: 'props/rooftop-water-tank.webp', dish: 'props/satellite-dish.webp',
  })) {
    assert.equal(manifest.props[key].src, file);
    assert.ok(fs.existsSync(path.resolve(__dirname, '../imap/assets', file)));
  }
  for (const key of ['asphalt', 'sidewalk', 'pavers', 'plaza', 'lawn']) {
    const file = `textures/${key}.webp`;
    assert.equal(manifest.textures[key].src, file);
    assert.ok(fs.existsSync(path.resolve(__dirname, '../imap/assets', file)));
  }
  assert.equal(manifest.landmarks.presboard.src, null);
  assert.equal(manifest.landmarks.commboard.src, null);
  Object.values(manifest.ordinary).forEach((list) => assert.equal(list.length, 4));
});

test('unavailable optional artwork keeps vector fallbacks active', () => {
  for (const key of ['presboard', 'commboard']) {
    assert.equal(manifest.landmarks[key].src, null, `${key} remains on its vector fallback`);
  }
  assert.equal(manifest.decorations.homelessEncampment.src, 'decorations/homeless-encampment.webp');
  assert.equal(ASSETS.url(manifest, null), null);
  assert.equal(ASSETS.pickSprite([], 40, 136), null);
  Object.values(manifest.ordinary).forEach((list) => assert.equal(list.length, 4));
  Object.entries(manifest.ambientNpcs).forEach(([key, entry]) => assert.equal(entry.src, AMBIENT_NPCS.SHEETS[key].src));
});

test('landmark placement defaults to its city block, associated hotspot and label', () => {
  const r = ASSETS.resolveLandmark('store', null);
  const loc = GEO.LOCATIONS.store;
  assert.deepEqual([r.x, r.y, r.width, r.height], [loc.x, loc.y, loc.w, loc.h]);
  assert.equal(r.z, loc.y + loc.h);
  assert.deepEqual(r.hotspot, { x: loc.x - 4, y: loc.y - 4, width: loc.w + 8, height: loc.h + 8 });
  assert.deepEqual(r.label, { x: loc.x + loc.w / 2, y: loc.y + loc.h * 0.5 });
  assert.equal(r.screen, null);
});

test('encampment uses a reserved outer lot near square 1 without covering map geometry', () => {
  const site = GEO.DECORATION_PARCELS.homelessEncampment;
  const square = GEO.squares[0];
  assert.deepEqual(site.lot, { x: 625, y: 215, w: 150, h: 150 });
  assert.deepEqual(site.art, { x: 632, y: 222, width: 136, height: 133 });
  assert.ok(GEO.OUTER_BLOCKS.some((b) => b.x === site.lot.x && b.y === site.lot.y));
  assert.ok(site.art.x >= site.lot.x && site.art.y >= site.lot.y);
  assert.ok(site.art.x + site.art.width <= site.lot.x + site.lot.w);
  assert.ok(site.art.y + site.art.height <= site.lot.y + site.lot.h);
  assert.ok(site.art.y + site.art.height < 374, 'art ends before the nearest outer-road traffic lane');
  assert.ok(site.art.y + site.art.height < square.y - GEO.SQ / 2, 'art does not cover square 1');
  assert.ok(!Object.values(GEO.LOCATIONS).some((loc) =>
    site.lot.x < loc.x + loc.w && site.lot.x + site.lot.w > loc.x
    && site.lot.y < loc.y + loc.h && site.lot.y + site.lot.h > loc.y));
});

test('landmark overrides: position, size, order, hotspot, label', () => {
  const r = ASSETS.resolveLandmark('townhall', { x: 610, y: 590, width: 180, height: 210, z: 5, hotspot: { x: 615, width: 170 }, label: { y: 700 } });
  assert.deepEqual([r.x, r.y, r.width, r.height, r.z], [610, 590, 180, 210, 5]);
  assert.equal(r.hotspot.x, 615); assert.equal(r.hotspot.width, 170);
  assert.equal(r.hotspot.y, GEO.LOCATIONS.townhall.y - 4); // unspecified fields keep defaults
  assert.equal(r.label.y, 700); assert.equal(r.label.x, GEO.LOCATIONS.townhall.x + GEO.LOCATIONS.townhall.w / 2);
});

test('bad override values are ignored', () => {
  const r = ASSETS.resolveLandmark('fakebook', { x: 'oops', width: NaN });
  assert.equal(r.x, GEO.LOCATIONS.fakebook.x);
  assert.equal(r.width, GEO.LOCATIONS.fakebook.w);
});

test('billboards have an independent screen rectangle', () => {
  const d = ASSETS.resolveLandmark('presboard', {});
  const site = GEO.LOCATIONS.presboard;
  assert.deepEqual(d.screen, { x: site.x + 8, y: site.y + 14, width: site.w - 16, height: 98 });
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

test('landmark paths use build-version cache busting without changing external URLs', () => {
  const previous = global.window.TyrannyVersionedAssetUrl;
  global.window.TyrannyVersionedAssetUrl = (value) => withBuildVersion(
    value,
    'batch-2a-build',
    'https://example.test/game/',
    'https://example.test',
  );
  try {
    assert.equal(ASSETS.url(manifest, 'landmarks/lucky7.webp'), 'https://example.test/game/imap/assets/landmarks/lucky7.webp?v=batch-2a-build');
    assert.equal(ASSETS.url(manifest, 'https://cdn.example.com/lucky7.webp'), 'https://cdn.example.com/lucky7.webp');
  } finally {
    if (previous === undefined) delete global.window.TyrannyVersionedAssetUrl;
    else global.window.TyrannyVersionedAssetUrl = previous;
  }
});

 test('ordinary artwork source rectangles trim only approved transparent margins', () => {
  for (const list of Object.values(manifest.ordinary)) for (const sp of list) {
    const c = sp.sourceRect;
    assert.ok(c && c.x >= 0 && c.y >= 0 && c.width > 0 && c.height > 0);
    assert.ok(c.x + c.width <= sp.width && c.y + c.height <= sp.height);
    assert.equal(sp.nightSrc, sp.src.replace('.webp', '-night.webp'));
  }
  assert.ok(ASSETS.validate({ ordinary: { office: [{ src: 'x.webp', width: 100, height: 100, sourceRect: { x: 0, y: 0, width: 101, height: 100 } }] } }).some(p => p.includes('source rectangle')));
});

test('owner-approved mounted screens keep the 144:98 ratio inside their host buildings', () => {
  for (const key of ['presboard','commboard']) {
    const e=manifest.landmarks[key],r=ASSETS.resolveLandmark(key,e),host=GEO.LOCATIONS[e.host];
    assert.equal(e.mount,'building'); assert.equal(e.src,null);
    assert.ok(Math.abs(r.screen.width/r.screen.height-144/98)<1e-12);
    assert.ok(r.screen.x>=host.x && r.screen.y>=host.y && r.screen.x+r.screen.width<=host.x+host.w && r.screen.y+r.screen.height<=host.y+host.h);
  }
  assert.equal(manifest.landmarks.presboard.host,'townhall');
  assert.equal(manifest.landmarks.commboard.host,'store');
});


test('ordinary placement includes every supplied width variant without changing any lot', () => {
  const slots=[];
  for (const arch of ASSETS.ARCH_KEYS) for(let i=0;i<8;i++) slots.push({id:arch+i,kind:'ordinary',arch,w:60+i%3,h:130,seed:i});
  const before=JSON.stringify(slots), assigned=ASSETS.assignSprites(slots,manifest.ordinary);
  assert.equal(JSON.stringify(slots),before);
  assert.deepEqual(assigned,ASSETS.assignSprites(slots,manifest.ordinary));
  for (const arch of ASSETS.ARCH_KEYS) {
    const used=new Set(slots.filter(s=>s.arch===arch).map(s=>assigned[s.id].src));
    assert.deepEqual([...used].sort(),manifest.ordinary[arch].map(s=>s.src).sort());
  }
  assert.deepEqual(Object.keys(ASSETS.assignSprites(slots,{})),[]);
  assert.deepEqual(Object.keys(ASSETS.assignSprites(slots,{ brownstone: {} })),[]);
  const small=ASSETS.assignSprites(slots.slice(0,1),manifest.ordinary);
  assert.equal(Object.keys(small).length,1);
});
