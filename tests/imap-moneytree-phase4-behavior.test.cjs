const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const h = require('./helpers/imap-walking-env.cjs');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const { A, UA, B, UB } = h.IDS;
const MONEYTREE_DEFINITION = '6d1c7c10-2d63-4db8-a7ee-5ee4cf2d71d4';
const REQUEST = 'f2000000-0000-4000-8000-000000000001';
const content = (seed = 'response') => `${seed} ${'A thoughtful community balances individual rights, transparent decisions, shared responsibilities, and fair rules. '.repeat(3)}`;

async function buildDb() {
  const db = await PGlite.create();
  await db.exec(h.environmentSql());
  await db.exec(`ALTER TABLE public.citizen_private
    ADD COLUMN profession text NOT NULL DEFAULT 'Civilian',
    ADD COLUMN social_class text NOT NULL DEFAULT 'Working Class',
    ADD COLUMN education text NOT NULL DEFAULT 'High School',
    ADD COLUMN account_status text NOT NULL DEFAULT 'active',
    ADD COLUMN privileges jsonb NOT NULL DEFAULT '[]'::jsonb`);
  const migrations = [
    h.worldActivitySql(),
    h.encounterPlatformSql(),
    h.migrationSql(),
    h.lapActivitySql(),
    h.realtimeMigrationSql(),
    h.encounterMigrationSql(),
    read('supabase/migrations/20261110000001_moneytree_reward_ledger.sql'),
    read('supabase/migrations/20261119000000_moneytree_phase_2_discussion_contribution_schema.sql'),
    read('supabase/migrations/20261120000000_moneytree_contribution_moderation_and_idempotency.sql'),
    read('supabase/migrations/20261125000000_moneytree_moderation_backend.sql'),
    read('supabase/migrations/20261126000000_moneytree_automatic_reward_crediting.sql'),
    read('supabase/migrations/20261130000026_moneytree_challenge_validation_fix.sql'),
    read('supabase/migrations/20261130000028_moneytree_question_ordering.sql'),
    `
      CREATE TABLE public.xp_activity_rules(activity_key text PRIMARY KEY, enabled boolean NOT NULL);
      INSERT INTO public.xp_activity_rules VALUES ('moneytree_approved', true);
      CREATE TABLE public.imap_test_xp_awards(citizen_id uuid, activity_key text, event_key text);
      CREATE FUNCTION public.award_citizen_xp(p_citizen_id uuid, p_activity_key text, p_event_key text)
      RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
      BEGIN
        INSERT INTO public.imap_test_xp_awards VALUES (p_citizen_id, p_activity_key, p_event_key);
        RETURN '{}'::jsonb;
      END;
      $$;
      CREATE FUNCTION public.capture_activity_xp() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
      BEGIN RETURN NEW; END;
      $$;
    `,
    read('supabase/migrations/20261130000053_imap_moneytree_phase4_integration.sql'),
    read('supabase/migrations/20261130000054_imap_moneytree_atomic_submission.sql'),
    read('supabase/migrations/20261130000055_imap_moneytree_questions_recovery.sql'),
    read('supabase/migrations/20261201000015_imap_moneytree_question_eligibility.sql'),
  ];
  for (const sql of migrations) await db.exec(sql);
  await db.exec(`
    CREATE TRIGGER citizen_private_block_protected_changes
      BEFORE UPDATE ON public.citizen_private
      FOR EACH ROW EXECUTE FUNCTION public.prevent_protected_citizen_changes();
    CREATE TRIGGER test_award_xp AFTER INSERT OR UPDATE OF moderation_state ON public.moneytree_contributions
      FOR EACH ROW EXECUTE FUNCTION public.capture_activity_xp('moneytree_approved', 'citizen_id');
    INSERT INTO public.moneytree_moderators(citizen_id) VALUES ('${B}');
    INSERT INTO public.moneytree_discussions(discussion_type, title, prompt, created_by_citizen_id, is_active)
    VALUES ('question', 'Phase 4 behavioral test', 'How should a fair society balance rights and responsibilities?', '${B}', true);
    UPDATE public.imap_encounter_categories SET enabled = true, disabled_reason = NULL WHERE key = 'moneytree';
    UPDATE public.imap_encounter_definitions SET enabled = true, updated_at = now() WHERE id = '${MONEYTREE_DEFINITION}';
  `);
  await db.exec(h.deterministicRollsSql());
  return db;
}

