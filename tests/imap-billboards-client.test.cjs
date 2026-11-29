// iMap Phase 9 billboards — client module tests (tiny fake SVG DOM, fake timers, no network).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../imap/imap-billboards.js');
const { CLOCK } = require('../imap/imap.js');
const { IMAP_SCRIPTS } = require('../imap/imap-loader.js');

/* ---- minimal DOM ---- */
class Node {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.childNodes = []; this.parentNode = null; this._text = ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  get classList() { const c = (this.attrs.class || '').split(/\s+/); return { contains: (x) => c.includes(x) }; }
  appendChild(n) { n.parentNode = this; this.childNodes.push(n); return n; }
  removeChild(n) { this.childNodes = this.childNodes.filter((x) => x !== n); n.parentNode = null; return n; }
  set textContent(v) { this._text = String(v); }
  get textContent() { return this._text + this.childNodes.map((c) => c.textContent).join(''); }
  set innerHTML(v) { throw new Error('innerHTML must never be used'); }
  querySelector(sel) { const id = sel.replace(/^#/, ''); const walk = (n) => (n.attrs.id === id ? n : n.childNodes.map(walk).find(Boolean)); return walk(this) || null; }
  visible() { return this.childNodes.filter((n) => n.getAttribute('display') !== 'none'); }
}
function buildScreens() {
  // Mirrors imap.js drawBillboards(): screen rect + placeholder texts (+ colour bar).
  const doc = { createElementNS: (_, tag) => new Node(tag), hidden: false, ls: new Map(),
    addEventListener(t, f) { this.ls.set(t, [...(this.ls.get(t) || []), f]); }, removeEventListener(t, f) { this.ls.set(t, (this.ls.get(t) || []).filter((x) => x !== f)); },
    fire(t) { (this.ls.get(t) || []).forEach((f) => f()); }, count() { return [...this.ls.values()].reduce((n, a) => n + a.length, 0); } };
  const root = new Node('section');
  const mk = (id, items) => { const g = new Node('g'); g.setAttribute('id', id); root.appendChild(g);
    const r = new Node('rect'); r.setAttribute('class', 'screen'); g.appendChild(r);
    for (const [cls, text] of items) { const t = new Node('text'); if (cls) t.setAttribute('class', cls); t.textContent = text; g.appendChild(t); }
    return g; };
  const pres = mk('imPresContent', [[null, 'THE PRESIDENT'], ['pres-line1', 'Awaiting official'], ['pres-line2', 'election results'], ['bar', '']]);
  const ad = mk('imAdContent', [[null, 'COMMUNITY'], [null, 'BILLBOARD'], ['ad-line', 'Your ad here soon']]);
  return { doc, root, pres, ad };
}
function harness({ payloads = [], fail = 0, serverStart = Date.UTC(2026, 10, 27, 12, 0, 0), imageBase = null, clockSkew = 0 } = {}) {
  const T = { t: serverStart, timers: new Map(), id: 1, calls: [], fail, payloads: [...payloads] };
  const s = buildScreens();
  const win = { ls: new Map(), addEventListener(t, f) { this.ls.set(t, [...(this.ls.get(t) || []), f]); }, removeEventListener(t, f) { this.ls.set(t, (this.ls.get(t) || []).filter((x) => x !== f)); }, fire(t) { (this.ls.get(t) || []).forEach((f) => f()); }, count() { return [...this.ls.values()].reduce((n, a) => n + a.length, 0); } };
  const store = new Map();
  const bb = B.createBillboards({
    rpc: async (etag) => { T.calls.push(etag); if (T.fail > 0) { T.fail--; throw new Error('offline'); }
      const p = T.payloads.length > 1 ? T.payloads.shift() : T.payloads[0]; return typeof p === 'function' ? p(etag, T.t) : { ...p, server_now_ms: T.t }; },
    now: () => T.t + clockSkew,
    gameTime: (ms) => CLOCK.gameTime(ms),
    imageBase,
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    setTimeout: (fn, ms) => { const id = T.id++; T.timers.set(id, { fn, at: T.t + ms }); return id; },
    clearTimeout: (id) => T.timers.delete(id),
    document: s.doc, window: win,
  });
  const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
  const advance = async (ms) => { const end = T.t + ms; for (;;) { const [id, d] = [...T.timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0] || []; if (!d) break; T.t = d.at; T.timers.delete(id); d.fn(); await flush(); } T.t = end; await flush(); };
  return { T, s, bb, win, store, flush, advance };
}
const H = 3600e3;
const ad = (id, title, o = {}) => ({ id, kind: o.kind || 'announcement', title, body: o.body ?? '', image_path: o.img ?? null, image_path_night: o.night ?? null,
  destination_type: o.destinationType || 'none', destination_key: o.destinationKey ?? null, starts_at_ms: o.start ?? 0, ends_at_ms: o.end ?? null, version: 1 });
const payload = (ads, o = {}) => ({ etag: o.etag || 'e1', rotation_seconds: o.rot ?? 12, ads, president: o.pres || { state: 'vacant' }, next_change_ms: o.next ?? null });
const shownTitle = (s) => { const g = s.ad.childNodes.find((n) => n.getAttribute('data-live') === '1'); return g ? g.childNodes.filter((n) => n.tag === 'text').map((n) => n.textContent) : null; };

test('image processing center-crops to the billboard ratio, produces bounded WebP, and derives public storage URLs from HTTPS config', async () => {
  const draws = [], canvas = { width: 0, height: 0, getContext: () => ({ drawImage: (...args) => draws.push(args) }),
    toBlob: (done, type) => done(new Blob(['compressed'], { type })) };
  const image = { width: 1440, height: 980, close() { this.closed = true; } };
  const prepared = await B.prepareBillboardImage({ type: 'image/png' }, { decode: async () => image, createCanvas: () => canvas });
  assert.equal(prepared.type, 'image/webp'); assert.equal(prepared.extension, 'webp');
  assert.deepEqual([prepared.width, prepared.height], [1440, 980]); assert.ok(prepared.blob.size <= 524288);
  assert.equal(image.closed, true); assert.equal(draws.length, 1);
  await assert.rejects(B.prepareBillboardImage({ type: 'image/svg+xml' }), /PNG, JPEG or WebP/);
  let crop;
  const square = { width: 100, height: 100, close() {} };
  const cropped = await B.prepareBillboardImage({ type: 'image/jpeg' }, { decode: async () => square,
    createCanvas: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: (...args) => { crop = args.slice(1, 5); } }),
      toBlob: (done, type) => done(new Blob(['cropped'], { type })) }) });
  assert.deepEqual(crop, [0, 16, 100, 68]);
  assert.equal(cropped.width / cropped.height, 72 / 49);
  assert.equal(B.publicImageBase('https://example.test/project/'), 'https://example.test/project/storage/v1/object/public/imap-billboards');
  assert.equal(B.publicImageBase('http://example.test'), null);
});

