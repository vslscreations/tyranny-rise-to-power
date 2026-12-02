const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const walking = require('./helpers/imap-walking-env.cjs');
const { ownerCheckSql } = require('./helpers/imap-admin-env.cjs');
const { buildingsSection } = require('../admin/imap-admin-buildings.js');
const { citizenInspectionSection } = require('../admin/imap-admin-citizen-inspection.js');
const { rulesSection } = require('../admin/imap-admin-rules.js');

class El {
  constructor(tag) { this.tagName = tag; this.attributes = {}; this.childNodes = []; this.parentNode = null; this.value = ''; this.checked = false; this.textContent = ''; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  appendChild(node) { node.parentNode = this; this.childNodes.push(node); return node; }
  removeChild(node) { this.childNodes = this.childNodes.filter((child) => child !== node); node.parentNode = null; }
  get firstChild() { return this.childNodes[0] || null; }
  querySelectorAll(selector) {
    const match = (node) => {
      const attr = selector.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
      return attr && (attr[2] === undefined ? attr[1] in node.attributes : node.attributes[attr[1]] === attr[2]);
    };
    const found = [];
    const walk = (node) => { for (const child of node.childNodes) { if (match(child)) found.push(child); walk(child); } };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function h(tag, props = {}, ...children) {
  const node = new El(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'text') node.textContent = value;
    else if (key === 'value') node.value = value;
    else if (key === 'onclick') node.onclick = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) if (child) node.appendChild(child);
  return node;
}

const read = (file) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const notification = read('supabase/migrations/20261130000035_game_notifications.sql');
const notificationSetup = notification.slice(0, notification.indexOf('CREATE FUNCTION public.get_game_notifications')) + 'COMMIT;';
const files = [
  'supabase/migrations/20261202000005_imap_catalog.sql',
  'supabase/migrations/20261202000006_imap_townhall_display_name.sql',
  'supabase/migrations/20261202000030_imap_billboards.sql',
  'supabase/migrations/20261202000040_imap_admin_core.sql',
  'supabase/migrations/20261201000013_imap_phase5_category_unlock.sql',
  'supabase/migrations/20261202000050_imap_presence.sql',
  'supabase/migrations/20261202000051_imap_social_encounters.sql',
  'supabase/migrations/20261202000052_imap_buildings_chat.sql',
  'supabase/migrations/20261202000053_imap_buildings_admin_config.sql',
  'supabase/migrations/20261202000054_imap_billboard_destinations.sql',
  'supabase/migrations/20261202000055_imap_admin_citizen_inspection.sql',
  'supabase/migrations/20261202000056_imap_admin_game_rules.sql',
  'supabase/migrations/20261203000007_imap_admin_rules_crime_avoided_key.sql',
  'supabase/migrations/20261203000008_imap_admin_rules_apply_safeupdate.sql',
  'supabase/migrations/20261203000009_imap_category_total_check_definer.sql',
];

const rulesTestSchema = `
  CREATE TABLE public.imap_test_clock (is_daylight boolean NOT NULL);
  INSERT INTO public.imap_test_clock VALUES (true);
  CREATE FUNCTION public.imap_game_time(p_now timestamptz) RETURNS TABLE(is_daylight boolean) LANGUAGE sql STABLE AS $$ SELECT is_daylight FROM public.imap_test_clock LIMIT 1 $$;
  CREATE TABLE public.imap_reward_settings (singleton boolean PRIMARY KEY, payouts_enabled boolean NOT NULL DEFAULT false, config_version integer NOT NULL DEFAULT 1, lap_cash numeric NOT NULL DEFAULT 20);
  INSERT INTO public.imap_reward_settings VALUES (true, false, 1, 20);
  CREATE TABLE public.imap_reward_tiers (tier text PRIMARY KEY, cash numeric NOT NULL, xp_activity_key text NOT NULL);
  INSERT INTO public.imap_reward_tiers VALUES ('common',3,'imap_encounter_common'),('moderate',6,'imap_encounter_moderate'),('high',15,'imap_encounter_high'),('exceptional',50,'imap_encounter_exceptional');
  CREATE TABLE public.xp_activity_rules (activity_key text PRIMARY KEY, xp_amount bigint, enabled boolean NOT NULL);
  INSERT INTO public.xp_activity_rules VALUES ('imap_encounter_common',1,true),('imap_encounter_moderate',2,true),('imap_encounter_high',3,true),('imap_encounter_exceptional',5,true),('imap_lap',5,true),('imap_investment_profit_small',1,true),('imap_investment_profit_medium',2,true),('imap_investment_profit_large',3,true),('imap_investment_profit_major',5,true),('imap_crime_avoided',1,true);
  CREATE TABLE public.imap_financial_settings (singleton boolean PRIMARY KEY, config_version integer NOT NULL, investment_stake_pct numeric NOT NULL, investment_stake_min numeric NOT NULL, investment_stake_cap numeric NOT NULL, balance_loss_pct_cap numeric NOT NULL DEFAULT .1, investment_min_balance numeric NOT NULL DEFAULT 10, investment_return_rounding text NOT NULL DEFAULT 'randomized_dollar');
  INSERT INTO public.imap_financial_settings (singleton,config_version,investment_stake_pct,investment_stake_min,investment_stake_cap) VALUES (true,3,.1,1,100);
  CREATE TABLE public.imap_moral_loss_tiers (tier text PRIMARY KEY, loss numeric NOT NULL);
  INSERT INTO public.imap_moral_loss_tiers VALUES ('common',3),('moderate',6),('high',15),('exceptional',50);
  CREATE TABLE public.imap_investment_outcomes (outcome_key text PRIMARY KEY,sort_order integer NOT NULL,probability_bp integer NOT NULL,gross_multiplier numeric NOT NULL);
  INSERT INTO public.imap_investment_outcomes VALUES ('double',1,1000,2),('strong',2,3000,1.5),('even',3,2000,1),('half',4,2000,.5),('total_loss',5,2000,0);
  CREATE TABLE public.imap_crime_classes (crime_class text PRIMARY KEY,max_loss numeric NOT NULL,max_loss_pct numeric NOT NULL);
  INSERT INTO public.imap_crime_classes VALUES ('petty',100,.1);
  CREATE TABLE public.imap_crime_outcomes (crime_class text NOT NULL,outcome_key text NOT NULL,sort_order integer NOT NULL,probability_bp integer NOT NULL,loss_pct numeric NOT NULL,PRIMARY KEY(crime_class,outcome_key));
  INSERT INTO public.imap_crime_outcomes VALUES ('petty','avoided',1,4000,0),('petty','minor',2,3000,.02),('petty','moderate',3,2000,.05),('petty','severe',4,1000,.1);
  CREATE FUNCTION public.imap_reward_snapshot_terms() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
`;

async function setup() {
  const db = await PGlite.create();
  await db.exec(`CREATE TABLE public.imap_reward_ledger (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind text NOT NULL, citizen_id uuid NOT NULL, lap_number smallint,
    category text, status text NOT NULL, reason text, cash numeric NOT NULL DEFAULT 0, xp bigint NOT NULL DEFAULT 0,
    walk_day date NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
  )`);
  for (const sql of [walking.environmentSql(), walking.migrationSql(), walking.encounterPlatformSql(),
    walking.realtimeMigrationSql(), walking.encounterMigrationSql(), read(files[0]), read(files[1]),
    read(files[2]), ownerCheckSql(), read(files[3]), read(files[4]), read(files[5]), notificationSetup,
    read(files[6]), "CREATE FUNCTION public.is_newsroom_moderator_for_authenticated_user() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;",
    read(files[7]), read(files[8]), read(files[9]), read(files[10]), rulesTestSchema, read(files[11]), read(files[12]), read(files[13]), read(files[14])]) await db.exec(sql);
  return db;
}

test('owner building chat configuration is audited, versioned, and preserves defaults until apply', async (t) => {
  const db = await setup();
  t.after(() => db.close());
  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const owner = async (sql, params = []) => (await as('authenticated', walking.IDS.UA, `SELECT ${sql} AS value`, params)).rows[0].value;
  const config = await owner("public.imap_admin_config_get('buildings')");
  assert.deepEqual(config.payload, { chat_enabled: { townhall: true, nightclub: true, park: false } });
  assert.deepEqual((await owner('public.imap_admin_whoami()')).sections,
    ['overview', 'encounters', 'economy', 'walking', 'citizens', 'buildings', 'billboards', 'analytics', 'audit']);

  const desired = { chat_enabled: { townhall: true, nightclub: false, park: true } };
  const proposal = await owner("public.imap_admin_config_propose('buildings', $1::jsonb, $2, $3, $4::uuid)",
    [JSON.stringify(desired), config.version_id, 'Enable park chat', randomUUID()]);
  assert.deepEqual(proposal.current, config.payload);
  assert.equal((await db.query("SELECT public.imap_catalog_feature_enabled('park', 'chat') AS enabled")).rows[0].enabled, false, 'proposal alone changes nothing');
  await owner('public.imap_admin_config_apply($1, $2, $3::uuid)', [proposal.proposal_id, 'Confirm park chat', randomUUID()]);
  assert.equal((await db.query("SELECT public.imap_catalog_feature_enabled('park', 'chat') AS enabled")).rows[0].enabled, true);
  assert.equal((await db.query("SELECT public.imap_catalog_feature_enabled('nightclub', 'chat') AS enabled")).rows[0].enabled, false);
  assert.deepEqual((await owner("public.imap_admin_config_get('buildings')")).payload, desired);

  for (const invalid of [
    { chat_enabled: { townhall: true, nightclub: false } },
    { chat_enabled: { townhall: true, nightclub: false, park: 'true' } },
    { chat_enabled: { townhall: true, nightclub: false, park: true, presboard: true } },
    { chat_enabled: { townhall: true, nightclub: false, park: true }, extra: true },
  ]) {
    await assert.rejects(owner("public.imap_admin_config_propose('buildings', $1::jsonb, $2, $3, $4::uuid)",
      [JSON.stringify(invalid), config.version_id + 1, 'Invalid building config', randomUUID()]), (error) => error.code === '22023');
  }
  await assert.rejects(as('authenticated', walking.IDS.UB, "SELECT public.imap_admin_config_get('buildings')"), (error) => error.code === '42501');
  const audit = (await db.query("SELECT domain, action, before, after FROM public.imap_admin_audit WHERE domain = 'buildings' ORDER BY id")).rows;
  assert.deepEqual(audit.map((x) => x.action), ['config.propose', 'config.apply']);
  assert.deepEqual(audit[0].before, config.payload);
  assert.deepEqual(audit[1].after, desired);
  await assert.rejects(db.query("UPDATE public.imap_admin_audit SET reason = 'tampered' WHERE domain = 'buildings'"), /cannot be changed/);
});

test('buildings admin requires a reason, proposes selected toggles, and applies only after confirmation', async () => {
  const calls = [];
  let config = { version_id: 1, payload: { chat_enabled: { townhall: true, nightclub: true, park: false } } };
  const ctx = {
    h,
    validReason: (value) => value.trim().length >= 5 ? value.trim() : null,
    newRequestId: () => randomUUID(),
    errorMessage: (error) => error.message,
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'imap_admin_config_get') return config;
      if (name === 'imap_admin_config_propose') return { proposal_id: 9 };
      if (name === 'imap_admin_config_apply') { config = { version_id: 2, payload: args.payload || { chat_enabled: { townhall: true, nightclub: false, park: true } } }; return {}; }
      throw new Error(`Unexpected RPC: ${name}`);
    },
  };
  const mount = new El('main');
  await buildingsSection().render(ctx, mount);
  const wrap = mount.querySelector('[data-section-body="buildings"]');
  assert.equal(wrap.querySelector('[data-building-chat="townhall"]').checked, true);
  assert.equal(wrap.querySelector('[data-building-chat="park"]').checked, false);
  wrap.querySelector('[data-building-chat="nightclub"]').checked = false;
  wrap.querySelector('[data-building-chat="park"]').checked = true;
  wrap.querySelector('[data-building-reason]').value = 'Enable park chat';
  await wrap.querySelector('[data-building-propose]').onclick();
  const proposal = calls.find(([name]) => name === 'imap_admin_config_propose')[1];
  assert.deepEqual(proposal.p_payload, { chat_enabled: { townhall: true, nightclub: false, park: true } });
  assert.equal(proposal.p_reason, 'Enable park chat');
  assert.equal(wrap.querySelector('[data-building-reason]').value, 'Enable park chat');
  assert.ok(wrap.querySelector('[data-building-apply]'));
  assert.equal(calls.filter(([name]) => name === 'imap_admin_config_apply').length, 0);
  await wrap.querySelector('[data-building-apply]').onclick();
  assert.equal(calls.find(([name]) => name === 'imap_admin_config_apply')[1].p_proposal_id, 9);
  assert.deepEqual(config.payload, { chat_enabled: { townhall: true, nightclub: false, park: true } });
});

