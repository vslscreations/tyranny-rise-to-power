// iMap Phase 10 Control Center — dashboard tests: fake DOM, mocked RPCs, and an end-to-end run
// against the real admin + Phase 9 migrations in PGlite (owner and ordinary citizen).
const test = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const A = require('../admin/imap-admin.js');
const BB = require('../admin/imap-admin-billboards.js');
const { adminSchemaSql, IDS } = require('./helpers/imap-admin-env.cjs');

/* ---- minimal DOM ---- */
class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.attributes = {}; this.childNodes = []; this.parentNode = null; this._t = ''; this.ls = {}; this.value = ''; }
  setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'value') this.value = String(v); }
  getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; }
  removeAttribute(k) { delete this.attributes[k]; }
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
const doc = () => ({ createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), body: new El('body') });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function mockAdmin(handlers) {
  const d = doc(); const calls = []; let refreshed = 0;
  const admin = A.createAdmin({ document: d, host: d.body, refreshPublicBillboards: () => { refreshed++; },
    rpc: async (fn, args) => { calls.push([fn, args]); const r = handlers[fn]; if (!r) throw Object.assign(new Error('denied'), { code: '42501' }); return typeof r === 'function' ? r(args) : r; } });
  admin.registerSection(A.overviewSection()); admin.registerSection(A.auditSection()); admin.registerSection(BB.billboardsSection());
  return { d, admin, calls, refreshed: () => refreshed };
}
const OWNER = { is_owner: true, sections: ['overview', 'billboards', 'audit'] };
const AD = (o = {}) => ({ id: o.id || '11111111-1111-4111-8111-111111111111', kind: 'announcement', title: o.title || 'Town hall', body: o.body ?? '', starts_at: '2026-11-27T10:00:00Z', ends_at: null, enabled: !!o.enabled, sort_order: 1, version: o.version || 3, status: o.status || 'disabled' });

test('non-owners get nothing: open() refuses and only whoami is called', async () => {
  const m = mockAdmin({ imap_admin_whoami: { is_owner: false, sections: [] } });
  assert.equal(await m.admin.open(), false);
  assert.equal(m.d.body.childNodes.length, 0);
  assert.deepEqual(m.calls.map((c) => c[0]), ['imap_admin_whoami']);
  const m2 = mockAdmin({});                                       // whoami itself denied/failing
  assert.equal(await m2.admin.open(), false);
});

test('owner shell lists every section; unfinished sections are marked unavailable with no controls or numbers', async () => {
  const m = mockAdmin({ imap_admin_whoami: OWNER, imap_admin_overview: { ads: { live: 2, scheduled: 1, disabled: 0, expired: 0 }, rotation_seconds: 12, audit_entries: 4 } });
  assert.equal(await m.admin.open(), true);
  const tabs = m.d.body.querySelectorAll('[data-section]');
  assert.deepEqual(tabs.map((t) => t.getAttribute('data-section')), ['overview', 'encounters', 'economy', 'walking', 'citizens', 'buildings', 'billboards', 'events', 'tips', 'analytics', 'audit']);
  assert.deepEqual(tabs.filter((t) => !t.matches('.unavailable')).map((t) => t.getAttribute('data-section')), ['overview', 'billboards', 'audit']);
  assert.match(m.d.body.querySelector('[data-section-body="overview"]').textContent, /Live ads2/);
  for (const id of ['encounters', 'economy', 'walking', 'citizens', 'buildings', 'analytics']) {
    await m.admin.show(id);
    const u = m.d.body.querySelector(`[data-unavailable="${id}"]`);
    assert.ok(u, id); assert.equal(u.querySelectorAll('button').length + u.querySelectorAll('input').length, 0);
    assert.ok(!/\d/.test(u.textContent), `no numbers shown for ${id}`);
  }
  assert.ok(!m.calls.some(([fn]) => /economy|encounter|walk|presence|chat/.test(fn)), 'no calls for unavailable sections');
  m.admin.close(); assert.equal(m.d.body.childNodes.length, 0);
});

test('a section that the server rejects shows only a generic error', async () => {
  const m = mockAdmin({ imap_admin_whoami: OWNER });
  await m.admin.open('overview');
  assert.match(m.d.body.querySelector('.imap-admin-error').textContent, /do not have access/);
});