test('loading and empty states keep the existing placeholder artwork', async () => {
  const h = harness({ payloads: [payload([])] });
  h.bb.start(h.s.root);
  assert.equal(h.s.ad.getAttribute('data-state'), 'loading');
  await h.flush();
  assert.equal(h.s.ad.getAttribute('data-state'), 'empty');
  assert.equal(h.s.ad.visible().length, 4, 'screen + 3 placeholder texts visible');
  assert.equal(h.s.pres.getAttribute('data-state'), 'vacant');
  assert.match(h.s.pres.textContent, /Awaiting official.*election results/);
  assert.equal(h.T.timers.size, 1, 'only the 15-minute refresh timer (no rotation for an empty inventory)');
  h.bb.stop();
});

test('rotation is the same on every device and advances on shared slots', async () => {
  const ads = [ad('a', 'Alpha'), ad('b', 'Bravo'), ad('c', 'Charlie')];
  const views = [0, 5 * 60e3, -3 * H].map(async (skew) => {        // three devices with different clocks
    const h = harness({ payloads: [payload(ads)], clockSkew: skew }); h.bb.start(h.s.root); await h.flush(); return h;
  });
  const hs = await Promise.all(views);
  const pick = (h) => h.bb.view().ad.title;
  assert.equal(new Set(hs.map(pick)).size, 1, 'same ad everywhere (server time from the response)');
  const first = pick(hs[0]);
  assert.equal(first, ['Alpha', 'Bravo', 'Charlie'][Math.floor(hs[0].T.t / 12000) % 3]);
  await hs[0].advance(B.msToNextSlot(hs[0].T.t, 12) + 25);
  assert.notEqual(pick(hs[0]), first, 'next slot shows the next ad');
  assert.deepEqual(shownTitle(hs[0].s).slice(1, 2), [pick(hs[0])]);
  hs.forEach((h) => h.bb.stop());
  assert.equal(B.rotationIndex(1e12, 12, 0), -1);
  for (let k = 0; k < 50; k++) { const t = 1.7e12 + k * 7777; assert.equal(B.rotationIndex(t, 12, 5), Math.floor(t / 12000) % 5); }
});