test('billboard destinations accept only available catalog slugs and are audited', async (t) => {
  const db = await setup();
  t.after(() => db.close());
  const asOwner = async (sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [walking.IDS.UA]);
    await db.exec('SET ROLE authenticated');
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const created = await db.query(`INSERT INTO public.imap_ads (kind, title, starts_at, enabled, sort_order)
    VALUES ('event', 'Local festival', now() - interval '1 minute', true, 1) RETURNING id, version`);
  const ad = created.rows[0];
  const destinations = await asOwner('SELECT public.imap_admin_destinations_list() AS value');
  assert.ok(destinations.rows[0].value.apps.some((x) => x.key === 'localnews'));
  assert.ok(!destinations.rows[0].value.apps.some((x) => x.key === 'darkweb'));
  assert.ok(!destinations.rows[0].value.buildings.some((x) => x.key === 'stocks'));
  const set = await asOwner("SELECT public.imap_admin_ad_destination_set($1::uuid, $2, 'app', 'localnews', $3, $4::uuid) AS value",
    [ad.id, ad.version, 'Link to local news', randomUUID()]);
  assert.deepEqual(set.rows[0].value.ad && { type: set.rows[0].value.ad.destination_type, key: set.rows[0].value.ad.destination_key },
    { type: 'app', key: 'localnews' });
  await assert.rejects(asOwner("SELECT public.imap_admin_ad_destination_set($1::uuid, 2, 'app', 'darkweb', $2, $3::uuid)",
    [ad.id, 'Try locked app', randomUUID()]), (error) => error.code === '22023');
  const live = await asOwner('SELECT public.imap_get_billboards(NULL) AS value');
  assert.deepEqual({ type: live.rows[0].value.ads[0].destination_type, key: live.rows[0].value.ads[0].destination_key },
    { type: 'app', key: 'localnews' });
  const audit = (await db.query("SELECT action, after FROM public.imap_admin_audit WHERE action = 'ad.destination'")).rows;
  assert.equal(audit.length, 1);
  assert.deepEqual(audit[0].after, { type: 'app', key: 'localnews' });
});