test('create: client validation first, then one audited request with a reason and a fresh request id', async () => {
  let created = null;
  const m = mockAdmin({ imap_admin_whoami: OWNER, imap_admin_ads_list: () => ({ list_etag: 'e', rotation_seconds: 12, ads: created ? [created] : [] }),
    imap_admin_ad_create: (a) => { created = AD({ title: a.p_ad.title }); return { ad: created }; } });
  await m.admin.open('billboards');
  const form = m.d.body.querySelector('[data-editor="new"]');
  const field = (n) => form.querySelector(`[name="${n}"]`);
  const submit = form.querySelectorAll('button').at(-1);
  field('title').value = ''; await submit.fire('click');
  assert.ok(!m.calls.some(([fn]) => fn === 'imap_admin_ad_create'), 'invalid draft never reaches the server');
  assert.match(m.d.body.querySelector('.imap-admin-msg').textContent, /Title must be/);
  field('title').value = 'Street fair'; field('reason').value = 'no'; await submit.fire('click');
  assert.match(m.d.body.querySelector('.imap-admin-msg').textContent, /reason/i);
  field('reason').value = 'Announce the fair'; await submit.fire('click'); await flush();
  const [, args] = m.calls.find(([fn]) => fn === 'imap_admin_ad_create');
  assert.equal(args.p_ad.title, 'Street fair'); assert.equal(args.p_enabled, false); assert.equal(args.p_reason, 'Announce the fair');
  assert.match(args.p_request_id, UUID); assert.ok(args.p_ad.starts_at);
  assert.equal(m.refreshed(), 1, 'public billboard refresh requested');
  assert.ok(m.d.body.querySelector('[data-ad]'));
  const pv = form.querySelector('.imap-admin-preview');
  assert.ok(pv, 'preview rendered');
});

test('edit sends only changed fields with the expected version; conflicts reload the list', async () => {
  let version = 3, conflict = true;
  const m = mockAdmin({ imap_admin_whoami: OWNER, imap_admin_ads_list: () => ({ list_etag: 'e', rotation_seconds: 12, ads: [AD({ version })] }),
    imap_admin_ad_update: (a) => { if (conflict) { conflict = false; version = 4; throw Object.assign(new Error('This advertisement was changed by someone else. Reload and try again.'), { code: '40001' }); } return { ad: AD({ version: 5 }) }; } });
  await m.admin.open('billboards');
  await m.d.body.querySelectorAll('button').find((b) => b.textContent === 'Edit').fire('click');
  const form = m.d.body.querySelector('[data-editor="11111111-1111-4111-8111-111111111111"]');
  form.querySelector('[name="title"]').value = 'Town hall tonight';
  form.querySelector('[name="reason"]').value = 'Fix the title';
  await form.querySelectorAll('button').at(-1).fire('click'); await flush();
  const upd = m.calls.filter(([fn]) => fn === 'imap_admin_ad_update');
  assert.deepEqual(upd[0][1].p_changes, { title: 'Town hall tonight' }); assert.equal(upd[0][1].p_expected_version, 3);
  assert.match(m.d.body.querySelector('.imap-admin-msg').textContent, /changed by someone else/);
  assert.ok(m.calls.filter(([fn]) => fn === 'imap_admin_ads_list').length >= 2, 'reloaded after conflict');
});

test('billboard destinations are selected from stable internal keys and require an audit reason', async () => {
  let destinationCall = null;
  const m = mockAdmin({ imap_admin_whoami: OWNER,
    imap_admin_ads_list: { list_etag: 'e', rotation_seconds: 12, ads: [AD()] },
    imap_admin_ad_destination_set: (args) => { destinationCall = args; return { ad: AD() }; } });
  await m.admin.open('billboards');
  const row = m.d.body.querySelector('[data-ad="11111111-1111-4111-8111-111111111111"]');
  const destination = row.querySelector('[data-destination="11111111-1111-4111-8111-111111111111"]');
  destination.value = 'app:localnews';
  await row.querySelectorAll('button').find((button) => button.textContent === 'Save destination').fire('click');
  assert.equal(destinationCall, null, 'destination is not sent without a reason');
  m.d.body.querySelector('[name="list-reason"]').value = 'Link the local news app';
  await row.querySelectorAll('button').find((button) => button.textContent === 'Save destination').fire('click');
  assert.equal(destinationCall.p_type, 'app');
  assert.equal(destinationCall.p_key, 'localnews');
  assert.equal(destinationCall.p_expected_version, 3);
  assert.equal(destinationCall.p_reason, 'Link the local news app');
});

