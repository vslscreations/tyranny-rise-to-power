const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { GEO } = require('../imap/imap.js');

test('walking route retains exactly 40 indexed movement stops', () => {
  assert.equal(GEO.squares.length, 40);
  assert.deepEqual(GEO.squares.map((s) => s.n), Array.from({ length: 40 }, (_, i) => i + 1));
});

test('walking route is rendered as sidewalk zones without visible step numbers', () => {
  const source = fs.readFileSync(require.resolve('../imap/imap.js'), 'utf8');
  const draw = source.slice(source.indexOf('function drawPath(g)'), source.indexOf('function drawPathLamps'));
  assert.match(draw, /class: 'walk-zone'/);
  assert.match(draw, /imWalkConcrete/);
  assert.doesNotMatch(draw, /String\(s\.n\)|class: 'sq-face'/);
});

test('every square has a unique position', () => {
  const keys = new Set(GEO.squares.map((s) => `${s.x},${s.y}`));
  assert.equal(keys.size, 40);
});

test('path is one closed loop: consecutive squares are adjacent (40 → 1 included)', () => {
  for (let n = 1; n <= 40; n++) {
    const a = GEO.squares[n - 1];
    const b = GEO.squares[GEO.nextSquare(n) - 1];
    const corner = GEO.corners[n];
    const dist = corner
      ? Math.hypot(corner[0] - a.x, corner[1] - a.y) + Math.hypot(b.x - corner[0], b.y - corner[1])
      : Math.hypot(b.x - a.x, b.y - a.y);
    assert.ok(dist > 60 && dist < 200, `step ${n}→${GEO.nextSquare(n)} distance ${dist}`);
  }
  assert.equal(GEO.nextSquare(40), 1);
});

test('squares do not overlap each other', () => {
  for (const a of GEO.squares) for (const b of GEO.squares) {
    if (a === b) continue;
    const overlap = Math.abs(a.x - b.x) < GEO.SQ && Math.abs(a.y - b.y) < GEO.SQ;
    assert.ok(!overlap, `squares ${a.n} and ${b.n} overlap`);
  }
});

test('all required city locations exist, with Stock Exchange open', () => {
  const names = Object.values(GEO.LOCATIONS).map((l) => l.name).sort();
  assert.deepEqual(names, [
    'Apartment Building', 'Club Tyranny', 'Community Billboard', 'Community Park', 'Fakebook', 'Local News', 'Lucky 7',
    'MoneyTree', 'Presidential Billboard', 'Presidential Tower', 'Stock Exchange', 'Store',
  ]);
  assert.equal(GEO.LOCATIONS.stocks.locked, undefined);
  assert.equal(GEO.LOCATIONS.stocks.appId, 'stockmarket');
  assert.match(GEO.LOCATIONS.stocks.iconSvg, /^<svg class="ic-stock"/); assert.equal(/\p{Extended_Pictographic}|↗/u.test(GEO.LOCATIONS.stocks.icon + GEO.LOCATIONS.stocks.iconSvg), false, 'vector icon, no emoji');
});

test('functional buildings point at existing phone apps', () => {
  const expected = { fakebook: 'social', townhall: 'voting', lucky7: 'lucky7', store: 'store', localnews: 'localnews', moneytree: 'moneytree' };
  for (const [key, appId] of Object.entries(expected)) assert.equal(GEO.LOCATIONS[key].appId, appId);
});

test('city blocks sit inside the walking loop without touching the path band', () => {
  const inner = { l: GEO.L + GEO.BAND / 2, r: GEO.R - GEO.BAND / 2, t: GEO.T + GEO.BAND / 2, b: GEO.B - GEO.BAND / 2 };
  for (const loc of Object.values(GEO.LOCATIONS)) {
    assert.ok(loc.x > inner.l && loc.x + loc.w < inner.r && loc.y > inner.t && loc.y + loc.h < inner.b, loc.name);
  }
});

test('decorative outer parcels stay within the existing world canvas', () => {
  assert.equal(GEO.W, 1400); assert.equal(GEO.H, 2100);
  assert.equal(GEO.OUTER_BLOCKS.length, 42);
  for (const lot of GEO.OUTER_BLOCKS) {
    assert.ok(lot.x >= 0 && lot.y >= 0 && lot.x + lot.w <= GEO.W && lot.y + lot.h <= GEO.H);
  }
  assert.ok(GEO.OUTER_BLOCKS.filter(l => l.y === 1965).every(l => l.h === 135));
});

test('all ten physical landmarks share mixed-use frontages with decorative neighbours', () => {
  const keys = new Set();
  const styles = new Set(GEO.support.map(site => site.arch));
  for (const street of GEO.streets) {
    assert.ok(street.tenants.some(([key]) => styles.has(key)));
    for (const [key] of street.tenants) {
      if (styles.has(key)) continue;
      assert.ok(!keys.has(key));
      keys.add(key);
      const loc = GEO.LOCATIONS[key];
      const x = loc.x + loc.w / 2;
      assert.ok(Math.abs(GEO.streetY(street.level, x) - loc.y - loc.h) <= 9);
    }
  }
  assert.deepEqual([...keys].sort(), Object.keys(GEO.landmarkCrops).sort());
  assert.equal(new Set(GEO.support.map(site => site.id)).size, GEO.support.length);
  assert.ok(GEO.support.every(site => site.x > GEO.L && site.x + site.w < GEO.R && site.w > 0 && site.h > 0));
  assert.ok(GEO.streets.filter(s => s.side === 'west').every(w =>
    GEO.streets.filter(s => s.side === 'east').every(e => Math.abs(w.level - e.level) > 30)));
});
