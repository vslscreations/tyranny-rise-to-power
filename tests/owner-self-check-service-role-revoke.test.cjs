const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migration = name => fs.readFileSync(path.join(__dirname, '../supabase/migrations', name), 'utf8');
const RESTORE = '20261203000001_restore_owner_balance_self_check.sql';
const REVOKE = '20261203000004_revoke_service_role_owner_balance_self_check.sql';
const citizen = '20000000-0000-0000-0000-000000000001';
const ownerUser = '30000000-0000-0000-0000-000000000001';

const setup = async () => {
  const db = await PGlite.create();
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    CREATE TABLE public.citizens(id uuid PRIMARY KEY, auth_user_id uuid NOT NULL, public_name text NOT NULL);
    CREATE TABLE public.moneytree_owners(citizen_id uuid PRIMARY KEY REFERENCES public.citizens(id));
    INSERT INTO public.citizens VALUES ('${citizen}', '${ownerUser}', 'Owner Citizen');
    INSERT INTO public.moneytree_owners VALUES ('${citizen}');
    CREATE FUNCTION public.is_owner_for_authenticated_user(p_user_id uuid DEFAULT NULL)
    RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT true $$;
  `);
  return db;
};

const privileges = async db => (await db.query(`SELECT
    has_function_privilege('authenticated', 'public.owner_balance_self_check()', 'EXECUTE') AS authenticated,
    has_function_privilege('anon', 'public.owner_balance_self_check()', 'EXECUTE') AS anon,
    has_function_privilege('service_role', 'public.owner_balance_self_check()', 'EXECUTE') AS service_role`)).rows[0];

const expected = { authenticated: true, anon: false, service_role: false };

test('revoke migration removes the Production-style service_role grant and keeps authenticated', async t => {
  const db = await setup();
  t.after(() => db.close());
  await db.exec(migration(RESTORE));
  // Reproduce the Production ACL: service_role EXECUTE via default privileges.
  await db.exec('GRANT EXECUTE ON FUNCTION public.owner_balance_self_check() TO service_role');
  assert.equal((await privileges(db)).service_role, true);

  await db.exec(migration(REVOKE));
  assert.deepEqual(await privileges(db), expected);

  await db.exec(`SELECT set_config('request.jwt.claim.sub', '${ownerUser}', false)`);
  assert.deepEqual((await db.query('SELECT * FROM public.owner_balance_self_check()')).rows[0],
    { is_owner: true, citizen_id: citizen });
});

test('revoke migration is a no-op where the ACL is already correct and safe to re-run', async t => {
  const db = await setup();
  t.after(() => db.close());
  await db.exec(migration(RESTORE));
  await db.exec(migration(REVOKE));
  await db.exec(migration(REVOKE));
  assert.deepEqual(await privileges(db), expected);
});

test('revoke migration stops when the function is missing', async t => {
  const db = await setup();
  t.after(() => db.close());
  await assert.rejects(db.exec(migration(REVOKE)), /owner_balance_self_check\(\) is missing/);
});
