// Regression: 20261202000051 (social) rebuilt imap_after_step / imap_resolve_encounter from pre-MoneyTree
// versions, dropping MoneyTree assignment. 20261203000005 restores it; 20261203000006 (optional) restores
// the trivia answer reveal. Real migration chain through 0051, then the corrections.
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

async function buildDb({ restore = true, reveal = false } = {}) {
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
  // The later chain that regressed MoneyTree: Phase 5 category gate, presence, notifications, social.
  const notifications = read('supabase/migrations/20261130000035_game_notifications.sql');
  for (const sql of [
    read('supabase/migrations/20261201000013_imap_phase5_category_unlock.sql'),
    read('supabase/migrations/20261202000050_imap_presence.sql'),
    notifications.slice(0, notifications.indexOf('CREATE FUNCTION public.get_game_notifications')) + 'COMMIT;',
    read('supabase/migrations/20261202000051_imap_social_encounters.sql'),
  ]) await db.exec(sql);
  if (restore) await db.exec(read('supabase/migrations/20261203000005_imap_restore_moneytree_encounters.sql'));
  if (reveal) await db.exec(read('supabase/migrations/20261203000006_imap_restore_trivia_answer_reveal.sql'));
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

const one = async (db, sql, params = []) => (await db.query(sql, params)).rows[0];
const as = async (db, role, user, sql, params = []) => {
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
  await db.exec(`SET ROLE ${role}`);
  try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
};
const rpc = async (db, user, fn, args = []) => (await as(db, 'authenticated', user,
  `SELECT public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS v`, args)).rows[0].v;
let req = 0;
const nextId = (prefix) => `${prefix}-0000-4000-8000-${String(++req).padStart(12, '0')}`;
async function step(db, user, rolls) {
  await db.query('TRUNCATE public.test_rolls');
  await db.query(`INSERT INTO public.test_rolls(value) VALUES ${rolls.map((r) => `(${r})`).join(',')}`);
  const s = await rpc(db, user, 'imap_get_walk_state');
  return rpc(db, user, 'imap_take_step', [nextId('f4000000'), s.version, s.walk_day]);
}

test('without the correction, the social rebuild breaks MoneyTree assignment (documents the regression)', async (t) => {
  const db = await buildDb({ restore: false }); t.after(() => db.close());
  const moved = await step(db, UA, [0, 0]);
  assert.notEqual(moved.encounter?.kind, 'moneytree', 'pre-fix: no MoneyTree question is assigned');
  assert.equal(moved.encounter?.discussion_id, undefined);
});

test('20261203000005 restores MoneyTree assignment, submission and the resolve guard; social keeps working', async (t) => {
  const db = await buildDb(); t.after(() => db.close());

  const moved = await step(db, UA, [0, 0]);
  assert.equal(moved.result, 'moved');
  const enc = moved.encounter;
  assert.equal(enc.category, 'moneytree');
  assert.equal(enc.kind, 'moneytree');
  assert.ok(enc.discussion_id, 'an eligible MoneyTree question is attached');
  assert.equal(enc.body, 'How should a fair society balance rights and responsibilities?');
  assert.equal((await one(db, 'SELECT count(*)::int AS n FROM public.imap_walk_blocks WHERE resolved_at IS NULL')).n, 1);

  // Canonical submission still completes the encounter and unlocks walking.
  await as(db, 'authenticated', UA, 'SELECT public.submit_imap_moneytree_encounter_contribution($1, $2, $3) AS v',
    [enc.id, content('restored'), nextId('f5000000')]);
  assert.equal((await one(db, 'SELECT status FROM public.imap_encounters WHERE id = $1', [enc.id])).status, 'resolved');
  assert.equal((await one(db, 'SELECT count(*)::int AS n FROM public.imap_walk_blocks WHERE resolved_at IS NULL')).n, 0);

  // Resolve guard: a MoneyTree encounter whose question is no longer valid cannot be resolved generically.
  const second = await step(db, UB, [0, 0]);
  assert.equal(second.encounter?.kind, 'moneytree');
  await db.query('UPDATE public.moneytree_discussions SET is_active = false WHERE id = $1', [second.encounter.discussion_id]);
  const guarded = await rpc(db, UB, 'imap_resolve_encounter', [second.encounter.id, nextId('f6000000'), 'review']);
  assert.equal(guarded.result, 'invalid_choice');
  assert.equal((await one(db, 'SELECT status FROM public.imap_encounters WHERE id = $1', [second.encounter.id])).status, 'open');

  // No eligible question: quiet step, no reroll (citizen C has no open encounter).
  await db.query('UPDATE public.moneytree_discussions SET is_active = false');
  const quiet = await step(db, h.IDS.UC, [0, 0]);
  assert.equal(quiet.encounter, null);
  assert.equal((await one(db, 'SELECT reason FROM public.imap_encounter_quiet_steps ORDER BY id DESC LIMIT 1')).reason, 'pool_exhausted');

  // Social branch from 0051 is intact: an enabled social roll with no active target is a quiet step.
  await db.query("UPDATE public.imap_encounter_categories SET enabled = true, disabled_reason = NULL WHERE key = 'social'");
  const social = await step(db, h.IDS.UC, [0, 9500]);
  assert.equal(social.encounter, null);
  assert.equal((await one(db, 'SELECT reason FROM public.imap_encounter_quiet_steps ORDER BY id DESC LIMIT 1')).reason, 'no_active_target');

  // Ownership, definer status and anon denial unchanged.
  const fns = await db.query(`SELECT p.proname, r.rolname AS owner, p.prosecdef,
      has_function_privilege('anon', p.oid, 'EXECUTE') AS anon
    FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner WHERE p.proname IN ('imap_after_step', 'imap_resolve_encounter')`);
  assert.equal(fns.rows.length, 2);
  for (const f of fns.rows) { assert.equal(f.owner, 'postgres'); assert.equal(f.prosecdef, true); assert.equal(f.anon, false); }
});

test('20261203000005 refuses to overwrite a function that drifted from 0051', async (t) => {
  const db = await buildDb({ restore: false }); t.after(() => db.close());
  await db.exec('CREATE OR REPLACE FUNCTION public.imap_after_step(p_step_id bigint) RETURNS jsonb LANGUAGE sql AS $$ SELECT NULL::jsonb $$');
  await assert.rejects(db.exec(read('supabase/migrations/20261203000005_imap_restore_moneytree_encounters.sql')), /differs from 20261202000051/);
});

test('optional 20261203000006 reveals the correct trivia answer only after resolution', async (t) => {
  const db = await buildDb({ reveal: true }); t.after(() => db.close());
  await db.exec(`
    UPDATE public.imap_encounter_categories SET enabled = false, disabled_reason = 'test' WHERE key = 'moneytree';
    UPDATE public.imap_encounter_settings SET allow_fixture_content = true WHERE singleton;
    INSERT INTO public.imap_encounter_definitions (id, key, category, content_status, enabled)
      VALUES ('f1000000-0000-4000-8000-000000000091', 'fixture.trivia.reveal', 'trivia', 'fixture', true);
    INSERT INTO public.imap_encounter_versions (definition_id, version, kind, title, body)
      VALUES ('f1000000-0000-4000-8000-000000000091', 1, 'trivia', 'Q', 'Pick one');
    INSERT INTO public.imap_encounter_choices (definition_id, version, choice_key, sort_order, label, is_correct, result_text, outcome)
      VALUES ('f1000000-0000-4000-8000-000000000091', 1, 'right', 1, 'Right', true, 'Yes', '{}'),
             ('f1000000-0000-4000-8000-000000000091', 1, 'wrong', 2, 'Wrong', false, 'No', '{}');
    UPDATE public.imap_encounter_definitions SET published_version = 1 WHERE id = 'f1000000-0000-4000-8000-000000000091';
  `);
  const moved = await step(db, UA, [0, 2000, 0]);
  assert.equal(moved.encounter?.category, 'trivia');
  assert.equal(JSON.stringify(moved.encounter).includes('correct_choice_key'), false, 'nothing revealed while open');
  const done = await rpc(db, UA, 'imap_resolve_encounter', [moved.encounter.id, nextId('f7000000'), 'wrong']);
  assert.equal(done.encounter.outcome.correct, false);
  assert.equal(done.encounter.outcome.correct_choice_key, 'right');
  await assert.rejects(db.exec(read('supabase/migrations/20261203000006_imap_restore_trivia_answer_reveal.sql')), /already present/);
});
