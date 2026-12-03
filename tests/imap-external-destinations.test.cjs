const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const { adminSchemaSql, IDS } = require('./helpers/imap-admin-env.cjs');
const { validExternalDestination, validAd } = require('../imap/imap-billboards.js');
const read = n => fs.readFileSync(path.join(__dirname, '../supabase/migrations', n), 'utf8');

test('external destinations reject unsafe URLs before navigation and never consume an ad URL', () => {
  const value = url => ({ type: 'external', key: 'city-help', name: 'City help', url });
  for (const url of ['http://example.com/', 'javascript:alert(1)', 'https://user:pass@example.com/', 'https://localhost/', 'https://127.0.0.1/', 'https://[::1]/', 'https://example.com:8443/', 'https://example.com/\\evil', 'https://example.com/\npath', 'https://example.com/é']) assert.equal(validExternalDestination(value(url)), null, url);
  assert.equal(validExternalDestination(value('https://example.com/help?q=one')).host, 'example.com');
  const ad = { id: randomUUID(), kind: 'announcement', title: 'Help', body: '', starts_at_ms: 0, ends_at_ms: null, destination_type: 'external', destination_key: 'city-help', destination_url: 'javascript:alert(1)' };
  assert.deepEqual(validAd(ad).destination, { type: 'external', key: 'city-help' });
  assert.equal(validAd({ ...ad, destination_key: 'https://example.com/' }), null);
});

test('owner allowlist is audited, versioned, private, and resolved only for live approved ads', async t => {
  const db = await PGlite.create(); t.after(() => db.close());
  for (const sql of adminSchemaSql()) await db.exec(sql);
  for (const n of ['20261202000005_imap_catalog.sql', '20261202000054_imap_billboard_destinations.sql', '20261202000057_imap_external_destinations.sql', '20261203000014_conflict_errcode_pt409.sql']) await db.exec(read(n));
  async function as(user, sql, args = []) {
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user || '']); await db.exec('SET ROLE authenticated');
    try { return (await db.query(`SELECT ${sql} AS v`, args)).rows[0].v; } finally { await db.exec('RESET ROLE'); }
  }
  const save = (user, url, version = 0, enabled = true, request = randomUUID()) => as(user, 'public.imap_admin_external_destination_save($1,$2,$3,$4,$5,$6,$7)', ['city-help', 'City help', url, enabled, version, 'Approve the help website', request]);
  const code = c => e => e.code === c;
  await assert.rejects(save(IDS.UB, 'https://example.com/'), code('42501'));
  await assert.rejects(as(IDS.UB, 'public.imap_admin_external_destinations_list()'), code('42501'));
  await db.exec('SET ROLE authenticated'); await assert.rejects(db.query('SELECT * FROM public.imap_external_destinations'), code('42501')); await db.exec('RESET ROLE');
  for (const url of ['http://example.com/', 'https://user@example.com/', 'https://127.0.0.1/', 'https://localhost/', 'https://[::1]/', 'https://example.com:443/', 'https://example.com/\\evil', 'https://example.com/\n']) await assert.rejects(save(IDS.UA, url), code('22023'));
  const request = randomUUID(); const approved = await save(IDS.UA, 'https://example.com/help', 0, true, request);
  assert.equal(approved.destination.version, 1);
  const replay = await save(IDS.UA, 'https://example.com/help', 0, true, request); assert.equal(replay.replayed, true);
  await assert.rejects(save(IDS.UA, 'https://example.com/changed', 0), code('PT409'));
  const ad = (await as(IDS.UA, 'public.imap_admin_ad_create($1::jsonb,$2,$3,$4)', [JSON.stringify({ kind: 'announcement', title: 'City help', body: '', starts_at: new Date(Date.now()-3600000).toISOString(), ends_at: null }), true, 'Create website link ad', randomUUID()])).ad;
  await as(IDS.UA, 'public.imap_admin_ad_destination_set($1,$2,$3,$4,$5,$6)', [ad.id, ad.version, 'external', 'city-help', 'Link approved help website', randomUUID()]);
  const resolve = () => as(IDS.UB, 'public.imap_resolve_external_destination($1)', [ad.id]);
  assert.equal((await resolve()).url, 'https://example.com/help');
  const publicFeed = await as(IDS.UB, 'public.imap_get_billboards()'); assert.equal(JSON.stringify(publicFeed).includes('https://example.com'), false);
  const ownerList = await as(IDS.UA, 'public.imap_admin_ads_list()'); assert.equal(ownerList.external_destinations.length, 1); assert.equal(ownerList.destination_options.external[0].key, 'city-help');
  await save(IDS.UA, 'https://example.com/help', 1, false); await assert.rejects(resolve(), code('P0002'));
  await save(IDS.UA, 'https://example.com/new-help', 2, true); assert.equal((await resolve()).url, 'https://example.com/new-help');
  await db.query("UPDATE public.imap_ads SET ends_at=now()-interval '1 second' WHERE id=$1", [ad.id]); await assert.rejects(resolve(), code('P0002'));
  await assert.rejects(as(null, 'public.imap_resolve_external_destination($1)', [ad.id]), code('28000'));
  const count = (await db.query("SELECT count(*)::int AS n FROM public.imap_admin_audit WHERE action='external.destination.save'")).rows[0].n; assert.equal(count, 3, 'replay and denied/stale changes create no extra approvals');
});
