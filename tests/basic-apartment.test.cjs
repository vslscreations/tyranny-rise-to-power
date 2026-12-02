'use strict';
// Basic Home → Basic Apartment: player-facing rename, unchanged product key / price / ownership,
// apartment artwork rendered from the iMap building, vehicle parked at the rendered stall.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const env = require('./helpers/imap-walking-env.cjs');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const app = read('app.js');
const css = read('scipt.css');
const MIGRATIONS = ['20261130000003_store_catalog_and_inventory_schema.sql', '20261130000031_asset_map_catalog_items.sql'];
const RENAME = '20261202000061_basic_apartment_display_name.sql';

function webpSize(file) {
  const b = fs.readFileSync(path.join(ROOT, file));
  assert.equal(b.toString('ascii', 0, 4), 'RIFF'); assert.equal(b.toString('ascii', 8, 12), 'WEBP');
  const kind = b.toString('ascii', 12, 16);
  if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (kind === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
  if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  throw new Error('unknown webp');
}

test('basic_home keeps its internal key but is presented as Basic Apartment', () => {
  const block = app.slice(app.indexOf('  basic_home: {'), app.indexOf('  basic_vehicle: {'));
  assert.match(block, /productKey: 'basic_home'/);
  assert.match(block, /backendProductKey: 'basic_home'/);
  assert.match(block, /name: 'Basic Apartment'/);
  assert.match(block, /image: '\.\/assets\/asset-map\/apartment-background\.webp'/);
  assert.match(block, /storeImage: '\.\/assets\/asset-map\/apartment-store\.webp'/);
  assert.match(block, /layer: 'house'/);
});

test('no player-facing "Basic Home" text remains (only the rename map for stored receipts)', () => {
  for (const f of ['app.js', 'tutorials.js', 'index.html']) {
    const hits = read(f).split('\n').filter((l) => /basic home/i.test(l) && !/RENAMED_ITEM_NAMES/.test(l));
    assert.deepEqual(hits, [], f);
  }
  assert.match(app, /const RENAMED_ITEM_NAMES = Object\.freeze\(\{ 'basic home': 'Basic Apartment' \}\);/);
});

test('price / purchase gating for basic_home is unchanged (Price TBD, not purchasable)', () => {
  assert.match(app, /return \['basic_home', 'basic_vehicle'\]\.includes\(product\?\.product_key\) \|\| product\?\.price == null;/);
  assert.match(app, /if \(\['basic_home', 'basic_vehicle'\]\.includes\(product\.product_key\)\) return \{ label: 'Price TBD', tone: 'locked' \};/);
  assert.match(app, /return 'Price TBD\. This item is not available for purchase yet\.';/);
});

test('ownership still comes from inventory rows keyed by catalog id (existing owners need no repurchase)', () => {
  assert.match(app, /\.map\(\(entry\) => catalogById\.get\(entry\.item_id\)\?\.product_key\)/);
  assert.match(app, /function isAssetMapItemOwned\(productKey\) \{\n  return assetMapState\.ownedProductKeys\.has\(productKey\);/);
});

test('apartment artwork exists at the expected sizes', () => {
  assert.deepEqual(webpSize('assets/asset-map/apartment-background.webp'), [1344, 1200]);   // Asset Map scene aspect 1.12
  assert.deepEqual(webpSize('assets/asset-map/apartment-store.webp'), [1024, 1024]);
  assert.ok(fs.existsSync(path.join(ROOT, 'tools/asset-art/render-basic-apartment.mjs')));
});

test('the vehicle layer sits on the rendered resident bay (positions from stall.json)', () => {
  const { assetMap } = JSON.parse(read('tools/asset-art/out/stall.json'));
  const rule = css.match(/\.asset-map-hotspot--vehicle \{ left: ([\d.]+)%; top: ([\d.]+)%; width: ([\d.]+)%; height: ([\d.]+)%;/);
  assert.ok(rule, 'vehicle rule');
  const [left, top, width, height] = rule.slice(1).map(Number);
  // basic-vehicle art: 1536×1024 with the car in x 46–1506, y 28–1008
  const carW = (assetMap.car.right - assetMap.car.left) * 100, imgW = carW * 1536 / 1460;
  const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
  near(width, imgW, 0.2, 'width');
  near(left, assetMap.car.left * 100 - imgW * 46 / 1536, 0.2, 'left');
  near(height, imgW * (1024 / 1536) * (1344 / 1200), 0.2, 'height');
  near(top + height * 1008 / 1024, assetMap.car.bottom * 100, 0.3, 'car bottom on the bay');
  assert.match(css, /\.asset-map-bay-marker \{/);
});

test('migration renames the catalog entry only; price, flags and ownership are untouched (idempotent)', async () => {
  const db = await PGlite.create();
  await db.exec(env.environmentSql());
  for (const f of MIGRATIONS) await db.exec(read('supabase/migrations/' + f));
  const before = (await db.query("SELECT id, price, currency, is_visible, is_purchasable, is_locked, one_time_purchase, requirements, category_id FROM public.store_catalog WHERE product_key = 'basic_home'")).rows[0];
  const others = (await db.query("SELECT product_key, product_name, description, price FROM public.store_catalog WHERE product_key <> 'basic_home' ORDER BY 1")).rows;
  await db.exec(read('supabase/migrations/' + RENAME));
  await db.exec(read('supabase/migrations/' + RENAME));   // re-run: no error, no change
  const after = (await db.query("SELECT id, product_name, description, price, currency, is_visible, is_purchasable, is_locked, one_time_purchase, requirements, category_id FROM public.store_catalog WHERE product_key = 'basic_home'")).rows[0];
  assert.equal(after.product_name, 'Basic Apartment');
  assert.match(after.description, /basic apartment/);
  for (const k of Object.keys(before)) assert.deepEqual(after[k], before[k], k);
  assert.deepEqual((await db.query("SELECT product_key, product_name, description, price FROM public.store_catalog WHERE product_key <> 'basic_home' ORDER BY 1")).rows, others);
  await db.close();
});