const query = async (db, sql, params = []) => (await db.query(sql, params)).rows[0];
const as = async (db, role, user, sql, params = []) => {
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
  await db.exec(`SET ROLE ${role}`);
  try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
};

async function newEncounter(db, request = 'f3000000-0000-4000-8000-000000000001', user = UA) {
  return newEncounterFor(db, user, request);
}

async function newEncounterFor(db, user, request) {
  const moved = await takeStepFor(db, user, request);
  assert.equal(moved.result, 'moved');
  assert.equal(moved.encounter?.category, 'moneytree', 'the deterministic encounter roll should produce MoneyTree');
  return moved.encounter;
}

async function takeStepFor(db, user, request) {
  await db.query('INSERT INTO public.test_rolls(value) VALUES (0), (0)');
  const state = (await as(db, 'authenticated', user, 'SELECT public.imap_get_walk_state() AS v')).rows[0].v;
  return (await as(db, 'authenticated', user,
    'SELECT public.imap_take_step($1, $2, $3::date) AS v', [request, state.version, state.walk_day])).rows[0].v;
}

async function createQuestion(db, title, age = '1 hour', exclusive = false) {
  return query(db, `INSERT INTO public.moneytree_discussions(
      discussion_type,title,prompt,created_by_citizen_id,is_active,imap_exclusive,created_at)
    VALUES('question',$1,'Synthetic test prompt for eligibility rules.',$2,true,$3,clock_timestamp()-$4::interval)
    RETURNING id`, [title, A, exclusive, age]);
}

async function seedContribution(db, citizen, discussionId, seed, age) {
  return query(db, `INSERT INTO public.moneytree_contributions(
      discussion_id,citizen_id,contribution_type,content,word_count,submission_request_id,created_at)
    VALUES($1,$2,'question_answer',$3,30,gen_random_uuid(),clock_timestamp()-$4::interval)
    RETURNING id`, [discussionId, citizen, content(seed), age]);
}

async function submitEncounter(db, encounter, text = content(), requestId = REQUEST) {
  return as(db, 'authenticated', UA,
    'SELECT public.submit_imap_moneytree_encounter_contribution($1, $2, $3) AS v',
    [encounter.id, text, requestId]);
}

async function state(db) {
  return (await as(db, 'authenticated', UA, 'SELECT public.imap_get_walk_state() AS v')).rows[0].v;
}

async function contributionCount(db) {
  return Number((await query(db, 'SELECT count(*)::integer AS n FROM public.moneytree_contributions WHERE citizen_id=$1', [A])).n);
}

async function encounterRow(db, id) {
  return query(db, 'SELECT status, resolve_request_id, choice_key, outcome FROM public.imap_encounters WHERE id=$1', [id]);
}

