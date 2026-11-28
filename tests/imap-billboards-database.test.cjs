// iMap Phase 9 billboards — database tests (PGlite). Migration 20261202000030 on the shared test
// environment (roles, auth.uid(), citizens) used by the iMap walking tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { IDS, environmentSql } = require('./helpers/imap-walking-env.cjs');

const SQL = fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations/20261202000030_imap_billboards.sql'), 'utf8');
const IMG = 'ads/0b6e3c3e-1d2f-4a8b-9c7d-112233445566.webp';

test('iMap billboards (database)', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(environmentSql());
  await db.exec(SQL);

  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const get = async (etag = null) => (await as('authenticated', IDS.UA, 'SELECT public.imap_get_billboards($1) AS v', [etag])).rows[0].v;
  let order = 0;
  const ad = (o = {}) => db.query(`INSERT INTO public.imap_ads (kind, title, body, starts_at, ends_at, enabled, sort_order, image_path)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`, [o.kind || 'announcement', o.title ?? `Ad ${order + 1}`, o.body ?? '',
    o.starts ?? 'now()'.replace('now()', new Date(Date.now() - 3600e3).toISOString()), o.ends ?? null, o.enabled ?? true, o.order ?? ++order, o.image ?? null]);

  await t.test('empty inventory and vacant presidency (never fabricated)', async () => {
    const v = await get();
    assert.deepEqual(v.ads, []);
    assert.deepEqual(v.president, { state: 'vacant' });
    assert.equal(v.rotation_seconds, 12);
    assert.equal(v.next_change_ms, null);
    assert.match(v.etag, /^[0-9a-f]{32}$/);
  });

  await t.test('only enabled, live ads are returned, in order; schedule boundaries are exact', async () => {
    const now = Date.now();
    await ad({ title: 'Live second', order: 20 });
    await ad({ title: 'Live first', order: 10, image: IMG });
    await ad({ title: 'Disabled', enabled: false });
    await ad({ title: 'Expired', ends: new Date(now - 1000).toISOString() });
    await ad({ title: 'Future', starts: new Date(now + 3600e3).toISOString() });
    await ad({ title: 'Ends later', order: 30, starts: new Date(now - 60e3).toISOString(), ends: new Date(now + 7200e3).toISOString() });
    await db.query(`UPDATE public.imap_ads SET deleted_at = now() WHERE title = 'Live second'`);
    const v = await get();
    assert.deepEqual(v.ads.map((a) => a.title), ['Live first', 'Ends later']);
    assert.equal(v.ads[0].image_path, IMG);
    assert.ok(Math.abs(v.next_change_ms - (now + 3600e3)) < 2000, 'next change = the future start');
    // Boundaries: starts_at = now is live; ends_at = now is not (half-open window).
    await db.exec('BEGIN');
    await db.query(`INSERT INTO public.imap_ads (kind, title, starts_at, enabled, sort_order) VALUES ('event', 'Starts now', now(), true, 900)`);
    await db.query(`INSERT INTO public.imap_ads (kind, title, starts_at, ends_at, enabled, sort_order) VALUES ('event', 'Ends now', now() - interval '1 h', now(), true, 901)`);
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [IDS.UA]);
    await db.exec('SET LOCAL ROLE authenticated');
    const inTx = (await db.query('SELECT public.imap_get_billboards(NULL) AS v')).rows[0].v;
    await db.exec('ROLLBACK');
    const titles = inTx.ads.map((a) => a.title);
    assert.ok(titles.includes('Starts now')); assert.ok(!titles.includes('Ends now'));
  });

  await t.test('etag: unchanged data → not_modified; any ad or settings change → new etag', async () => {
    const a = await get();
    const nm = await get(a.etag);
    assert.equal(nm.not_modified, true); assert.equal(nm.ads, undefined);
    await db.query(`UPDATE public.imap_ads SET body = 'Updated' WHERE title = 'Live first'`);
    const b = await get(a.etag);
    assert.notEqual(b.etag, a.etag); assert.equal(b.ads[0].body, 'Updated'); assert.equal(b.ads[0].version, 2);
    await db.query('UPDATE public.imap_billboard_settings SET rotation_seconds = 20');
    const c = await get(b.etag);
    assert.notEqual(c.etag, b.etag); assert.equal(c.rotation_seconds, 20);
    await assert.rejects(get('x'.repeat(65)), (e) => e.code === '22023');
  });

  await t.test('unsafe or invalid content is rejected by the database', async () => {
    const bad = [
      ['title control char', { title: 'Bad\u0007' }],
      ['title bidi override', { title: 'evil‮exe' }],
      ['body newline', { body: 'line1\nline2' }],
      ['title too long', { title: 'x'.repeat(41) }],
      ['empty title', { title: '' }],
      ['padded title', { title: ' padded ' }],
      ['body too long', { body: 'y'.repeat(121) }],
      ['image URL', { image: 'https://evil.example/x.webp' }],
      ['image traversal', { image: 'ads/../secrets.webp' }],
      ['image svg', { image: 'ads/0b6e3c3e-1d2f-4a8b-9c7d-112233445566.svg' }],
      ['unknown kind', { kind: 'scam' }],
      ['end before start', { starts: new Date().toISOString(), ends: new Date(Date.now() - 1000).toISOString() }],
    ];
    for (const [name, o] of bad) await assert.rejects(ad(o), /check|violates|value too long/i, name);
    await assert.rejects(db.query(`INSERT INTO public.imap_ads (kind, title, starts_at, sort_order, destination_type) VALUES ('event','x',now(),999,'url')`), /check/i, 'navigation deferred');
    await assert.rejects(db.query(`INSERT INTO public.imap_ads (kind, title, starts_at, sort_order, source) VALUES ('event','x',now(),998,'purchase')`), /check/i, 'no purchased ads');
    await assert.rejects(db.query(`INSERT INTO public.imap_ads (kind, title, starts_at, sort_order, image_path_night) VALUES ('event','x',now(),997,$1)`, [IMG]), /check/i, 'night image needs day image');
    await assert.rejects(ad({ order: 10 }), /unique/i, 'sort order unique');
    await assert.rejects(db.query('UPDATE public.imap_billboard_settings SET rotation_seconds = 2'), /check/i);
  });

  await t.test('ordinary citizens and anonymous users cannot read tables or write anything', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const tbl of ['imap_ads', 'imap_billboard_settings', 'government_officeholders']) {
        await assert.rejects(as(role, IDS.UA, `SELECT * FROM public.${tbl}`), (e) => e.code === '42501', `${role} read ${tbl}`);
      }
      await assert.rejects(as(role, IDS.UA, `INSERT INTO public.imap_ads (kind, title, starts_at, sort_order) VALUES ('event','x',now(),5000)`), (e) => e.code === '42501');
      await assert.rejects(as(role, IDS.UA, `UPDATE public.imap_billboard_settings SET rotation_seconds = 5`), (e) => e.code === '42501');
      await assert.rejects(as(role, IDS.UA, `INSERT INTO public.government_officeholders (office_key, citizen_id, source, election_ref, certified_at, term_start) VALUES ('president', '${IDS.A}', 'election', 'fake', now(), now())`), (e) => e.code === '42501');
    }
    await assert.rejects(as('anon', null, 'SELECT public.imap_get_billboards()'), (e) => e.code === '42501');
    await assert.rejects(as('authenticated', null, 'SELECT public.imap_get_billboards()'), (e) => e.code === '28000');
    const fn = (await db.query(`SELECT prosecdef, proconfig, prosrc FROM pg_proc WHERE proname = 'imap_get_billboards'`)).rows[0];
    assert.equal(fn.prosecdef, true); assert.deepEqual(fn.proconfig, ['search_path=""']);
    assert.ok(!/\b(INSERT|UPDATE|DELETE)\b/.test(fn.prosrc), 'read RPC never writes');
  });

  await t.test('president: only a current certified election result is shown; deletion → vacant', async () => {
    await assert.rejects(db.query(`INSERT INTO public.government_officeholders (office_key, citizen_id, source, election_ref, certified_at, term_start)
      VALUES ('president', '${IDS.A}', 'appointment', 'x', now(), now())`), /check/i, 'no appointments');
    await db.query(`INSERT INTO public.government_officeholders (office_key, citizen_id, source, election_ref, certified_at, term_start)
      VALUES ('president', '${IDS.B}', 'election', 'future-term', now(), now() + interval '1 day')`);
    assert.equal((await get()).president.state, 'vacant', 'term not started yet');
    await db.query(`DELETE FROM public.government_officeholders`);
    await db.query(`INSERT INTO public.government_officeholders (office_key, citizen_id, source, election_ref, certified_at, term_start)
      VALUES ('president', '${IDS.A}', 'election', 'test-2026-1', now(), now() - interval '1 h')`);
    const v = await get();
    assert.equal(v.president.state, 'holder'); assert.equal(v.president.name, 'Walker A'); assert.equal(v.president.portrait, null);
    await assert.rejects(db.query(`INSERT INTO public.government_officeholders (office_key, citizen_id, source, election_ref, certified_at, term_start)
      VALUES ('president', '${IDS.B}', 'election', 'dup', now(), now())`), /unique|duplicate/i, 'one current president');
    await db.query(`UPDATE public.government_officeholders SET citizen_id = NULL`);       // as ON DELETE SET NULL would
    assert.deepEqual((await get()).president, { state: 'vacant' });
  });
});
