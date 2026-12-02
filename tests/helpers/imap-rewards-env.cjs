// Shared setup for the iMap Phase 5B reward tests (PGlite unit tests and the real-PostgreSQL
// concurrency check). Builds the TEST project's iMap schema, Copilot's Phase 4 MoneyTree
// migrations (unchanged) and the two Phase 5B migrations, plus synthetic test content.
// No production data, credentials or network access are used.
const fs = require('node:fs');
const path = require('node:path');
const h = require('./imap-walking-env.cjs');

const root = path.join(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const COMPAT = 'supabase/migrations/20261201000000_imap_phase5b_xp_compatibility.sql';
const REWARDS = 'supabase/migrations/20261201000001_imap_phase5b_reward_settlement.sql';
const MONEYTREE_PAYABLE = 'supabase/migrations/20261201000002_imap_moneytree_payable_compatibility.sql';
const FINANCIAL = 'supabase/migrations/20261201000010_imap_phase5c_financial_settlement.sql'; // Phase 5C (Claude)
const FINANCIAL_FINAL = 'supabase/migrations/20261201000011_imap_phase5c_final_settlement.sql'; // Phase 5C final (Claude)
const IMMUTABLE_TERMS = 'supabase/migrations/20261201000012_imap_immutable_settlement_terms.sql';
const CATEGORY_UNLOCK = 'supabase/migrations/20261201000013_imap_phase5_category_unlock.sql';

// Ordered SQL scripts. worldActivity adds the activity journal (0043) and the lap feed trigger (0048).
// phase5c: also apply the Phase 5C settlement migrations (20261201000010, 20261201000011).
function rewardSchemaSql({ worldActivity = false, phase5c = false } = {}) {
  const steps = [h.environmentSql(), `ALTER TABLE public.citizen_private
    ADD COLUMN profession text NOT NULL DEFAULT 'Civilian', ADD COLUMN social_class text NOT NULL DEFAULT 'Homeless',
    ADD COLUMN education text NOT NULL DEFAULT 'No Diploma', ADD COLUMN account_status text NOT NULL DEFAULT 'active',
    ADD COLUMN privileges jsonb NOT NULL DEFAULT '[]'::jsonb;
    CREATE FUNCTION public.prevent_protected_citizen_changes() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.balance IS DISTINCT FROM OLD.balance AND NOT (current_user = 'postgres' AND
        (current_setting('app.moneytree_reward_credit', true) = 'on' OR current_setting('app.store_purchase_authorized', true) = 'on'))
        THEN RAISE EXCEPTION 'Balance cannot be changed by browser clients.'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER citizen_private_block_protected_changes BEFORE UPDATE ON public.citizen_private
      FOR EACH ROW EXECUTE FUNCTION public.prevent_protected_citizen_changes();
    GRANT SELECT, UPDATE ON public.citizen_private TO authenticated;`];
  if (worldActivity) steps.push(h.worldActivitySql());
  steps.push(h.encounterPlatformSql(), h.migrationSql());
  if (worldActivity) steps.push(h.lapActivitySql());
  steps.push(h.realtimeMigrationSql(), h.encounterMigrationSql(), h.revealMigrationSql(),
    read('supabase/migrations/20261110000001_moneytree_reward_ledger.sql'),
    read('supabase/migrations/20261119000000_moneytree_phase_2_discussion_contribution_schema.sql'),
    read('supabase/migrations/20261120000000_moneytree_contribution_moderation_and_idempotency.sql'),
    read('supabase/migrations/20261125000000_moneytree_moderation_backend.sql'),
    read('supabase/migrations/20261126000000_moneytree_automatic_reward_crediting.sql'),
    read('supabase/migrations/20261130000026_moneytree_challenge_validation_fix.sql'),
    read('supabase/migrations/20261130000028_moneytree_question_ordering.sql'),
    `CREATE FUNCTION public.capture_activity_xp() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NEW; END; $$;`,
    read('supabase/migrations/20261130000053_imap_moneytree_phase4_integration.sql'),
    read('supabase/migrations/20261130000054_imap_moneytree_atomic_submission.sql'),
    read('supabase/migrations/20261130000055_imap_moneytree_questions_recovery.sql'),
    read('supabase/migrations/20261201000015_imap_moneytree_question_eligibility.sql'),
    read(COMPAT), `INSERT INTO public.xp_activity_rules(activity_key, xp_amount, enabled)
      VALUES ('moneytree_approved', 1, true) ON CONFLICT (activity_key) DO NOTHING;`,
    read('supabase/migrations/20261130000046_moneytree_five_xp.sql'),
    read(REWARDS), read(MONEYTREE_PAYABLE), h.deterministicRollsSql(), contentSql());
  if (phase5c) steps.push(read(FINANCIAL), read(FINANCIAL_FINAL), read(IMMUTABLE_TERMS), read(CATEGORY_UNLOCK));
  steps.push(`INSERT INTO public.moneytree_moderators(citizen_id) VALUES ('${h.IDS.B}') ON CONFLICT DO NOTHING;`);
  return steps;
}

// Synthetic approved content: 6 trivia, 8 moral (one choice per tier), 3 rare, 1 unmapped moral, 1 fixture.
function contentSql() {
  const out = [];
  const def = (n, key, cat, kind, status, choices, tiers) => {
    const id = `e5000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    out.push(`INSERT INTO public.imap_encounter_definitions(id, key, category, content_status, enabled) VALUES ('${id}', '${key}', '${cat}', '${status}', true);
      INSERT INTO public.imap_encounter_versions(definition_id, version, kind, title, body) VALUES ('${id}', 1, '${kind}', 'Test ${n}', 'Synthetic test body.');`);
    choices.forEach(([k, correct], i) => out.push(`INSERT INTO public.imap_encounter_choices(definition_id, version, choice_key, sort_order, label, is_correct, result_text)
      VALUES ('${id}', 1, '${k}', ${i + 1}, 'Option ${k}', ${correct === undefined ? 'NULL' : correct}, 'Result ${k}.');`));
    out.push(`UPDATE public.imap_encounter_definitions SET published_version = 1 WHERE id = '${id}';`);
    for (const [k, t] of tiers) out.push(`INSERT INTO public.imap_encounter_reward_tiers VALUES ('${id}', 1, '${k}', '${t}');`);
    return id;
  };
  const triviaTiers = ['common', 'moderate', 'high', 'high', 'moderate', 'common'];
  triviaTiers.forEach((t, i) => def(i + 1, `test.reward.trivia.${i + 1}`, 'trivia', 'trivia', 'approved', [['right', true], ['wrong', false]], [['*', t]]));
  const moralChoices = [['n'], ['c'], ['m'], ['h'], ['x']];
  const moralTiers = [['n', 'none'], ['c', 'common'], ['m', 'moderate'], ['h', 'high'], ['x', 'exceptional']];
  for (let i = 0; i < 8; i++) def(20 + i, `test.reward.moral.${i + 1}`, 'moral', 'choice', 'approved', moralChoices, moralTiers);
  for (let i = 0; i < 3; i++) def(40 + i, `test.reward.rare.${i + 1}`, 'rare', 'choice', 'approved', [['x'], ['c']], [['x', 'exceptional'], ['c', 'common']]);
  def(60, 'test.reward.zunmapped', 'moral', 'choice', 'draft', [['a'], ['b']], []);
  def(70, 'fixture.reward.trivia', 'trivia', 'trivia', 'fixture', [['right', true], ['wrong', false]], [['*', 'exceptional']]);
  out.push(`UPDATE public.imap_encounter_definitions SET enabled = false WHERE key IN ('test.reward.zunmapped', 'fixture.reward.trivia');`);
  return out.join('\n');
}


// Phase 5C synthetic content: moral versions with loss choices, financial offers and Petty Crime
// encounters. Enables financial/crime ONLY in the disposable test database.
function phase5cContentSql() {
  const out = [`UPDATE public.imap_encounter_categories SET enabled = true, disabled_reason = NULL WHERE key IN ('financial', 'crime');`];
  const def = (n, key, cat, choices) => {
    const id = `5c500000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    out.push(`INSERT INTO public.imap_encounter_definitions(id, key, category, content_status, enabled) VALUES ('${id}', '${key}', '${cat}', 'approved', true);
      INSERT INTO public.imap_encounter_versions(definition_id, version, kind, title, body) VALUES ('${id}', 1, 'choice', 'Test ${n}', 'Synthetic test body.');`);
    choices.forEach((k, i) => out.push(`INSERT INTO public.imap_encounter_choices(definition_id, version, choice_key, sort_order, label, result_text)
      VALUES ('${id}', 1, '${k}', ${i + 1}, 'Option ${k}', 'Result ${k}.');`));
    out.push(`UPDATE public.imap_encounter_definitions SET published_version = 1 WHERE id = '${id}';`);
    return id;
  };
  // Moral versions with loss choices (as new content would be published through the private workflow).
  for (let i = 0; i < 12; i++) {
    const id = def(100 + i, `test.loss.moral.${String(i).padStart(2, '0')}`, 'moral', ['lc', 'lm', 'lh', 'lx', 'gain', 'neutral']);
    out.push(`INSERT INTO public.imap_encounter_reward_tiers VALUES ('${id}',1,'lc','common'),('${id}',1,'lm','moderate'),('${id}',1,'lh','high'),('${id}',1,'lx','exceptional'),('${id}',1,'gain','moderate'),('${id}',1,'neutral','none');
      INSERT INTO public.imap_encounter_choice_effects(definition_id, version, choice_key, effect) VALUES ('${id}',1,'lc','moral_loss'),('${id}',1,'lm','moral_loss'),('${id}',1,'lh','moral_loss'),('${id}',1,'lx','moral_loss');`);
  }
  for (let i = 0; i < 150; i++) {
    const id = def(1000 + i, `test.financial.${String(i).padStart(3, '0')}`, 'financial', ['invest', 'decline']);
    out.push(`INSERT INTO public.imap_encounter_choice_effects(definition_id, version, choice_key, effect) VALUES ('${id}',1,'invest','investment'),('${id}',1,'decline','decline');`);
  }
  def(299, 'test.financial.zz.unmapped', 'financial', ['invest', 'decline']);
  for (let i = 0; i < 100; i++) {
    const id = def(2000 + i, `test.crime.${String(i).padStart(3, '0')}`, 'crime', ['comply', 'resist']);
    out.push(`INSERT INTO public.imap_encounter_choice_effects(definition_id, version, choice_key, effect, crime_class) VALUES ('${id}',1,'comply','crime','petty'),('${id}',1,'resist','crime','petty');`);
  }
  out.push(`UPDATE public.imap_encounter_definitions SET enabled = false WHERE key = 'test.financial.zz.unmapped';`);
  return out.join('\n');
}


module.exports = { rewardSchemaSql, contentSql, phase5cContentSql, read, COMPAT, REWARDS, MONEYTREE_PAYABLE, FINANCIAL, FINANCIAL_FINAL, IMMUTABLE_TERMS, CATEGORY_UNLOCK };
