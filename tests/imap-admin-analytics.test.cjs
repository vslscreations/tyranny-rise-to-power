// iMap Phase 10 read-only analytics — database + dashboard tests (PGlite).
// Schema: walking (0047), encounters (0051), owner check (0019), catalog (005), billboards (030),
// admin core (040), analytics (041). Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID: rid } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const w = require('./helpers/imap-walking-env.cjs');
const { ownerCheckSql } = require('./helpers/imap-admin-env.cjs');
const A = require('../admin/imap-admin.js');
const AN = require('../admin/imap-admin-analytics.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const { A: CA, B: CB, C: CC, UA, UB } = w.IDS;
const DAY = 86400e3;
const utcDay = (offset) => new Date(Date.now() - offset * DAY).toISOString().slice(0, 10);

async function setup() {
  const db = await PGlite.create();
  for (const sql of [w.environmentSql(), w.migrationSql(), w.encounterPlatformSql(), w.encounterMigrationSql(), ownerCheckSql(),
    read('supabase/migrations/20261202000005_imap_catalog.sql'), read('supabase/migrations/20261202000030_imap_billboards.sql'),
    read('supabase/migrations/20261202000040_imap_admin_core.sql'), read('supabase/migrations/20261202000041_imap_admin_analytics.sql')]) await db.exec(sql);
  return db;
}
const asUser = (db) => async (user, sql, params = []) => {
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
  await db.exec('SET ROLE authenticated');
  try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
};

// Synthetic content: one published definition per category with a secret answer that must never leak.
async function seed(db) {
  const SECRET = 'SECRET-ANSWER-TEXT';
  const defs = {};
  for (const cat of ['trivia', 'moral']) {
    const id = rid(); defs[cat] = id;
    await db.query(`INSERT INTO public.imap_encounter_definitions (id, key, category, content_status, enabled) VALUES ($1, $2, $3, 'approved', true)`, [id, `test.${cat}.one`, cat]);
    await db.query(`INSERT INTO public.imap_encounter_versions (definition_id, version, kind, title, body) VALUES ($1, 1, $2, 'Title', 'Body')`, [id, cat === 'trivia' ? 'trivia' : 'choice']);
    await db.query(`INSERT INTO public.imap_encounter_choices (definition_id, version, choice_key, sort_order, label, is_correct, result_text) VALUES
      ($1, 1, 'a', 1, 'A', $2, $3), ($1, 1, 'b', 2, 'B', $4, 'other')`, [id, cat === 'trivia' ? true : null, SECRET, cat === 'trivia' ? false : null]);
    await db.query('UPDATE public.imap_encounter_definitions SET published_version = 1 WHERE id = $1', [id]);
  }
  await db.query(`INSERT INTO public.imap_encounter_definitions (key, category, content_status, enabled) VALUES ('test.trivia.draft', 'trivia', 'draft', false)`);
  // Walking: today A 3 steps (1 lap), B 2 steps; 2 days ago A 1 step; 40 days ago (outside retention) 1 step.
  let n = 0;
  const step = async (cid, day, lap = null) => { n++; return (await db.query(`INSERT INTO public.imap_walk_steps (citizen_id, request_id, walk_day, step_number, from_square, to_square, lap_completed, state_version)
    VALUES ($1, $2, $3, $4::smallint, $6, $7, $5, $4::bigint) RETURNING id`, [cid, rid(), day, n, lap, lap ? 40 : 1, lap ? 1 : 2])).rows[0].id; };
  const s1 = await step(CA, utcDay(0)); await step(CA, utcDay(0)); const s3 = await step(CA, utcDay(0), 1);
  await step(CB, utcDay(0)); await step(CB, utcDay(0)); await step(CA, utcDay(2)); await step(CC, utcDay(40));
  await db.query(`INSERT INTO public.imap_lap_completions (citizen_id, walk_day, lap_number, step_id, request_id) VALUES ($1, $2, 1, $3, $4)`, [CA, utcDay(0), s3, rid()]);
  // Encounters: trivia resolved + open (today), moral cancelled (today), old open trivia (3 days ago), fixture-free.
  const enc = async (cid, cat, day, sn, status, at = null) => {
    const cols = status === 'resolved' ? `, status, resolve_request_id, choice_key, outcome, resolved_at` : status === 'cancelled' ? `, status, resolved_at, cancel_reason` : '';
    const vals = status === 'resolved' ? `, 'resolved', '${rid()}', 'a', '{}'::jsonb, now()` : status === 'cancelled' ? `, 'cancelled', now(), 'test'` : '';
    await db.query(`INSERT INTO public.imap_encounters (citizen_id, definition_id, version, category, content_status, step_id, walk_day, step_number, presentation, rolls, assigned_at${cols})
      VALUES ($1, $2, 1, $3, 'approved', NULL, $4, $5, '{}'::jsonb, '{}'::jsonb, coalesce($6::timestamptz, now())${vals})`, [cid, defs[cat], cat, day, sn, at]);
  };
  await enc(CA, 'trivia', utcDay(0), 1, 'resolved'); await enc(CA, 'trivia', utcDay(0), 2, 'open');
  await enc(CB, 'moral', utcDay(0), 1, 'cancelled'); await enc(CB, 'trivia', utcDay(3), 1, 'open', new Date(Date.now() - 3 * DAY).toISOString());
  void s1;
  return SECRET;
}

test('analytics: empty dataset reports zeros only where data exists, and unavailable explicitly', async () => {
  const db = await setup(); const as = asUser(db);
  const a = (await as(UA, 'SELECT public.imap_admin_analytics(7) AS v')).rows[0].v;
  assert.equal(a.citizens_total, 3);
  assert.equal(a.walking.by_day.length, 7);
  assert.ok(a.walking.by_day.every((d) => d.available && d.steps === 0 && d.walkers === 0 && d.laps === 0));
  assert.deepEqual(a.encounters.by_category, {}); assert.deepEqual(a.encounters.open_now, { approved: 0, approved_older_than_1_day: 0, fixture: 0 });
  assert.deepEqual(a.billboards, { live: 0, scheduled: 0, disabled: 0, expired: 0, changes_in_window: 0 });
  assert.ok(a.unavailable.some((u) => u.metric === 'economy'));
  const long = (await as(UA, 'SELECT public.imap_admin_analytics(45) AS v')).rows[0].v;
  const old = long.walking.by_day.filter((d) => !d.available);
  assert.equal(old.length, 15); assert.ok(old.every((d) => d.steps === null && d.walkers === null && d.laps === null), 'beyond retention = unavailable, not zero');
  assert.match(long.walking.note, /30 days/);
  assert.equal(AN.fmt(null), 'Unavailable'); assert.equal(AN.fmt(0), '0');
  await db.close();
});

test('analytics: aggregates are accurate, owner-only, and never expose content or citizen ids', async () => {
  const db = await setup(); const as = asUser(db);
  const SECRET = await seed(db);
  const a = (await as(UA, 'SELECT public.imap_admin_analytics(7) AS v')).rows[0].v;
  const today = a.walking.by_day.at(-1), two = a.walking.by_day.at(-3);
  assert.deepEqual([today.steps, today.walkers, today.laps], [5, 2, 1]);
  assert.deepEqual([two.steps, two.walkers, two.laps], [1, 1, 0]);
  assert.deepEqual(a.encounters.by_category.trivia, { assigned: 3, resolved: 1, open: 2, cancelled: 0, resolution_rate: 1 });
  assert.deepEqual(a.encounters.by_category.moral, { assigned: 1, resolved: 0, open: 0, cancelled: 1, resolution_rate: 0 });
  assert.deepEqual(a.encounters.open_now, { approved: 2, approved_older_than_1_day: 1, fixture: 0 });
  assert.deepEqual(a.inventory.trivia, { approved_total: 1, published_enabled: 1, retired: 0 });
  assert.equal(a.categories.find((c) => c.key === 'crime').enabled, false);
  const one = (await as(UA, 'SELECT public.imap_admin_analytics(1) AS v')).rows[0].v;
  assert.equal(one.walking.by_day.length, 1); assert.equal(one.encounters.by_category.trivia.assigned, 2, 'date filter applied');
  const text = JSON.stringify(a);
  assert.ok(!text.includes(SECRET) && !/is_correct|result_text|presentation|choice_key/.test(text), 'no encounter content');
  for (const id of [w.IDS.A, w.IDS.B, w.IDS.C, UA, UB]) assert.ok(!text.includes(id), 'no citizen identifiers');
  await assert.rejects(as(UB, 'SELECT public.imap_admin_analytics(7)'), (e) => e.code === '42501');
  await assert.rejects(as(null, 'SELECT public.imap_admin_analytics(7)'), (e) => ['28000', '42501'].includes(e.code));
  await db.query("SELECT set_config('request.jwt.claim.sub', '', false)"); await db.exec('SET ROLE anon');
  await assert.rejects(db.query('SELECT public.imap_admin_analytics(7)'), (e) => e.code === '42501'); await db.exec('RESET ROLE');
  for (const bad of [0, 91, null]) await assert.rejects(as(UA, 'SELECT public.imap_admin_analytics($1)', [bad]), (e) => e.code === '22023');
  const fn = (await db.query(`SELECT prosrc, proconfig FROM pg_proc WHERE proname = 'imap_admin_analytics'`)).rows[0];
  assert.deepEqual(fn.proconfig, ['search_path=""']);
  assert.ok(!/imap_encounter_choices|imap_encounter_versions|imap_reward_ledger|presentation|\boutcome\b/.test(fn.prosrc), 'never reads hidden content or settlement');
  assert.ok(!/\b(INSERT|UPDATE|DELETE)\b/.test(fn.prosrc));
  assert.deepEqual((await as(UA, 'SELECT public.imap_admin_whoami() AS v')).rows[0].v.sections, ['overview', 'billboards', 'analytics', 'audit']);
  assert.deepEqual((await as(UB, 'SELECT public.imap_admin_whoami() AS v')).rows[0].v.sections, []);
  await db.close();
});

test('dashboard: analytics section renders real data, distinguishes unavailable, and is owner-only', async () => {
  const db = await setup(); await seed(db); const as = asUser(db);
  class El { constructor(t) { this.tagName = t.toUpperCase(); this.attributes = {}; this.childNodes = []; this._t = ''; this.ls = {}; }
    setAttribute(k, v) { this.attributes[k] = String(v); } getAttribute(k) { return this.attributes[k] ?? null; } removeAttribute(k) { delete this.attributes[k]; }
    appendChild(n) { if (n.parentNode) n.parentNode.removeChild(n); n.parentNode = this; this.childNodes.push(n); return n; }
    removeChild(n) { this.childNodes = this.childNodes.filter((x) => x !== n); n.parentNode = null; return n; }
    get firstChild() { return this.childNodes[0] || null; }
    set textContent(v) { this._t = String(v); this.childNodes = []; } get textContent() { return this._t + this.childNodes.map((c) => c.textContent).join(''); }
    set innerHTML(_) { throw new Error('innerHTML'); } addEventListener(t, f) { (this.ls[t] = this.ls[t] || []).push(f); }
    async fire(t) { for (const f of this.ls[t] || []) await f({}); }
    querySelectorAll(sel) { const m = sel.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/); const out = []; const walk = (n) => { for (const c of n.childNodes) { if (m ? (m[2] === undefined ? m[1] in c.attributes : c.attributes[m[1]] === m[2]) : c.tagName === sel.toUpperCase()) out.push(c); walk(c); } }; walk(this); return out; }
    querySelector(s) { return this.querySelectorAll(s)[0] || null; } }
  const build = (user) => {
    const d = { createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), body: new El('body') };
    const rpc = async (fn, args) => { const keys = Object.keys(args || {}); try { return (await as(user, `SELECT public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) AS v`, keys.map((k) => args[k]))).rows[0].v; } catch (e) { throw Object.assign(new Error(e.message), { code: e.code }); } };
    const a = A.createAdmin({ document: d, host: d.body, rpc }); a.registerSection(A.overviewSection()); a.registerSection(A.auditSection()); a.registerSection(AN.analyticsSection());
    return { a, d };
  };
  const citizen = build(UB);
  assert.equal(await citizen.a.open('analytics'), false); assert.equal(citizen.d.body.childNodes.length, 0);
  const owner = build(UA);
  assert.equal(await owner.a.open('analytics'), true);
  const tab = owner.d.body.querySelector('[data-section="analytics"]');
  assert.ok(!/unavailable/.test(tab.getAttribute('class')), 'analytics now available');
  const body = owner.d.body.querySelector('[data-section-body="analytics"]');
  assert.match(body.textContent, /Citizens \(all time\)3/); assert.match(body.textContent, /Steps6/); assert.match(body.textContent, /Laps completed1/);
  assert.match(body.textContent, /economy: Rewards and losses wait/);
  await owner.d.body.querySelector('[data-days="30"]').fire('click'); await new Promise((r) => setTimeout(r, 20));
  assert.match(owner.d.body.querySelector('[data-section-body="analytics"]').textContent, /30 days/);
  assert.deepEqual(AN.walkingTotals([{ available: false }]), { steps: null, laps: null, peakWalkers: null, days: 0 });
  await db.close();
});
