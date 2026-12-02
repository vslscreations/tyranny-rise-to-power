// Real PostgreSQL 17 check for the shared catalog (…005) and read-only analytics (…041), applied in
// deployment order with Phase 9 (…030) and Phase 10 (…040). Not part of `npm test`. To run:
//   npm install --no-save embedded-postgres@17.12.0-beta.19 pg
//   node tests/manual/imap-catalog-analytics-postgres.cjs
// Includes concurrent analytics reads during concurrent catalog-protected writes by the owner.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID: rid } = require('node:crypto');
const { Client } = require('pg');
const w = require('../helpers/imap-walking-env.cjs');
const { ownerCheckSql } = require('../helpers/imap-admin-env.cjs');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
const PORT = 59000 + Math.floor(Math.random() * 900);

async function main() {
  const { default: EmbeddedPostgres } = require('embedded-postgres');
  const server = new EmbeddedPostgres({ databaseDir: path.join(os.tmpdir(), `imap-cat-pg-${process.pid}-${Date.now()}`),
    user: 'postgres', password: 'postgres', port: PORT, persistent: false, onLog: () => {} });
  await server.initialise(); await server.start();
  const conn = async (user) => {
    const c = new Client({ host: 'localhost', port: PORT, user: 'postgres', password: 'postgres', database: 'postgres' });
    await c.connect();
    if (user !== undefined) { await c.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']); await c.query(user ? 'SET ROLE authenticated' : 'SET ROLE anon'); }
    return c;
  };
  const admin = await conn();
  let passed = 0; const ok = (m) => { passed++; console.log(`ok - ${m}`); };
  try {
    for (const sql of [w.environmentSql(), w.migrationSql(), w.encounterPlatformSql(), w.encounterMigrationSql(), ownerCheckSql(),
      read('supabase/migrations/20261202000005_imap_catalog.sql'), read('supabase/migrations/20261202000030_imap_billboards.sql'),
      read('supabase/migrations/20261202000040_imap_admin_core.sql'), read('supabase/migrations/20261202000041_imap_admin_analytics.sql')]) await admin.query(sql);
    ok('catalog, billboards, admin core and analytics apply in deployment order on PostgreSQL 17');

    const owner = await conn(w.IDS.UA), citizen = await conn(w.IDS.UB), anon = await conn(null);
    const cat = (await owner.query('SELECT public.imap_get_catalog() AS v')).rows[0].v;
    assert.equal(cat.buildings.length, 12); assert.equal(cat.apps.length, 14);
    await assert.rejects(anon.query('SELECT public.imap_get_catalog()'), (e) => e.code === '42501');
    await assert.rejects(citizen.query('UPDATE public.imap_buildings SET name = $1', ['x']), (e) => e.code === '42501');
    ok('catalog readable by signed-in citizens only; no browser writes');

    await assert.rejects(citizen.query('SELECT public.imap_admin_analytics(7)'), (e) => e.code === '42501');
    await assert.rejects(anon.query('SELECT public.imap_admin_analytics(7)'), (e) => e.code === '42501');
    ok('analytics denied to citizens and anonymous callers');

    // Concurrent: 10 owner analytics reads while the owner creates 10 ads in parallel.
    const pool = await Promise.all(Array.from({ length: 10 }, () => conn(w.IDS.UA)));
    const start = new Date(Date.now() - 3600e3).toISOString();
    const results = await Promise.all(pool.flatMap((c, i) => [
      c.query('SELECT public.imap_admin_ad_create($1::jsonb, true, $2, $3::uuid) AS v', [JSON.stringify({ kind: 'event', title: `Ad ${i}`, starts_at: start }), 'Concurrency check', rid()]),
      c.query('SELECT public.imap_admin_analytics(7) AS v')]));
    const reads = results.filter((r) => 'citizens_total' in (r.rows[0].v || {}));
    assert.equal(reads.length, 10); assert.ok(reads.every((r) => r.rows[0].v.billboards.live <= 10));
    const final = (await owner.query('SELECT public.imap_admin_analytics(7) AS v')).rows[0].v;
    assert.equal(final.billboards.live, 10); assert.equal(final.billboards.changes_in_window, 10);
    ok('concurrent analytics reads during owner writes are consistent; final counts exact');
    await Promise.all([...pool, owner, citizen, anon].map((c) => c.end()));
  } finally {
    await admin.end().catch(() => {});
    await server.stop();
  }
  console.log(`\n${passed}/4 PostgreSQL checks passed`);
}
main().catch((e) => { console.error(e); process.exit(1); });