test('citizen iMap inspection is owner-only, reasoned, audited, and capped at 90 UTC days', async (t) => {
  const db = await setup();
  t.after(() => db.close());
  const requestId = randomUUID();
  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  await db.query(`INSERT INTO public.imap_walk_steps (citizen_id, request_id, walk_day, step_number, from_square, to_square, state_version)
        VALUES ($1, $2::uuid, (now() AT TIME ZONE 'UTC')::date, 1, 1, 2, 1),
          ($1, $3::uuid, (now() AT TIME ZONE 'UTC')::date - 31, 1, 1, 2, 1)`, [walking.IDS.B, randomUUID(), randomUUID()]);
  const inspect = async (days, reason, id = requestId) => (await as('authenticated', walking.IDS.UA,
    'SELECT public.imap_admin_citizen_inspection($1::uuid, $2, $3, $4::uuid) AS value', [walking.IDS.B, days, reason, id])).rows[0].value;
  const result = await inspect(90, 'Check recent iMap activity');
  assert.equal(result.citizen.id, walking.IDS.B);
  assert.equal(result.walking.by_day.length, 1, 'only retained step history is returned');
  assert.ok(result.walking.unavailable_before, 'older walking data is marked unavailable');
  assert.deepEqual(result.encounters, []);
  assert.deepEqual(result.rewards, []);
  assert.equal('messages' in result, false);
  const replay = await inspect(90, 'Check recent iMap activity');
  assert.equal(replay.audit_id, result.audit_id);
  assert.equal(replay.replayed, true);
  await assert.rejects(as('authenticated', walking.IDS.UA,
    'SELECT public.imap_admin_citizen_inspection($1::uuid, 7, $2, $3::uuid)', [walking.IDS.A, 'Check different citizen', requestId]),
    (error) => error.code === '22023');
  await assert.rejects(inspect(91, 'Check too much history', randomUUID()), (error) => error.code === '22023');
  await assert.rejects(inspect(7, 'tiny', randomUUID()), (error) => error.code === '22023');
  await assert.rejects(as('authenticated', walking.IDS.UC,
    'SELECT public.imap_admin_citizen_inspection($1::uuid, 7, $2, $3::uuid)', [walking.IDS.B, 'Citizen request', randomUUID()]),
    (error) => error.code === '42501');
  const audit = (await db.query("SELECT action, reason, after, result FROM public.imap_admin_audit WHERE action = 'citizen.inspect'")).rows;
  assert.equal(audit.length, 1, 'replay does not create another access event');
  assert.equal(audit[0].reason, 'Check recent iMap activity');
  assert.deepEqual(audit[0].after.categories, ['walking', 'encounters', 'rewards']);
  assert.deepEqual(Object.keys(audit[0].result), ['scope'], 'access log does not retain the inspected activity payload');
});