test('disabled/expired/future ads never show, even from stale cache; schedule edges are exact', async () => {
  const t0 = Date.UTC(2026, 10, 27, 12, 0, 0);
  const ads = [ad('x', 'Ends soon', { end: t0 + 1000 }), ad('y', 'Later', { start: t0 + 60e3 })];
  const h = harness({ payloads: [payload(ads, { rot: 120 })], serverStart: t0 });
  h.bb.start(h.s.root); await h.flush();
  assert.equal(h.bb.view().ad.title, 'Ends soon');
  await h.advance(60e3 + 50);                                          // past the end; at the next start
  assert.equal(h.bb.view().ad.title, 'Later');
  assert.deepEqual(B.liveAds([{ startsAt: 10, endsAt: 20 }], 20), [], 'end is exclusive');
  assert.equal(B.liveAds([{ startsAt: 10, endsAt: 20 }], 10).length, 1, 'start is inclusive');
  h.bb.stop();
});

test('network failure uses the cache, retries with backoff, and reconnect refreshes', async () => {
  const good = payload([ad('a', 'Cached ad')], { etag: 'g1' });
  const h1 = harness({ payloads: [good] });
  h1.bb.start(h1.s.root); await h1.flush(); h1.bb.stop();
  const h = harness({ payloads: [payload([ad('b', 'Fresh ad')], { etag: 'g2' })], fail: 2 });
  for (const [k, v] of h1.store) h.store.set(k, v);                   // same browser storage
  h.bb.start(h.s.root); await h.flush();
  assert.equal(h.bb.state(), 'stale'); assert.equal(h.bb.view().ad.title, 'Cached ad');
  const n = h.T.calls.length;
  await h.advance(10000); assert.equal(h.T.calls.length, n + 1, 'retry after 10 s');
  h.win.fire('online'); await h.flush();
  assert.equal(h.bb.view().ad.title, 'Fresh ad'); assert.equal(h.bb.state(), 'ready');
  h.bb.stop();
  const h2 = harness({ payloads: [good], fail: 99 });                  // no cache, no network
  h2.bb.start(h2.s.root); await h2.flush();
  assert.equal(h2.bb.state(), 'failed'); assert.equal(h2.s.ad.getAttribute('data-state'), 'loading');
  h2.bb.stop();
});

test('etag not_modified keeps data; visibility refetches only after 60 s', async () => {
  const p = payload([ad('a', 'Same')], { etag: 'same' });
  const h = harness({ payloads: [p, (etag) => ({ not_modified: true, etag, server_now_ms: 0, next_change_ms: null })] });
  h.bb.start(h.s.root); await h.flush();
  h.s.doc.fire('visibilitychange'); await h.flush();
  assert.equal(h.T.calls.length, 1, 'no refetch within 60 s');
  await h.advance(61e3);
  h.s.doc.fire('visibilitychange'); await h.flush();
  assert.deepEqual(h.T.calls, [null, 'same']);
  assert.equal(h.bb.view().ad.title, 'Same');
  h.bb.stop();
});

test('day and night presentation (night image only at night; class switch)', async () => {
  const day = 'ads/0b6e3c3e-1d2f-4a8b-9c7d-112233445566.webp', night = 'ads/9b6e3c3e-1d2f-4a8b-9c7d-112233445566.png';
  const noon = CLOCK.EPOCH_UTC_MS + 2 * H, midnight = CLOCK.EPOCH_UTC_MS + 4 * H * 10;      // game 12:00 / 00:00
  for (const [t, expectNight, file] of [[noon, false, day], [midnight, true, night]]) {
    const h = harness({ payloads: [payload([ad('a', 'Show', { img: day, night })])], serverStart: t, imageBase: 'https://cdn.example.test/storage/v1/object/public/imap-billboards' });
    h.bb.start(h.s.root); await h.flush();
    const g = h.s.ad.childNodes.find((n) => n.getAttribute('data-live') === '1');
    assert.equal(/night/.test(g.getAttribute('class')), expectNight);
    const img = g.childNodes.find((n) => n.tag === 'image');
    assert.equal(img.getAttribute('href'), `https://cdn.example.test/storage/v1/object/public/imap-billboards/${file}`);
    h.bb.stop();
  }
  const h = harness({ payloads: [payload([ad('a', 'Text only', { img: day })])] });     // no storage base → text only
  h.bb.start(h.s.root); await h.flush();
  assert.equal(h.s.ad.childNodes.find((n) => n.getAttribute('data-live') === '1').childNodes.some((n) => n.tag === 'image'), false);
  h.bb.stop();
});

