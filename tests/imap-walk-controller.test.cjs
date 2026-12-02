// iMap walking frontend controller (imap/imap-walk.js) against a simulated server that follows
// the same rules as migration 20261130000047. Real database behaviour is tested separately.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWalkController } = require('../imap/imap-walk.js');

function fakeServer() {
  const s = { day: '2026-11-25', steps: 0, version: 0, requests: new Map(), blocked: false, disabled: false, calls: [] };
  const state = () => {
    const reason = s.disabled ? 'disabled' : s.blocked ? 'blocked' : s.steps >= 80 ? 'daily_limit' : null;
    return { walk_day: s.day, current_square: (s.steps % 40) + 1, steps_today: s.steps, steps_remaining: 80 - s.steps,
      laps_today: Math.floor(s.steps / 40), max_steps: 80, max_laps: 2, square_count: 40, version: s.version,
      can_step: reason === null, reason, block: null, next_reset_at: '2026-11-26T00:00:00Z', server_now: '2026-11-25T23:59:00Z' };
  };
  s.state = state;
  s.take = ({ p_request_id: id, p_expected_version: v, p_expected_walk_day: d }) => {
    if (s.requests.has(id)) return { result: 'replayed', step: s.requests.get(id), state: state() };
    if (s.disabled) return { result: 'disabled', step: null, state: state() };
    if (d !== s.day) return { result: 'stale', stale_reason: 'day_changed', step: null, state: state() };
    if (v !== s.version) return { result: 'stale', stale_reason: 'version_changed', step: null, state: state() };
    if (s.blocked) return { result: 'blocked', step: null, state: state() };
    if (s.steps >= 80) return { result: 'daily_limit', step: null, state: state() };
    const from = (s.steps % 40) + 1; s.steps += 1; s.version += 1;
    const step = { step_number: s.steps, from_square: from, to_square: (s.steps % 40) + 1, lap_completed: s.steps % 40 === 0 ? s.steps / 40 : null };
    s.requests.set(id, step);
    return { result: 'moved', step, state: state() };
  };
  return s;
}

function harness(server, opts = {}) {
  const storage = opts.storage || new Map();
  const timers = [];
  const moves = [], views = [];
  let signal = null, n = 0;
  const net = { failNext: 0, loseNextResponse: 0, failGets: 0 };
  const rpc = async (name, args) => {
    server.calls.push(name);
    if (name === 'imap_get_walk_state') {
      if (net.failGets > 0) { net.failGets--; return { data: null, error: { message: 'Failed to fetch' } }; }
      if (opts.businessError) return { data: null, error: { code: 'P0002', message: 'Citizen profile not found.' } };
      return { data: server.state(), error: null };
    }
    if (net.failNext > 0) { net.failNext--; return { data: null, error: { message: 'Failed to fetch' } }; }
    const data = server.take(args);
    if (net.loseNextResponse > 0) { net.loseNextResponse--; return { data: null, error: { message: 'NetworkError' } }; }
    return { data, error: null };
  };
  const c = createWalkController({
    rpc,
    subscribe: (fn) => { signal = fn; return () => { signal = null; }; },
    storage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) },
    uuid: () => `req-${++n}-${Math.random()}`,
    now: () => Date.parse('2026-11-25T23:59:00Z'),
    setTimer: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    clearTimer: () => {},
    onChange: (v) => views.push(v),
    onMove: (from, to) => moves.push([from, to]),
  });
  const runTimers = async () => { const list = timers.splice(0); for (const t of list) t.f(); await new Promise((r) => setTimeout(r, 0)); };
  return { c, storage, timers, moves, views, net, signal: () => signal?.(), runTimers };
}

const takes = (s) => s.calls.filter((x) => x === 'imap_take_step').length;

test('loads persistent state on open and never moves before server confirmation', async () => {
  const server = fakeServer(); server.steps = 17; server.version = 17;
  const h = harness(server);
  await h.c.start('user-a');
  const v = h.c.view();
  assert.equal(v.mode, 'live'); assert.equal(v.state.current_square, 18); assert.equal(v.state.steps_remaining, 63);
  assert.equal(takes(server), 0); assert.deepEqual(h.moves, []);
  await h.c.step();
  assert.deepEqual(h.moves, [[18, 19]]);
  assert.equal(h.storage.size, 0, 'pending request cleared after confirmation');
});

test('rapid clicking sends exactly one request at a time', async () => {
  const server = fakeServer(); const h = harness(server);
  await h.c.start('u');
  await Promise.all([h.c.step(), h.c.step(), h.c.step(), h.c.step(), h.c.step()]);
  assert.equal(takes(server), 1); assert.equal(server.steps, 1); assert.deepEqual(h.moves, [[1, 2]]);
});

test('a lost response is retried with the same request id: replayed, never a second step', async () => {
  const server = fakeServer(); const h = harness(server);
  await h.c.start('u');
  h.net.loseNextResponse = 1;
  assert.equal(await h.c.step(), 'error');
  assert.equal(server.steps, 1, 'server did take the step');
  assert.deepEqual(h.moves, [], 'avatar did not move without confirmation');
  assert.equal(h.c.view().unresolved, true); assert.equal(h.c.view().canStep, false);
  await h.c.step(); // clicking again does not create a new request while one is unresolved
  assert.equal(takes(server), 1);
  assert.equal(await h.c.retryNow(), 'replayed');
  assert.equal(server.steps, 1); assert.deepEqual(h.moves, [[1, 2]]); assert.equal(h.storage.size, 0);
});

