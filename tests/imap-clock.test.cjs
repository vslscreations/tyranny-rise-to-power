const test = require('node:test');
const assert = require('node:assert/strict');
const { CLOCK } = require('../imap/imap.js');

const HOUR = 3600 * 1000;
const at = (realMs) => CLOCK.gameTime(CLOCK.EPOCH_UTC_MS + realMs);

test('one in-game day lasts four real hours', () => {
  assert.equal(CLOCK.REAL_MS_PER_GAME_DAY, 4 * HOUR);
  assert.equal(at(0).hour, 0);
  assert.equal(at(1 * HOUR).hour, 6);   // 1 real hour = 6 game hours
  assert.equal(at(2 * HOUR).hour, 12);
  assert.equal(at(3 * HOUR).hour, 18);
  assert.equal(at(4 * HOUR).hour, 0);   // wraps to the next game day
});

test('one game minute is ten real seconds', () => {
  assert.equal(at(10 * 1000).minute, 1);
  assert.equal(at(10 * 60 * 1000).hour, 1);
});

test('every device computes the same game time from UTC', () => {
  const now = Date.UTC(2026, 10, 24, 19, 32, 0);
  assert.deepEqual(CLOCK.gameTime(now), CLOCK.gameTime(now));
  assert.equal(CLOCK.gameTime(now, 30 * 1000).minute, (CLOCK.gameTime(now).minute + 3) % 60); // server offset support
});

test('game time is valid before the epoch too', () => {
  const t = CLOCK.gameTime(CLOCK.EPOCH_UTC_MS - 1000);
  assert.ok(t.hour >= 0 && t.hour < 24 && t.minute >= 0 && t.minute < 60);
});

test('daylight is 6 AM to 6 PM', () => {
  assert.equal(at(1 * HOUR).isDaylight, true);        // 6:00 AM
  assert.equal(at(1 * HOUR - 10000).isDaylight, false); // 5:59 AM
  assert.equal(at(3 * HOUR - 10000).isDaylight, true);  // 5:59 PM
  assert.equal(at(3 * HOUR).isDaylight, false);          // 6:00 PM
});

test('darkness is 0 at noon, 1 at midnight, and fades smoothly around sunrise and sunset', () => {
  assert.equal(CLOCK.darkness(12 * 60), 0);
  assert.equal(CLOCK.darkness(0), 1);
  assert.equal(CLOCK.darkness(23 * 60), 1);
  const sunrise = CLOCK.darkness(6 * 60), sunset = CLOCK.darkness(18 * 60);
  assert.ok(sunrise > 0 && sunrise < 1);
  assert.ok(sunset > 0 && sunset < 1);
  for (let m = 0; m < 1440; m += 5) { const d = CLOCK.darkness(m); assert.ok(d >= 0 && d <= 1, `m=${m}`); }
});

test('time is formatted as 12-hour clock', () => {
  assert.equal(CLOCK.format({ hour: 0, minute: 5 }), '12:05 AM');
  assert.equal(CLOCK.format({ hour: 13, minute: 0 }), '1:00 PM');
  assert.equal(CLOCK.format({ hour: 12, minute: 30 }), '12:30 PM');
});
