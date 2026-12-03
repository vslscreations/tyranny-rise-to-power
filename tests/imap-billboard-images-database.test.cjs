const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { adminSchemaSql, IDS } = require('./helpers/imap-admin-env.cjs');

const SQL = fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations/20261202000042_imap_billboard_images.sql'), 'utf8');
const IMG = 'ads/0b6e3c3e-1d2f-4a8b-9c7d-112233445566.webp';
const IMG_NIGHT = 'ads/4d10e6f4-4d7f-4eb6-8a64-a465a981a922.png';
const IMG_ALT = 'ads/9223e6f4-4d7f-4eb6-8a64-a465a981a922.webp';
const IMG_DAY_ALT = 'ads/9333e6f4-4d7f-4eb6-8a64-a465a981a922.webp';
const IMG_RETRY = 'ads/9443e6f4-4d7f-4eb6-8a64-a465a981a922.webp';
const REQUEST = '81111111-1111-4111-8111-111111111111';
let adRequestNumber = 0;
const nextAdRequest = () => `92222222-2222-4222-8222-${String(++adRequestNumber).padStart(12, '0')}`;

test('iMap billboard images (database)', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  for (const sql of adminSchemaSql()) await db.exec(sql);
  await db.exec(SQL);
  await db.exec(require('node:fs').readFileSync(require('node:path').join(__dirname,'..','supabase/migrations/20261203000014_conflict_errcode_pt409.sql'),'utf8'));   // conflicts raise PT409

  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const createAd = async () => (await as('authenticated', IDS.UA,
    "SELECT public.imap_admin_ad_create($1::jsonb, false, 'Create image test ad', $2::uuid) AS v",
    [JSON.stringify({ kind: 'announcement', title: `Image test ${adRequestNumber + 1}`, body: '', starts_at: new Date(Date.now() - 60000).toISOString(), ends_at: null }), nextAdRequest()])).rows[0].v.ad;
  const attach = (user, id, version, variant, image, request = REQUEST) => as('authenticated', user,
    'SELECT public.imap_admin_ad_attach_image($1::uuid, $2::bigint, $3, $4, $5, $6::uuid) AS v',
    [id, version, variant, image, 'Attach billboard artwork', request]);
  const upload = (path, mime = 'image/webp', size = 200000, owner = IDS.UA) => as('authenticated', owner,
    "INSERT INTO storage.objects(bucket_id, name, owner_id, metadata) VALUES ('imap-billboards', $1, $2, $3::jsonb)",
    [path, owner, JSON.stringify({ mimetype: mime, size })]);
  const serviceUpload = (path, metadata, owner = IDS.UA) => db.query(
    "INSERT INTO storage.objects(bucket_id, name, owner_id, metadata) VALUES ('imap-billboards', $1, $2, $3::jsonb)",
    [path, owner, JSON.stringify(metadata)]);

  await t.test('bucket is public-read, size/MIME constrained, and uploads are owner-only', async () => {
    const bucket = (await db.query("SELECT * FROM storage.buckets WHERE id='imap-billboards'")).rows[0];
    assert.equal(bucket.public, true);
    assert.equal(Number(bucket.file_size_limit), 524288);
    assert.deepEqual(bucket.allowed_mime_types, ['image/png', 'image/jpeg', 'image/webp']);
    await upload(IMG);
    await assert.rejects(upload('ads/4d10e6f4-4d7f-4eb6-8a64-a465a981a922.webp', 'image/webp', 1000, IDS.UB), (e) => e.code === '42501');
    await assert.rejects(as('anon', null, "INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES ('imap-billboards',$1,'anonymous')", [IMG_NIGHT]), (e) => e.code === '42501');
    const ownObjects = await as('authenticated', IDS.UA, "SELECT name FROM storage.objects WHERE bucket_id='imap-billboards'");
    assert.deepEqual(ownObjects.rows.map((row) => row.name), [IMG]);
    const foreignObjects = await as('authenticated', IDS.UB, "SELECT name FROM storage.objects WHERE bucket_id='imap-billboards'");
    assert.deepEqual(foreignObjects.rows, []);
    const foreignDelete = await as('authenticated', IDS.UB, "DELETE FROM storage.objects WHERE bucket_id='imap-billboards' AND name=$1", [IMG]);
    assert.equal(foreignDelete.rowCount, 0, 'RLS hides another owner\'s object from deletion');
    const deleted = await as('authenticated', IDS.UA, "DELETE FROM storage.objects WHERE bucket_id='imap-billboards' AND name=$1", [IMG]);
    assert.equal(deleted.rowCount, 1);
  });

  await t.test('only the uploading owner can attach valid uploaded media; the operation is versioned and audited', async () => {
    const ad = await createAd();
    await upload(IMG_ALT);
    const first = await attach(IDS.UA, ad.id, ad.version, 'day', IMG_ALT);
    assert.equal(first.rows[0].v.ad.image_path, IMG_ALT);
    assert.equal(first.rows[0].v.ad.image_path_night, null);
    assert.equal(first.rows[0].v.ad.version, ad.version + 1);
    assert.equal(first.rows[0].v.replayed, false);
    const audit = (await db.query("SELECT action, before, after FROM public.imap_admin_audit WHERE request_id=$1::uuid", [REQUEST])).rows[0];
    assert.equal(audit.action, 'ad.image.set');
    assert.equal(audit.before.image_path, null);
    assert.equal(audit.after.image_path, IMG_ALT);
    const list = (await as('authenticated', IDS.UA, 'SELECT public.imap_admin_ads_list() AS v')).rows[0].v;
    assert.equal(list.ads[0].image_path, IMG_ALT);
    await assert.rejects(attach(IDS.UB, ad.id, ad.version + 1, 'day', IMG_ALT, '83333333-3333-4333-8333-333333333333'), (e) => e.code === '42501');
    await assert.rejects(as('authenticated', IDS.UA, 'UPDATE public.imap_ads SET image_path=NULL WHERE id=$1::uuid', [ad.id]), (e) => e.code === '42501');
  });

  await t.test('night artwork requires a day image; removing the day image clears night artwork', async () => {
    const ad = await createAd();
    await upload(IMG_DAY_ALT); await upload(IMG_NIGHT, 'image/png');
    await assert.rejects(attach(IDS.UA, ad.id, ad.version, 'night', IMG_NIGHT, '84444444-4444-4444-8444-444444444444'), (e) => e.code === '22023');
    const day = await attach(IDS.UA, ad.id, ad.version, 'day', IMG_DAY_ALT, '85555555-5555-4555-8555-555555555555');
    const night = await attach(IDS.UA, ad.id, day.rows[0].v.ad.version, 'night', IMG_NIGHT, '86666666-6666-4666-8666-666666666666');
    assert.equal(night.rows[0].v.ad.image_path_night, IMG_NIGHT);
    const removed = await attach(IDS.UA, ad.id, night.rows[0].v.ad.version, 'day', null, '87777777-7777-4777-8777-777777777777');
    assert.equal(removed.rows[0].v.ad.image_path, null);
    assert.equal(removed.rows[0].v.ad.image_path_night, null);
  });

  await t.test('attachment rejects foreign, missing, oversized, unsupported and malformed uploads', async () => {
    const ad = await createAd();
    const cases = [
      ['not uploaded', 'ads/11111111-1111-4111-8111-111111111111.webp'],
      ['wrong mime', 'ads/22222222-2222-4222-8222-222222222222.webp'],
      ['too large', 'ads/33333333-3333-4333-8333-333333333333.webp'],
      ['foreign owner', 'ads/44444444-4444-4444-8444-444444444444.webp'],
      ['bad path', '../image.webp'],
    ];
    await serviceUpload(cases[1][1], { mimetype: 'image/svg+xml', size: 1000 });
    await serviceUpload(cases[2][1], { mimetype: 'image/webp', size: 524289 });
    await serviceUpload(cases[3][1], { mimetype: 'image/webp', size: 1000 }, IDS.UB);
    const requests = [
      '91111111-1111-4111-8111-111111111111', '92222222-2222-4222-8222-111111111112',
      '93333333-3333-4333-8333-111111111113', '94444444-4444-4444-8444-111111111114',
      '95555555-5555-4555-8555-111111111115',
    ];
    for (const [i, [label, image]] of cases.entries()) {
      await assert.rejects(attach(IDS.UA, ad.id, ad.version, 'day', image, requests[i]), undefined, label);
    }
  });

  await t.test('stale versions fail; request retries replay; browser roles cannot call internal helpers', async () => {
    const ad = await createAd(); await upload(IMG_RETRY);
    const first = await attach(IDS.UA, ad.id, ad.version, 'day', IMG_RETRY, '89999999-9999-4999-8999-999999999999');
    const retry = await attach(IDS.UA, ad.id, ad.version, 'day', IMG_RETRY, '89999999-9999-4999-8999-999999999999');
    assert.equal(retry.rows[0].v.replayed, true);
    assert.equal(retry.rows[0].v.audit_id, first.rows[0].v.audit_id);
    await assert.rejects(attach(IDS.UA, ad.id, ad.version, 'day', null, '8aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), (e) => e.code === 'PT409');
    await assert.rejects(as('authenticated', IDS.UB, 'SELECT public.imap_admin_ad_attach_image(NULL,NULL,NULL,NULL,NULL,NULL)'), (e) => e.code === '42501');
    const fn = (await db.query("SELECT prosecdef, proconfig, proacl FROM pg_proc WHERE proname='imap_admin_ad_attach_image'")).rows[0];
    assert.equal(fn.prosecdef, true); assert.deepEqual(fn.proconfig, ['search_path=""']);
    assert.ok(fn.proacl.some((x) => x === 'authenticated=X/postgres'));
    assert.ok(!fn.proacl.some((x) => /^(?:=X|anon=X|PUBLIC=X)/.test(x)));
  });
});