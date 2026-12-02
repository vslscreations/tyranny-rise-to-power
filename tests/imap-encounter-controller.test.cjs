// iMap Phase 3C — encounter interface controller (imap/imap-encounter.js) against a simulated
// server that follows migration 0051's contract. The real database is tested separately.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEncounterController, resolveArtwork, isBusinessError } = require('../imap/imap-encounter.js');

function server() {
  const s = { open: null, last: null, requests: new Map(), calls: [], answer: { e1: 'b' } };
  s.assign = (id = 'e1', kind = 'trivia') => {
    s.open = { id, status: 'open', category: kind === 'trivia' ? 'trivia' : 'moral', kind, title: `T ${id}`, body: 'B',
      choices: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }], outcome: null, choice_key: null };
    return s.open;
  };
  s.resolve = ({ p_encounter_id: id, p_request_id: req, p_choice_key: key }) => {
    if (s.requests.has(req)) return { result: 'replayed', encounter: s.requests.get(req) };
    const target = s.open && s.open.id === id ? s.open : (s.last && s.last.id === id ? s.last : null);
    if (!target) return { result: 'not_found', encounter: null };
    if (target.status !== 'open') return { result: 'already_resolved', encounter: target };
    if (!target.choices.some((c) => c.key === key)) return { result: 'invalid_choice', encounter: target };
    const correct = target.kind === 'trivia' ? key === s.answer[id] : null;
    const done = { ...target, status: 'resolved', resolve_request_id: req, choice_key: key,
      outcome: { result_text: 'R', correct, simulated: true, payable: false, simulated_money: correct ? 100 : 0, simulated_xp: 0 } };
    s.requests.set(req, done); s.last = done; s.open = null;
    return { result: 'resolved', encounter: done, state: {} };
  };
  return s;
}

function harness(srv, opts = {}) {
  const storage = opts.storage || new Map();
  const timers = [];
  const views = [];
  const net = { failNext: 0, loseNext: 0, failGet: 0, code: null };
  let n = 0;
  const resolvedCalls = [];
  const c = createEncounterController({
    rpc: async (name, args) => {
      srv.calls.push(name);
      if (name === 'imap_get_encounter') {
        if (net.failGet > 0) { net.failGet--; return { data: null, error: { message: 'Failed to fetch' } }; }
        return { data: { open: srv.open, last: srv.last }, error: null };
      }
      if (net.code) return { data: null, error: { code: net.code, message: 'x' } };
      if (net.failNext > 0) { net.failNext--; return { data: null, error: { message: 'Failed to fetch' } }; }
      const r = srv.resolve(args);
      if (net.loseNext > 0) { net.loseNext--; return { data: null, error: { message: 'NetworkError' } }; }
      return { data: r, error: null };
    },
    storage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) },
    uuid: () => `req-${++n}`,
    setTimer: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    clearTimer: () => {},
    onChange: (v) => views.push(v),
    onResolved: (r) => resolvedCalls.push(r.result),
  });
  const runTimers = async () => { const list = timers.splice(0); for (const t of list) await t.f(); await new Promise((r) => setTimeout(r, 0)); };
  const resolves = () => srv.calls.filter((x) => x === 'imap_resolve_encounter').length;
  return { c, storage, timers, views, net, runTimers, resolves, resolvedCalls };
}

test('nothing open: hidden; an encounter from a step is presented without another request', async () => {
  const srv = server(); const h = harness(srv);
  await h.c.start('u1');
  assert.equal(h.c.view().phase, 'hidden');
  const calls = srv.calls.length;
  h.c.present(srv.assign());
  assert.equal(h.c.view().phase, 'open'); assert.equal(h.c.view().blocking, true);
  assert.equal(srv.calls.length, calls);
});

test('restores an open encounter on start (refresh, reopen, sign-in)', async () => {
  const srv = server(); srv.assign(); const h = harness(srv);
  await h.c.start('u1');
  assert.equal(h.c.view().phase, 'open'); assert.equal(h.c.view().encounter.id, 'e1');
  assert.equal(h.c.view().canConfirm, false, 'nothing selected yet');
});