test('invalid or unsafe content is dropped; text is never parsed as markup', async () => {
  const bad = [
    { ...ad('1', '<script>alert(1)</script>') },                     // allowed as plain text, rendered literally
    ad('2', 'ok', { img: 'https://evil.example/x.webp' }), ad('3', 'ok', { img: 'javascript:alert(1)' }),
    ad('4', 'evil‮exe'), ad('5', 'x'.repeat(41)), { ...ad('6', 'ok'), kind: 'scam' },
    ad('7', 'ok', { start: 10, end: 5 }), ad('8', 'bell\u0007'), null, 'str',
  ];
  const n = B.normalize(payload(bad, { pres: { state: 'holder', name: 'Bad‮name' } }));
  assert.deepEqual(n.ads.map((a) => a.id), ['1']);
  assert.deepEqual(n.president, { state: 'vacant' }, 'unsafe officeholder name is never shown');
  const h = harness({ payloads: [payload([bad[0]])], imageBase: 'http://insecure.example' });
  h.bb.start(h.s.root); await h.flush();
  assert.ok(shownTitle(h.s).some((x) => x.includes('<script>')), 'rendered as literal text via textContent');
  assert.equal(B.normalize({ ads: [] }), null, 'payload without etag rejected');
  assert.equal(h.bb.activate(), false, 'navigation is off by default');
  h.bb.stop();
  assert.equal(B.normalize(payload([], { rot: 1 })).rotationSeconds, 12, 'out-of-range rotation falls back');
  assert.deepEqual(B.wrap('Grand opening of the new community garden this weekend', 20, 2).length, 2);
});

test('catalog destinations are actionable while external ads carry only stable allowlist keys', async () => {
  let activated = null;
  const h = harness({ payloads: [payload([ad('linked', 'Local news', { destinationType: 'app', destinationKey: 'localnews' })])] });
  h.bb = B.createBillboards({ rpc: async () => ({ ...payload([ad('linked', 'Local news', { destinationType: 'app', destinationKey: 'localnews' })]), server_now_ms: h.T.t }),
    now: () => h.T.t, document: h.s.doc, window: h.win, setTimeout: () => 1, clearTimeout: () => {},
    navigate: (destination) => { activated = destination; return true; } });
  h.bb.start(h.s.root); await h.flush();
  assert.deepEqual(h.bb.view().ad.destination, { type: 'app', key: 'localnews' });
  assert.equal(h.bb.activate(), true);
  assert.deepEqual(activated, { type: 'app', key: 'localnews' });
  h.bb.stop();
  assert.deepEqual(B.validAd({ ...ad('linked', 'Website'), destination_type: 'external', destination_key: 'site' }).destination, { type: 'external', key: 'site' });
  assert.equal(B.validAd({ ...ad('bad', 'Unsafe'), destination_type: 'external', destination_key: 'https://example.com/' }), null);
});

test('president: certified holder replaces only the vacancy lines; vacancy restores them', async () => {
  const h = harness({ payloads: [payload([], { pres: { state: 'holder', name: 'Walker A' }, etag: 'p1' }), payload([], { etag: 'p2' })] });
  h.bb.start(h.s.root); await h.flush();
  assert.equal(h.s.pres.getAttribute('data-state'), 'holder');
  const vis = h.s.pres.visible().map((n) => n.textContent);
  assert.ok(vis.includes('THE PRESIDENT') && vis.includes('Walker A') && !vis.includes('Awaiting official'));
  h.win.fire('online'); await h.flush();
  assert.equal(h.s.pres.getAttribute('data-state'), 'vacant');
  assert.ok(h.s.pres.visible().map((n) => n.textContent).includes('Awaiting official'));
  h.bb.stop();
});

test('stop removes every timer and listener; start twice is harmless; no work after stop', async () => {
  const h = harness({ payloads: [payload([ad('a', 'A'), ad('b', 'B')])] });
  h.bb.start(h.s.root); h.bb.start(h.s.root); await h.flush();
  assert.deepEqual(h.bb._timers(), { rotate: true, refresh: true, listeners: 2 });
  h.bb.stop();
  assert.equal(h.T.timers.size, 0); assert.equal(h.s.doc.count() + h.win.count(), 0);
  const n = h.T.calls.length; await h.advance(3 * B.REFRESH_MS); assert.equal(h.T.calls.length, n);
  const none = B.createBillboards({ rpc: async () => payload([]), document: h.s.doc, window: h.win, storage: null,
    setTimeout: () => assert.fail('no timers without screens'), clearTimeout() {} });
  none.start(new Node('section'));                                     // renderer not built: nothing happens
});

test('compatible with the existing renderer and integration hooks', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'imap', 'imap.js'), 'utf8');
  for (const s of ["'imPresContent'", "'imAdContent'", "class: 'screen'", "class: 'pres-line1'", "class: 'pres-line2'", 'Awaiting official', 'election results', 'Your ad here soon'])
    assert.ok(src.includes(s), `renderer still provides ${s}`);
  assert.match(src, /TyrannyBillboards\?\.start\(root\)/); assert.match(src, /TyrannyBillboards\?\.stop\(\)/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /<script defer src="\.\/imap\/imap-loader\.js"><\/script>/);
  assert.ok(IMAP_SCRIPTS.indexOf('imap/imap-billboards.js') < IMAP_SCRIPTS.indexOf('imap/imap.js'));
});
