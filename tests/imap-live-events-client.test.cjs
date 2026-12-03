// iMap Live Events client: event selection, reload pacing, owner form validation, and the HUD card
// against a small fake DOM (hidden without a published event, top five, private realtime topic,
// throttled reloads, cleanup on close).
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../imap/imap-live-events.js');
const E = require('../admin/imap-admin-events.js');

test('featured event: active first, then paused, then concluded; drafts never arrive from the server', () => {
  assert.equal(L.featuredEvent([]), null);
  assert.equal(L.featuredEvent([{ id: 'a', status: 'concluded' }, { id: 'b', status: 'active' }]).id, 'b');
  assert.equal(L.featuredEvent([{ id: 'a', status: 'concluded' }, { id: 'c', status: 'paused' }]).id, 'c');
  assert.equal(L.featuredEvent(null), null);
});

test('reload pacing: never sooner than the minimum interval, spread by jitter', () => {
  assert.equal(L.nextReloadDelay(10000, -Infinity, () => 0), 0);
  assert.equal(L.nextReloadDelay(10000, 9000, () => 0), L.MIN_INTERVAL_MS - 1000);
  assert.equal(L.nextReloadDelay(10000, 9000, () => 1), L.MIN_INTERVAL_MS - 1000 + L.JITTER_MS);
  assert.equal(L.pageLabel(0, 50, 119), '1–50 of 119');
  assert.equal(L.pageLabel(100, 19, 119), '101–119 of 119');
  assert.equal(L.escapeHtml('<b x="1">'), '&lt;b x=&quot;1&quot;&gt;');
});

test('owner form: validates and builds the audited update request', () => {
  const ev = { id: 'race-to-million', revision: 3 };
  const ok = E.eventEditArgs(ev, { title: ' RACE ', status: 'active', visible: true, details: 'd', announcement: 'a', starts_at: '', ends_at: '' }, 'Launch event', 'req');
  assert.deepEqual(ok, { p_id: 'race-to-million', p_revision: 3, p_title: 'RACE', p_details: 'd', p_announcement: 'a', p_visible: true,
    p_status: 'active', p_starts_at: null, p_ends_at: null, p_reason: 'Launch event', p_request_id: 'req' });
  assert.throws(() => E.eventEditArgs(ev, { title: '', status: 'active' }, 'x', 'r'), /title/);
  assert.throws(() => E.eventEditArgs(ev, { title: 'T', status: 'winner' }, 'x', 'r'), /status/);
  assert.throws(() => E.eventEditArgs(ev, { title: 'T', status: 'active', starts_at: '2026-12-05T10:00', ends_at: '2026-12-04T10:00' }, 'x', 'r'), /after the start/);
  assert.equal(E.fromLocalInput(E.toLocalInput('2026-12-05T10:30:00.000Z')), '2026-12-05T10:30:00.000Z');
});

/* ---- fake DOM ---- */
function fakeDom() {
  const listeners = {};
  const make = (tag) => {
    const n = { tagName: tag.toUpperCase(), hidden: false, innerHTML: '', attrs: {}, ls: {}, children: [], open: false, parent: null,
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; },
      append(c) { c.parent = this; this.children.push(c); }, remove() { if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; },
      addEventListener(t, f) { (this.ls[t] = this.ls[t] || []).push(f); },
      fire(t, e = {}) { for (const f of this.ls[t] || []) f(e); },
      showModal() { this.open = true; }, close() { this.open = false; } };
    return n;
  };
  const body = make('body');
  const doc = { hidden: false, body, createElement: make, querySelector: () => null,
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); },
    removeEventListener: (t, f) => { listeners[t] = (listeners[t] || []).filter((x) => x !== f); }, listeners };
  return { doc, body, host: make('div') };
}
function fakeWin() {
  const timers = new Map(); let id = 0;
  const ls = {};
  return { setTimeout: (fn, ms) => { timers.set(++id, { fn, ms }); return id; }, clearTimeout: (i) => timers.delete(i),
    setInterval: (fn, ms) => { timers.set(++id, { fn, ms, every: true }); return id; }, clearInterval: (i) => timers.delete(i),
    addEventListener: (t, f) => { (ls[t] = ls[t] || []).push(f); }, removeEventListener: (t, f) => { ls[t] = (ls[t] || []).filter((x) => x !== f); },
    timers, ls, runTimeouts() { for (const [k, t] of [...timers]) if (!t.every) { timers.delete(k); t.fn(); } } };
}
const tick = () => new Promise((r) => setImmediate(r));
const board = (n) => ({ rows: Array.from({ length: n }, (_, i) => ({ citizen_id: `c${i}`, display_name: `Citizen <${i}>`, balance: 1000 - i, rank: i + 1, is_self: i === 6 })),
  total: n, personal: n > 6 ? { rank: 7, balance: 994 } : null, next_offset: null });