test('a request that never reached the server is retried automatically and moves once', async () => {
  const server = fakeServer(); const h = harness(server);
  await h.c.start('u');
  h.net.failNext = 1;
  assert.equal(await h.c.step(), 'error');
  assert.equal(server.steps, 0);
  await h.runTimers(); // scheduled retry with the same id
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(server.steps, 1); assert.deepEqual(h.moves, [[1, 2]]);
});

test('refreshing the page mid-request resends the same id on reopen (no duplicate movement)', async () => {
  const server = fakeServer(); const storage = new Map();
  const h1 = harness(server, { storage });
  await h1.c.start('u');
  h1.net.loseNextResponse = 1;
  await h1.c.step();
  h1.c.stop(); // page closed
  const h2 = harness(server, { storage });
  await h2.c.start('u');
  assert.equal(server.steps, 1, 'still exactly one step');
  assert.equal(takes(server), 2, 'the same request was resent once');
  assert.equal(h2.c.view().state.current_square, 2); assert.equal(storage.size, 0);
});

test('stale requests refresh server state without animating', async () => {
  const server = fakeServer(); const h = harness(server);
  await h.c.start('u');
  server.steps = 5; server.version = 5; // another tab walked meanwhile
  assert.equal(await h.c.step(), 'stale');
  assert.deepEqual(h.moves, []);
  assert.equal(h.c.view().state.current_square, 6); assert.equal(h.c.view().notice.kind, 'info');
});

test('realtime signals from other tabs refresh the state', async () => {
  const server = fakeServer(); const h = harness(server);
  await h.c.start('u');
  server.steps = 9; server.version = 9;
  h.signal(); await new Promise((r) => setTimeout(r, 0));
  assert.equal(h.c.view().state.current_square, 10);
});

test('daily limit: no requests, countdown until the UTC reset; reset timer refreshes', async () => {
  const server = fakeServer(); server.steps = 80; server.version = 80;
  const h = harness(server);
  await h.c.start('u');
  const v = h.c.view();
  assert.equal(v.canStep, false); assert.equal(v.state.reason, 'daily_limit');
  assert.equal(v.countdownMs, 60000);
  await h.c.step(); assert.equal(takes(server), 0);
  assert.ok(h.timers.some((t) => t.ms === 61500), 'refresh scheduled just after next_reset_at');
  server.steps = 0; server.version = 81; server.day = '2026-11-26';
  await h.runTimers();
  assert.equal(h.c.view().state.current_square, 1); assert.equal(h.c.view().canStep, true);
});

test('blocked and disabled states prevent stepping', async () => {
  const server = fakeServer(); server.blocked = true;
  const h = harness(server);
  await h.c.start('u');
  assert.equal(h.c.view().canStep, false); await h.c.step(); assert.equal(takes(server), 0);
  server.blocked = false; server.disabled = true; await h.c.refresh();
  assert.equal(h.c.view().state.reason, 'disabled'); assert.equal(h.c.view().canStep, false);
});

test('connection failure on open shows unavailable, then recovers by itself', async () => {
  const server = fakeServer(); const h = harness(server);
  h.net.failGets = 1;
  await h.c.start('u');
  assert.equal(h.c.view().mode, 'unavailable'); assert.equal(h.c.view().notice.kind, 'connection');
  await h.runTimers();
  assert.equal(h.c.view().mode, 'live');
});

test('account problems show unavailable (never preview, never fake progress)', async () => {
  const server = fakeServer(); const h = harness(server, { businessError: true });
  await h.c.start('u');
  assert.equal(h.c.view().mode, 'unavailable'); assert.equal(h.c.view().state, null);
  await h.c.step(); assert.equal(takes(server), 0);
});

test('switching accounts never reuses another account\'s pending request or state', async () => {
  const server = fakeServer(); const storage = new Map();
  const h = harness(server, { storage });
  await h.c.start('user-a');
  h.net.loseNextResponse = 1; await h.c.step();
  assert.ok(storage.has('tyranny_imap_pending_step:user-a'));
  await h.c.start('user-b');
  assert.equal(h.c.view().unresolved, false);
  assert.equal(takes(server), 1, 'A\'s pending request was not sent as B');
});

test('an unexpected database error stops retrying and shows unavailable; a transient one is retried', async () => {
  const srv = fakeServer();
  const storage = new Map();
  const c = createWalkController({
    rpc: async (n) => n === 'imap_get_walk_state' ? { data: srv.state(), error: null } : { data: null, error: { code: srv.code, message: 'x' } },
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) },
    uuid: () => 'r1', setTimer: () => 1, clearTimer: () => {},
  });
  srv.code = '23505';
  await c.start('user-1');
  assert.equal(await c.step(), 'error');
  assert.equal(c.view().mode, 'unavailable'); assert.equal(c.view().unresolved, false);
  srv.code = '40001';
  await c.refresh(); assert.equal(c.view().mode, 'live');
  assert.equal(await c.step(), 'error');
  assert.equal(c.view().mode, 'live'); assert.equal(c.view().unresolved, true);
});