test('select + confirm: one request, outcome shown from the server only, then Continue', async () => {
  const srv = server(); srv.assign(); const h = harness(srv);
  await h.c.start('u1');
  h.c.select('zzz'); assert.equal(h.c.view().selected, null, 'unknown choices ignored');
  h.c.select('b');
  const p1 = h.c.confirm(); const p2 = h.c.confirm(); h.c.select('a');
  await Promise.all([p1, p2]);
  assert.equal(h.resolves(), 1, 'rapid confirms send once');
  const v = h.c.view();
  assert.equal(v.phase, 'outcome'); assert.equal(v.encounter.outcome.correct, true); assert.equal(v.encounter.choice_key, 'b');
  assert.deepEqual(h.resolvedCalls, ['resolved']);
  assert.equal(h.storage.size, 0, 'pending cleared');
  h.c.acknowledge();
  assert.equal(h.c.view().phase, 'hidden');
});

test('incorrect trivia shows the server verdict (no reward); browser never decides', async () => {
  const srv = server(); srv.assign(); const h = harness(srv);
  await h.c.start('u1');
  h.c.select('a'); await h.c.confirm();
  assert.equal(h.c.view().encounter.outcome.correct, false);
  assert.equal(h.c.view().encounter.outcome.simulated_money, 0);
});

test('lost response: same request id is retried automatically and replayed, never a second resolution', async () => {
  const srv = server(); srv.assign(); const h = harness(srv);
  await h.c.start('u1');
  h.c.select('b'); h.net.loseNext = 1;
  await h.c.confirm();
  assert.equal(h.c.view().phase, 'error'); assert.equal(h.c.view().error.kind, 'connection');
  const pending = JSON.parse(h.storage.get('tyranny_imap_pending_resolve:u1'));
  await h.runTimers();
  assert.equal(h.c.view().phase, 'outcome');
  assert.deepEqual([...srv.requests.keys()], [pending.requestId], 'one server-side resolution');
});

test('refresh mid-submission resends the same request on start (cannot change the committed choice)', async () => {
  const srv = server(); srv.assign(); const storage = new Map();
  const h1 = harness(srv, { storage });
  await h1.c.start('u1');
  h1.c.select('a'); h1.net.failNext = 1;
  await h1.c.confirm();
  const pending = JSON.parse(storage.get('tyranny_imap_pending_resolve:u1'));
  h1.c.stop(); // page closed
  const h2 = harness(srv, { storage });
  await h2.c.start('u1');
  const v = h2.c.view();
  assert.equal(v.phase, 'outcome'); assert.equal(v.encounter.choice_key, 'a');
  assert.ok(srv.requests.has(pending.requestId));
});

test('refresh after the server already committed: the outcome is restored from the last encounter', async () => {
  const srv = server(); srv.assign(); const storage = new Map();
  const h1 = harness(srv, { storage });
  await h1.c.start('u1');
  h1.c.select('b'); h1.net.loseNext = 1; await h1.c.confirm(); h1.c.stop();
  const before = srv.calls.filter((x) => x === 'imap_resolve_encounter').length;
  const h2 = harness(srv, { storage });
  await h2.c.start('u1');
  assert.equal(h2.c.view().phase, 'outcome'); assert.equal(h2.c.view().resolvedElsewhere, false);
  assert.equal(h2.resolves(), before, 'nothing sent again: get_encounter showed it was resolved');
});

test('another device resolves while this one shows the encounter: outcome with a note', async () => {
  const srv = server(); srv.assign(); const h = harness(srv);
  await h.c.start('u1');
  srv.resolve({ p_encounter_id: 'e1', p_request_id: 'other', p_choice_key: 'a' });
  await h.c.syncBlock(null); // realtime walk refresh: the block disappeared
  assert.equal(h.c.view().phase, 'outcome'); assert.equal(h.c.view().resolvedElsewhere, true);
});

test('concurrent submission from another device: already_resolved shows the committed result', async () => {
  const srv = server(); srv.assign(); const h = harness(srv);
  await h.c.start('u1');
  h.c.select('b');
  srv.resolve({ p_encounter_id: 'e1', p_request_id: 'other', p_choice_key: 'a' });
  await h.c.confirm();
  const v = h.c.view();
  assert.equal(v.phase, 'outcome'); assert.equal(v.encounter.choice_key, 'a'); assert.equal(v.resolvedElsewhere, true);
});

