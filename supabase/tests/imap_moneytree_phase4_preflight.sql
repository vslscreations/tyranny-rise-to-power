-- READ-ONLY Phase 4 TEST preflight. Run only in the TEST SQL editor after confirming
-- the dashboard URL contains lbudrtbplhztjsazbito. This performs no writes.
-- Run once before migrations (baseline checks) and again after migrations (security/status checks).
WITH hist AS (
  SELECT CASE WHEN to_regclass('supabase_migrations.schema_migrations') IS NULL THEN NULL::xml
    ELSE query_to_xml('SELECT version' ||
      CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='supabase_migrations'
        AND table_name='schema_migrations' AND column_name='name') THEN ' || coalesce(''_''||name,'''')' ELSE '' END ||
      ' AS v FROM supabase_migrations.schema_migrations ORDER BY version', false, false, '') END AS x
), versions AS (
  SELECT unnest(xpath('//v/text()', (SELECT x FROM hist)))::text AS v
), checks AS (
  SELECT 1 AS n, 'TEST project URL confirmed manually' AS check_name, 'MANUAL' AS status,
    'Must be lbudrtbplhztjsazbito; never run from the production-linked main repo CLI.' AS detail
  UNION ALL SELECT 2, 'PostgreSQL 15+', CASE WHEN current_setting('server_version_num')::int >= 150000 THEN 'OK' ELSE 'STOP' END,
    current_setting('server_version')
  UNION ALL SELECT 3, 'Migration history table', CASE WHEN to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN 'OK' ELSE 'STOP' END,
    coalesce((SELECT count(*)::text || ': ' || string_agg(v, ', ') FROM versions), 'unavailable')
  UNION ALL SELECT 4, 'iMap encounter migration 0051 recorded', CASE WHEN EXISTS (SELECT 1 FROM versions WHERE v LIKE '20261130000051%') THEN 'OK' ELSE 'STOP' END,
    '0051 must be applied and the encounter RPCs must exist before Phase 4.'
  UNION ALL SELECT 5, 'Phase 4 migration sequence is either absent or complete',
    CASE WHEN NOT EXISTS (SELECT 1 FROM versions WHERE v LIKE ANY (ARRAY['20261130000053%','20261130000054%','20261130000055%'])) THEN 'OK'
      WHEN EXISTS (SELECT 1 FROM versions WHERE v LIKE '20261130000053%')
       AND EXISTS (SELECT 1 FROM versions WHERE v LIKE '20261130000054%')
       AND EXISTS (SELECT 1 FROM versions WHERE v LIKE '20261130000055%') THEN 'OK' ELSE 'STOP' END,
    coalesce((SELECT string_agg(v, ', ') FROM versions WHERE v LIKE ANY (ARRAY['20261130000053%','20261130000054%','20261130000055%'])), '0053–0055 not recorded')
  UNION ALL SELECT 6, 'No unexpected migration follows Phase 4',
    CASE WHEN NOT EXISTS (SELECT 1 FROM versions WHERE left(v,14) > '20261130000055') THEN 'OK' ELSE 'STOP' END,
    coalesce((SELECT string_agg(v, ', ') FROM versions WHERE left(v,14) > '20261130000055'), 'none')
  UNION ALL SELECT 7, 'Citizens and identity function',
    CASE WHEN to_regclass('public.citizens') IS NOT NULL AND to_regprocedure('auth.uid()') IS NOT NULL THEN 'OK' ELSE 'STOP' END,
    'Requires public.citizens and Supabase auth.uid().'
  UNION ALL SELECT 8, 'MoneyTree discussion/contribution/reward tables',
    CASE WHEN to_regclass('public.moneytree_discussions') IS NOT NULL
      AND to_regclass('public.moneytree_contributions') IS NOT NULL
      AND to_regclass('public.moneytree_reward_ledger') IS NOT NULL
      AND to_regclass('public.moneytree_moderators') IS NOT NULL THEN 'OK' ELSE 'STOP' END,
    'Requires existing canonical MoneyTree schema, moderator membership and reward ledger; do not import broad history to fill gaps.'
  UNION ALL SELECT 9, 'MoneyTree submission RPC signature',
    CASE WHEN to_regprocedure('public.submit_moneytree_contribution(uuid,text,uuid,text,uuid)') IS NOT NULL THEN 'OK' ELSE 'STOP' END,
    'Canonical validator expected by the atomic encounter RPC.'
  UNION ALL SELECT 10, 'MoneyTree moderation RPC signature',
    CASE WHEN to_regprocedure('public.moderate_moneytree_contribution(uuid,text,text)') IS NOT NULL THEN 'OK' ELSE 'STOP' END,
    'Canonical moderation/reward pipeline expected by Phase 4.'
  UNION ALL SELECT 11, 'iMap encounter RPC signatures',
    CASE WHEN to_regprocedure('public.imap_get_encounter()') IS NOT NULL
      AND to_regprocedure('public.imap_after_step(bigint)') IS NOT NULL THEN 'OK' ELSE 'STOP' END,
    'Requires 0051 encounter assignment/state functions.'
  UNION ALL SELECT 12, 'Validation logic reviewed in TEST function body',
    CASE WHEN EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.submit_moneytree_contribution(uuid,text,uuid,text,uuid)')
      AND p.prosrc ILIKE '%25%'
      AND p.prosrc ILIKE '%2 minutes%'
      AND p.prosrc ILIKE '%duplicate content%') THEN 'REVIEW' ELSE 'STOP' END,
    'Catalog text is a screening aid only. Owner must verify question-answer 25-word minimum, duplicate check, two-minute cooldown, request replay and exact exception behavior.'
  UNION ALL SELECT 13, 'Current MoneyTree category state',
    CASE WHEN to_regclass('public.imap_encounter_categories') IS NULL THEN 'STOP'
      WHEN EXISTS (SELECT 1 FROM public.imap_encounter_categories WHERE key='moneytree' AND enabled) THEN 'STOP'
      WHEN EXISTS (SELECT 1 FROM public.imap_encounter_categories WHERE key='moneytree') THEN 'OK' ELSE 'STOP' END,
    CASE WHEN to_regclass('public.imap_encounter_categories') IS NULL THEN 'iMap categories missing'
      WHEN EXISTS (SELECT 1 FROM public.imap_encounter_categories WHERE key='moneytree' AND enabled) THEN 'Must be disabled before starting Phase 4'
      ELSE 'Present and disabled' END
  UNION ALL SELECT 14, 'Browser cannot directly access MoneyTree tables',
    CASE WHEN to_regclass('public.moneytree_discussions') IS NOT NULL
      AND to_regclass('public.moneytree_contributions') IS NOT NULL
      AND NOT has_table_privilege('anon','public.moneytree_discussions','SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated','public.moneytree_discussions','SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('anon','public.moneytree_contributions','SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated','public.moneytree_contributions','SELECT,INSERT,UPDATE,DELETE') THEN 'OK' ELSE 'STOP' END,
    'Existing access path must remain through authenticated RPCs and trusted Edge Functions.'
  UNION ALL SELECT 15, 'Applied Phase 4 category remains disabled',
    CASE WHEN NOT EXISTS (SELECT 1 FROM versions WHERE v LIKE '20261130000053%') THEN 'N/A (pre-apply)'
      WHEN EXISTS (SELECT 1 FROM public.imap_encounter_categories WHERE key='moneytree' AND NOT enabled) THEN 'OK'
      ELSE 'STOP' END,
    'After applying 0053–0055, verify disabled before any smoke test.'
  UNION ALL SELECT 16, 'Phase 4 functions have hardened execution settings',
    CASE WHEN NOT EXISTS (SELECT 1 FROM versions WHERE v LIKE '20261130000054%') THEN 'N/A (pre-apply)'
      WHEN (SELECT count(*) FROM pg_proc p WHERE p.oid IN (
        to_regprocedure('public.submit_imap_moneytree_encounter_contribution(uuid,text,uuid)'),
        to_regprocedure('public.moderate_moneytree_contribution(uuid,text,text)'),
        to_regprocedure('public.create_imap_moneytree_exclusive_question(uuid,text,text,uuid)'),
        to_regprocedure('public.imap_replace_unavailable_moneytree_question(uuid,uuid,text,text)'))
        AND p.proowner = 'postgres'::regrole AND p.prosecdef
        AND coalesce(p.proconfig, ARRAY[]::text[]) @> ARRAY['search_path=""']) = 4 THEN 'OK' ELSE 'STOP' END,
    'Inspect pg_proc owner, SECURITY DEFINER and fixed search_path for all four functions.'
  UNION ALL SELECT 17, 'Optional approval-XP trigger is compatible with simulated submissions',
    CASE WHEN to_regprocedure('public.capture_activity_xp()') IS NULL THEN 'N/A (XP subsystem absent)'
      WHEN to_regprocedure('public.submit_imap_moneytree_encounter_contribution(uuid,text,uuid)') IS NULL THEN 'REVIEW'
      WHEN EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('public.capture_activity_xp()') AND p.prosrc ILIKE '%imap_simulated%') THEN 'OK'
      ELSE 'STOP' END,
    'If capture_activity_xp exists, verify it ignores imap_simulated contributions; do not install unrelated XP migrations into TEST.'
)
SELECT n AS "#", check_name AS "check", status, detail
FROM checks
ORDER BY n;