test('citizen inspection UI validates the public citizen ID and sends the selected 90-day range with a reason', async () => {
  const calls = [];
  const ctx = {
    h,
    validReason: (value) => value.trim().length >= 5 ? value.trim() : null,
    newRequestId: () => randomUUID(),
    errorMessage: (error) => error.message,
    rpc: async (name, args) => {
      calls.push([name, args]);
      return { audit_id: 14, from_day: '2026-09-04', to_day: '2026-12-02',
        citizen: { id: args.p_citizen_id, public_name: 'Walker B' },
        walking: { available_from: '2026-11-03', unavailable_before: '2026-09-04', by_day: [], laps: [] },
        encounters: [], rewards: [] };
    },
  };
  const mount = new El('main');
  await citizenInspectionSection().render(ctx, mount);
  const section = mount.querySelector('[data-section-body="citizens"]');
  section.querySelector('[data-citizen-id]').value = 'bad-id';
  section.querySelector('[data-citizen-reason]').value = 'Support review';
  await section.querySelector('[data-citizen-inspect]').onclick();
  assert.equal(calls.length, 0, 'invalid ID does not request citizen data');
  section.querySelector('[data-citizen-id]').value = walking.IDS.B;
  section.querySelector('[data-citizen-days]').value = '90';
  await section.querySelector('[data-citizen-inspect]').onclick();
  assert.equal(calls[0][0], 'imap_admin_citizen_inspection');
  assert.equal(calls[0][1].p_citizen_id, walking.IDS.B);
  assert.equal(calls[0][1].p_days, 90);
  assert.equal(calls[0][1].p_reason, 'Support review');
  assert.match(section.querySelector('[data-citizen-status]').textContent, /recorded/);
});

