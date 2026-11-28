const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const h = require('./helpers/imap-walking-env.cjs');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { A, UA } = h.IDS;

const q = async (db, sql, params = []) => (await db.query(sql, params)).rows[0];
const as = async (db, role, user, sql, params = []) => {
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
  await db.exec(`SET ROLE ${role}`);
  try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
};

const CAT = { moneytree: 0, trivia: 1500, moral: 4000, financial: 6500, crime: 8000, social: 9000, rare: 9700 };
const TRIGGER = 0;
const rid = () => 'f1000000-0000-4000-8000-0000000000aa';

async function buildDb() {
  const db = await PGlite.create();
  const sqlFiles = [
    h.environmentSql(),
    h.encounterPlatformSql(),
    h.migrationSql(),
    h.realtimeMigrationSql(),
    h.encounterMigrationSql(),
    read('supabase/migrations/20261119000000_moneytree_phase_2_discussion_contribution_schema.sql'),
    read('supabase/migrations/20261120000000_moneytree_contribution_moderation_and_idempotency.sql'),
    read('supabase/migrations/20261130000026_moneytree_challenge_validation_fix.sql'),
    read('supabase/migrations/20261130000028_moneytree_question_ordering.sql'),
    read('supabase/migrations/20261130000053_imap_moneytree_phase4_integration.sql'),
    read('supabase/migrations/20261130000054_imap_moneytree_atomic_submission.sql'),
    read('supabase/migrations/20261130000055_imap_moneytree_questions_recovery.sql'),
    read('supabase/migrations/20261201000015_imap_moneytree_question_eligibility.sql')
  ];
  for (const sql of sqlFiles) await db.exec(sql);

  await db.exec(`
    INSERT INTO public.moneytree_discussions (discussion_type, title, prompt, created_by_citizen_id, is_active)
    VALUES ('question', 'What makes a civilization fair?', 'What makes a civilization fair?', '${A}', true)
    ON CONFLICT DO NOTHING;
  `);

  return db;
}

test('MoneyTree category remains disabled by default in the unpublished Phase 4 migration', async (t) => {
  const db = await buildDb();
  t.after(() => db.close());

  const category = await q(db,
    "SELECT key, enabled, disabled_reason FROM public.imap_encounter_categories WHERE key = 'moneytree'"
  );

  assert.equal(category.enabled, false, 'MoneyTree must stay disabled until an isolated TEST environment enables it explicitly');
  assert.match(category.disabled_reason, /Phase 4/i, 'default disabled reason should call out the Phase 4 gate');
});

test('MoneyTree encounter resolution requires an accepted contribution', async (t) => {
  const db = await buildDb();
  t.after(() => db.close());

  await db.exec(`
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
        v := q.value;
      END IF;
      INSERT INTO public.test_roll_log(n, value, queued) VALUES (n, v, q.id IS NOT NULL);
      RETURN v;
    END $f$;
  `);

  await db.exec(`
    UPDATE public.imap_encounter_categories SET enabled = true, disabled_reason = NULL WHERE key = 'moneytree';
    UPDATE public.imap_encounter_definitions
       SET enabled = true, updated_at = now()
     WHERE id = '6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4'::uuid;
  `);
  await db.query('INSERT INTO public.test_rolls(value) VALUES ($1), ($2)', [TRIGGER, CAT.moneytree]);

  const state = await as(db, 'authenticated', UA, 'SELECT public.imap_get_walk_state() AS v');
  const walk = state.rows[0].v;
  const step = await as(db, 'authenticated', UA,
    'SELECT public.imap_take_step($1, $2, $3::date) AS v',
    [rid(), walk.version, walk.walk_day]
  );

  const encounter = step.rows[0].v.encounter;
  assert.equal(encounter.category, 'moneytree');

  const attempt = await as(db, 'authenticated', UA,
    'SELECT public.imap_resolve_encounter($1, $2, $3) AS v',
    [encounter.id, '9f4d0000-0000-4000-8000-00000000000b', 'review']
  );

  assert.equal(attempt.rows[0].v.result, 'invalid_choice', 'A MoneyTree encounter cannot resolve without a valid MoneyTree contribution');
  assert.equal(attempt.rows[0].v.encounter.category, 'moneytree');
});

test('MoneyTree encounter is enabled and available via the iMap encounter engine', async (t) => {
  const db = await buildDb();
  t.after(() => db.close());

  await db.exec(`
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
        v := q.value;
      END IF;
      INSERT INTO public.test_roll_log(n, value, queued) VALUES (n, v, q.id IS NOT NULL);
      RETURN v;
    END $f$;
    `);

  await db.exec(`
    UPDATE public.imap_encounter_categories SET enabled = true, disabled_reason = NULL WHERE key = 'moneytree';
    UPDATE public.imap_encounter_definitions
       SET enabled = true, updated_at = now()
     WHERE id = '6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4'::uuid;
  `);
  await db.query('INSERT INTO public.test_rolls(value) VALUES ($1), ($2)', [TRIGGER, CAT.moneytree]);

  const state = await as(db, 'authenticated', UA, 'SELECT public.imap_get_walk_state() AS v');
  const walk = state.rows[0].v;
  const step = await as(db, 'authenticated', UA,
    'SELECT public.imap_take_step($1, $2, $3::date) AS v',
    [rid(), walk.version, walk.walk_day]
  );

  const result = step.rows[0].v;
  assert.equal(result.result, 'moved');
  assert.ok(result.encounter, 'encounter required');
  assert.equal(result.encounter.category, 'moneytree');
  assert.equal(result.encounter.kind, 'moneytree');
  assert.equal(result.encounter.title, 'MoneyTree question');
  assert.ok(result.encounter.discussion_id, 'discussion id included');
  assert.equal(result.state.can_step, false, 'walking blocked while MoneyTree encounter is open');

  const open = await as(db, 'authenticated', UA, 'SELECT public.imap_get_encounter() AS v');
  assert.equal(open.rows[0].v.open.category, 'moneytree');

  const submission = await as(db, 'authenticated', UA,
    'SELECT public.submit_imap_moneytree_encounter_contribution($1, $2, $3) AS v',
    [
      result.encounter.id,
      'A just society is built on equal rights, clear rules, and shared accountability, so every citizen can trust the system, participate honestly, and contribute without fear while public decisions remain transparent, fair, and consistent over time.',
      'd4d50000-0000-4000-8000-00000000000a'
    ]
  );

  assert.equal(submission.rows[0].v.result, 'resolved', 'the validated contribution and encounter resolution commit atomically');
  assert.equal(submission.rows[0].v.contribution.moderation_state, 'pending');
  assert.equal(submission.rows[0].v.state.can_step, true, 'walking unlocks without a second browser resolution RPC');
  assert.equal((await q(db, 'SELECT count(*)::integer AS value FROM public.moneytree_contributions')).value, 1);
});
