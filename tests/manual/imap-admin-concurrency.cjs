// iMap Phase 10 admin core — TRUE concurrency check on a real PostgreSQL server.
// Not part of `npm test`. To run (same tooling as the other manual suites):
//   npm install --no-save embedded-postgres@17.12.0-beta.19 pg
//   node tests/manual/imap-admin-concurrency.cjs
// Uses no Supabase project, credentials or network.
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { randomUUID: rid } = require('node:crypto');
const { Client } = require('pg');
const { adminSchemaSql, IDS } = require('../helpers/imap-admin-env.cjs');

const PORT = 58000 + Math.floor(Math.random() * 1000);
const N = 12;
const REASON = 'Concurrency check';

async function main() {
  const { default: EmbeddedPostgres } = require('embedded-postgres');
  const server = new EmbeddedPostgres({ databaseDir: path.join(os.tmpdir(), `imap-admin-pg-${process.pid}-${Date.now()}`),
    user: 'postgres', password: 'postgres', port: PORT, persistent: false, onLog: () => {} });
  await server.initialise(); await server.start();
  const conn = async (user) => {
    const c = new Client({ host: 'localhost', port: PORT, user: 'postgres', password: 'postgres', database: 'postgres' });
    await c.connect();
    if (user) { await c.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user]); await c.query('SET ROLE authenticated'); }
    return c;
  };
  const admin = await conn();
  const results = [];
  const ok = (name) => { results.push(name); console.log(`ok - ${name}`); };
  try {
    for (const sql of adminSchemaSql()) await admin.query(sql);
    const owners = await Promise.all(Array.from({ length: N }, () => conn(IDS.UA)));
    const call = (c, sql, params) => c.query(`SELECT ${sql} AS v`, params).then((r) => ({ ok: true, v: r.rows[0].v }), (e) => ({ ok: false, code: e.code, msg: e.message }));
    const start = new Date(Date.now() - 3600e3).toISOString();

    // 1. Same request id from 12 connections at once → one ad, identical results.
    const req = rid();
    const dup = await Promise.all(owners.map((c) => call(c, 'public.imap_admin_ad_create($1::jsonb, true, $2, $3::uuid)',
      [JSON.stringify({ kind: 'event', title: 'Same request', starts_at: start }), REASON, req])));
    assert.ok(dup.every((r) => r.ok), JSON.stringify(dup.find((r) => !r.ok)));
    assert.equal(new Set(dup.map((r) => r.v.ad.id)).size, 1);
    assert.equal(dup.filter((r) => !r.v.replayed).length, 1);
    assert.equal((await admin.query("SELECT count(*)::int n FROM public.imap_ads WHERE title = 'Same request'")).rows[0].n, 1);
    ok('duplicate request id under concurrency → exactly one ad and one audit row');

    // 2. 12 different creates at once → unique, gap-free sort order.
    const many = await Promise.all(owners.map((c, i) => call(c, 'public.imap_admin_ad_create($1::jsonb, true, $2, $3::uuid)',
      [JSON.stringify({ kind: 'promotion', title: `Ad ${i}`, starts_at: start }), REASON, rid()])));
    assert.ok(many.every((r) => r.ok));
    const orders = (await admin.query('SELECT sort_order FROM public.imap_ads WHERE deleted_at IS NULL ORDER BY sort_order')).rows.map((r) => r.sort_order);
    assert.deepEqual(orders, Array.from({ length: N + 1 }, (_, i) => i + 1));
    ok('concurrent creates → unique, gap-free order');

    // 3. 12 conflicting edits on the same version → exactly one wins, the rest get 40001.
    const target = many[0].v.ad;
    const edits = await Promise.all(owners.map((c, i) => call(c, 'public.imap_admin_ad_update($1::uuid, $2, $3::jsonb, $4, $5::uuid)',
      [target.id, target.version, JSON.stringify({ title: `Edit ${i}` }), REASON, rid()])));
    assert.equal(edits.filter((r) => r.ok).length, 1);
    assert.ok(edits.filter((r) => !r.ok).every((r) => r.code === '40001'), JSON.stringify(edits.filter((r) => !r.ok).map((r) => r.code)));
    ok('conflicting edits → one winner, others refused (40001)');

    // 4. Reorders racing edits/enables → final order is always a permutation 1..n; stale reorders refused.
    for (let round = 0; round < 5; round++) {
      const l = (await call(owners[0], 'public.imap_admin_ads_list()')).v;
      const ids = l.ads.map((a) => a.id).sort(() => Math.random() - 0.5);
      const ops = owners.map((c, i) => (i % 3 === 0
        ? call(c, 'public.imap_admin_ads_reorder($1::uuid[], $2, $3, $4::uuid)', [ids, l.list_etag, REASON, rid()])
        : call(c, 'public.imap_admin_ad_set_enabled($1::uuid, $2, $3, $4, $5::uuid)', [l.ads[i].id, l.ads[i].version, i % 2 === 0, REASON, rid()])));
      const r = await Promise.all(ops);
      assert.ok(r.every((x) => x.ok || ['40001'].includes(x.code)), JSON.stringify(r.filter((x) => !x.ok)));
      assert.ok(r.filter((x, i) => i % 3 === 0 && x.ok).length <= 1, 'at most one reorder per list version');
      const o = (await admin.query('SELECT sort_order FROM public.imap_ads WHERE deleted_at IS NULL ORDER BY sort_order')).rows.map((x) => x.sort_order);
      assert.deepEqual(o, Array.from({ length: o.length }, (_, i) => i + 1));
    }
    ok('reorder racing edits → consistent permutation; stale reorders refused');

    // 5. Two proposals on the same base applied at the same time → exactly one becomes active.
    const cfg = (await call(owners[0], "public.imap_admin_config_get('billboards')")).v;
    const props = await Promise.all([20, 30, 40, 50].map((s, i) => call(owners[i], "public.imap_admin_config_propose('billboards', $1::jsonb, $2, $3, $4::uuid)",
      [JSON.stringify({ rotation_seconds: s }), cfg.version_id, REASON, rid()])));
    const applied2 = await Promise.all(props.map((p, i) => call(owners[i + 4], 'public.imap_admin_config_apply($1, $2, $3::uuid)', [p.v.proposal_id, REASON, rid()])));
    assert.equal(applied2.filter((r) => r.ok).length, 1, JSON.stringify(applied2));
    const active = (await admin.query("SELECT count(*)::int n FROM public.imap_config_versions WHERE domain = 'billboards' AND status = 'active'")).rows[0].n;
    assert.equal(active, 1);
    const win = applied2.find((r) => r.ok).v.payload.rotation_seconds;
    assert.equal((await admin.query('SELECT rotation_seconds FROM public.imap_billboard_settings')).rows[0].rotation_seconds, win);
    ok('concurrent config applies on one base → exactly one active version');

    // 6. Audit completeness: one row per successful mutation, never more.
    const audit = (await admin.query('SELECT count(*)::int n FROM public.imap_admin_audit')).rows[0].n;
    const expected = 1 + N + 1 + 4 /* proposals */ + 1 /* apply */;
    const reorderAndToggle = (await admin.query(`SELECT count(*)::int n FROM public.imap_admin_audit WHERE action IN ('ads.reorder','ad.enable','ad.disable')`)).rows[0].n;
    assert.equal(audit, expected + reorderAndToggle);
    ok('audit rows match successful mutations exactly');

    await Promise.all(owners.map((c) => c.end()));
  } finally {
    await admin.end().catch(() => {});
    await server.stop();
  }
  console.log(`\n${results.length}/6 admin concurrency checks passed`);
}
main().catch((e) => { console.error(e); process.exit(1); });