test('Phase 4 MoneyTree encounter association and settlement behaviors', async (t) => {
  await t.test('Phase 4 RPCs keep fixed ownership, search paths, and role grants', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const functions = await db.query(`
      SELECT p.proname, r.rolname AS owner, p.prosecdef,
             coalesce(p.proconfig, ARRAY[]::text[]) AS config,
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
             has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_exec
        FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
       WHERE p.proname IN (
         'submit_imap_moneytree_encounter_contribution', 'moderate_moneytree_contribution',
         'create_imap_moneytree_exclusive_question', 'imap_replace_unavailable_moneytree_question',
            'imap_guard_exclusive_moneytree_submission', 'imap_mark_exclusive_moneytree_presentation',
             'imap_moneytree_valid_for_citizen', 'imap_moneytree_pending_question_for_citizen',
             'imap_moneytree_question_eligible_for_citizen',
            'imap_after_step', 'imap_encounter_public'
       )`);
          assert.equal(functions.rows.length, 11);
    for (const fn of functions.rows) {
      assert.equal(fn.owner, 'postgres', `${fn.proname} owner`);
      assert.ok(fn.config.includes('search_path=""'), `${fn.proname} uses an empty fixed search_path`);
      const definerFunctions = new Set([
        'submit_imap_moneytree_encounter_contribution', 'moderate_moneytree_contribution',
        'create_imap_moneytree_exclusive_question', 'imap_replace_unavailable_moneytree_question',
        'imap_guard_exclusive_moneytree_submission', 'imap_mark_exclusive_moneytree_presentation', 'imap_after_step',
      ]);
      assert.equal(fn.prosecdef, definerFunctions.has(fn.proname), `${fn.proname} SECURITY DEFINER status`);
      assert.equal(fn.anon_exec, false, `${fn.proname} is not executable by anon`);
    }
    const execute = Object.fromEntries(functions.rows.map((fn) => [fn.proname, fn]));
    assert.equal(execute.submit_imap_moneytree_encounter_contribution.auth_exec, true);
    assert.equal(execute.submit_imap_moneytree_encounter_contribution.service_exec, false);
    assert.equal(execute.moderate_moneytree_contribution.auth_exec, true);
    assert.equal(execute.moderate_moneytree_contribution.service_exec, false);
    assert.equal(execute.create_imap_moneytree_exclusive_question.auth_exec, false);
    assert.equal(execute.create_imap_moneytree_exclusive_question.service_exec, true);
    assert.equal(execute.imap_replace_unavailable_moneytree_question.auth_exec, false);
    assert.equal(execute.imap_replace_unavailable_moneytree_question.service_exec, true);
    for (const helper of ['imap_moneytree_valid_for_citizen', 'imap_moneytree_pending_question_for_citizen',
      'imap_moneytree_question_eligible_for_citizen', 'imap_after_step', 'imap_encounter_public']) {
      assert.equal(execute[helper].auth_exec, false, `${helper} is internal-only`);
      assert.equal(execute[helper].service_exec, false, `${helper} is not a service RPC`);
    }
    for (const table of ['moneytree_discussions', 'moneytree_contributions', 'imap_moneytree_question_replacements', 'imap_moneytree_submission_authorizations']) {
      const access = await query(db, `SELECT has_table_privilege('anon', $1, 'SELECT,INSERT,UPDATE,DELETE') AS anon_all,
        has_table_privilege('authenticated', $1, 'SELECT,INSERT,UPDATE,DELETE') AS auth_all,
        (SELECT relrowsecurity FROM pg_class WHERE oid = $1::regclass) AS rls`, [`public.${table}`]);
      assert.equal(access.anon_all || access.auth_all, false, `${table} has no browser table privileges`);
      assert.equal(access.rls, true, `${table} has RLS enabled`);
    }
  });

  await t.test('an older contribution cannot resolve a newly assigned MoneyTree encounter', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const discussion = await query(db, "SELECT id FROM public.moneytree_discussions WHERE title='Phase 4 behavioral test'");
    await db.query('UPDATE public.moneytree_discussions SET created_at=clock_timestamp()-interval \'2 days\' WHERE id=$1', [discussion.id]);
    const newer = await createQuestion(db, 'Newer eligible alternative', '1 hour');
    await seedContribution(db, A, newer.id, 'old contribution', '3 minutes');
    const encounter = await newEncounter(db);
    assert.equal(encounter.discussion_id, discussion.id);
    const attempt = (await as(db, 'authenticated', UA,
      "SELECT public.imap_resolve_encounter($1,$2,'review') AS v",
      [encounter.id, 'f5000000-0000-4000-8000-000000000001'])).rows[0].v;
    assert.equal(attempt.result, 'invalid_choice');
    assert.equal((await encounterRow(db, encounter.id)).status, 'open');
    assert.equal((await state(db)).can_step, false);
  });

  await t.test('a contribution linked to one encounter cannot resolve another encounter', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const first = await newEncounter(db);
    await submitEncounter(db, first);
    await db.query("UPDATE public.moneytree_contributions SET created_at=clock_timestamp()-interval '3 minutes' WHERE imap_encounter_id=$1", [first.id]);
    const alternative = await createQuestion(db, 'Second encounter eligible alternative', '1 hour');
    const second = await newEncounter(db, 'f3000000-0000-4000-8000-000000000002');
    assert.equal(second.discussion_id, alternative.id);
    const attempt = (await as(db, 'authenticated', UA,
      "SELECT public.imap_resolve_encounter($1,$2,'review') AS v",
      [second.id, 'f5000000-0000-4000-8000-000000000002'])).rows[0].v;
    assert.equal(attempt.result, 'invalid_choice');
    assert.equal((await encounterRow(db, second.id)).status, 'open');
    assert.equal((await state(db)).can_step, false);
  });

  await t.test('a validated encounter contribution resolves atomically and immediately unlocks walking', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const encounter = await newEncounter(db);
    const submitted = (await submitEncounter(db, encounter)).rows[0].v;
    assert.equal(submitted.result, 'resolved');
    assert.equal(submitted.encounter.status, 'resolved');
    assert.equal(submitted.state.can_step, true);
    assert.equal((await state(db)).can_step, true);
    assert.equal((await encounterRow(db, encounter.id)).status, 'resolved');
    assert.equal(await contributionCount(db), 1);
    assert.equal(await query(db, 'SELECT count(*)::integer AS n FROM public.imap_walk_blocks WHERE reference_id=$1 AND resolved_at IS NULL', [encounter.id]).then(x => x.n), 0);
  });

  await t.test('an interrupted request retry creates one contribution and one resolution', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const encounter = await newEncounter(db);
    const first = (await submitEncounter(db, encounter)).rows[0].v;
    const retry = (await submitEncounter(db, encounter)).rows[0].v;
    assert.equal(first.result, 'resolved');
    assert.equal(retry.result, 'replayed');
    assert.equal(await contributionCount(db), 1);
    assert.equal(await query(db, 'SELECT count(*)::integer AS n FROM public.imap_encounters WHERE id=$1 AND status=\'resolved\'', [encounter.id]).then(x => x.n), 1);
    assert.equal((await encounterRow(db, encounter.id)).resolve_request_id, REQUEST);
  });

  await t.test('moderator approval of a simulated encounter contribution creates no payment', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const before = await query(db, 'SELECT balance::numeric AS balance FROM public.citizen_private WHERE citizen_id=$1', [A]);
    const encounter = await newEncounter(db);
    const submitted = (await submitEncounter(db, encounter)).rows[0].v;
    await as(db, 'authenticated', UB, 'SELECT * FROM public.moderate_moneytree_contribution($1,\'approved\',$2)', [submitted.contribution.id, 'behavioral test approval']);
    const after = await query(db, 'SELECT balance::numeric AS balance FROM public.citizen_private WHERE citizen_id=$1', [A]);
    assert.equal(Number(after.balance), Number(before.balance));
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.moneytree_reward_ledger WHERE contribution_key=$1', [submitted.contribution.id])).n), 0);
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.imap_test_xp_awards WHERE event_key=$1', [submitted.contribution.id])).n), 0,
      'simulated iMap approval must not award activity XP');
    assert.equal((await query(db, 'SELECT moderation_state FROM public.moneytree_contributions WHERE id=$1', [submitted.contribution.id])).moderation_state, 'approved');
  });

  await t.test('ordinary MoneyTree contributions retain the existing approved-payment behavior', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const discussion = await query(db, "SELECT id FROM public.moneytree_discussions WHERE discussion_type='question' LIMIT 1");
    const before = Number((await query(db, 'SELECT balance::numeric AS balance FROM public.citizen_private WHERE citizen_id=$1', [A])).balance);
    const submitted = (await as(db, 'authenticated', UA,
      'SELECT * FROM public.submit_moneytree_contribution($1,$2,NULL,$3,$4)',
      [discussion.id, 'question_answer', content('ordinary'), 'fa000000-0000-4000-8000-000000000001'])).rows[0];
    await as(db, 'authenticated', UB,
      'SELECT * FROM public.moderate_moneytree_contribution($1,\'approved\',$2)',
      [submitted.id, 'ordinary payment regression']);
    const after = Number((await query(db, 'SELECT balance::numeric AS balance FROM public.citizen_private WHERE citizen_id=$1', [A])).balance);
    assert.equal(after, before + 10);
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.moneytree_reward_ledger WHERE contribution_key=$1', [submitted.id])).n), 1);
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.imap_test_xp_awards WHERE event_key=$1', [submitted.id])).n), 1,
      'ordinary approved MoneyTree contributions retain their configured XP');
  });

  await t.test('automatic validation rejection leaves the encounter open and walking blocked', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const encounter = await newEncounter(db);
    await assert.rejects(submitEncounter(db, encounter, 'too short', REQUEST), (error) => error.code === '23514');
    assert.equal(await contributionCount(db), 0);
    assert.equal((await encounterRow(db, encounter.id)).status, 'open');
    assert.equal((await state(db)).can_step, false);
  });

  await t.test('manual moderation rejection does not re-lock walking or create payment', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const before = Number((await query(db, 'SELECT balance::numeric AS balance FROM public.citizen_private WHERE citizen_id=$1', [A])).balance);
    const encounter = await newEncounter(db);
    const submitted = (await submitEncounter(db, encounter)).rows[0].v;
    assert.equal((await state(db)).can_step, true);
    await as(db, 'authenticated', UB, 'SELECT * FROM public.moderate_moneytree_contribution($1,\'rejected\',$2)', [submitted.contribution.id, 'behavioral test rejection']);
    assert.equal((await state(db)).can_step, true);
    assert.equal(Number((await query(db, 'SELECT balance::numeric AS balance FROM public.citizen_private WHERE citizen_id=$1', [A])).balance), before);
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.moneytree_reward_ledger WHERE contribution_key=$1', [submitted.contribution.id])).n), 0);
  });

  await t.test('concurrent different answers for one encounter yield one accepted contribution', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const encounter = await newEncounter(db);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [UA]);
    await db.exec('SET ROLE authenticated');
    let results;
    try {
      results = await Promise.all([
        db.query('SELECT public.submit_imap_moneytree_encounter_contribution($1,$2,$3) AS v', [encounter.id, content('first concurrent answer'), 'f6000000-0000-4000-8000-000000000001']),
        db.query('SELECT public.submit_imap_moneytree_encounter_contribution($1,$2,$3) AS v', [encounter.id, content('second concurrent answer'), 'f6000000-0000-4000-8000-000000000002']),
      ]);
    } finally { await db.exec('RESET ROLE'); }
    const accepted = results.filter((result) => result.rows[0].v.result === 'resolved');
    assert.equal(accepted.length, 1);
    assert.equal(await contributionCount(db), 1);
    assert.equal((await encounterRow(db, encounter.id)).status, 'resolved');
    assert.equal((await state(db)).can_step, true);
  });

  await t.test('service-created iMap-exclusive questions are assigned but excluded from MoneyTree listings', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    await db.exec("UPDATE public.moneytree_discussions SET is_active=false WHERE discussion_type='question'");
    const requestId = 'f7000000-0000-4000-8000-000000000001';
    const created = (await as(db, 'service_role', '',
      'SELECT public.create_imap_moneytree_exclusive_question($1,$2,$3,$4) AS v',
      [B, 'Exclusive iMap question', 'What should citizens expect from accountable public services?', requestId])).rows[0].v;
    const replay = (await as(db, 'service_role', '',
      'SELECT public.create_imap_moneytree_exclusive_question($1,$2,$3,$4) AS v',
      [B, 'Exclusive iMap question', 'What should citizens expect from accountable public services?', requestId])).rows[0].v;
    assert.equal(created.result, 'created');
    assert.equal(replay.result, 'replayed');
    assert.equal(replay.discussion_id, created.discussion_id);
    await db.query("SELECT set_config('app.imap_allow_exclusive_submission', 'on', false)");
    await assert.rejects(as(db, 'authenticated', UA,
      'SELECT * FROM public.submit_moneytree_contribution($1,$2,NULL,$3,$4)',
      [created.discussion_id, 'question_answer', content('direct exclusive attempt'), 'f7000000-0000-4000-8000-000000000003']),
      (error) => error.code === '42501');
    const encounter = await newEncounter(db);
    assert.equal(encounter.discussion_id, created.discussion_id);
    const stored = await query(db, "SELECT presentation->>'imap_exclusive' AS exclusive FROM public.imap_encounters WHERE id=$1", [encounter.id]);
    assert.equal(stored.exclusive, 'true');
    await assert.rejects(as(db, 'authenticated', UA,
      'SELECT public.create_imap_moneytree_exclusive_question($1,$2,$3,$4)',
      [B, 'Unauthorized', 'Question prompt', 'f7000000-0000-4000-8000-000000000002']), (error) => error.code === '42501');
  });

  await t.test('server replacement only runs for unavailable questions and preserves the encounter block', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const encounter = await newEncounter(db);
    const oldDiscussion = encounter.discussion_id;
    await db.query('UPDATE public.moneytree_discussions SET is_active=false WHERE id=$1', [oldDiscussion]);
    const blocked = (await as(db, 'service_role', '',
      'SELECT public.create_imap_moneytree_exclusive_question($1,$2,$3,$4) AS v',
      [B, 'Ineligible older replacement', 'This question was already answered by the assigned citizen.', 'f8000000-0000-4000-8000-000000000004'])).rows[0].v;
    await db.query('UPDATE public.moneytree_discussions SET created_at=clock_timestamp()-interval \'2 hours\' WHERE id=$1', [blocked.discussion_id]);
    await db.exec('BEGIN');
    try {
      await db.query('INSERT INTO public.imap_moneytree_submission_authorizations(transaction_id,citizen_id,discussion_id) VALUES(txid_current(),$1,$2)', [A, blocked.discussion_id]);
      await seedContribution(db, A, blocked.discussion_id, 'replacement last contributor', '3 minutes');
      await db.exec('COMMIT');
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
    const replacement = (await as(db, 'service_role', '',
      'SELECT public.create_imap_moneytree_exclusive_question($1,$2,$3,$4) AS v',
      [B, 'Replacement question', 'How can public institutions earn and preserve public trust?', 'f8000000-0000-4000-8000-000000000001'])).rows[0].v;
    await assert.rejects(as(db, 'authenticated', UA,
      'SELECT public.imap_replace_unavailable_moneytree_question($1,$2,$3,$4)',
      [encounter.id, 'f8000000-0000-4000-8000-000000000002', 'test operator', 'Unavailable content replacement']), (error) => error.code === '42501');
    const result = (await as(db, 'service_role', '',
      'SELECT public.imap_replace_unavailable_moneytree_question($1,$2,$3,$4) AS v',
      [encounter.id, 'f8000000-0000-4000-8000-000000000003', 'TEST operator', 'Assigned question became inactive'])).rows[0].v;
    assert.equal(result.result, 'replaced');
    assert.equal(result.encounter.id, encounter.id);
    assert.equal(result.encounter.status, 'open');
    assert.equal(result.encounter.discussion_id, replacement.discussion_id);
    assert.equal(result.state.can_step, false);
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.imap_walk_blocks WHERE reference_id=$1 AND resolved_at IS NULL', [encounter.id])).n), 1);
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.imap_moneytree_question_replacements WHERE encounter_id=$1 AND result=\'replaced\'', [encounter.id])).n), 1);
    const replay = (await as(db, 'service_role', '',
      'SELECT public.imap_replace_unavailable_moneytree_question($1,$2,$3,$4) AS v',
      [encounter.id, 'f8000000-0000-4000-8000-000000000003', 'TEST operator', 'Assigned question became inactive'])).rows[0].v;
    assert.equal(replay.result, 'replayed');
    assert.equal(replay.encounter.discussion_id, replacement.discussion_id);
    await assert.rejects(as(db, 'service_role', '',
      'SELECT public.imap_replace_unavailable_moneytree_question($1,$2,$3,$4)',
      [encounter.id, 'f8000000-0000-4000-8000-000000000004', 'TEST operator', 'Attempt to replace an active assigned question']),
      (error) => error.code === '23514');
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.imap_moneytree_question_replacements WHERE encounter_id=$1', [encounter.id])).n), 1,
      'trusted recovery cannot turn an active replacement into a reroll');
  });

  await t.test('unavailable question with no replacement uses audited owner cancellation', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const encounter = await newEncounter(db);
    await db.exec("UPDATE public.moneytree_discussions SET is_active=false WHERE discussion_type='question'");
    const result = (await as(db, 'service_role', '',
      'SELECT public.imap_replace_unavailable_moneytree_question($1,$2,$3,$4) AS v',
      [encounter.id, 'f9000000-0000-4000-8000-000000000001', 'TEST operator', 'No active replacement question exists'])).rows[0].v;
    assert.equal(result.result, 'cancelled_no_replacement');
    assert.equal(result.cancellation.result, 'cancelled');
    assert.equal((await state(db)).can_step, true);
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.imap_moneytree_question_replacements WHERE request_id=$1 AND result=\'cancelled_no_replacement\'', ['f9000000-0000-4000-8000-000000000001'])).n), 1);
  });
});

