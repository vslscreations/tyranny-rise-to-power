// iMap Phase 6 world clock — client sync module tests (no network, fake timers and clocks).
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { createWorldClock, RESYNC_MS, DRIFT_CHECK_MS } = require('../imap/imap-world-clock.js');
const { CLOCK } = require('../imap/imap.js');

// Deterministic environment: monotonic clock, device wall clock (can be wrong), server clock,
// fake timers, event targets and an RPC with configurable latency / failures.
function harness({ deviceSkew = 0, latency = [40, 40], isActive = () => true } = {}) {
  const T = { mono: 1000, serverBase: Date.UTC(2026, 10, 27, 15, 0, 0), deviceSkew, timers: new Map(), nextId: 1, calls: 0, fail: 0, latency: [...latency] };
  const server = () => T.serverBase + T.mono;
  const advance = async (ms) => {
    const end = T.mono + ms;
    for (;;) {
      const due = [...T.timers.values()].filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      T.mono = Math.max(T.mono, due.at);
      if (due.every) due.at += due.every; else T.timers.delete(due.id);
      due.fn();
      await flush();
    }
    T.mono = end;
    await flush();
  };
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const target = () => {
    const ls = new Map();
    return { hidden: false, addEventListener: (t, f) => ls.set(t, [...(ls.get(t) || []), f]),
      removeEventListener: (t, f) => ls.set(t, (ls.get(t) || []).filter((x) => x !== f)),
      fire: (t) => (ls.get(t) || []).forEach((f) => f()), count: () => [...ls.values()].reduce((n, a) => n + a.length, 0) };
  };
  const doc = target(), win = target();
  const offsets = [];
  const clock = createWorldClock({
    isActive,
    now: () => server() + T.deviceSkew,
    mono: () => T.mono,
    setTimeout: (fn, ms) => { const id = T.nextId++; T.timers.set(id, { id, fn, at: T.mono + ms }); return id; },
    clearTimeout: (id) => T.timers.delete(id),
    setInterval: (fn, ms) => { const id = T.nextId++; T.timers.set(id, { id, fn, at: T.mono + ms, every: ms }); return id; },
    clearInterval: (id) => T.timers.delete(id),
    document: doc, window: win,
    expected: CLOCK,
    onOffset: (o) => offsets.push(o),
    rpc: async () => {
      T.calls++;
      const up = T.latency.length > 1 ? T.latency.shift() : T.latency[0];
      T.mono += up;                                   // request travels to the server
      if (T.fail > 0) { T.fail--; T.mono += up; throw new Error('offline'); }
      const at = server();
      T.mono += up;                                   // response travels back (symmetric)
      return { server_now_ms: at, epoch_utc_ms: CLOCK.EPOCH_UTC_MS, real_ms_per_game_day: CLOCK.REAL_MS_PER_GAME_DAY,
        daylight_start_min: 360, daylight_end_min: 1080, twilight_game_min: 60, config_version: 1 };
    },
  });
  return { T, clock, doc, win, offsets, advance, flush, server };
}

test('first sync compensates latency and uses the lowest round trip of three samples', async () => {
  const h = harness({ latency: [400, 30, 120] });
  h.clock.start(); await h.flush();
  assert.equal(h.T.calls, 3);
  assert.ok(Math.abs(h.clock.serverNow() - h.server()) <= 1, 'server time estimated within 1 ms');
  assert.equal(h.clock.status(), 'synced');
  assert.equal(h.clock.configMismatch(), false);
  h.clock.stop();
});

test('wrong or changed device clock is corrected without extra requests', async () => {
  const h = harness({ deviceSkew: -7 * 3600e3 + 123456 });            // device 7 h behind, plus noise
  h.clock.start(); await h.flush();
  assert.ok(Math.abs(h.offsets.at(-1) - 7 * 3600e3 + 123456) <= 1);
  const game = (o) => CLOCK.gameTime(h.server() + h.T.deviceSkew, o);
  assert.deepEqual(game(h.clock.offset()), CLOCK.gameTime(h.server()), 'renderer sees server game time');
  const calls = h.T.calls;
  h.T.deviceSkew += 3 * 3600e3;                                       // user changes the device clock
  await h.advance(DRIFT_CHECK_MS);
  assert.equal(h.T.calls, calls, 'no network request for a device clock change');
  assert.deepEqual(CLOCK.gameTime(h.server() + h.T.deviceSkew, h.offsets.at(-1)), CLOCK.gameTime(h.server()));
  h.clock.stop();
});

test('resyncs every 15 minutes while visible, single-flight, no duplicate timers', async () => {
  const h = harness();
  h.clock.start(); h.clock.start(); await h.flush();                  // double start is harmless
  const first = h.T.calls;
  assert.deepEqual(h.clock._timers(), { resync: true, drift: true, listeners: 3 });
  await Promise.all([h.clock.sync(), h.clock.sync(), h.clock.sync()]);
  assert.equal(h.T.calls, first + 1, 'concurrent sync calls share one request');
  await h.advance(RESYNC_MS - 1000);
  const mid = h.T.calls;
  await h.advance(2000);
  assert.equal(h.T.calls, mid + 1, 'one periodic resync');
  assert.equal(h.T.timers.size, 2, 'exactly one resync timeout and one drift interval');
  h.clock.stop();
});

