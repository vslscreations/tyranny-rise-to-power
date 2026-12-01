// TEST-ONLY: renders the real game UI (index.html + app.js + scipt.css) with a mocked Supabase
// client and checks the Basic Apartment scenarios; writes screenshots + results.
//   node tools/asset-art/verify/verify-basic-apartment.mjs [repoRoot] [outDir] [label]
// No network: supabase-js and supabase-config.js are replaced by local stand-ins.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../renderer3d/test/harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.argv[2] || path.join(HERE, '../../..'));
const OUT = path.resolve(process.argv[3] || path.join(HERE, 'out'));
const LABEL = process.argv[4] || 'after';
fs.mkdirSync(OUT, { recursive: true });
const MOCK = fs.readFileSync(path.join(HERE, 'supabase-mock.js'), 'utf8');
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.jpg': 'image/jpeg' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/' || url === '/index.html') {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<script[^>]*supabase-js[^>]*><\/script>/, '<script src="/__mock.js"></script>');
    res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(html);
  }
  if (url === '/__mock.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(MOCK); }
  if (url === '/supabase-config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end('/* harness: no project */'); }
  const file = path.join(ROOT, url);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(d); });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + JSON.stringify(detail).slice(0, 220) : ''}`); };

// Catalog rows as stored today (pre-migration names) — the client must not depend on the DB rename.
const CATALOG = [
  { id: 'p-home', product_key: 'basic_home', product_name: 'Basic Home', description: 'Coming soon. A basic home will be available after its price and purchase configuration are finalized.', price: null, is_visible: true, is_purchasable: false, is_locked: true, one_time_purchase: true, requirements: {}, category_id: 'c-re', currency: 'USD' },
  { id: 'p-car', product_key: 'basic_vehicle', product_name: 'Basic Vehicle', description: 'Coming soon.', price: null, is_visible: true, is_purchasable: false, is_locked: true, one_time_purchase: true, requirements: {}, category_id: 'c-veh', currency: 'USD' },
  { id: 'p-lap', product_key: 'laptop', product_name: 'Laptop', description: '', price: 900, is_visible: true, is_purchasable: true, is_locked: false, one_time_purchase: true, requirements: {}, category_id: 'c-tech', currency: 'USD' },
  { id: 'p-dip', product_key: 'high_school_diploma', product_name: 'High School Diploma', description: '', price: 500, is_visible: true, is_purchasable: true, is_locked: false, one_time_purchase: true, requirements: {}, category_id: 'c-edu', currency: 'USD' },
  { id: 'p-hb', product_key: 'criminal_handbook', product_name: 'Criminal Handbook', description: '', price: 250, is_visible: true, is_purchasable: true, is_locked: false, one_time_purchase: true, requirements: {}, category_id: 'c-edu', currency: 'USD' },
];
const inv = (...ids) => ids.map((item_id) => ({ item_id, is_active: true, item_name: CATALOG.find((c) => c.id === item_id).product_name, quantity: 1 }));
const SCENARIOS = {
  'no-housing': inv('p-lap'),
  'apartment-no-vehicle': inv('p-home', 'p-lap', 'p-dip'),
  'apartment-and-vehicle': inv('p-home', 'p-car', 'p-lap', 'p-dip', 'p-hb'),
  'legacy-basic-home-owner': inv('p-home', 'p-car'),     // purchased while it was called "Basic Home"
};
const VIEWS = { mobile: { width: 390, height: 844, dpr: 2, mobile: true }, desktop: { width: 1280, height: 900, dpr: 1, mobile: false } };

async function openPage(view, inventory) {
  const b = await launch({ root: HERE, ...view });
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.MOCK_USER = 'citizen-1'; window.MOCK_DB = ${JSON.stringify({ store_catalog: CATALOG, citizen_inventory: inventory, store_purchases: inventory.map((r, i) => ({ id: 'pur-' + i, item_name: r.item_name, quantity: 1, final_amount: null, status: 'completed' })) })};` });
  await b.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
  const t = Date.now(); while (!(await b.ev('document.readyState === "complete" && typeof renderAssetMapPageMarkup === "function"').catch(() => false)) && Date.now() - t < 30000) await sleep(150);
  await sleep(800);
  return b;
}
const ASSET_MAP = `(async () => {
  // a full-screen host like the standalone Asset Map app, then the real loader (mocked Supabase)
  let host = document.getElementById('app-assetmap');
  if (!host) { host = document.createElement('div'); host.id = 'app-assetmap'; host.innerHTML = '<div class="app-body"></div>'; document.body.appendChild(host); }
  Object.assign(host.style, { position: 'fixed', inset: '0', zIndex: 2147483000, overflow: 'auto', background: '#0b1018' });
  assetMapState.loaded = false; await loadAssetMapData();
  await new Promise((r) => setTimeout(r, 600));
  const imgs = [...host.querySelectorAll('img')]; await Promise.all(imgs.map((i) => i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; })));
  const q = (sel) => host.querySelector(sel);
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(), s = q('.asset-map-scene').getBoundingClientRect(); return { left: +((r.left - s.left) / s.width).toFixed(4), top: +((r.top - s.top) / s.height).toFixed(4), width: +(r.width / s.width).toFixed(4), height: +(r.height / s.height).toFixed(4) }; };
  const house = q('.asset-map-hotspot--house'), veh = q('.asset-map-hotspot--vehicle');
  return JSON.stringify({
    houseLabel: house?.getAttribute('aria-label'), houseOwned: house?.classList.contains('is-owned'), houseSrc: house?.querySelector('img')?.getAttribute('src'),
    houseLoaded: !!house?.querySelector('img')?.naturalWidth,
    vehicleOwned: veh?.classList.contains('is-owned'), vehicleImg: !!veh?.querySelector('img.asset-map-layer--vehicle'), emptyBay: !!veh?.querySelector('.asset-map-bay-marker'), vehicleLabel: veh?.getAttribute('aria-label'),
    vehicleRect: rect(veh?.querySelector('img') || veh), sceneAspect: (() => { const s = q('.asset-map-scene').getBoundingClientRect(); return +(s.width / s.height).toFixed(3); })(),
    text: host.innerText.replace(/\\s+/g, ' ').slice(0, 400), error: assetMapState.error,
  });
})()`;

