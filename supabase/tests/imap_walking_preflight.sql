-- iMap walking — READ-ONLY preflight for TEST (lbudrtbplhztjsazbito). A single SELECT; changes nothing.
-- Decides whether ONLY migration 20261130000047 can be applied. 0048 stays pending without the journal.
WITH hist AS (
  SELECT CASE WHEN to_regclass('supabase_migrations.schema_migrations') IS NULL THEN NULL::xml
    ELSE query_to_xml('SELECT version' ||
      CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'supabase_migrations'
        AND table_name = 'schema_migrations' AND column_name = 'name') THEN ' || coalesce(''_''||name,'''')' ELSE '' END ||
      ' AS v FROM supabase_migrations.schema_migrations ORDER BY version', false, false, '') END AS x
), versions AS (
  SELECT unnest(xpath('//v/text()', (SELECT x FROM hist)))::text AS v
), c(sort, req, check_name, ok, detail) AS (
  SELECT 1, true, 'Not production (heuristic; also check the URL)',
    NOT (to_regclass('public.lucky7_transaction_history') IS NOT NULL AND to_regclass('public.citizen_xp') IS NOT NULL),
    'URL must contain lbudrtbplhztjsazbito'
  UNION ALL SELECT 2, true, 'PostgreSQL 15+', current_setting('server_version_num')::int >= 150000, current_setting('server_version')
  UNION ALL SELECT 3, true, 'Migration history table', to_regclass('supabase_migrations.schema_migrations') IS NOT NULL, 'supabase_migrations.schema_migrations'
  UNION ALL SELECT 4, true, 'Applied migrations (actual history)', true,
    coalesce((SELECT count(*)::text || ': ' || string_agg(v, ', ') FROM versions), 'none')
  UNION ALL SELECT 5, true, 'Version 20261130000047 free',
    NOT EXISTS (SELECT 1 FROM versions WHERE v LIKE '20261130000047%'), 'must not be recorded yet'
  UNION ALL SELECT 6, true, 'No applied version newer than 0047',
    NOT EXISTS (SELECT 1 FROM versions WHERE left(v, 14) > '20261130000047'),
    coalesce((SELECT string_agg(v, ', ') FROM versions WHERE left(v, 14) > '20261130000047'), 'none')
  UNION ALL SELECT 7, false, 'Version 20261130000048 free (info)',
    NOT EXISTS (SELECT 1 FROM versions WHERE v LIKE '20261130000048%'), 'kept pending'
  UNION ALL SELECT 8, true, 'citizens(id uuid, auth_user_id)',
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='citizens' AND column_name='id' AND data_type='uuid')
    AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='citizens' AND column_name='auth_user_id'),
    'walking tables reference citizens(id)'
  UNION ALL SELECT 9, true, 'Citizens with a login (for tests)',
    (SELECT count(*) FROM public.citizens WHERE auth_user_id IS NOT NULL) > 0,
    (SELECT count(*)::text FROM public.citizens WHERE auth_user_id IS NOT NULL)
  UNION ALL SELECT 10, true, 'auth.uid()', to_regprocedure('auth.uid()') IS NOT NULL, 'player identity'
  UNION ALL SELECT 11, true, 'Roles anon / authenticated / service_role',
    (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')) = 3, 'grants target these'
  UNION ALL SELECT 12, true, 'realtime.send(jsonb,text,text,boolean)',
    to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL, 'walk_changed signal'
  UNION ALL SELECT 13, true, 'gen_random_uuid()', to_regprocedure('gen_random_uuid()') IS NOT NULL, 'walk block ids'
  UNION ALL SELECT 14, true, 'pg_cron extension', EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron'),
    'if missing: Dashboard > Database > Extensions > pg_cron'
  UNION ALL SELECT 15, true, 'cron job name free',
    to_regclass('cron.job') IS NULL OR NOT (xpath('//n/text()', query_to_xml(
      'SELECT count(*) AS n FROM cron.job WHERE jobname = ''imap-walk-steps-cleanup''', false, false, '')))[1]::text::int > 0,
    'imap-walk-steps-cleanup'
  UNION ALL SELECT 16, true, 'No walking tables/functions exist',
    NOT EXISTS (SELECT 1 FROM pg_class r JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='public' AND r.relname LIKE 'imap\_%')
    AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'imap\_%'),
    coalesce((SELECT string_agg(relname, ', ') FROM pg_class r JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='public' AND r.relname LIKE 'imap\_%'), 'none')
  UNION ALL SELECT 17, false, 'Activity journal for 0048 (info)',
    to_regprocedure('public.capture_world_activity()') IS NOT NULL AND to_regclass('public.world_activity') IS NOT NULL,
    'missing = keep 0048 pending (expected on TEST)'
)
SELECT sort AS "#", check_name AS "check",
  CASE WHEN ok THEN 'OK' WHEN req THEN 'STOP' ELSE 'INFO: no' END AS status, detail
FROM c
UNION ALL
SELECT 99, 'VERDICT for 0047 only', CASE WHEN bool_and(ok) FILTER (WHERE req) THEN 'READY' ELSE 'NOT READY' END,
  'Apply nothing else. 0048 stays pending.' FROM c
ORDER BY 1;