test('a new block appears (step in another tab): the encounter is loaded', async () => {
  const srv = server(); const h = harness(srv);
  await h.c.start('u1');
  srv.assign('e2', 'moral');
  await h.c.syncBlock({ kind: 'encounter', reference_id: 'e2' });
  assert.equal(h.c.view().encounter.id, 'e2'); assert.equal(h.c.view().phase, 'open');
});

test('invalid choice keeps the encounter open with a message', async () => {
  const srv = server(); srv.assign(); const h = harness(srv);
  await h.c.start('u1');
  h.c.select('b'); srv.open.choices = [{ key: 'a', label: 'A' }];
  await h.c.confirm();
  assert.equal(h.c.view().phase, 'open'); assert.equal(h.c.view().error.kind, 'invalid'); assert.equal(h.c.view().selected, null);
});

test('account errors show unavailable and clear the pending request', async () => {
  const srv = server(); srv.assign(); const h = harness(srv);
  await h.c.start('u1');
  h.c.select('b'); h.net.code = 'P0002';
  await h.c.confirm();
  assert.equal(h.c.view().phase, 'error'); assert.equal(h.c.view().error.kind, 'unavailable');
  assert.equal(h.storage.size, 0);
  assert.equal(isBusinessError({ code: '40001' }), false); assert.equal(isBusinessError({ message: 'Failed to fetch' }), false);
});

test('connection failure while loading recovers by itself (silently unless walking is blocked)', async () => {
  const srv = server(); srv.assign(); const h = harness(srv);
  h.net.failGet = 1;
  await h.c.start('u1');
  assert.equal(h.c.view().phase, 'hidden', 'nothing known to be open: walking UI not covered');
  await h.runTimers();
  assert.equal(h.c.view().phase, 'open');
  // When the walk reports a block, a failed load shows the recovery state.
  const h2 = harness(srv); h2.net.failGet = 1;
  await h2.c.start('u2'); h2.net.failGet = 1;
  await h2.c.syncBlock({ kind: 'encounter', reference_id: 'e1' });
  assert.equal(h2.c.view().phase, 'error'); assert.equal(h2.c.view().error.kind, 'connection');
  await h2.runTimers();
  assert.equal(h2.c.view().phase, 'open');
});

test('switching accounts never shows or resends the previous account\'s encounter', async () => {
  const srv = server(); srv.assign(); const storage = new Map(); const h = harness(srv, { storage });
  await h.c.start('u1');
  h.c.select('b'); h.net.failNext = 1; await h.c.confirm();
  assert.ok(storage.has('tyranny_imap_pending_resolve:u1'));
  srv.open = null; srv.last = null; // the other account has nothing
  await h.c.start('u2');
  assert.equal(h.c.view().phase, 'hidden'); assert.equal(h.c.view().encounter, null);
  assert.equal(h.resolves(), 1, 'u1 request not resent under u2');
});

test('artwork: encounter image, then category image, then built-in fallback', () => {
  const m = { basePath: './imap/assets/encounters/', categories: { trivia: { src: 'categories/trivia.webp' }, moral: { src: null } }, items: { wallet: { src: 'items/wallet.webp' } } };
  assert.deepEqual(resolveArtwork(m, { category: 'moral', art_key: 'wallet' }), { src: './imap/assets/encounters/items/wallet.webp', level: 'item' });
  assert.deepEqual(resolveArtwork(m, { category: 'trivia' }), { src: './imap/assets/encounters/categories/trivia.webp', level: 'category' });
  assert.equal(resolveArtwork(m, { category: 'moral' }), null);
  assert.equal(resolveArtwork(undefined, { category: 'trivia' }), null);
  assert.equal(resolveArtwork(m, { category: 'rare', art_key: 'missing' }), null);
});

test('manifest file: all categories present, no artwork shipped yet', () => {
  global.window = {};
  require('../imap/imap-encounter-assets.js');
  const m = global.window.TyrannyIMapEncounterAssets;
  delete global.window;
  assert.deepEqual(Object.keys(m.categories).sort(), ['crime', 'financial', 'moneytree', 'moral', 'rare', 'social', 'trivia']);
  assert.ok(Object.values(m.categories).every((c) => c.src === null));
});