test('visibility, pageshow and online trigger resync; hidden pages do not request', async () => {
  const h = harness();
  h.clock.start(); await h.flush();
  const c0 = h.T.calls;
  h.doc.fire('visibilitychange'); await h.flush();
  assert.equal(h.T.calls, c0, 'visible again within 10 s: no request');
  await h.advance(11000);
  h.doc.fire('visibilitychange'); await h.flush();
  assert.equal(h.T.calls, c0 + 1);
  h.win.fire('online'); await h.flush();
  assert.equal(h.T.calls, c0 + 2, 'online always resyncs');
  h.doc.hidden = true;
  await h.advance(RESYNC_MS + 1000);
  assert.equal(h.T.calls, c0 + 2, 'no requests while hidden');
  h.doc.hidden = false; h.doc.fire('visibilitychange'); await h.flush();
  assert.equal(h.T.calls, c0 + 3);
  h.clock.stop();
});

test('disconnect keeps the last good time and retries with backoff; reconnect recovers', async () => {
  const h = harness();
  h.clock.start(); await h.flush();
  const good = h.clock.offset();
  h.T.fail = 2;
  h.win.fire('online'); await h.flush();                               // fails
  assert.equal(h.clock.status(), 'stale');
  assert.equal(h.clock.offset(), good, 'time keeps advancing from the last anchor');
  const c = h.T.calls;
  await h.advance(5000); assert.equal(h.T.calls, c + 1, 'retry after 5 s (fails again)');
  await h.advance(15000 + 200); assert.equal(h.T.calls, c + 2, 'retry after 15 s (plus the failed round trip)');
  assert.equal(h.clock.status(), 'synced');
  h.clock.stop();
});

test('never-synced client falls back to the device clock and recovers when back online', async () => {
  const h = harness({ deviceSkew: 0 });
  h.T.fail = 99;
  h.clock.start(); await h.flush();
  assert.equal(h.clock.status(), 'unsynced');
  assert.equal(h.clock.offset(), 0);
  h.T.fail = 0;
  h.win.fire('online'); await h.flush();
  assert.equal(h.clock.status(), 'synced');
  h.clock.stop();
});

test('stop clears every timer and listener; no work after stop', async () => {
  const h = harness();
  h.clock.start(); await h.flush();
  h.clock.stop();
  assert.equal(h.T.timers.size, 0);
  assert.equal(h.doc.count() + h.win.count(), 0);
  assert.deepEqual(h.clock._timers(), { resync: false, drift: false, listeners: 0 });
  const c = h.T.calls;
  await h.advance(RESYNC_MS * 2);
  assert.equal(h.T.calls, c);
  assert.equal(await h.clock.sync(), false);
});

test('slow round trips over 10 s are rejected', async () => {
  const h = harness({ latency: [6000] });
  h.clock.start(); await h.flush();
  assert.equal(h.clock.isSynced(), false);
  h.clock.stop();
});

test('game time is identical under different device time zones', () => {
  const file = path.join(__dirname, '..', 'imap', 'imap.js');
  const code = `const {CLOCK}=require(${JSON.stringify(file)});const t=${Date.UTC(2026, 10, 27, 23, 59, 30)};
    process.stdout.write(JSON.stringify([CLOCK.gameTime(t), CLOCK.gameTime(t, 90000), new Date(t).getHours()]));`;
  const out = ['UTC', 'America/Los_Angeles', 'Asia/Tokyo', 'Australia/Adelaide'].map((tz) =>
    JSON.parse(execFileSync(process.execPath, ['-e', code], { env: { ...process.env, TZ: tz } }).toString()));
  for (const o of out) assert.deepEqual(o.slice(0, 2), out[0].slice(0, 2));
  assert.notEqual(out[1][2], out[2][2], 'local hours really differ between the zones');
});


test('inactive maps make no clock requests and stopping invalidates late samples', async () => {
  let active = false;
  const h = harness({ isActive: () => active });
  h.clock.start(); await h.flush();
  h.win.fire('online'); await h.flush();
  assert.equal(h.T.calls, 0);
  active = true; await h.clock.sync();
  assert.equal(h.T.calls, 3);
  h.clock.stop(); await h.clock.sync();
  assert.equal(h.T.calls, 3);
  let resolve;
  const late = createWorldClock({ rpc: () => new Promise(r => { resolve = r; }), onOffset: () => assert.fail('stopped clock pushed an offset') });
  late.start(); late.stop(); resolve({ server_now_ms: Date.now() });
  await h.flush(); assert.equal(late.status(), 'idle');
});
