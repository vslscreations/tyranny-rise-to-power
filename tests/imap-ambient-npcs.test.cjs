const test = require('node:test');
const assert = require('node:assert/strict');
const { GEO, ASSETS, AMBIENT_NPCS } = require('../imap/imap.js');

test('ambient sheets use the approved shared frame grid and layouts', () => {
  assert.deepEqual(AMBIENT_NPCS.FRAME, { width: 128, height: 160, worldWidth: 32, worldHeight: 40 });
  assert.deepEqual(Object.fromEntries(Object.entries(AMBIENT_NPCS.SHEETS).map(([key, sheet]) => [key, [sheet.columns, sheet.rows]])), {
    homelessSeatedIdle: [4, 1],
    homelessCartPush: [8, 4],
    homelessStandingIdle: [4, 1],
    homelessShelterWalk: [8, 4],
  });
  assert.deepEqual(Object.keys(AMBIENT_NPCS.SHEETS).sort(), ASSETS.AMBIENT_NPC_KEYS.slice().sort());
  for (const actor of AMBIENT_NPCS.ACTORS) {
    const pose = AMBIENT_NPCS.routePose(actor, 0);
    assert.ok(pose.x - 16 >= GEO.DECORATION_PARCELS.homelessEncampment.art.x);
    assert.ok(pose.x + 16 <= GEO.DECORATION_PARCELS.homelessEncampment.art.x + GEO.DECORATION_PARCELS.homelessEncampment.art.width);
    assert.ok(pose.y - 40 >= GEO.DECORATION_PARCELS.homelessEncampment.art.y);
    assert.ok(pose.y <= GEO.DECORATION_PARCELS.homelessEncampment.art.y + GEO.DECORATION_PARCELS.homelessEncampment.art.height);
  }
});

test('ambient route poses remain within camp paths and face their direction of travel', () => {
  const cart = AMBIENT_NPCS.ACTORS.find((actor) => actor.id === 'homeless-cart');
  const start = AMBIENT_NPCS.routePose(cart, 0);
  const turn = AMBIENT_NPCS.routePose(cart, 3.4);
  assert.deepEqual([start.x, start.y, start.row, start.moving], [676, 353, 3, true]);
  assert.deepEqual([turn.x, turn.y, turn.row, turn.moving], [700, 353, 3, false]);
  const reverse = AMBIENT_NPCS.routePose(cart, 4.2);
  assert.equal(reverse.row, 1);
  assert.ok(reverse.x < 700 && reverse.x > 676);
});

test('ambient idle playback is occasional, and reduced motion selects a static frame', () => {
  const seated = AMBIENT_NPCS.ACTORS.find((actor) => actor.id === 'homeless-seated');
  assert.deepEqual(AMBIENT_NPCS.frameAt(seated, 0), { column: 0, row: 0 });
  assert.deepEqual(AMBIENT_NPCS.frameAt(seated, 1.5), { column: 3, row: 0 });
  assert.deepEqual(AMBIENT_NPCS.frameAt(seated, 4), { column: 0, row: 0 });
  assert.deepEqual(AMBIENT_NPCS.frameAt(seated, 1.5, true), { column: 0, row: 0 });
  const walker = AMBIENT_NPCS.ACTORS.find((actor) => actor.id === 'homeless-shelter-walk');
  assert.deepEqual(AMBIENT_NPCS.frameAt(walker, 1), { column: 0, row: 3 });
});

test('viewport culling converts the transformed screen bounds to world coordinates', () => {
  const bounds = AMBIENT_NPCS.viewportWorldBounds({ tx: -400, ty: -150, scale: 2, width: 800, height: 600 });
  assert.deepEqual(bounds, { left: 200, top: 75, right: 600, bottom: 375 });
  const seated = AMBIENT_NPCS.ACTORS[0];
  assert.equal(AMBIENT_NPCS.actorIntersectsViewport(seated, AMBIENT_NPCS.routePose(seated, 0), bounds), true);
  const offscreen = AMBIENT_NPCS.viewportWorldBounds({ tx: -1800, ty: -1500, scale: 1, width: 400, height: 600 });
  assert.equal(AMBIENT_NPCS.actorIntersectsViewport(seated, AMBIENT_NPCS.routePose(seated, 0), offscreen), false);
  assert.equal(AMBIENT_NPCS.maxActors(true), 8);
  assert.equal(AMBIENT_NPCS.maxActors(false), 16);
});

test('ambient scheduler requires an open visible map, motion permission, and visible actors', () => {
  const eligible = { open: true, documentVisible: true, reducedMotion: false, visibleCount: 1 };
  assert.equal(AMBIENT_NPCS.shouldSchedule(eligible), true);
  assert.equal(AMBIENT_NPCS.shouldSchedule({ ...eligible, open: false }), false);
  assert.equal(AMBIENT_NPCS.shouldSchedule({ ...eligible, documentVisible: false }), false);
  assert.equal(AMBIENT_NPCS.shouldSchedule({ ...eligible, reducedMotion: true }), false);
  assert.equal(AMBIENT_NPCS.shouldSchedule({ ...eligible, visibleCount: 0 }), false);
});
 test('decorative routes use the foreground ground strip with scale-aware anchored frames', () => {
  const site = GEO.DECORATION_PARCELS.homelessEncampment.art;
  for (const actor of AMBIENT_NPCS.ACTORS) {
    const box = AMBIENT_NPCS.frameBox(actor);
    for (let t = 0; t < 20; t += .125) {
      const pose = AMBIENT_NPCS.routePose(actor, t);
      if (actor.route) assert.equal(pose.y, 353, 'feet stay on foreground pavement');
      assert.ok(pose.x + box.x >= site.x && pose.x + box.x + box.width <= site.x + site.width);
      assert.ok(pose.y + box.y >= site.y && pose.y + box.y + box.height <= site.y + site.height);
      assert.equal(box.y + 156 / 160 * box.height, 0, 'pixel 156 is the ground anchor');
    }
  }
});