test('card: hidden with no published event; shows title, top five and own rank; reloads on signals with pacing; cleans up', async () => {
  const realNow = Date.now; const frozenNow = realNow(); Date.now = () => frozenNow;   // deterministic pacing (no wall-clock drift)
  try {
  const { doc, host } = fakeDom(); const win = fakeWin();
  let events = []; const calls = []; let unsubscribed = 0; let handlers = null; let topic = null;
  const rpc = async (name, args) => { calls.push(name); return name === 'imap_events_read' ? { data: events } : { data: board(8) }; };
  const subscribe = (t, h) => { topic = t; handlers = h; return () => { unsubscribed++; }; };
  const ui = L.create({ host, rpc, subscribe, onProfile() {}, document: doc, window: win, random: () => 0 });
  await tick(); await tick();
  const card = host.children[0];
  assert.equal(topic, 'imap-events:live');
  assert.equal(card.hidden, true, 'no published event: no card');
  assert.deepEqual(calls, ['imap_events_read'], 'no leaderboard request without an event');

  events = [{ id: 'race-to-million', title: 'RACE TO $1,000,000', status: 'active', details: 'A\n\nB', announcement: 'Soon' }];
  handlers.event_changed();
  win.runTimeouts(); await tick(); await tick();
  assert.equal(card.hidden, false);
  assert.match(card.innerHTML, /RACE TO \$1M<span class="imap-live-chevron"/);                    // compact HUD title (dialog keeps the full one)
  assert.doesNotMatch(card.innerHTML, /↗/); assert.match(card.innerHTML, /<svg viewBox="0 0 10 10"/);   // vector chevron, no emoji
  assert.doesNotMatch(card.innerHTML, /1,000,000/);
  assert.equal((card.innerHTML.match(/<li/g) || []).length, 5, 'top five');
  assert.match(card.innerHTML, /Citizen &lt;0&gt;/, 'names are escaped');
  assert.match(card.innerHTML, /You: #7/, 'own rank shown when outside the top five');

  calls.length = 0;
  handlers.leaderboard_changed(); handlers.leaderboard_changed(); handlers.leaderboard_changed();
  const pending = [...win.timers.values()].filter((t) => !t.every);
  assert.equal(pending.length, 1, 'a burst of signals schedules one reload');
  assert.ok(pending[0].ms >= L.MIN_INTERVAL_MS - 50, 'and not sooner than the minimum interval');
  win.runTimeouts(); await tick(); await tick();
  assert.deepEqual(calls, ['imap_live_cash_leaderboard']);

  handlers.status('CHANNEL_ERROR');
  assert.equal([...win.timers.values()].filter((t) => t.every).length, 1, 'fallback refresh only when the channel fails');
  handlers.status('SUBSCRIBED');
  assert.equal([...win.timers.values()].filter((t) => t.every).length, 0);

  assert.equal(ui.openBoard('details'), true);
  ui.destroy();
  assert.equal(unsubscribed, 1); assert.equal(host.children.length, 0); assert.equal(win.timers.size, 0);
  assert.equal((doc.listeners.visibilitychange || []).length, 0);
  } finally { Date.now = realNow; }
});

test('board: tapping a citizen closes the board and opens that profile', async () => {
  const { doc, host } = fakeDom(); const win = fakeWin();
  let opened = null;
  const rpc = async (name) => (name === 'imap_events_read' ? { data: [{ id: 'e', title: 'T', status: 'active', details: '' }] } : { data: board(3) });
  const ui = L.create({ host, rpc, subscribe: null, onProfile: (id) => { opened = id; }, document: doc, window: win, random: () => 0 });
  await tick(); await tick();
  assert.equal(ui.openBoard(), true);
  const dialog = doc.body.children[0];
  assert.equal(dialog.open, true);
  const button = { dataset: { citizen: 'c2' }, hasAttribute: () => false };
  dialog.fire('click', { target: { closest: () => button } });
  assert.equal(opened, 'c2'); assert.equal(dialog.open, false);
  ui.destroy();
});

test('compact HUD title: millions shorten to "$NM"; other titles are unchanged', () => {
  assert.equal(L.shortTitle('RACE TO $1,000,000'), 'RACE TO $1M');
  assert.equal(L.shortTitle('Race to $25,000,000 cup'), 'Race to $25M cup');
  assert.equal(L.shortTitle('Spring cup $5,000'), 'Spring cup $5,000');
  assert.equal(L.shortTitle(null), '');
});