test('D19 rules are owner-proposed, safety-validated, audited, and schedule walking changes for tomorrow', async (t) => {
  const db = await setup();
  t.after(() => db.close());
  const asOwner = async (sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [walking.IDS.UA]);
    await db.exec('SET ROLE authenticated');
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  // Production gives API callers no access to the category table; the deferred weight-total check
  // fires at COMMIT as the caller, so it must still be able to read it.
  await db.exec('REVOKE ALL ON public.imap_encounter_categories FROM PUBLIC, anon, authenticated');
  const initial = (await asOwner('SELECT public.imap_admin_rules_get() AS value')).rows[0].value;
  assert.equal(initial.payload.encounter_frequency_bp, 5000);
  assert.equal(initial.payload.daily_step_limit, 80);
  const draft = structuredClone(initial.payload);
  draft.encounter_frequency_bp = 6000;
  draft.night_crime_weight_bp = 1500;
  draft.daily_lap_limit = 3;
  draft.daily_step_limit = 120;
  draft.reward_xp.imap_encounter_common = 0;
  draft.investment.outcomes.double.probability_bp = 900;
  draft.investment.outcomes.even.probability_bp = 2100;
  assert.deepEqual(Object.keys(initial.payload.crime.outcomes).sort(), ['avoided','minor','moderate','severe'], 'rules use the live crime keys');
  draft.category_enabled.moneytree = true;
  const proposal = (await asOwner("SELECT public.imap_admin_rules_propose($1::jsonb,$2,$3,$4::uuid) AS value",
    [JSON.stringify(draft), initial.version_id, 'Tune the iMap rule set', randomUUID()])).rows[0].value;
  assert.equal((await db.query('SELECT trigger_rate_bp FROM public.imap_encounter_settings')).rows[0].trigger_rate_bp, 5000,
    'proposal alone does not change gameplay');
  await db.exec('BEGIN');
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [walking.IDS.UA]);
  await db.exec('SET LOCAL ROLE authenticated');
  await db.query('SELECT public.imap_admin_rules_apply($1,$2,$3::uuid)', [proposal.proposal_id, 'Confirm the rules', randomUUID()]);
  await db.exec('SET CONSTRAINTS ALL IMMEDIATE');   // fire the deferred category-total check as authenticated
  await db.exec('COMMIT');
  assert.equal((await db.query('SELECT trigger_rate_bp, night_crime_weight_bp FROM public.imap_encounter_settings')).rows[0].night_crime_weight_bp, 1500);
  assert.equal((await db.query('SELECT trigger_rate_bp FROM public.imap_encounter_settings')).rows[0].trigger_rate_bp, 6000);
  assert.equal(Number((await db.query("SELECT cash FROM public.imap_reward_tiers WHERE tier='common'")).rows[0].cash), 3);
  assert.equal(Number((await db.query("SELECT investment_stake_pct FROM public.imap_financial_settings WHERE singleton")).rows[0].investment_stake_pct), 0.1);
  assert.equal((await db.query("SELECT xp_amount, enabled FROM public.xp_activity_rules WHERE activity_key='imap_encounter_common'")).rows[0].xp_amount, 0);
  assert.equal((await db.query("SELECT enabled FROM public.xp_activity_rules WHERE activity_key='imap_encounter_common'")).rows[0].enabled, false);
  assert.deepEqual((await db.query("SELECT outcome_key, probability_bp, loss_pct::float AS loss_pct FROM public.imap_crime_outcomes WHERE crime_class='petty' ORDER BY sort_order")).rows,
    [{ outcome_key: 'avoided', probability_bp: 4000, loss_pct: 0 }, { outcome_key: 'minor', probability_bp: 3000, loss_pct: 0.02 },
     { outcome_key: 'moderate', probability_bp: 2000, loss_pct: 0.05 }, { outcome_key: 'severe', probability_bp: 1000, loss_pct: 0.1 }],
    'applying rules keeps the live crime odds and losses');
  assert.equal((await db.query("SELECT enabled FROM public.imap_encounter_categories WHERE key='moneytree'")).rows[0].enabled, true);
  await db.query("UPDATE public.imap_encounter_categories SET enabled = (key = 'trivia'), disabled_reason = CASE WHEN key = 'trivia' THEN NULL ELSE 'Disabled in test.' END");
  assert.equal(Number((await db.query("SELECT count(DISTINCT public.imap_encounter_category_for_roll(n)) AS count FROM generate_series(0,9999) n")).rows[0].count), 7,
    'disabled categories retain their draw share under the approved quiet-step rule');
  await db.query('UPDATE public.imap_test_clock SET is_daylight = false');
  assert.equal(Number((await db.query("SELECT count(DISTINCT public.imap_encounter_category_for_roll(n)) AS count FROM generate_series(0,9999) n")).rows[0].count), 7);
  assert.equal((await db.query("SELECT count(*)::integer AS count FROM generate_series(0,9999) n WHERE public.imap_encounter_category_for_roll(n) = 'crime'")).rows[0].count, 1500);
  assert.equal((await db.query('SELECT max_laps_per_day FROM public.imap_walk_settings')).rows[0].max_laps_per_day, 2,
    'walking changes do not activate on the same UTC day');
  assert.equal((await db.query('SELECT pending_max_laps_per_day FROM public.imap_walk_settings')).rows[0].pending_max_laps_per_day, 3);
  assert.equal((await db.query('SELECT public.imap_walk_effective_laps() AS value')).rows[0].value, 2);
  await db.query("UPDATE public.imap_walk_settings SET pending_effective_on = (now() AT TIME ZONE 'UTC')::date WHERE singleton");
  assert.equal((await db.query('SELECT public.imap_walk_effective_laps() AS value')).rows[0].value, 3);
  assert.equal((await db.query('SELECT public.imap_walk_state_json($1::uuid) AS value', [walking.IDS.B])).rows[0].value.max_steps, 120);
  for (const mutate of [
    (x) => { x.daily_step_limit = 80; },
    (x) => { x.investment.outcomes.double.gross_multiplier = 2.5; },
    (x) => { x.crime.outcomes.severe.loss_pct = 0.11; },
    (x) => { x.crime.outcomes.no_loss = x.crime.outcomes.avoided; delete x.crime.outcomes.avoided; },
    (x) => { x.investment.outcomes.double.probability_bp = 2000; },
    (x) => { x.category_enabled.trivia = 'yes'; },
    (x) => { delete x.investment.min_balance; },
    (x) => { delete x.investment.outcomes.double.gross_multiplier; },
    (x) => { delete x.crime.outcomes.severe.loss_pct; },
    (x) => { x.investment.min_balance = null; },
    (x) => { x.daily_lap_limit = undefined; },
  ]) {
    const invalid = structuredClone(draft); mutate(invalid);
    await assert.rejects(asOwner('SELECT public.imap_admin_rules_propose($1::jsonb,$2,$3,$4::uuid)',
      [JSON.stringify(invalid), initial.version_id + 1, 'Invalid rule payload', randomUUID()]), (error) => error.code === '22023');
  }
  const audit = (await db.query("SELECT action,domain FROM public.imap_admin_audit WHERE domain='rules' ORDER BY id")).rows;
  assert.deepEqual(audit.map((entry) => entry.action), ['rules.propose','rules.apply']);
  // The deferred weight-total check fires at COMMIT as the API caller (reproduced on Production; PGlite does
  // not enforce it), so it must run as its owner to read the category table.
  const check = (await db.query("SELECT p.prosecdef, pg_get_userbyid(p.proowner) AS owner, p.proconfig FROM pg_proc p WHERE proname = 'imap_encounter_categories_check_total'")).rows[0];
  assert.deepEqual([check.prosecdef, check.owner, check.proconfig], [true, 'postgres', ['search_path=""']]);
  // Supabase API requests run with pg-safeupdate: every UPDATE/DELETE in apply needs a WHERE clause.
  const applySrc = (await db.query("SELECT prosrc FROM pg_proc WHERE proname = 'imap_admin_rules_apply'")).rows[0].prosrc;
  const writes = applySrc.match(/\b(UPDATE\s+public\.|DELETE\s+FROM\s+public\.)[\s\S]*?;/g);
  assert.ok(writes.length >= 10);
  for (const statement of writes) assert.match(statement, /\bWHERE\b/, `missing WHERE: ${statement.slice(0, 80)}`);
});

