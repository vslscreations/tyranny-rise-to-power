// iMap Phase 10 admin core + billboard management — database tests (PGlite).
// Requires the Phase 9 billboard migration (20261202000030) to be present.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID: rid } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const { adminSchemaSql, IDS } = require('./helpers/imap-admin-env.cjs');

const { UA, UB } = IDS;           // UA = owner, UB = ordinary citizen
const REASON = 'Owner test change';

test('iMap admin core (database)', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  for (const sql of adminSchemaSql()) await db.exec(sql);
  await db.exec(require('node:fs').readFileSync(require('node:path').join(__dirname,'..','supabase/migrations/20261203000014_conflict_errcode_pt409.sql'),'utf8'));   // conflicts raise PT409

  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const owner = async (sql, params) => (await as('authenticated', UA, `SELECT ${sql} AS v`, params)).rows[0].v;
  const code = (c) => (e) => e.code === c;
  const create = (fields, enabled = true, req = rid(), reason = REASON) =>
    owner('public.imap_admin_ad_create($1::jsonb, $2, $3, $4::uuid)', [JSON.stringify(fields), enabled, reason, req]);
  const list = () => owner('public.imap_admin_ads_list()');
  const pub = async () => (await as('authenticated', UB, 'SELECT public.imap_get_billboards(NULL) AS v')).rows[0].v;
  const audits = async () => (await db.query('SELECT * FROM public.imap_admin_audit ORDER BY id')).rows;
  const hourAgo = () => new Date(Date.now() - 3600e3).toISOString();

  await t.test('owner check reuses the existing mechanism; whoami reveals nothing else', async () => {
    assert.deepEqual(await owner('public.imap_admin_whoami()'), { is_owner: true, sections: ['overview', 'billboards', 'audit'] });
    assert.deepEqual((await as('authenticated', UB, 'SELECT public.imap_admin_whoami() AS v')).rows[0].v, { is_owner: false, sections: [] });
    assert.deepEqual((await as('authenticated', null, 'SELECT public.imap_admin_whoami() AS v')).rows[0].v, { is_owner: false });
    const ov = await owner('public.imap_admin_overview()');
    assert.equal(ov.rotation_seconds, 12); assert.equal(ov.ads.live, 0);
  });

  await t.test('ordinary citizens, signed-out and anonymous callers are denied everywhere', async () => {
    const calls = [
      ['public.imap_admin_overview()', []], ['public.imap_admin_ads_list()', []],
      ['public.imap_admin_ad_create($1::jsonb, true, $2, $3::uuid)', [JSON.stringify({ kind: 'event', title: 'x', starts_at: hourAgo() }), REASON, rid()]],
      ['public.imap_admin_ad_update($1::uuid, 1, $2::jsonb, $3, $4::uuid)', [rid(), '{}', REASON, rid()]],
      ['public.imap_admin_ad_set_enabled($1::uuid, 1, true, $2, $3::uuid)', [rid(), REASON, rid()]],
      ['public.imap_admin_ad_delete($1::uuid, 1, $2, $3::uuid)', [rid(), REASON, rid()]],
      ['public.imap_admin_ads_reorder($1::uuid[], $2, $3, $4::uuid)', [[], 'x', REASON, rid()]],
      ["public.imap_admin_config_get('billboards')", []],
      ["public.imap_admin_config_propose('billboards', '{\"rotation_seconds\":20}'::jsonb, 1, $1, $2::uuid)", [REASON, rid()]],
      ['public.imap_admin_config_apply(1, $1, $2::uuid)', [REASON, rid()]],
      ['public.imap_admin_audit_list()', []],
    ];
    for (const [sql, params] of calls) {
      await assert.rejects(as('authenticated', UB, `SELECT ${sql}`, params), code('42501'), `citizen: ${sql}`);
      await assert.rejects(as('authenticated', null, `SELECT ${sql}`, params), (e) => ['28000', '42501'].includes(e.code), `signed out: ${sql}`);
      await assert.rejects(as('anon', null, `SELECT ${sql}`, params), code('42501'), `anon: ${sql}`);
    }
    for (const fn of ['imap_admin_require(\'admin.read\')', `imap_admin_record('${rid()}', '${IDS.A}', 'x', 'x', 'x', NULL, 'reason', NULL, NULL, '{}')`]) {
      await assert.rejects(as('authenticated', UA, `SELECT public.${fn}`), code('42501'), `internal ${fn} not callable even by the owner directly`);
    }
    for (const tbl of ['imap_admin_audit', 'imap_config_versions', 'imap_config_active', 'imap_ads']) {
      await assert.rejects(as('authenticated', UA, `SELECT * FROM public.${tbl}`), code('42501'), `owner cannot bypass RPCs: ${tbl}`);
      await assert.rejects(as('authenticated', UB, `DELETE FROM public.${tbl}`), code('42501'));
    }
    assert.equal((await audits()).length, 0, 'no audit rows from denied calls');
  });

  await t.test('forged requests: a citizen claiming ownership via parameters or JWT mismatch is refused', async () => {
    await assert.rejects(as('authenticated', UB, 'SELECT public.is_owner_for_authenticated_user($1::uuid)', [UA]), /mismatch/);
    await db.query(`INSERT INTO public.moneytree_owners VALUES ('${IDS.B}') ON CONFLICT DO NOTHING`);
    assert.equal((await as('authenticated', UB, 'SELECT public.imap_admin_whoami() AS v')).rows[0].v.is_owner, true, 'owner table is the only source');
    await db.query(`DELETE FROM public.moneytree_owners WHERE citizen_id = '${IDS.B}'`);
    assert.equal((await as('authenticated', UB, 'SELECT public.imap_admin_whoami() AS v')).rows[0].v.is_owner, false, 'revocation takes effect immediately');
  });

  let first;
  await t.test('create, validate, schedule and activate text ads; public billboard reflects changes', async () => {
    const etag0 = (await pub()).etag;
    const a = await create({ kind: 'announcement', title: 'Town hall meeting', body: 'Tonight at the Town Hall', starts_at: hourAgo() });
    first = a.ad;
    assert.equal(a.replayed, false); assert.equal(a.ad.status, 'live'); assert.equal(a.ad.sort_order, 1); assert.ok(a.audit_id);
    const p = await pub();
    assert.deepEqual(p.ads.map((x) => x.title), ['Town hall meeting']); assert.notEqual(p.etag, etag0);
    const later = await create({ kind: 'event', title: 'Street fair', starts_at: new Date(Date.now() + 86400e3).toISOString(), ends_at: new Date(Date.now() + 2 * 86400e3).toISOString() });
    assert.equal(later.ad.status, 'scheduled'); assert.equal(later.ad.sort_order, 2);
    const off = await create({ kind: 'employment', title: 'Clerk wanted', starts_at: hourAgo() }, false);
    assert.equal(off.ad.status, 'disabled');
    assert.deepEqual((await pub()).ads.map((x) => x.title), ['Town hall meeting'], 'disabled and future ads are not public');
    const on = await owner('public.imap_admin_ad_set_enabled($1::uuid, $2, true, $3, $4::uuid)', [off.ad.id, off.ad.version, REASON, rid()]);
    assert.equal(on.ad.status, 'live');
    assert.deepEqual((await pub()).ads.map((x) => x.title), ['Town hall meeting', 'Clerk wanted']);
  });

  await t.test('invalid input is rejected with validation errors and no audit row', async () => {
    const n = (await audits()).length;
    const bad = [
      { kind: 'scam', title: 'x', starts_at: hourAgo() }, { kind: 'event', title: '', starts_at: hourAgo() },
      { kind: 'event', title: 'x'.repeat(41), starts_at: hourAgo() }, { kind: 'event', title: ' pad', starts_at: hourAgo() },
      { kind: 'event', title: 'bad‮', starts_at: hourAgo() }, { kind: 'event', title: 'ok', body: 'y'.repeat(121), starts_at: hourAgo() },
      { kind: 'event', title: 'ok', starts_at: 'not a date' }, { kind: 'event', title: 'ok' },
      { kind: 'event', title: 'ok', starts_at: hourAgo(), ends_at: new Date(Date.now() - 7200e3).toISOString() },
      { kind: 'event', title: 'ok', starts_at: hourAgo(), image_path: 'ads/x.webp' },
      { kind: 'event', title: 'ok', starts_at: hourAgo(), destination_type: 'app' },
      { kind: 'event', title: 'ok', starts_at: hourAgo(), source: 'purchase' },
      { kind: 'event', title: 'ok', starts_at: hourAgo(), sort_order: -5 },
    ];
    for (const f of bad) await assert.rejects(create(f), code('22023'), JSON.stringify(f));
    await assert.rejects(create({ kind: 'event', title: 'ok', starts_at: hourAgo() }, true, rid(), 'shrt'), code('22023'), 'reason too short');
    await assert.rejects(create({ kind: 'event', title: 'ok', starts_at: hourAgo() }, true, null), code('22023'), 'request id required');
    assert.equal((await audits()).length, n);
  });

  await t.test('duplicate requests replay the stored result; reuse for another action is refused', async () => {
    const req = rid();
    const r1 = await create({ kind: 'promotion', title: 'Sale', starts_at: hourAgo() }, true, req);
    const r2 = await create({ kind: 'promotion', title: 'Sale', starts_at: hourAgo() }, true, req);
    assert.equal(r2.replayed, true); assert.equal(r2.ad.id, r1.ad.id); assert.equal(r2.audit_id, r1.audit_id);
    assert.equal((await list()).ads.filter((x) => x.title === 'Sale').length, 1, 'no second ad');
    await assert.rejects(owner('public.imap_admin_ad_set_enabled($1::uuid, $2, false, $3, $4::uuid)', [r1.ad.id, r1.ad.version, REASON, req]), code('22023'));
  });

  await t.test('edits use optimistic concurrency; stale versions are refused; audit has before/after', async () => {
    const r = await owner('public.imap_admin_ad_update($1::uuid, $2, $3::jsonb, $4, $5::uuid)',
      [first.id, first.version, JSON.stringify({ title: 'Town hall tonight', ends_at: null }), REASON, rid()]);
    assert.equal(r.ad.title, 'Town hall tonight'); assert.equal(r.ad.version, first.version + 1);
    await assert.rejects(owner('public.imap_admin_ad_update($1::uuid, $2, $3::jsonb, $4, $5::uuid)',
      [first.id, first.version, JSON.stringify({ title: 'Stale edit' }), REASON, rid()]), code('PT409'));
    const a = (await audits()).find((x) => x.audit_id === r.audit_id || x.id === r.audit_id);
    assert.equal(a.before.title, 'Town hall meeting'); assert.equal(a.after.title, 'Town hall tonight');
    assert.equal(a.action, 'ad.update'); assert.equal(a.reason, REASON); assert.equal(a.actor_citizen_id, IDS.A);
    await assert.rejects(owner('public.imap_admin_ad_update($1::uuid, $2, $3::jsonb, $4, $5::uuid)',
      [first.id, r.ad.version, JSON.stringify({ kind: 'nope' }), REASON, rid()]), code('22023'));
  });

  await t.test('reorder needs the full list and a fresh list etag; public order follows', async () => {
    const l = await list();
    const ids = l.ads.map((x) => x.id).reverse();
    await assert.rejects(owner('public.imap_admin_ads_reorder($1::uuid[], $2, $3, $4::uuid)', [ids.slice(1), l.list_etag, REASON, rid()]), code('22023'));
    await assert.rejects(owner('public.imap_admin_ads_reorder($1::uuid[], $2, $3, $4::uuid)', [[ids[0], ...ids.slice(0, -1)], l.list_etag, REASON, rid()]), code('22023'));
    await assert.rejects(owner('public.imap_admin_ads_reorder($1::uuid[], $2, $3, $4::uuid)', [ids, 'stale', REASON, rid()]), code('PT409'));
    const r = await owner('public.imap_admin_ads_reorder($1::uuid[], $2, $3, $4::uuid)', [ids, l.list_etag, REASON, rid()]);
    assert.deepEqual((await list()).ads.map((x) => x.id), ids);
    assert.deepEqual((await list()).ads.map((x) => x.sort_order), ids.map((_, i) => i + 1));
    const liveTitles = (await list()).ads.filter((x) => x.status === 'live').map((x) => x.title);
    assert.deepEqual((await pub()).ads.map((x) => x.title), liveTitles, 'public rotation order follows');
    assert.ok(r.list_etag && r.list_etag !== l.list_etag);
  });

  await t.test('soft delete hides the ad everywhere and keeps history', async () => {
    const l = await list();
    const victim = l.ads.find((x) => x.title === 'Sale');
    await owner('public.imap_admin_ad_delete($1::uuid, $2, $3, $4::uuid)', [victim.id, victim.version, REASON, rid()]);
    assert.ok(!(await list()).ads.some((x) => x.id === victim.id));
    assert.ok(!(await pub()).ads.some((x) => x.id === victim.id));
    assert.equal((await db.query('SELECT count(*)::int n FROM public.imap_ads WHERE id = $1 AND deleted_at IS NOT NULL', [victim.id])).rows[0].n, 1);
    const l2 = await list();                                            // reorder still works after a delete
    await owner('public.imap_admin_ads_reorder($1::uuid[], $2, $3, $4::uuid)', [l2.ads.map((x) => x.id), l2.list_etag, REASON, rid()]);
  });

  await t.test('configuration: propose → apply with base version, expiry, proposer binding and validation', async () => {
    const cur = await owner("public.imap_admin_config_get('billboards')");
    assert.deepEqual(cur.payload, { rotation_seconds: 12 });
    for (const bad of [{ rotation_seconds: 2 }, { rotation_seconds: 121 }, { rotation_seconds: 12.5 }, { rotation_seconds: '20' }, { other: 1 }, []]) {
      await assert.rejects(owner("public.imap_admin_config_propose('billboards', $1::jsonb, $2, $3, $4::uuid)", [JSON.stringify(bad), cur.version_id, REASON, rid()]), code('22023'), JSON.stringify(bad));
    }
    await assert.rejects(owner("public.imap_admin_config_propose('economy', '{}'::jsonb, 1, $1, $2::uuid)", [REASON, rid()]), code('22023'), 'unregistered domain');
    await assert.rejects(owner("public.imap_admin_config_propose('billboards', '{\"rotation_seconds\":20}'::jsonb, 999, $1, $2::uuid)", [REASON, rid()]), code('PT409'), 'stale base');
    const p = await owner("public.imap_admin_config_propose('billboards', '{\"rotation_seconds\":20}'::jsonb, $1, $2, $3::uuid)", [cur.version_id, REASON, rid()]);
    assert.deepEqual(p.current, { rotation_seconds: 12 }); assert.deepEqual(p.proposed, { rotation_seconds: 20 });
    assert.equal((await pub()).rotation_seconds, 12, 'nothing changes before confirmation');
    const p2 = await owner("public.imap_admin_config_propose('billboards', '{\"rotation_seconds\":30}'::jsonb, $1, $2, $3::uuid)", [cur.version_id, REASON, rid()]);
    await owner('public.imap_admin_config_apply($1, $2, $3::uuid)', [p.proposal_id, REASON, rid()]);
    assert.equal((await pub()).rotation_seconds, 20);
    await assert.rejects(owner('public.imap_admin_config_apply($1, $2, $3::uuid)', [p2.proposal_id, REASON, rid()]), code('PT409'), 'competing proposal on an old base is refused');
    await assert.rejects(owner('public.imap_admin_config_apply($1, $2, $3::uuid)', [p.proposal_id, REASON, rid()]), code('22023'), 'proposal cannot be applied twice');
    const cur2 = await owner("public.imap_admin_config_get('billboards')");
    const p3 = await owner("public.imap_admin_config_propose('billboards', '{\"rotation_seconds\":15}'::jsonb, $1, $2, $3::uuid)", [cur2.version_id, REASON, rid()]);
    await db.query(`INSERT INTO public.moneytree_owners VALUES ('${IDS.B}')`);
    await assert.rejects(as('authenticated', UB, 'SELECT public.imap_admin_config_apply($1, $2, $3::uuid)', [p3.proposal_id, REASON, rid()]), code('42501'), 'only the proposer confirms');
    await db.query(`DELETE FROM public.moneytree_owners WHERE citizen_id = '${IDS.B}'`);
    await db.query(`UPDATE public.imap_config_versions SET expires_at = now() - interval '1 s' WHERE id = $1`, [p3.proposal_id]);
    await assert.rejects(owner('public.imap_admin_config_apply($1, $2, $3::uuid)', [p3.proposal_id, REASON, rid()]), code('22023'), 'expired');
    assert.equal((await pub()).rotation_seconds, 20);
  });

  await t.test('audit is complete, readable only by the owner, and immutable', async () => {
    const rows = await audits();
    assert.ok(rows.length >= 10);
    assert.equal(new Set(rows.map((r) => r.request_id)).size, rows.length, 'one row per request');
    for (const r of rows) { assert.ok(r.reason.length >= 5); assert.equal(r.actor_citizen_id, IDS.A); assert.ok(r.result); }
    const l = await owner("public.imap_admin_audit_list('billboards', NULL, 5)");
    assert.equal(l.length, 5); assert.ok(l[0].id > l[4].id);
    await assert.rejects(db.query('UPDATE public.imap_admin_audit SET reason = $1', ['tampered']), /cannot be changed/);
    await assert.rejects(db.query('DELETE FROM public.imap_admin_audit'), /cannot be changed/);
    await assert.rejects(db.query('TRUNCATE public.imap_admin_audit'), /cannot be changed/);
    await assert.rejects(owner('public.imap_admin_audit_list(NULL, NULL, 500)'), code('22023'));
  });

  await t.test('function hardening: definer functions pin search_path; no browser grants on tables', async () => {
    const fns = (await db.query(`SELECT proname, prosecdef, proconfig FROM pg_proc WHERE proname LIKE 'imap_admin%'`)).rows;
    assert.ok(fns.length >= 20);
    for (const f of fns) assert.deepEqual(f.proconfig, ['search_path=""'], f.proname);
    const grants = (await db.query(`SELECT table_name, privilege_type, grantee FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated') AND table_name IN ('imap_admin_audit','imap_config_versions','imap_config_active')`)).rows;
    assert.deepEqual(grants, []);
  });
});
