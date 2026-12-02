const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migration = name => fs.readFileSync(path.join(__dirname, '../supabase/migrations', name), 'utf8');
const OWNER_MIGRATION = '20261203000001_restore_owner_balance_self_check.sql';
const SOCIAL_XP_MIGRATION = '20261203000002_social_post_xp.sql';
const citizen = '20000000-0000-0000-0000-000000000001';
const ownerUser = '30000000-0000-0000-0000-000000000001';
const ordinaryCitizen = '20000000-0000-0000-0000-000000000002';
const ordinaryUser = '30000000-0000-0000-0000-000000000002';

test('owner self-check migration restores only the approved authenticated owner gate', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    CREATE TABLE public.citizens(id uuid PRIMARY KEY, auth_user_id uuid NOT NULL, public_name text NOT NULL);
    CREATE TABLE public.moneytree_owners(citizen_id uuid PRIMARY KEY REFERENCES public.citizens(id));
    INSERT INTO public.citizens VALUES
      ('${citizen}', '${ownerUser}', 'Owner Citizen'),
      ('${ordinaryCitizen}', '${ordinaryUser}', 'Ordinary Citizen');
    INSERT INTO public.moneytree_owners VALUES ('${citizen}');
    CREATE FUNCTION public.is_owner_for_authenticated_user(p_user_id uuid DEFAULT NULL)
    RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.citizens c JOIN public.moneytree_owners o ON o.citizen_id=c.id
                     WHERE c.auth_user_id=auth.uid() AND (p_user_id IS NULL OR p_user_id=auth.uid()))
    $$;
  `);

  await db.exec(migration(OWNER_MIGRATION));
  const privilege = await db.query(`SELECT
      has_function_privilege('authenticated', 'public.owner_balance_self_check()', 'EXECUTE') AS authenticated,
      has_function_privilege('anon', 'public.owner_balance_self_check()', 'EXECUTE') AS anon,
      has_function_privilege('service_role', 'public.owner_balance_self_check()', 'EXECUTE') AS service_role`);
  assert.deepEqual(privilege.rows[0], { authenticated: true, anon: false, service_role: false });

  const runAs = async userId => (await db.query(`
    WITH owner_context AS MATERIALIZED (
      SELECT set_config('request.jwt.claim.sub', $1, true) AS claim_set
    )
    SELECT self.is_owner, self.citizen_id
    FROM owner_context CROSS JOIN LATERAL public.owner_balance_self_check() AS self
  `, [userId])).rows[0];
  assert.deepEqual(await runAs(ownerUser), { is_owner: true, citizen_id: citizen });
  assert.deepEqual(await runAs(ordinaryUser), { is_owner: false, citizen_id: ordinaryCitizen });
  await db.exec("SELECT set_config('request.jwt.claim.sub', '', false)");
  assert.deepEqual((await db.query('SELECT * FROM public.owner_balance_self_check()')).rows[0], {
    is_owner: false,
    citizen_id: null,
  });
});

test('social-post XP migration awards one idempotent point without changing wallets or MoneyTree', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE TABLE public.social_posts(id uuid PRIMARY KEY, citizen_id uuid NOT NULL, deleted_at timestamptz);
    CREATE TABLE public.xp_activity_rules(activity_key text PRIMARY KEY, xp_amount bigint, enabled boolean NOT NULL);
    INSERT INTO public.xp_activity_rules VALUES ('moneytree_approved', 5, true);
    CREATE TABLE public.citizen_xp(citizen_id uuid PRIMARY KEY, total_xp bigint NOT NULL DEFAULT 0);
    CREATE TABLE public.citizen_xp_ledger(
      citizen_id uuid NOT NULL, activity_key text NOT NULL, event_key text NOT NULL,
      amount bigint NOT NULL, UNIQUE(citizen_id, activity_key, event_key)
    );
    CREATE TABLE public.citizen_private(citizen_id uuid PRIMARY KEY, balance numeric NOT NULL DEFAULT 0);
    INSERT INTO public.citizen_xp VALUES ('${citizen}', 0);
    INSERT INTO public.citizen_private VALUES ('${citizen}', 0);
    CREATE FUNCTION public.award_citizen_xp(p_citizen_id uuid, p_activity_key text, p_event_key text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
    DECLARE configured_xp bigint;
    BEGIN
      SELECT xp_amount INTO configured_xp FROM public.xp_activity_rules
      WHERE activity_key=p_activity_key AND enabled FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'XP activity is not enabled'; END IF;
      INSERT INTO public.citizen_xp_ledger(citizen_id,activity_key,event_key,amount)
      VALUES(p_citizen_id,p_activity_key,p_event_key,configured_xp) ON CONFLICT DO NOTHING;
      IF NOT FOUND THEN RETURN jsonb_build_object('duplicate', true); END IF;
      UPDATE public.citizen_xp SET total_xp=total_xp+configured_xp WHERE citizen_id=p_citizen_id;
      RETURN jsonb_build_object('duplicate', false, 'awarded_xp', configured_xp);
    END;
    $$;
    REVOKE ALL ON FUNCTION public.award_citizen_xp(uuid,text,text) FROM PUBLIC, anon, authenticated, service_role;
  `);

  await db.exec(migration(SOCIAL_XP_MIGRATION));
  const initial = await db.query(`SELECT
      (SELECT xp_amount FROM public.xp_activity_rules WHERE activity_key='social_post') AS social_post_xp,
      (SELECT enabled FROM public.xp_activity_rules WHERE activity_key='social_post') AS social_post_enabled,
      (SELECT xp_amount FROM public.xp_activity_rules WHERE activity_key='moneytree_approved') AS moneytree_xp,
      (SELECT count(*)::int FROM public.xp_activity_rules) AS rule_count`);
  assert.deepEqual(initial.rows[0], { social_post_xp: 1, social_post_enabled: true, moneytree_xp: 5, rule_count: 2 });

  await db.exec(`
    INSERT INTO public.social_posts(id,citizen_id) VALUES
      ('40000000-0000-0000-0000-000000000001','${citizen}'),
      ('40000000-0000-0000-0000-000000000002','${citizen}');
    INSERT INTO public.social_posts(id,citizen_id,deleted_at) VALUES
      ('40000000-0000-0000-0000-000000000003','${citizen}',now());
  `);
  const earned = await db.query(`SELECT
      (SELECT total_xp FROM public.citizen_xp WHERE citizen_id='${citizen}') AS xp,
      (SELECT count(*)::int FROM public.citizen_xp_ledger WHERE activity_key='social_post') AS ledger_rows,
      (SELECT balance FROM public.citizen_private WHERE citizen_id='${citizen}') AS balance,
      (SELECT count(*)::int FROM public.citizen_xp_ledger WHERE activity_key='social_post'
        AND event_key='40000000-0000-0000-0000-000000000001') AS first_post_awards`);
  assert.deepEqual(earned.rows[0], { xp: 2, ledger_rows: 2, balance: '0', first_post_awards: 1 });

  const duplicate = await db.query(`SELECT public.award_citizen_xp(
    '${citizen}', 'social_post', '40000000-0000-0000-0000-000000000001') AS result`);
  assert.equal(duplicate.rows[0].result.duplicate, true);
  assert.equal((await db.query(`SELECT total_xp AS value FROM public.citizen_xp WHERE citizen_id='${citizen}'`)).rows[0].value, 2);

  await db.exec(`
    UPDATE public.xp_activity_rules SET enabled=false WHERE activity_key='social_post';
    INSERT INTO public.social_posts(id,citizen_id) VALUES
      ('40000000-0000-0000-0000-000000000004','${citizen}');
  `);
  const disabled = await db.query(`SELECT
      (SELECT total_xp FROM public.citizen_xp WHERE citizen_id='${citizen}') AS xp,
      (SELECT balance FROM public.citizen_private WHERE citizen_id='${citizen}') AS balance,
      has_function_privilege('authenticated','public.award_social_post_xp()','EXECUTE') AS trigger_callable`);
  assert.deepEqual(disabled.rows[0], { xp: 2, balance: '0', trigger_callable: false });
});