test('walking rules UI derives the fixed-route step limit and requires proposal confirmation', async () => {
  const calls = [];
  let current = { version_id: 8, walking_effective_on: null, payload: { daily_lap_limit: 2, daily_step_limit: 80 } };
  const ctx = {
    h,
    validReason: (value) => value.trim().length >= 5 ? value.trim() : null,
    newRequestId: () => randomUUID(),
    errorMessage: (error) => error.message,
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'imap_admin_rules_get') return current;
      if (name === 'imap_admin_rules_propose') return { proposal_id: 10 };
      if (name === 'imap_admin_rules_apply') { current = { ...current, version_id: 9, payload: args.p_payload || { daily_lap_limit: 3, daily_step_limit: 120 } }; return {}; }
      throw new Error(`Unexpected RPC: ${name}`);
    },
  };
  const mount = new El('main');
  await rulesSection('walking').render(ctx, mount);
  const section = mount.querySelector('[data-section-body="walking"]');
  section.querySelector('[data-rule-path="daily_lap_limit"]').value = '3';
  section.querySelector('[data-rules-reason]').value = 'Increase daily walking';
  await section.querySelector('[data-rules-propose]').onclick();
  assert.equal(section.querySelector('[data-rule-path="daily_lap_limit"]').attributes.disabled, 'true');
  const proposal = calls.find(([name]) => name === 'imap_admin_rules_propose')[1];
  assert.equal(proposal.p_payload.daily_lap_limit, 3);
  assert.equal(proposal.p_payload.daily_step_limit, 120);
  assert.equal(calls.some(([name]) => name === 'imap_admin_rules_apply'), false);
  await section.querySelector('[data-rules-apply]').onclick();
  assert.equal(calls.find(([name]) => name === 'imap_admin_rules_apply')[1].p_proposal_id, 10);
});
