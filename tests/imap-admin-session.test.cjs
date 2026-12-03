// iMap Control Center — session lifecycle tests (sign-out, account switching, stale responses,
// fail-closed authorization, duplicate listeners). Fake DOM + fake Supabase client; no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('../admin/imap-admin.js');
const BB = require('../admin/imap-admin-billboards.js');
const AN = require('../admin/imap-admin-analytics.js');

/* ---- minimal DOM with ids, classes and a controllable MutationObserver ---- */
class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.attributes = {}; this.childNodes = []; this.parentNode = null; this._t = ''; this.ls = {}; this.value = ''; }
  setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'value') this.value = String(v); }
  getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; }
  removeAttribute(k) { delete this.attributes[k]; }
  get id() { return this.attributes.id || ''; }
  set id(v) { this.attributes.id = String(v); }
  appendChild(n) { if (n.parentNode) n.parentNode.removeChild(n); n.parentNode = this; this.childNodes.push(n); return n; }
  removeChild(n) { this.childNodes = this.childNodes.filter((x) => x !== n); n.parentNode = null; return n; }
  get firstChild() { return this.childNodes[0] || null; }
  set textContent(v) { this._t = String(v); this.childNodes = []; }
  get textContent() { return this._t + this.childNodes.map((c) => c.textContent).join(''); }
  set innerHTML(_) { throw new Error('innerHTML must not be used'); }
  addEventListener(t, f) { (this.ls[t] = this.ls[t] || []).push(f); }
  async fire(t) { for (const f of this.ls[t] || []) await f({ preventDefault() {} }); }
  matches(sel) {
    const m = sel.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
    if (m) return m[2] === undefined ? m[1] in this.attributes : this.attributes[m[1]] === m[2];
    if (sel.startsWith('.')) return (this.attributes.class || '').split(/\s+/).includes(sel.slice(1));
    return this.tagName === sel.toUpperCase();
  }
  querySelectorAll(sel) { const out = []; const walk = (n) => { for (const c of n.childNodes) { if (c.matches(sel)) out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
function makeEnv() {
  const body = new El('body');
  const observers = new Set();
  const document = {
    body, createElement: (t) => new El(t), createElementNS: (_, t) => new El(t),
    getElementById: (id) => body.querySelector(`[id="${id}"]`),
    querySelector: (s) => body.querySelector(s), querySelectorAll: (s) => body.querySelectorAll(s),
  };
  class MutationObserver {
    constructor(cb) { this.cb = cb; }
    observe() { observers.add(this); }
    disconnect() { observers.delete(this); }
  }
  const window = { MutationObserver, crypto: require('node:crypto').webcrypto };
  const mutate = () => { for (const o of [...observers]) o.cb([]); };
  const addIMap = () => { const s = new El('section'); s.id = 'imap-screen'; body.appendChild(s); mutate(); return s; };
  return { window, document, body, observers, mutate, addIMap };
}

/* ---- fake Supabase client: the server answers according to who is signed in *when called* ---- */
const OWNER_A = 'aaaaaaaa-0000-4000-8000-00000000000a', OWNER_C = 'cccccccc-0000-4000-8000-00000000000c', CITIZEN = 'bbbbbbbb-0000-4000-8000-00000000000b';
const OWNERS = new Set([OWNER_A, OWNER_C]);
const WHO = { is_owner: true, sections: ['overview', 'billboards', 'analytics', 'audit'] };
const adsFor = (u) => ({ list_etag: 'e', rotation_seconds: 12, ads: [{ id: '11111111-1111-4111-8111-111111111111', kind: 'announcement', title: `Secret draft of ${u.slice(0, 8)}`, body: '', starts_at: '2026-11-27T10:00:00Z', ends_at: null, enabled: false, sort_order: 1, version: 1, status: 'disabled' }] });
const deferred = () => { let resolve, reject; const p = new Promise((a, b) => { resolve = a; reject = b; }); return { p, resolve, reject }; };
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

function makeClient(overrides = {}) {
  let user = null, listener = null; const calls = []; let subscriptions = 0;
  const server = (fn, u) => {
    if (overrides[fn]) return overrides[fn](u);
    if (fn === 'imap_admin_whoami') return OWNERS.has(u) ? WHO : { is_owner: false, sections: [] };
    if (!OWNERS.has(u)) throw { code: '42501', message: 'denied' };
    if (fn === 'imap_admin_ads_list') return adsFor(u);
    if (fn === 'imap_admin_overview') return { ads: { live: 0, scheduled: 0, disabled: 1, expired: 0 }, rotation_seconds: 12, audit_entries: 7 };
    if (fn === 'imap_admin_audit_list') return [];
    if (fn === 'imap_admin_analytics') return null;
    throw { code: '42501', message: 'denied' };
  };
  const client = {
    calls,
    rpc: async (fn, args) => {
      const u = user; calls.push({ fn, user: u });
      try { return { data: await server(fn, u), error: null }; } catch (e) { return { data: null, error: e }; }
    },
    auth: { onAuthStateChange(cb) { subscriptions++; listener = cb; return { data: { subscription: { unsubscribe() { subscriptions--; } } } }; } },
    signIn(u, event = 'SIGNED_IN') { user = u; listener(event, { user: { id: u } }); },
    signOut() { user = null; listener('SIGNED_OUT', null); },
    subscriptions: () => subscriptions,
    whoamiCalls: () => calls.filter((c) => c.fn === 'imap_admin_whoami').length,
  };
  return client;
}

function setup(overrides) {
  const env = makeEnv();
  const client = makeClient(overrides);
  const wired = A.wireBrowser({ window: env.window, document: env.document, getClient: () => client });
  wired.registerSection(BB.billboardsSection());
  wired.registerSection(AN.analyticsSection());
  return { env, client, wired, gear: () => env.body.querySelectorAll('.imap-admin-entry'), dash: () => env.body.querySelectorAll('.imap-admin') };
}

test('owner sign-in shows the entry; sign-out removes it, closes the dashboard and clears owner data', async () => {
  const s = setup(); s.env.addIMap();
  s.client.signIn(OWNER_A); await flush();
  assert.equal(s.gear().length, 1);
  await s.gear()[0].fire('click'); await flush();
  assert.equal(s.dash().length, 1);
  await s.wired.open('billboards'); await flush();
  assert.match(s.env.body.textContent, /Secret draft of aaaaaaaa/);
  s.client.signOut();
  assert.equal(s.gear().length, 0, 'button removed immediately (synchronously) on sign-out');
  assert.equal(s.dash().length, 0, 'dashboard closed');
  assert.ok(!/Secret draft/.test(s.env.body.textContent), 'no protected text left in the document');
  assert.deepEqual(s.wired._session(), { user: null, entry: 'none', generation: s.wired._session().generation, observing: false, holdsProtectedState: false });
  assert.equal(await s.wired.open(), false, 'opening while signed out does nothing');
});

test('owner switching to an ordinary citizen: fresh server check, nothing inherited', async () => {
  const s = setup(); s.env.addIMap();
  s.client.signIn(OWNER_A); await flush();
  await s.wired.open('billboards'); await flush();
  const before = s.client.whoamiCalls();
  s.client.signIn(CITIZEN); await flush();                     // account switch without an explicit SIGNED_OUT
  assert.equal(s.client.whoamiCalls(), before + 1, 'whoami asked again for the new account');
  assert.equal(s.client.calls.at(-1).user, CITIZEN);
  assert.equal(s.gear().length, 0); assert.equal(s.dash().length, 0);
  assert.ok(!/Secret draft/.test(s.env.body.textContent));
  assert.equal(await s.wired.open('billboards'), false, 'citizen cannot reopen the old dashboard');
  assert.equal(s.dash().length, 0);
  assert.equal(s.wired._session().entry, 'denied');
});

test('ordinary citizen switching to the owner: entry appears only after the server confirms', async () => {
  const gate = deferred();
  const s = setup({ imap_admin_whoami: (u) => (u === OWNER_A ? gate.p : { is_owner: false, sections: [] }) });
  s.env.addIMap();
  s.client.signIn(CITIZEN); await flush();
  assert.equal(s.gear().length, 0);
  s.client.signIn(OWNER_A); await flush();
  assert.equal(s.gear().length, 0, 'no button while the owner check is pending');
  gate.resolve(WHO); await flush();
  assert.equal(s.gear().length, 1);
});

test('sign-out during an administrative request: the late response cannot repopulate anything', async () => {
  const gate = deferred();
  const s = setup({ imap_admin_ads_list: () => gate.p });
  s.env.addIMap();
  s.client.signIn(OWNER_A); await flush();
  const opening = s.wired.open('billboards'); await flush();
  s.client.signOut();
  gate.resolve(adsFor(OWNER_A));
  assert.equal(await opening, false);
  await flush();
  assert.equal(s.dash().length, 0); assert.equal(s.gear().length, 0);
  assert.ok(!/Secret draft/.test(s.env.body.textContent));
  assert.equal(s.wired._session().holdsProtectedState, false);
});

test('delayed responses from a previous session are discarded (owner check and section data)', async () => {
  // 1) A slow owner check for A must not place a button for the citizen who signed in meanwhile.
  const slowWho = deferred();
  const s = setup({ imap_admin_whoami: (u) => (u === OWNER_A ? slowWho.p : OWNERS.has(u) ? WHO : { is_owner: false, sections: [] }) });
  s.env.addIMap();
  s.client.signIn(OWNER_A); await flush();
  s.client.signIn(CITIZEN); await flush();
  slowWho.resolve(WHO); await flush();
  assert.equal(s.gear().length, 0, 'stale owner answer ignored');

  // 2) Owner A's slow ad list must not appear in owner C's dashboard.
  const slowList = deferred();
  const t = setup({ imap_admin_ads_list: (u) => (u === OWNER_A ? slowList.p : adsFor(u)) });
  t.env.addIMap();
  t.client.signIn(OWNER_A); await flush();
  void t.wired.open('billboards'); await flush();
  t.client.signIn(OWNER_C); await flush();
  assert.equal(await t.wired.open('billboards'), true);
  slowList.resolve(adsFor(OWNER_A)); await flush();
  const text = t.env.body.textContent;
  assert.match(text, /Secret draft of cccccccc/);
  assert.ok(!/Secret draft of aaaaaaaa/.test(text), "previous owner's data never shown");
  assert.equal(t.dash().length, 1);
});

test('within one session, a slow section cannot write into the section shown after it', async () => {
  const slow = deferred();
  const s = setup({ imap_admin_ads_list: () => slow.p });
  s.env.addIMap(); s.client.signIn(OWNER_A); await flush();
  void s.wired.open('billboards'); await flush();
  const admin = s.dash()[0];
  await admin.querySelector('[data-section="audit"]').fire('click'); await flush();
  slow.resolve(adsFor(OWNER_A)); await flush();
  assert.ok(s.env.body.querySelector('[data-section-body="audit"]'));
  assert.equal(s.env.body.querySelector('[data-section-body="billboards"]'), null);
  assert.ok(!/Secret draft/.test(s.env.body.textContent));
});

test('failed owner authorization fails closed', async () => {
  for (const [name, who] of [
    ['network error', () => { throw { message: 'Failed to fetch' }; }],
    ['expired JWT', () => { throw { code: 'PGRST301', message: 'JWT expired' }; }],
    ['malformed answer', () => ({ is_owner: 'yes' })],
    ['null answer', () => null],
  ]) {
    const s = setup({ imap_admin_whoami: who }); s.env.addIMap();
    s.client.signIn(OWNER_A); await flush();
    assert.equal(s.gear().length, 0, name);
    assert.equal(await s.wired.open(), false, name);
    assert.equal(s.dash().length, 0, name);
  }

  // Ownership revoked after the button was shown: clicking re-checks and removes the button.
  let owner = true;
  const r = setup({ imap_admin_whoami: () => (owner ? WHO : { is_owner: false, sections: [] }) });
  r.env.addIMap(); r.client.signIn(OWNER_A); await flush();
  assert.equal(r.gear().length, 1);
  owner = false;
  await r.gear()[0].fire('click'); await flush();
  assert.equal(r.gear().length, 0); assert.equal(r.dash().length, 0);

  // Session expires while the dashboard is open: the next admin call fails closed.
  let expired = false;
  const e = setup({ imap_admin_ads_list: (u) => { if (expired) throw { code: 'PGRST301', message: 'JWT expired' }; return adsFor(u); } });
  e.env.addIMap(); e.client.signIn(OWNER_A); await flush();
  await e.wired.open('billboards'); await flush();
  expired = true;
  await e.dash()[0].querySelector('[data-section="billboards"]').fire('click'); await flush();
  assert.equal(e.dash().length, 0, 'dashboard closed'); assert.equal(e.gear().length, 0, 'entry removed');
  assert.ok(!/Secret draft/.test(e.env.body.textContent));
  assert.equal(e.wired._session().holdsProtectedState, false);
});

test('repeated account switching: at most one button, one observer, one auth subscription', async () => {
  const s = setup();
  // iMap not built yet → the entry waits on a MutationObserver.
  for (let i = 0; i < 25; i++) {
    s.client.signIn(i % 3 === 0 ? CITIZEN : i % 3 === 1 ? OWNER_A : OWNER_C); await flush();
    assert.ok(s.env.observers.size <= 1, `observers ${s.env.observers.size}`);
    if (i % 4 === 0) { s.client.signOut(); assert.equal(s.env.observers.size, 0, 'sign-out stops waiting for the iMap'); }
  }
  s.client.signIn(OWNER_A); await flush();
  s.env.addIMap(); await flush();
  assert.equal(s.gear().length, 1);
  assert.equal(s.env.observers.size, 0, 'observer disconnected once placed');
  for (let i = 0; i < 5; i++) { s.client.signIn(OWNER_A, i % 2 ? 'TOKEN_REFRESHED' : 'SIGNED_IN'); await flush(); }
  assert.equal(s.gear().length, 1, 'same user events do not duplicate the button');
  assert.equal(s.client.subscriptions(), 1);
});

test('sign-out before the iMap exists: a later iMap never receives a stale button', async () => {
  const s = setup();
  s.client.signIn(OWNER_A); await flush();
  assert.equal(s.env.observers.size, 1);
  s.client.signOut();
  assert.equal(s.env.observers.size, 0);
  s.env.addIMap(); await flush();
  assert.equal(s.gear().length, 0);
});

test('protected data cleanup: analytics and audit views are dropped and a reopen asks the server again', async () => {
  const s = setup({ imap_admin_analytics: () => ({ from_day: '2026-11-21', to_day: '2026-11-27', citizens_total: 4242, walking: { by_day: [], note: null }, encounters: { open_now: { approved: 9, approved_older_than_1_day: 1 }, by_category: {} }, categories: [], inventory: {}, billboards: { live: 0, scheduled: 0, disabled: 0, expired: 0, changes_in_window: 0 }, unavailable: [] }) });
  s.env.addIMap(); s.client.signIn(OWNER_A); await flush();
  await s.wired.open('analytics'); await flush();
  assert.match(s.env.body.textContent, /4,242/);
  s.client.signOut();
  assert.ok(!/4,242/.test(s.env.body.textContent));
  assert.equal(s.wired._session().holdsProtectedState, false);
  const n = s.client.whoamiCalls();
  s.client.signIn(OWNER_A); await flush();
  assert.equal(s.client.whoamiCalls(), n + 1, 'same owner signing back in is re-checked');
  await s.gear()[0].fire('click'); await flush();
  assert.equal(s.client.whoamiCalls(), n + 2, 'opening re-checks again');
  assert.equal(s.dash()[0].querySelectorAll('.imap-admin-tab').find((t) => t.matches('.active')).getAttribute('data-section'), 'overview', 'starts fresh, not on the previous section');
});

test('loading the script twice in a page registers one auth listener', () => {
  const env = makeEnv();
  const client = makeClient();
  const src = fs.readFileSync(path.join(__dirname, '../admin/imap-admin.js'), 'utf8');
  const ctx = vm.createContext({ document: env.document, MutationObserver: env.window.MutationObserver, crypto: env.window.crypto, TYRANNY_SUPABASE: client });
  ctx.window = ctx;
  vm.runInContext(src, ctx); vm.runInContext(src, ctx);
  assert.equal(client.subscriptions(), 1);
  assert.equal(typeof ctx.TyrannyIMapAdmin.registerSection, 'function');
});

test('createAdmin without the integration hook keeps the previous behaviour for denied sections', async () => {
  const d = { createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), body: new El('body') };
  const admin = A.createAdmin({ document: d, host: d.body, rpc: async (fn) => { if (fn === 'imap_admin_whoami') return WHO; throw Object.assign(new Error('x'), { code: '42501' }); } });
  admin.registerSection(A.overviewSection());
  assert.equal(await admin.open('overview'), true);
  assert.match(d.body.querySelector('.imap-admin-error').textContent, /do not have access/);
  admin.reset();
  assert.equal(d.body.childNodes.length, 0); assert.equal(admin._holdsProtectedState(), false);
  assert.ok(A.isAccessLost({ status: 401 }) && A.isAccessLost({ code: 'PGRST301' }) && !A.isAccessLost({ code: '40001' }));
});

test('a mutation answered after an account switch triggers no follow-up requests or refreshes', async () => {
  const slowCreate = deferred();
  let refreshes = 0;
  const s = setup({ imap_admin_ad_create: () => slowCreate.p });
  s.env.window.TyrannyBillboards = { stop() {}, start() { refreshes++; } };
  s.env.window.TyrannyIMap = { isOpen: () => true };
  s.env.addIMap(); s.client.signIn(OWNER_A); await flush();
  await s.wired.open('billboards'); await flush();
  const form = s.env.body.querySelector('[data-editor="new"]');
  form.querySelector('[name="title"]').value = 'Street fair';
  form.querySelector('[name="reason"]').value = 'Announce the fair';
  void form.querySelectorAll('button').at(-1).fire('click'); await flush();
  assert.ok(s.client.calls.some((c) => c.fn === 'imap_admin_ad_create' && c.user === OWNER_A));
  s.client.signIn(OWNER_C); await flush();
  const mark = s.client.calls.length;
  slowCreate.resolve({ ad: {} }); await flush();
  assert.deepEqual(s.client.calls.slice(mark).map((c) => c.fn), [], 'old closure made no new requests under the new account');
  assert.equal(refreshes, 0, 'no public billboard refresh from the stale response');
});

test('conflicts: PT409 (current) and 40001 (legacy) are both recognised and show the server message', () => {
  assert.ok(A.isConflict({ code: 'PT409' }) && A.isConflict({ code: '40001' }) && !A.isConflict({ code: '42501' }) && !A.isConflict(null));
  assert.equal(A.errorMessage({ code: 'PT409', message: 'This tip was changed by someone else. Reload before saving.' }), 'This tip was changed by someone else. Reload before saving.');
});