const summary = {};
for (const [viewName, view] of Object.entries(VIEWS)) {
  for (const [name, inventory] of Object.entries(SCENARIOS)) {
    const b = await openPage(view, inventory);
    const r = JSON.parse(await b.ev(ASSET_MAP));
    await b.screenshot(path.join(OUT, `${LABEL}-${viewName}-${name}.png`));
    // tap the house to show its details panel
    await b.ev(`document.querySelector('#app-assetmap .asset-map-hotspot--house')?.click()`); await sleep(300);
    r.detail = await b.ev(`document.querySelector('#app-assetmap .asset-map-detail')?.innerText.replace(/\\s+/g, ' ')`);
    await b.screenshot(path.join(OUT, `${LABEL}-${viewName}-${name}-details.png`));
    summary[`${viewName}/${name}`] = r;
    const errs = b.logs.filter((l) => /^EXC/.test(l));
    if (LABEL === 'after') {
      const ownsHome = inventory.some((x) => x.item_id === 'p-home'), ownsCar = inventory.some((x) => x.item_id === 'p-car');
      record(`${viewName}/${name}: apartment shown as "Basic Apartment" (${ownsHome ? 'owned' : 'not owned'})`, /^Basic Apartment,/.test(r.houseLabel) && r.houseOwned === ownsHome && /apartment-background\.webp/.test(r.houseSrc) && r.houseLoaded, r.houseLabel);
      record(`${viewName}/${name}: parking bay ${ownsCar ? 'holds the owned vehicle' : 'is empty'}`, ownsCar ? (r.vehicleImg && r.vehicleOwned && !r.emptyBay) : (!r.vehicleImg && r.emptyBay), { vehicleImg: r.vehicleImg, emptyBay: r.emptyBay });
      record(`${viewName}/${name}: details panel names Basic Apartment, no "Basic Home"`, /Basic Apartment/.test(r.detail || '') && !/Basic Home/i.test((r.text || '') + (r.detail || '')), r.detail);
      record(`${viewName}/${name}: no uncaught page errors`, errs.length === 0, errs.slice(0, 2));
    }
    b.close();
  }
}

