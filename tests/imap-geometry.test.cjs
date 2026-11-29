const test = require('node:test');
const assert = require('node:assert/strict');
const { GEO } = require('../imap/imap.js');

test('walking path has exactly 40 numbered squares', () => {
  assert.equal(GEO.squares.length, 40);
  assert.deepEqual(GEO.squares.map((s) => s.n), Array.from({ length: 40 }, (_, i) => i + 1));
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

test('all required city locations exist, with Stock Exchange locked', () => {
  const names = Object.values(GEO.LOCATIONS).map((l) => l.name).sort();
  assert.deepEqual(names, [
    'Apartment Building', 'Community Billboard', 'Community Park', 'Fakebook', 'Local News', 'Lucky 7',
    'MoneyTree', 'Nightclub', 'Presidential Billboard', 'Presidential Tower', 'Stock Exchange', 'Store',
  ]);
  assert.equal(GEO.LOCATIONS.stocks.locked, true);
  assert.equal(GEO.LOCATIONS.stocks.appId, null);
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