test('MoneyTree question assignment applies citizen eligibility without rerolling', async (t) => {
  await t.test('last contributor is skipped and an eligible alternative is assigned naturally', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const base = await query(db, "SELECT id FROM public.moneytree_discussions WHERE title='Phase 4 behavioral test'");
    await db.query('UPDATE public.moneytree_discussions SET created_at=clock_timestamp()-interval \'2 days\' WHERE id=$1', [base.id]);
    const blocked = await createQuestion(db, 'Newer last-contributor question', '1 hour');
    await seedContribution(db, A, blocked.id, 'last contributor', '3 minutes');

    const selectedA = await query(db, 'SELECT id FROM public.imap_moneytree_pending_question_for_citizen($1)', [A]);
    const selectedB = await query(db, 'SELECT id FROM public.imap_moneytree_pending_question_for_citizen($1)', [B]);
    assert.equal(selectedA.id, base.id);
    assert.equal(selectedB.id, blocked.id, 'eligibility is evaluated for the supplied citizen');
    const encounter = await newEncounterFor(db, UA, 'f3000000-0000-4000-8000-000000000101');
    assert.equal(encounter.discussion_id, base.id, 'natural encounter uses the eligible alternative');
  });

  await t.test('a citizen in the canonical cooldown receives no MoneyTree assignment', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const question = await query(db, "SELECT id FROM public.moneytree_discussions WHERE title='Phase 4 behavioral test'");
    await seedContribution(db, B, question.id, 'cooldown contribution', '1 minute');
    const moved = await takeStepFor(db, UB, 'f3000000-0000-4000-8000-000000000102');
    assert.equal(moved.result, 'moved');
    assert.equal(moved.encounter, null);
    const quiet = await query(db, 'SELECT category,reason FROM public.imap_encounter_quiet_steps WHERE step_id=$1', [moved.step.id]);
    assert.deepEqual([quiet.category, quiet.reason], ['moneytree', 'pool_exhausted']);
  });

  await t.test('an empty eligible pool produces one quiet step without category reroll', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    await db.query("UPDATE public.moneytree_discussions SET is_active=false WHERE discussion_type='question'");
    const moved = await takeStepFor(db, UA, 'f3000000-0000-4000-8000-000000000103');
    assert.equal(moved.result, 'moved');
    assert.equal(moved.encounter, null);
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.test_roll_log')).n), 2,
      'only the encounter trigger and category rolls are consumed');
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.imap_encounter_quiet_steps WHERE step_id=$1 AND category=\'moneytree\'', [moved.step.id])).n), 1);
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.imap_encounters WHERE step_id=$1', [moved.step.id])).n), 0);
  });

  await t.test('submission-time validation handles eligibility changing after assignment', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const encounter = await newEncounter(db, 'f3000000-0000-4000-8000-000000000104');
    const chat = await query(db, `INSERT INTO public.moneytree_discussions(
        discussion_type,title,prompt,created_by_citizen_id,is_active)
      VALUES('open_chat','Eligibility race chat','A temporary open chat for the eligibility race.',$1,true)
      RETURNING id`, [B]);
    await as(db, 'authenticated', UA, 'SELECT * FROM public.submit_moneytree_contribution($1,$2,NULL,$3,$4)',
      [chat.id, 'open_discussion', content('eligibility changed after assignment'), 'f3000000-0000-4000-8000-000000000105']);
    await assert.rejects(submitEncounter(db, encounter, content('race attempt'), 'f3000000-0000-4000-8000-000000000106'),
      (error) => error.code === '23514');
    assert.equal((await encounterRow(db, encounter.id)).status, 'open');
    assert.equal((await state(db)).can_step, false);
    assert.equal(Number((await query(db, 'SELECT count(*)::integer AS n FROM public.moneytree_contributions WHERE imap_encounter_id=$1', [encounter.id])).n), 0);
  });

  await t.test('authenticated player receives only their own open encounter without hidden fields', async (t) => {
    const db = await buildDb(); t.after(() => db.close());
    const encounter = await newEncounter(db, 'f3000000-0000-4000-8000-000000000107');
    assert.equal(encounter.outcome, null);
    assert.equal('settlement_terms' in encounter, false);
    assert.equal('correct_choice_key' in encounter, false);
    const otherState = (await as(db, 'authenticated', UB, 'SELECT public.imap_get_encounter() AS v')).rows[0].v;
    assert.equal(otherState.open, null);
    const crossCitizen = (await as(db, 'authenticated', UB,
      'SELECT public.submit_imap_moneytree_encounter_contribution($1,$2,$3) AS v',
      [encounter.id, content('cross citizen attempt'), 'f3000000-0000-4000-8000-000000000108'])).rows[0].v;
    assert.equal(crossCitizen.result, 'not_found');
    assert.equal(crossCitizen.encounter, null);
  });
});

test('ordinary MoneyTree browsing paths exclude iMap-exclusive discussions', () => {
  const listings = read('supabase/functions/get-moneytree-discussions/index.ts');
  const feed = read('supabase/functions/get-moneytree-feed/index.ts');
  const dashboard = read('supabase/functions/get-moneytree-dashboard/index.ts');
  assert.match(listings, /\.eq\('imap_exclusive', false\)/);
  assert.match(feed, /imap_exclusive\)\s*\{/);
  assert.match(dashboard, /moneytree_discussions!inner\(title\)/);
  assert.match(dashboard, /\.eq\('moneytree_discussions\.imap_exclusive', false\)/);
  assert.match(dashboard, /\.select\('moneytree_discussions!inner\(id\)', \{ count: 'exact', head: true \}\)[\s\S]*?\.eq\('moneytree_discussions\.imap_exclusive', false\)/,
    'pending counts and earnings must exclude iMap-exclusive discussions too');
});
