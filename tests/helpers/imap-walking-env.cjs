// Shared setup for the iMap walking tests: a minimal Supabase-like database
// (roles, auth.uid(), realtime.send and cron.schedule stand-ins, citizens), the real
// world_activity journal, and the real walking migration. No production data,
// credentials or network access are used.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const IDS = {
  A: '00000000-0000-0000-0000-00000000000a', UA: '10000000-0000-0000-0000-00000000000a',
  B: '00000000-0000-0000-0000-00000000000b', UB: '10000000-0000-0000-0000-00000000000b',
  C: '00000000-0000-0000-0000-00000000000c', UC: '10000000-0000-0000-0000-00000000000c',
  UNREGISTERED: '10000000-0000-0000-0000-0000000000ff',
};

function environmentSql() {
  const { A, UA, B, UB, C, UC } = IDS;
  return `
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    CREATE SCHEMA realtime;
    CREATE TABLE realtime.sent(id bigint GENERATED ALWAYS AS IDENTITY, payload jsonb, event text, topic text, private boolean);
    CREATE FUNCTION realtime.send(p jsonb, e text, tp text, pr boolean) RETURNS void LANGUAGE sql SECURITY DEFINER AS
      $$ INSERT INTO realtime.sent(payload, event, topic, private) VALUES (p, e, tp, pr) $$;
    CREATE SCHEMA cron; CREATE TABLE cron.jobs(name text PRIMARY KEY, schedule text, command text);
    CREATE FUNCTION cron.schedule(n text, s text, c text) RETURNS bigint LANGUAGE sql AS
      $$ INSERT INTO cron.jobs VALUES (n, s, c) ON CONFLICT (name) DO UPDATE SET schedule = s, command = c; SELECT 1::bigint $$;
    GRANT USAGE ON SCHEMA auth, public, realtime TO anon, authenticated, service_role;
    CREATE TABLE public.citizens(id uuid PRIMARY KEY, auth_user_id uuid UNIQUE NOT NULL, public_name text NOT NULL);
    CREATE TABLE public.citizen_private(citizen_id uuid PRIMARY KEY REFERENCES public.citizens(id) ON DELETE CASCADE, balance numeric DEFAULT 0);
    INSERT INTO public.citizens VALUES ('${A}', '${UA}', 'Walker A'), ('${B}', '${UB}', 'Walker B'), ('${C}', '${UC}', 'Walker C');
    INSERT INTO public.citizen_private VALUES ('${A}', 42), ('${B}', 7), ('${C}', 0);
    -- Supabase grants new objects to API roles by default; the migration must revoke them.
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;`;
}

// The real activity journal (tables + capture trigger function), as in tests/leveling-database.test.cjs.
function worldActivitySql() {
  const audit = read('supabase/migrations/20261130000043_world_activity.sql');
  return audit.slice(0, audit.indexOf('CREATE FUNCTION public.get_world_activity')) + 'COMMIT;';
}

function migrationSql() {
  return read('supabase/migrations/20261130000047_imap_walking_engine.sql');
}

function lapActivitySql() {
  return read('supabase/migrations/20261130000048_imap_lap_activity.sql');
}


// ---- Phase 3B encounter engine ----------------------------------------------------------
// Stand-ins for what Supabase provides: pgcrypto's gen_random_bytes (in schema "extensions")
// and the realtime.messages / realtime.topic() objects that the 0049 policy refers to.
function encounterPlatformSql() {
  return `
    CREATE SCHEMA IF NOT EXISTS extensions;
    CREATE FUNCTION extensions.gen_random_bytes(n integer) RETURNS bytea LANGUAGE sql VOLATILE AS
      $$ SELECT decode(string_agg(lpad(to_hex(floor(random() * 256)::int), 2, '0'), ''), 'hex') FROM generate_series(1, n) $$;
    CREATE TABLE realtime.messages(id bigint GENERATED ALWAYS AS IDENTITY, topic text, extension text, payload jsonb);
    CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('realtime.topic', true) $$;`;
}
const realtimeMigrationSql = () => read('supabase/migrations/20261130000049_imap_walk_realtime.sql');
const encounterMigrationSql = () => read('supabase/migrations/20261130000051_imap_encounter_engine.sql');
const encounterFixturesSql = () => read('supabase/fixtures/imap_encounter_dev_fixtures.sql');
const revealMigrationSql = () => read('supabase/migrations/20261130000052_imap_trivia_answer_reveal.sql');

// Test-only: rolls come from public.test_rolls (FIFO) when queued, otherwise from the real
// CSPRNG function. Every roll is logged in public.test_roll_log so tests can count them.
function deterministicRollsSql() {
  return `
    CREATE TABLE public.test_rolls(id bigint GENERATED ALWAYS AS IDENTITY, value integer NOT NULL);
    CREATE TABLE public.test_roll_log(id bigint GENERATED ALWAYS AS IDENTITY, n integer, value integer, queued boolean);
    ALTER FUNCTION public.imap_encounter_roll(integer) RENAME TO imap_encounter_roll_real;
    CREATE FUNCTION public.imap_encounter_roll(n integer) RETURNS integer LANGUAGE plpgsql VOLATILE SET search_path = '' AS $f$
    DECLARE q record; v integer;
    BEGIN
      SELECT id, value INTO q FROM public.test_rolls ORDER BY id LIMIT 1;
      IF q.id IS NULL THEN v := public.imap_encounter_roll_real(n);
      ELSE
        DELETE FROM public.test_rolls WHERE id = q.id;
        IF q.value < 0 OR q.value >= n THEN RAISE EXCEPTION 'test roll % outside [0, %)', q.value, n; END IF;
        v := q.value;
      END IF;
      INSERT INTO public.test_roll_log(n, value, queued) VALUES (n, v, q.id IS NOT NULL);
      RETURN v;
    END $f$;
    REVOKE ALL ON FUNCTION public.imap_encounter_roll(integer), public.imap_encounter_roll_real(integer) FROM PUBLIC, anon, authenticated, service_role;
    REVOKE ALL ON public.test_rolls, public.test_roll_log FROM PUBLIC, anon, authenticated, service_role;`;
}

module.exports = { IDS, environmentSql, worldActivitySql, migrationSql, lapActivitySql,
  encounterPlatformSql, realtimeMigrationSql, encounterMigrationSql, encounterFixturesSql, deterministicRollsSql, revealMigrationSql };
