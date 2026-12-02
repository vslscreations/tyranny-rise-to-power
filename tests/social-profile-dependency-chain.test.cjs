const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { environmentSql, IDS } = require('./helpers/imap-walking-env.cjs');

const root = path.join(__dirname, '..');
const readMigration = name => fs.readFileSync(path.join(root, 'supabase/migrations', name), 'utf8');
const chain = [
  '20261109_social_media_phase_1_core_tables.sql',
  '20261110000000_social_media_feed_functions.sql',
  '20261111_social_media_create_post_function.sql',
  '20261112_social_media_like_function.sql',
  '20261113_social_media_comment_functions.sql',
  '20261114_social_media_post_management_functions.sql',
  '20261115_social_media_citizen_profile_rpc.sql',
  '20261130000023_social_media_handles.sql',
  '20261130000030_public_citizen_profile_details.sql',
];

test('approved social foundation and public-profile migrations compose without changing citizen records', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(environmentSql());
  await db.exec(`
    ALTER TABLE public.citizens
      ADD COLUMN avatar_url text,
      ADD COLUMN political_party text DEFAULT 'Independent',
      ADD COLUMN registration_date timestamptz DEFAULT now();
    ALTER TABLE public.citizen_private
      ADD COLUMN profession text DEFAULT 'Civilian',
      ADD COLUMN social_class text DEFAULT 'Homeless',
      ADD COLUMN education text DEFAULT 'No Diploma';
  `);
  const before = await db.query(`
    SELECT count(*)::int AS citizens,
           (SELECT count(*)::int FROM public.citizen_private) AS private_rows,
           (SELECT sum(balance)::numeric FROM public.citizen_private) AS wallet_total
    FROM public.citizens
  `);

  for (const file of chain) {
    // PGlite does not bundle pgcrypto; the PostgreSQL function used by the schemas is built in.
    const sql = readMigration(file).replace(/create extension if not exists pgcrypto;\s*/ig, '');
    await db.exec(sql);
  }

  await t.test('social tables, constraints, indexes, triggers and RLS are restored', async () => {
    const tables = await db.query(`
      SELECT count(*)::int AS n FROM pg_tables
      WHERE schemaname='public' AND tablename IN
        ('social_posts','social_comments','social_post_reactions','social_follows','social_reports','citizen_social_handles')
    `);
    const rls = await db.query(`
      SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname IN
        ('social_posts','social_comments','social_post_reactions','social_follows','social_reports','citizen_social_handles')
        AND c.relrowsecurity
    `);
    const policies = await db.query(`SELECT count(*)::int AS n FROM pg_policies WHERE schemaname='public'
      AND tablename IN ('social_posts','social_comments','social_post_reactions','social_follows','social_reports')`);
    const constraints = await db.query(`
      SELECT count(*)::int AS n FROM pg_constraint
      WHERE conrelid IN (SELECT oid FROM pg_class WHERE relname IN
        ('social_posts','social_comments','social_post_reactions','social_follows','social_reports','citizen_social_handles'))
    `);
    const indexes = await db.query(`SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='public'
      AND tablename IN ('social_posts','social_comments','social_post_reactions','social_follows','social_reports','citizen_social_handles')`);
    const triggers = await db.query(`
      SELECT count(*)::int AS n FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
      WHERE NOT t.tgisinternal AND c.relname IN
        ('social_posts','social_comments','social_post_reactions','social_follows','social_reports','citizen_social_handles')
    `);
    assert.equal(tables.rows[0].n, 6);
    assert.equal(rls.rows[0].n, 6);
    assert.equal(policies.rows[0].n, 14);
    assert.ok(constraints.rows[0].n >= 20);
    assert.ok(indexes.rows[0].n >= 15);
    assert.ok(triggers.rows[0].n >= 10);
  });

  await t.test('profile access is authenticated and exposes only approved profile and social fields', async () => {
    const privilege = await db.query(`
      SELECT has_function_privilege('authenticated','public.get_citizen_social_profile(uuid)','EXECUTE') AS citizen,
             has_function_privilege('anon','public.get_citizen_social_profile(uuid)','EXECUTE') AS anonymous
    `);
    assert.equal(privilege.rows[0].citizen, true);
    assert.equal(privilege.rows[0].anonymous, false);
    await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub='${IDS.UA}';`);
    try {
      const profile = await db.query('SELECT * FROM public.get_citizen_social_profile($1)', [IDS.A]);
      assert.equal(profile.rows.length, 1);
      assert.equal(profile.rows[0].public_name, 'Walker A');
      assert.equal(profile.rows[0].profession, 'Civilian');
      assert.deepEqual(profile.rows[0].posts, []);
      assert.equal(Object.hasOwn(profile.rows[0], 'balance'), false);
      assert.equal(Object.hasOwn(profile.rows[0], 'score'), false);
      await assert.rejects(db.query('SELECT balance FROM public.citizen_private WHERE citizen_id=$1', [IDS.A]), /permission denied/);
    } finally {
      await db.exec('RESET ROLE; RESET request.jwt.claim.sub;');
    }
  });

  await t.test('social insert ownership is derived from auth.uid and original citizen data is untouched', async () => {
    await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub='${IDS.UB}';`);
    try {
      const post = await db.query(`INSERT INTO public.social_posts(content) VALUES ('Test post') RETURNING citizen_id`);
      assert.equal(post.rows[0].citizen_id, IDS.B);
      const handle = await db.query("SELECT * FROM public.register_citizen_social_handle('walker_b')");
      assert.equal(handle.rows[0].success, true);
    } finally {
      await db.exec('RESET ROLE; RESET request.jwt.claim.sub;');
    }
    const after = await db.query(`
      SELECT count(*)::int AS citizens,
             (SELECT count(*)::int FROM public.citizen_private) AS private_rows,
             (SELECT sum(balance)::numeric FROM public.citizen_private) AS wallet_total
      FROM public.citizens
    `);
    assert.deepEqual(after.rows, before.rows);
    const owned = await db.query('SELECT count(*)::int AS n FROM public.social_posts WHERE citizen_id=$1', [IDS.B]);
    assert.equal(owned.rows[0].n, 1);
  });
});
