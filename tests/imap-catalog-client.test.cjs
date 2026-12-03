// iMap shared catalog — client provider tests (no network).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { GEO } = require('../imap/imap.js');
const C = require('../imap/imap-catalog.js');

const APPS = { social: { name: 'FakeBook' }, voting: { name: 'Voting booth' }, lucky7: { name: 'LUCKY 7' }, localnews: { name: 'Local News' },
  store: { name: 'Store' }, moneytree: { name: 'MoneyTree' }, darkweb: { name: 'Dark Web', locked: true } };
const serverFrom = (local, allow = {}) => ({
  catalog_version: 1,
  apps: Object.values(local.apps).map((a) => ({ ...a, destination_allowed: !!allow[`app:${a.key}`] })),
  buildings: Object.values(local.buildings).map((b) => ({ ...b, destination_allowed: !!allow[`building:${b.key}`], features: b.key === 'townhall' ? { chat: 'planned', occupancy: 'planned' } : {} })),
});

test('provider is derived from the existing renderer definitions (no second source of truth)', () => {
  const cat = C.createCatalog({ locations: () => GEO.LOCATIONS, apps: () => APPS });
  assert.equal(cat.buildings().length, Object.keys(GEO.LOCATIONS).length);
  for (const [key, loc] of Object.entries(GEO.LOCATIONS)) {
    const b = cat.building(key);
    assert.equal(b.name, loc.name); assert.equal(b.app_key, loc.appId || null);
    assert.equal(b.map_col, loc.col); assert.equal(b.map_row, loc.row);
  }
});

test('existing building navigation semantics are preserved (open / coming soon / locked / billboard)', () => {
  // Mirrors imap.js openLocation(): locked → locked sheet; appId → "Open app"; otherwise "Coming soon".
  for (const [key, loc] of Object.entries(GEO.LOCATIONS)) {
    const a = C.availabilityOf({ ...loc, key });
    if (loc.locked) assert.equal(a, 'locked', key);
    else if (key === 'presboard' || key === 'commboard') assert.equal(a, 'display', key);
    else if (loc.appId) assert.equal(a, 'open', key);
    else assert.equal(a, 'coming_soon', key);
  }
  const src = fs.readFileSync(path.join(__dirname, '..', 'imap', 'imap.js'), 'utf8');
  assert.match(src, /function openLocation\(key\)/); assert.match(src, /if \(loc\.locked\)/);
  assert.match(src, /openApp\(appId, typeof appCatalog !== 'undefined' && appCatalog\[appId\]\?\.locked \? 'locked' : 'normal'/);
});

test('navigation boundary: off by default; only allowed, open, known destinations when enabled; never URLs', async () => {
  const local = C.buildLocal(GEO.LOCATIONS, APPS);
  const opened = [];
  const mk = (navigationEnabled, allow) => C.createCatalog({ locations: () => GEO.LOCATIONS, apps: () => APPS, navigationEnabled,
    rpc: async () => serverFrom(local, allow), openApp: (k) => opened.push(['app', k]), openBuilding: (k) => opened.push(['building', k]) });
  const off = mk(false, { 'app:store': true }); await off.load();
  assert.equal(off.canNavigate({ type: 'app', key: 'store' }), false, 'disabled until D16 even if the server allows');
  const on = mk(true, { 'app:store': true, 'app:darkweb': true, 'building:stocks': true, 'building:park': true }); await on.load();
  assert.equal(on.canNavigate({ type: 'app', key: 'store' }), true);
  assert.equal(on.canNavigate({ type: 'app', key: 'moneytree' }), false, 'not allowed by server');
  assert.equal(on.canNavigate({ type: 'app', key: 'darkweb' }), false, 'locked app never');
  assert.equal(on.canNavigate({ type: 'building', key: 'stocks' }), true, 'Stock Exchange is open');
  assert.equal(on.canNavigate({ type: 'building', key: 'park' }), true);
  for (const bad of [{ type: 'url', key: 'https://evil.example' }, { type: 'app', key: 'javascript:alert(1)' }, { type: 'app', key: '../store' }, null, 'store', { type: 'app' }]) {
    assert.equal(on.canNavigate(bad), false, JSON.stringify(bad));
  }
  assert.equal(on.navigateTo({ type: 'app', key: 'store' }), true); assert.deepEqual(opened, [['app', 'store']]);
  assert.equal(on.navigateTo({ type: 'app', key: 'moneytree' }), false); assert.equal(opened.length, 1);
  const noServer = mk(true, {}); assert.equal(noServer.canNavigate({ type: 'app', key: 'store' }), false, 'no server catalog loaded → no navigation');
});

test('future presence / occupancy / chat / admin boundaries are inert and stable', async () => {
  const local = C.buildLocal(GEO.LOCATIONS, APPS);
  const cat = C.createCatalog({ locations: () => GEO.LOCATIONS, apps: () => APPS, rpc: async () => serverFrom(local) });
  assert.equal(cat.chatStatus('townhall'), 'none', 'unknown until the server catalog loads');
  await cat.load();
  assert.equal(cat.chatStatus('townhall'), 'planned'); assert.equal(cat.occupancyStatus('townhall'), 'planned');
  assert.equal(cat.chatStatus('store'), 'none'); assert.equal(cat.chatStatus('nowhere'), 'none');
  assert.deepEqual(cat.buildingForLocation('townhall'), { key: 'townhall', name: 'Presidential Tower' });
  assert.equal(cat.buildingForLocation('<script>'), null);
  assert.deepEqual(await cat.verifyAgainstServer(), { checked: true, issues: [] });
  assert.equal(cat.describe().loaded, true);
  const failing = C.createCatalog({ locations: () => GEO.LOCATIONS, apps: () => APPS, rpc: async () => { throw new Error('offline'); } });
  assert.deepEqual(await failing.verifyAgainstServer(), { checked: false, issues: [] }, 'network failure changes nothing');
  assert.equal(failing.building('store').availability, 'open', 'local data still available');
});

test('billboard integration boundary: destinations validate shape before any server check', () => {
  assert.deepEqual(C.validDestination({ type: 'none' }), { type: 'none', key: null });
  assert.equal(C.validDestination({ type: 'none', key: 'x' }), null);
  assert.deepEqual(C.validDestination({ type: 'building', key: 'townhall' }), { type: 'building', key: 'townhall' });
  assert.equal(C.validDestination({ type: 'external', key: 'x' }), null);
});
