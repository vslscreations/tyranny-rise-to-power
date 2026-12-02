// Restricted iMap economic administration: service-role-only, audited, idempotent and scope-limited.
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const h = require('./helpers/imap-walking-env.cjs');
const env = require('./helpers/imap-rewards-env.cjs');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
async function setup() {
  const db = await PGlite.create();
  for (const sql of env.rewardSchemaSql({ phase5c: true })) await db.exec(sql);
  await db.exec(read('supabase/migrations/20261201000014_imap_audited_restricted_category_activation.sql'));
  return db;
}

test('restricted economic administration uses the trusted service-role boundary', async (t) => {
  const db = await setup();
  t.after(() => db.close());
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const category = (key, enabled, actor, reason, requestId) =>
    as('service_role', null, 'SELECT public.imap_admin_set_restricted_category($1,$2,$3,$4,$5) AS v',
      [key, enabled, actor, reason, requestId]);
  const payouts = (enabled, actor, reason, requestId) =>
    as('service_role', null, 'SELECT public.imap_admin_set_payouts($1,$2,$3,$4) AS v',
      [enabled, actor, reason, requestId]);

  await t.test('browser roles cannot administer; restricted categories can be configured with payouts off', async () => {
    for (const [role, user] of [['authenticated', h.IDS.UA], ['authenticated', h.IDS.UB], ['anon', null]]) {
      await assert.rejects(as(role, user,
        'SELECT public.imap_admin_set_restricted_category($1,true,$2,$3,$4)',
        ['financial','owner-test','Browser attempt','51000000-0000-4000-8000-000000000002']), /permission denied/);
      await assert.rejects(as(role, user,
        'SELECT public.imap_admin_set_payouts(true,$1,$2,$3)',
        ['browser-test','Browser attempt','51000000-0000-4000-8000-000000000003']), /permission denied/);
    }
    await assert.rejects(as('authenticated', h.IDS.UA,
      "UPDATE public.imap_encounter_categories SET enabled=true WHERE key='financial'"), /permission denied/);
    await assert.rejects(as('authenticated', h.IDS.UA,
      "INSERT INTO public.imap_category_admin_audit(request_id,category,previous_enabled,enabled,actor,reason,result,db_role) VALUES ('51000000-0000-4000-8000-000000000014','financial',false,true,'forged','Forged audit','updated','authenticated')"), /permission denied/);
    assert.equal((await one('SELECT payouts_enabled FROM public.imap_reward_settings WHERE singleton')).payouts_enabled, false);
    const distribution = (await db.query('SELECT key,weight_bp,cooldown_days FROM public.imap_encounter_categories ORDER BY key')).rows;
    const enabled = (await category('financial', true, 'trusted-test-operator', 'Configure category while payouts are disabled', '51000000-0000-4000-8000-000000000004')).rows[0].v;
    assert.deepEqual([enabled.result, enabled.enabled, enabled.previous], ['updated', true, false]);
    assert.equal((await one('SELECT payouts_enabled FROM public.imap_reward_settings WHERE singleton')).payouts_enabled, false);
    await category('financial', false, 'trusted-test-operator', 'Return category to disabled state', '51000000-0000-4000-8000-000000000005');
    assert.deepEqual((await db.query('SELECT key,weight_bp,cooldown_days FROM public.imap_encounter_categories ORDER BY key')).rows, distribution);
    await assert.rejects(category('social', true, 'trusted-test-operator', 'Social remains disabled', '51000000-0000-4000-8000-000000000006'), /Only the financial and crime/);
    await assert.rejects(category('financial', true, 'x', 'Valid reason', '51000000-0000-4000-8000-000000000007'), /actor and a 5-500/);
    await assert.rejects(category('financial', true, 'trusted-test-operator', 'x', '51000000-0000-4000-8000-000000000008'), /actor and a 5-500/);
    assert.equal(Number((await one('SELECT count(*)::int AS n FROM public.imap_category_admin_audit')).n), 2);
  });

  await t.test('category changes are reasoned, immutable and replay-bound', async () => {
    const before = (await db.query("SELECT key,weight_bp,cooldown_days FROM public.imap_encounter_categories ORDER BY key")).rows;
    const requestId = '52000000-0000-4000-8000-000000000001';
    const first = (await category('crime', true, 'trusted-test-operator', 'Approved test verification', requestId)).rows[0].v;
    assert.deepEqual([first.result, first.category, first.enabled, first.previous, first.replayed], ['updated','crime',true,false,false]);
    const replay = (await category('crime', true, 'trusted-test-operator', 'Approved test verification', requestId)).rows[0].v;
    assert.deepEqual([replay.result, replay.audit_id, replay.replayed], ['replayed',first.audit_id,true]);
    await assert.rejects(category('crime', true, 'another-operator', 'Approved test verification', requestId), /different category action/);
    await assert.rejects(category('financial', true, 'trusted-test-operator', 'Approved test verification', requestId), /different category action/);
    await assert.rejects(category('crime', false, 'trusted-test-operator', 'Approved test verification', requestId), /different category action/);
    const after = (await db.query("SELECT key,weight_bp,cooldown_days FROM public.imap_encounter_categories ORDER BY key")).rows;
    assert.deepEqual(after.map(({key,weight_bp,cooldown_days}) => [key,weight_bp,cooldown_days]), before.map(({key,weight_bp,cooldown_days}) => [key,weight_bp,cooldown_days]));
    assert.equal((await one("SELECT enabled FROM public.imap_encounter_categories WHERE key='crime'")).enabled, true);
    const audit = await one('SELECT * FROM public.imap_category_admin_audit WHERE request_id=$1', [requestId]);
    assert.deepEqual([audit.category,audit.previous_enabled,audit.enabled,audit.actor,audit.reason,audit.result,audit.db_role],
      ['crime',false,true,'trusted-test-operator','Approved test verification','updated','service_role']);
    await assert.rejects(db.query('UPDATE public.imap_category_admin_audit SET reason=$1 WHERE id=$2',['tamper',audit.id]), /immutable/);
    await assert.rejects(db.query('DELETE FROM public.imap_category_admin_audit WHERE id=$1',[audit.id]), /immutable/);
    await assert.rejects(db.exec('TRUNCATE public.imap_category_admin_audit'), /immutable/);
  });

  await t.test('payouts retain an independent service-role switch and immutable audit', async () => {
    const categoryBefore = (await db.query('SELECT key,enabled FROM public.imap_encounter_categories ORDER BY key')).rows;
    const requestId = '52000000-0000-4000-8000-000000000009';
    const first = (await payouts(true, 'trusted-test-operator', 'Enable payouts independently', requestId)).rows[0].v;
    assert.deepEqual([first.result,first.payouts_enabled,first.previous,first.replayed], ['updated',true,false,false]);
    const replay = (await payouts(true, 'trusted-test-operator', 'Enable payouts independently', requestId)).rows[0].v;
    assert.deepEqual([replay.result,replay.audit_id,replay.replayed], ['replayed',first.audit_id,true]);
    await assert.rejects(payouts(false, 'trusted-test-operator', 'Enable payouts independently', requestId), /different payout action/);
    await assert.rejects(payouts(true, 'another-operator', 'Enable payouts independently', requestId), /different payout action/);
    assert.equal((await one('SELECT payouts_enabled FROM public.imap_reward_settings WHERE singleton')).payouts_enabled, true);
    assert.deepEqual((await db.query('SELECT key,enabled FROM public.imap_encounter_categories ORDER BY key')).rows, categoryBefore);
    const audit = await one('SELECT * FROM public.imap_reward_admin_audit WHERE request_id=$1', [requestId]);
    assert.deepEqual([audit.payouts_enabled,audit.previous_enabled,audit.actor,audit.reason,audit.db_role],
      [true,false,'trusted-test-operator','Enable payouts independently','service_role']);
    await assert.rejects(db.query('UPDATE public.imap_reward_admin_audit SET reason=$1 WHERE id=$2',['tamper',audit.id]), /immutable/);
    await assert.rejects(db.query('DELETE FROM public.imap_reward_admin_audit WHERE id=$1',[audit.id]), /immutable/);
    await assert.rejects(db.exec('TRUNCATE public.imap_reward_admin_audit'), /immutable/);
    const disabled = (await payouts(false, 'trusted-test-operator', 'Stop payouts independently', '52000000-0000-4000-8000-000000000010')).rows[0].v;
    assert.deepEqual([disabled.result,disabled.payouts_enabled,disabled.previous], ['updated',false,true]);
    assert.equal((await one("SELECT enabled FROM public.imap_encounter_categories WHERE key='social'")).enabled, false);
  });
});