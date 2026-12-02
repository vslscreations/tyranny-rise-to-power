const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261202000039_authoritative_access_notification_prerequisites.sql'), 'utf8');
const OWNER_CITIZEN = '10000000-0000-4000-8000-000000000001';
const MOD_CITIZEN = '10000000-0000-4000-8000-000000000002';
const PLAYER_CITIZEN = '10000000-0000-4000-8000-000000000003';
const OWNER_USER = '20000000-0000-4000-8000-000000000001';
const MOD_USER = '20000000-0000-4000-8000-000000000002';
const PLAYER_USER = '20000000-0000-4000-8000-000000000003';

test('authoritative owner, moderator and notification prerequisites preserve caller boundaries', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    CREATE TABLE public.citizens (
      id uuid PRIMARY KEY, auth_user_id uuid UNIQUE NOT NULL,
      public_name text NOT NULL, registration_date timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE public.moneytree_moderators (citizen_id uuid PRIMARY KEY REFERENCES public.citizens(id));
    INSERT INTO public.citizens(id, auth_user_id, public_name) VALUES
      ('${OWNER_CITIZEN}', '${OWNER_USER}', 'Test Owner'),
      ('${MOD_CITIZEN}', '${MOD_USER}', 'Test Moderator'),
      ('${PLAYER_CITIZEN}', '${PLAYER_USER}', 'Test Player');
    INSERT INTO public.moneytree_moderators(citizen_id) VALUES ('${MOD_CITIZEN}');
    CREATE FUNCTION public.can_access_moderator_app() RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
        SELECT EXISTS (SELECT 1 FROM public.moneytree_moderators m
          JOIN public.citizens c ON c.id=m.citizen_id WHERE c.auth_user_id=auth.uid())
      $$;
    REVOKE ALL ON FUNCTION public.can_access_moderator_app() FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.can_access_moderator_app() TO authenticated;
  `);
  await db.exec(migration);
  await db.exec(`INSERT INTO public.moneytree_owners(citizen_id) VALUES ('${OWNER_CITIZEN}');`);

  const withAuth = async (userId, sql) => {
    await db.exec('SET ROLE authenticated');
    await db.exec(`SET request.jwt.claim.sub = '${userId}'`);
    try {
      return await db.query(sql);
    } finally {
      await db.exec('RESET ROLE; RESET request.jwt.claim.sub');
    }
  };
  const access = async (userId, functionName) => {
    const result = await withAuth(userId, `SELECT public.${functionName}() AS allowed`);
    return result.rows[0].allowed;
  };

  await t.test('only the registered owner has owner authorization', async () => {
    assert.equal(await access(OWNER_USER, 'is_owner_for_authenticated_user'), true);
    assert.equal(await access(MOD_USER, 'is_owner_for_authenticated_user'), false);
    assert.equal(await access(PLAYER_USER, 'is_owner_for_authenticated_user'), false);
    assert.equal(await access('30000000-0000-4000-8000-000000000001', 'is_owner_for_authenticated_user'), false);
    await assert.rejects(
      withAuth(OWNER_USER, `SELECT public.is_owner_for_authenticated_user('${MOD_USER}')`),
      /User context mismatch|42501/
    );
  });

  await t.test('moderator gates use only the existing moderator membership', async () => {
    assert.equal(await access(MOD_USER, 'is_newsroom_moderator_for_authenticated_user'), true);
    assert.equal(await access(MOD_USER, 'can_access_moderator_app'), true);
    assert.equal(await access(OWNER_USER, 'is_newsroom_moderator_for_authenticated_user'), false);
    assert.equal(await access(OWNER_USER, 'can_access_moderator_app'), false);
    assert.equal(await access(PLAYER_USER, 'is_newsroom_moderator_for_authenticated_user'), false);
    assert.equal(await access(PLAYER_USER, 'can_access_moderator_app'), false);
  });

  await t.test('anonymous and direct table access stay blocked; notification RPCs are citizen scoped', async () => {
    assert.equal((await db.query(`SELECT has_function_privilege('anon', 'public.is_owner_for_authenticated_user(uuid)', 'EXECUTE') AS ok`)).rows[0].ok, false);
    assert.equal((await db.query(`SELECT has_function_privilege('anon', 'public.is_newsroom_moderator_for_authenticated_user()', 'EXECUTE') AS ok`)).rows[0].ok, false);
    assert.equal((await db.query(`SELECT has_function_privilege('authenticated', 'public.emit_game_notification(uuid,text,text,text,text,uuid,text,uuid,jsonb)', 'EXECUTE') AS ok`)).rows[0].ok, false);
    assert.equal((await db.query(`SELECT has_function_privilege('authenticated', 'public.get_game_notifications(integer,boolean)', 'EXECUTE') AS ok`)).rows[0].ok, true);
    await assert.rejects(withAuth(PLAYER_USER, 'SELECT * FROM public.moneytree_owners'), /permission denied/);
    await assert.rejects(withAuth(PLAYER_USER, `INSERT INTO public.moneytree_owners(citizen_id) VALUES ('${PLAYER_CITIZEN}')`), /permission denied/);
    await assert.rejects(withAuth(PLAYER_USER, 'SELECT * FROM public.game_notifications'), /permission denied/);

    await db.query(`SELECT public.emit_game_notification('${PLAYER_CITIZEN}', 'account', 'Hello', 'Private', 'profile', NULL, 'test-event', NULL, '{}'::jsonb)`);
    await db.query(`SELECT public.emit_game_notification('${MOD_CITIZEN}', 'account', 'Other', 'Not yours', 'profile', NULL, 'other-event', NULL, '{}'::jsonb)`);
    const visible = await withAuth(PLAYER_USER, `SELECT public.get_game_notifications(0, false) AS value`);
    assert.equal(visible.rows[0].value.items.length, 1);
    assert.equal(visible.rows[0].value.items[0].body, 'Private');
    await withAuth(PLAYER_USER, 'SELECT public.read_game_notifications(NULL, now())');
    const read = await db.query('SELECT count(*)::int AS n FROM public.game_notification_reads WHERE citizen_id=$1', [PLAYER_CITIZEN]);
    assert.equal(read.rows[0].n, 1);
    const crossRead = await withAuth(PLAYER_USER, `SELECT public.read_game_notifications('${(await db.query(`SELECT id FROM public.game_notifications WHERE recipient_id='${MOD_CITIZEN}'`)).rows[0].id}', now())`);
    assert.equal(crossRead.rows.length, 1);
    const stillOnlyOwn = await db.query('SELECT count(*)::int AS n FROM public.game_notification_reads WHERE citizen_id=$1', [PLAYER_CITIZEN]);
    assert.equal(stillOnlyOwn.rows[0].n, 1);
  });
});