// Store: listing + product modal (price TBD, purchase disabled), and purchase history name for a legacy owner
{
  const b = await openPage(VIEWS.mobile, SCENARIOS['legacy-basic-home-owner']);
  const r = JSON.parse(await b.ev(`(async () => {
    storeState.catalog = ${JSON.stringify(CATALOG)}; storeState.categories = [{ id: 'c-re', category_key: 'real_estate', display_name: 'Real Estate', is_visible: true, is_locked: false }];
    storeState.hasLoaded = true; storeState.loading = false; storeState.selectedCategory = 'all';
    storeState.purchaseHistory = [{ id: 'h1', item_name: 'Basic Home', quantity: 1, final_amount: null, status: 'completed' }];
    let host = document.getElementById('app-store');
    if (!host) { host = document.createElement('div'); host.id = 'app-store'; host.innerHTML = '<div class="app-body"></div>'; document.body.appendChild(host); }
    Object.assign(host.style, { position: 'fixed', inset: '0', zIndex: 2147483000, overflow: 'auto', background: '#0b1018' });
    const body = host.querySelector('.app-body'); const out = renderStoreApp(); if (typeof out === 'string') body.innerHTML = out;
    await new Promise((r) => setTimeout(r, 400));
    const card = [...host.querySelectorAll('.store-product')].find((el) => /Basic/.test(el.innerText) && /Apartment|Home/.test(el.innerText));
    const cardText = card?.innerText.replace(/\\s+/g, ' '); const cardImg = card?.querySelector('img')?.getAttribute('src');
    card?.scrollIntoView({ block: 'center' });
    return JSON.stringify({ cardText, cardImg, history: renderStorePurchaseHistory().replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' '), receipt: getStoreReceiptRows({ item_name: 'Basic Home' })[0].value });
  })()`));
  await sleep(500); await b.screenshot(path.join(OUT, `${LABEL}-mobile-store-listing.png`));
  const m = JSON.parse(await b.ev(`(async () => {
    storeState.selectedProductId = 'p-home'; const host = document.getElementById('app-store'); const body = host.querySelector('.app-body'); const out = renderStoreApp(); if (typeof out === 'string') body.innerHTML = out;
    await new Promise((r) => setTimeout(r, 500));
    const modal = host.querySelector('.store-modal') || document.querySelector('.store-modal');
    const imgs = [...(modal?.querySelectorAll('img') || [])]; await Promise.all(imgs.map((i) => i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; })));
    return JSON.stringify({ text: modal?.innerText.replace(/\\s+/g, ' '), img: modal?.querySelector('img')?.getAttribute('src'), disabledReason: getStoreCheckoutDisabledReason(storeState.catalog[0]) });
  })()`));
  await sleep(300); await b.screenshot(path.join(OUT, `${LABEL}-mobile-store-modal.png`));
  summary.store = { ...r, modal: m };
  if (LABEL === 'after') {
    record('store: listing shows Basic Apartment with the apartment artwork and Price TBD', /Basic Apartment/.test(r.cardText || '') && /apartment-store\.webp/.test(r.cardImg || '') && /Price TBD/i.test(r.cardText || ''), r);
    record('store: product modal shows Basic Apartment; purchase stays disabled (Price TBD)', /Basic Apartment/.test(m.text || '') && /apartment-store\.webp/.test(m.img || '') && /Price TBD/.test(m.disabledReason), m);
    record('store: legacy purchase history and receipts read "Basic Apartment"', /Basic Apartment/.test(r.history) && !/Basic Home/.test(r.history) && r.receipt === 'Basic Apartment', { history: r.history, receipt: r.receipt });
  }
  b.close();
}
fs.writeFileSync(path.join(OUT, `${LABEL}-results.json`), JSON.stringify({ label: LABEL, results, summary }, null, 2));
server.close();
const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed (${LABEL})`);
process.exit(failed ? 1 : 0);