test('list actions need a reason; reorder sends the full permutation and list etag', async () => {
  const ads = [AD({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'One' }), AD({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', title: 'Two' })];
  const m = mockAdmin({ imap_admin_whoami: OWNER, imap_admin_ads_list: { list_etag: 'L1', rotation_seconds: 12, ads }, imap_admin_ads_reorder: { order: [] }, imap_admin_ad_set_enabled: { ad: ads[0] } });
  await m.admin.open('billboards');
  const down = m.d.body.querySelectorAll('button').find((b) => b.textContent === '↓');
  await down.fire('click');
  assert.ok(!m.calls.some(([fn]) => fn === 'imap_admin_ads_reorder'), 'no reason → no request');
  m.d.body.querySelector('[name="list-reason"]').value = 'Promote the second ad';
  await m.d.body.querySelectorAll('button').find((b) => b.textContent === '↓').fire('click'); await flush();
  const [, r] = m.calls.find(([fn]) => fn === 'imap_admin_ads_reorder');
  assert.deepEqual(r.p_ids, [ads[1].id, ads[0].id]); assert.equal(r.p_list_etag, 'L1'); assert.match(r.p_request_id, UUID);
  await m.d.body.querySelectorAll('button').find((b) => b.textContent === 'Enable').fire('click'); await flush();
  const [, e] = m.calls.find(([fn]) => fn === 'imap_admin_ad_set_enabled');
  assert.equal(e.p_enabled, true); assert.equal(e.p_expected_version, 3);
});

test('ad text is rendered as plain text (markup is never interpreted)', async () => {
  const m = mockAdmin({ imap_admin_whoami: OWNER, imap_admin_ads_list: { list_etag: 'e', rotation_seconds: 12, ads: [AD({ title: '<img src=x onerror=alert(1)>' })] } });
  await m.admin.open('billboards');
  assert.ok(m.d.body.querySelector('[data-ad]').textContent.includes('<img src=x onerror=alert(1)>'));
});

test('image upload attaches the versioned owner path and removes the upload if the RPC fails', async () => {
  const uploaded = [], removed = [], calls = [];
  const storage = {
    async upload(path, blob, options) { uploaded.push({ path, blob, options }); return { data: { path }, error: null }; },
    async remove(paths) { removed.push(paths); return { data: paths, error: null }; },
  };
  let request = 0;
  const newRequestId = () => `11111111-1111-4111-8111-${String(++request).padStart(12, '0')}`;
  const prepared = { blob: new Blob(['image']), type: 'image/webp', extension: 'webp' };
  const ad = AD({ version: 7 });
  const result = await BB.uploadAndAttachImage({ storage, ad, variant: 'night', file: {}, reason: 'Update artwork', newRequestId,
    prepare: async () => prepared, rpc: async (fn, args) => { calls.push([fn, args]); return { ad }; } });
  assert.equal(result.path, uploaded[0].path);
  assert.equal(uploaded[0].options.contentType, 'image/webp'); assert.equal(uploaded[0].options.upsert, false);
  assert.equal(calls[0][0], 'imap_admin_ad_attach_image');
  assert.deepEqual(calls[0][1], { p_id: ad.id, p_expected_version: 7, p_variant: 'night', p_image_path: result.path,
    p_reason: 'Update artwork', p_request_id: '11111111-1111-4111-8111-000000000002' });
  assert.deepEqual(removed, []);
  const failure = new Error('RPC failed');
  await assert.rejects(BB.uploadAndAttachImage({ storage, ad, variant: 'day', file: {}, reason: 'Retry artwork', newRequestId,
    prepare: async () => prepared, rpc: async () => { throw failure; } }), (error) => error === failure);
  assert.deepEqual(removed, [[uploaded[1].path]]);
  await assert.rejects(BB.uploadAndAttachImage({ storage, ad, variant: 'day', file: {}, reason: 'Oversized image', newRequestId,
    prepare: async () => ({ ...prepared, blob: new Blob([Buffer.alloc(524289)] ) }), rpc: async () => assert.fail('must not attach') }), /larger than 512 KB/);
  assert.equal(uploaded.length, 2, 'invalid processed output is rejected before upload');
});

test('pure helpers: validation, diffs, moves, local time conversion, request ids, section states', () => {
  const ok = BB.validateDraft({ kind: 'event', title: 'Fair', body: '', starts: '2026-12-01T10:00', ends: '' });
  assert.ok(ok.ok); assert.equal(ok.fields.ends_at, null);
  for (const bad of [{ kind: 'x' }, { title: ' x' }, { title: 'x'.repeat(41) }, { body: 'y'.repeat(121) }, { title: 'a‮b' },
    { starts: '' }, { starts: 'nope' }, { ends: '2026-11-30T10:00' }]) {
    assert.equal(BB.validateDraft({ kind: 'event', title: 'Fair', body: '', starts: '2026-12-01T10:00', ends: '', ...bad }).ok, false, JSON.stringify(bad));
  }
  assert.deepEqual(BB.diffFields(AD(), { kind: 'announcement', title: 'Town hall', body: '', starts_at: '2026-11-27T10:00:00.000Z', ends_at: null }), {});
  assert.deepEqual(BB.diffFields(AD(), { kind: 'event', title: 'Town hall', body: '', starts_at: '2026-11-27T10:00:00Z', ends_at: '2026-11-28T10:00:00.000Z' }), { kind: 'event', ends_at: '2026-11-28T10:00:00.000Z' });
  assert.deepEqual(BB.moved(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c']); assert.equal(BB.moved(['a'], 0, -1), null);
  const iso = '2026-11-27T18:45:00.000Z';
  assert.equal(BB.fromLocalInput(BB.toLocalInput(iso)), iso);
  assert.match(A.newRequestId({ getRandomValues: (b) => b.fill(7) }), UUID);
  assert.deepEqual(A.sectionStates(['overview', 'economy'], new Set(['overview'])).filter((s) => s.available).map((s) => s.id), ['overview'],
    'a section is available only when the server reports it AND it is implemented');
  assert.equal(A.validReason('   abc  '), null); assert.equal(A.validReason('  valid reason '), 'valid reason');
});

test('end to end against the real migrations: owner manages ads; a citizen calling the same code gets nothing', async () => {
  const db = await PGlite.create();
  for (const sql of adminSchemaSql()) await db.exec(sql);
  const rpcAs = (user) => async (fn, args) => {
    const keys = Object.keys(args || {});
    const casts = { p_ad: '::jsonb', p_changes: '::jsonb', p_request_id: '::uuid', p_id: '::uuid', p_ids: '::uuid[]' };
    const sql = `SELECT public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}${casts[k] || ''}`).join(', ')}) AS v`;
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user]);
    await db.exec('SET ROLE authenticated');
    try { return (await db.query(sql, keys.map((k) => (k === 'p_ad' || k === 'p_changes' ? JSON.stringify(args[k]) : args[k])))).rows[0].v; }
    catch (e) { throw Object.assign(new Error(e.message), { code: e.code }); }
    finally { await db.exec('RESET ROLE'); }
  };
  const build = (user) => { const d = doc(); const a = A.createAdmin({ document: d, host: d.body, rpc: rpcAs(user) });
    a.registerSection(A.overviewSection()); a.registerSection(A.auditSection()); a.registerSection(BB.billboardsSection()); return { a, d }; };

  const citizen = build(IDS.UB);
  assert.equal(await citizen.a.open('billboards'), false);
  assert.equal(citizen.d.body.childNodes.length, 0);
  await assert.rejects(rpcAs(IDS.UB)('imap_admin_ads_list', {}), (e) => e.code === '42501', 'manual RPC as a citizen is denied');

  const owner = build(IDS.UA);
  assert.equal(await owner.a.open('billboards'), true);
  const form = owner.d.body.querySelector('[data-editor="new"]');
  form.querySelector('[name="title"]').value = 'Grand opening';
  form.querySelector('[name="body"]').value = 'Visit the new market';
  form.querySelector('[name="starts"]').value = BB.toLocalInput(new Date(Date.now() - 3600e3).toISOString());
  form.querySelector('[name="reason"]').value = 'First community ad';
  await form.querySelectorAll('button').at(-1).fire('click'); await flush();
  assert.match(owner.d.body.querySelector('.imap-admin-msg').textContent, /created/i);
  assert.equal(owner.d.body.querySelector('[data-ad]').getAttribute('data-status'), 'disabled');
  owner.d.body.querySelector('[name="list-reason"]').value = 'Launch the ad';
  await owner.d.body.querySelectorAll('button').find((b) => b.textContent === 'Enable').fire('click'); await flush();
  assert.equal(owner.d.body.querySelector('[data-ad]').getAttribute('data-status'), 'live');
  const pub = await rpcAs(IDS.UB)('imap_get_billboards', { p_etag: null });
  assert.deepEqual(pub.ads.map((x) => x.title), ['Grand opening'], 'Phase 9 public contract unchanged and reflects the change');
  await owner.a.show('audit');
  const items = owner.d.body.querySelectorAll('[data-audit]');
  assert.equal(items.length, 2); assert.match(items[0].textContent, /ad\.enable/); assert.match(items[0].textContent, /Launch the ad/);
  await db.close();
});
