// iMap shared catalog — database tests (PGlite) including the client/server drift check.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { PGlite } = require('@electric-sql/pglite');
const { IDS, environmentSql } = require('./helpers/imap-walking-env.cjs');
const { GEO } = require('../imap/imap.js');
const { buildLocal, diffCatalogs } = require('../imap/imap-catalog.js');

const ROOT = path.join(__dirname, '..');
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261202000005_imap_catalog.sql'), 'utf8');
const STOCK_LANDMARK_SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261203000018_imap_stock_exchange_landmark.sql'), 'utf8');
const DISPLAY_NAME_SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261202000006_imap_townhall_display_name.sql'), 'utf8');
const CLUB_NAME_SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261202000060_imap_nightclub_display_name.sql'), 'utf8');
const STOCK_MARKET_SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261203000003_stock_market_imap_catalog.sql'), 'utf8');
// appCatalog is a plain object literal at the top of app.js; evaluate just that literal.
function appCatalogFromAppJs() {
  const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const start = src.indexOf('const appCatalog = {');
  const end = src.indexOf('\n};', start);
  assert.ok(start >= 0 && end > start, 'appCatalog literal found in app.js');
  return vm.runInNewContext(`(${src.slice(start + 'const appCatalog = '.length, end + 2)})`);
}
const BUILDINGS = ['apartments', 'commboard', 'fakebook', 'localnews', 'lucky7', 'moneytree', 'nightclub', 'park', 'presboard', 'stocks', 'store', 'townhall'];
const APPS = ['associates', 'darkweb', 'history', 'imap', 'localnews', 'lucky7', 'messages', 'moderator', 'moneytree', 'mylife', 'social', 'stockmarket', 'store', 'tutorial', 'voting'];

test('iMap shared catalog (database)', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(environmentSql());
  await db.exec(SQL);
  await db.exec(DISPLAY_NAME_SQL);
  await db.exec(CLUB_NAME_SQL);
  await db.exec(STOCK_MARKET_SQL);
  await db.exec(STOCK_LANDMARK_SQL.replace(/NOTIFY[^;]*;/g, ''));
  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const get = async () => (await as('authenticated', IDS.UA, 'SELECT public.imap_get_catalog() AS v')).rows[0].v;
  const snapshot = async () => JSON.stringify((await db.query(`SELECT
      (SELECT jsonb_agg(a ORDER BY key) FROM public.imap_apps a) a, (SELECT jsonb_agg(b ORDER BY key) FROM public.imap_buildings b) b,
      (SELECT jsonb_agg(f ORDER BY building_key, feature) FROM public.imap_building_features f) f`)).rows[0]);

  await t.test('initialization: stable identifiers, existing associations and states, nothing enabled', async () => {
    const c = await get();
    assert.deepEqual(c.buildings.map((b) => b.key).sort(), BUILDINGS);
    assert.deepEqual(c.apps.map((a) => a.key).sort(), APPS);
    const by = Object.fromEntries(c.buildings.map((b) => [b.key, b]));
    assert.equal(by.townhall.app_key, 'voting'); assert.equal(by.fakebook.app_key, 'social');
    assert.equal(by.stocks.availability, 'open'); assert.equal(by.stocks.app_key, 'stockmarket'); assert.equal(by.park.availability, 'coming_soon');
    assert.equal(by.presboard.availability, 'display'); assert.equal(by.commboard.kind, 'billboard');
    assert.ok(c.buildings.every((b) => b.destination_allowed === false) && c.apps.every((a) => a.destination_allowed === false), 'navigation off (D16)');
    assert.deepEqual(by.townhall.features, { chat: 'planned', occupancy: 'planned' });
    assert.deepEqual(by.presboard.features, {});
    assert.equal((await db.query(`SELECT count(*)::int n FROM public.imap_building_features WHERE status <> 'planned'`)).rows[0].n, 0);
    assert.equal(c.apps.find((a) => a.key === 'darkweb').availability, 'locked');
    assert.equal(c.apps.find((a) => a.key === 'stockmarket').availability, 'open');
  });

  await t.test('initialization is idempotent (seed statements re-run change nothing)', async () => {
    const before = await snapshot();
    const inserts = SQL.match(/INSERT INTO public\.imap_(apps|buildings|building_features)[\s\S]*?ON CONFLICT[^;]*;/g);
    assert.equal(inserts.length, 4);
    for (const s of inserts) await db.exec(s);
    assert.equal(await snapshot(), before);
  });

  await t.test('drift check: server catalog matches the existing client definitions exactly', async () => {
    const local = buildLocal(GEO.LOCATIONS, appCatalogFromAppJs());
    assert.deepEqual(diffCatalogs(local, await get()), []);
    const tampered = JSON.parse(JSON.stringify(await get()));
    tampered.buildings.find((b) => b.key === 'stocks').availability = 'locked';
    assert.ok(diffCatalogs(local, tampered).some((x) => /stocks\.availability/.test(x)), 'drift is detected');
  });

  await t.test('unauthorized access and mutations are refused', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const tbl of ['imap_apps', 'imap_buildings', 'imap_building_features']) {
        await assert.rejects(as(role, IDS.UA, `SELECT * FROM public.${tbl}`), (e) => e.code === '42501');
        await assert.rejects(as(role, IDS.UA, `DELETE FROM public.${tbl}`), (e) => e.code === '42501');
      }
      await assert.rejects(as(role, IDS.UA, `UPDATE public.imap_apps SET destination_allowed = true`), (e) => e.code === '42501');
      await assert.rejects(as(role, IDS.UA, `SELECT public.imap_catalog_destination_valid('app', 'store')`), (e) => e.code === '42501');
      await assert.rejects(as(role, IDS.UA, `SELECT public.imap_catalog_feature_enabled('townhall', 'chat')`), (e) => e.code === '42501');
    }
    await assert.rejects(as('anon', null, 'SELECT public.imap_get_catalog()'), (e) => e.code === '42501');
    await assert.rejects(as('authenticated', null, 'SELECT public.imap_get_catalog()'), (e) => e.code === '28000');
    const fn = (await db.query(`SELECT proname, proconfig FROM pg_proc WHERE proname LIKE 'imap_%catalog%'`)).rows;
    assert.equal(fn.length, 3); for (const f of fn) assert.deepEqual(f.proconfig, ['search_path=""']);
  });

  await t.test('no arbitrary destinations, no executable content, locked stays locked', async () => {
    const valid = async (type, key) => (await db.query('SELECT public.imap_catalog_destination_valid($1, $2) AS v', [type, key])).rows[0].v;
    assert.equal(await valid('none', null), true);
    assert.equal(await valid('app', 'store'), false, 'not allowed until D16');
    assert.equal(await valid('url', 'https://evil.example'), false);
    assert.equal(await valid('app', 'https://evil.example'), false);
    assert.equal(await valid('building', '../stocks'), false);
    await db.query(`UPDATE public.imap_apps SET destination_allowed = true WHERE key = 'store'`);
    assert.equal(await valid('app', 'store'), true, 'boundary works once an owner allows a destination');
    await db.query(`UPDATE public.imap_apps SET destination_allowed = false WHERE key = 'store'`);
    await assert.rejects(db.query(`UPDATE public.imap_apps SET destination_allowed = true WHERE key = 'darkweb'`), /check/i, 'locked app cannot be a destination');
    await assert.rejects(db.query(`UPDATE public.imap_buildings SET availability = 'locked', app_key = NULL, destination_allowed = true WHERE key = 'stocks'`), /check/i, 'locked building cannot be a destination');
    await assert.rejects(db.query(`UPDATE public.imap_buildings SET app_key = NULL WHERE key = 'stocks'`), /check/i, 'open requires an app');
    for (const [col, v] of [['key', 'Bad Key'], ['key', 'javascript:x'], ['name', '<script>x</script>'], ['name', 'line\nbreak']]) {
      await assert.rejects(db.query(`INSERT INTO public.imap_apps (key, name, availability) VALUES ($1, $2, 'open')`,
        col === 'key' ? [v, 'Name'] : ['safekey', v]), /check/i, `${col}=${v}`);
    }
    const cols = (await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name IN ('imap_apps','imap_buildings','imap_building_features')`)).rows.map((r) => r.column_name);
    assert.ok(!cols.some((c) => /url|href|icon|html|script/.test(c)), 'no URL or markup columns');
    assert.equal((await db.query(`SELECT public.imap_catalog_feature_enabled('townhall', 'chat') AS v`)).rows[0].v, false, 'chat not enabled');
  });
});
