// Regressions found during Final TEST Acceptance (2026-12-04).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const mig = (n) => read(`supabase/migrations/${fs.readdirSync(path.join(__dirname, '..', 'supabase/migrations')).find((f) => f.startsWith(n))}`);

test('security sub-views (investigations, approvals, flag, case, proposal) are painted by render()', () => {
  const src = read('admin/tec-citizen-management.js');
  assert.match(src, /if\(state\.route==='security'\)\{const markup=securityView\(\);if\(typeof markup==='string'\)frame\(markup\);return;\}/);
  assert.doesNotMatch(src, /if\(state\.route==='security'\) return securityView\(\);/);
});

test('enforcement pre-request hook never locks or writes inside read-only requests', () => {
  const body = mig('20261203000030').split('FUNCTION public.tec_enforcement_assert_active')[1].split('$$;')[0].replace(/--.*$/gm, '');
  const guard = body.indexOf("current_setting('transaction_read_only')='on'");
  assert.ok(guard > 0, 'read-only guard present');
  assert.ok(guard < body.indexOf('FOR UPDATE'), 'first read is lock-free; FOR UPDATE only after the guard');
});

test('realtime city authorization function is replaceable on databases that already have it', () => {
  assert.match(mig('20261203000025'), /CREATE OR REPLACE FUNCTION public\.imap_realtime_can_receive_city\(p_topic text\)/);
});

test('owner adjustments written in a subtransaction are still attributed to their ledger row', () => {
  assert.match(mig('20261203000030'), /oba\.xmin=NEW\.source_xid OR \(oba\.created_at=now\(\) AND oba\.balance_before=NEW\.previous_balance/);
});

test('MoneyTree clock-in rewards are recognized as verified settlements by the scanner', () => {
  assert.match(mig('20261203000030'), /moneytree_clock_in_claims x WHERE x\.id::text=event_row\.settlement_reference AND x\.citizen_id=p_citizen AND x\.reward_amount=event_row\.amount/);
});

test('TEST Auth Admin Edge Function parses and revokes by user id through the server-only RPC', () => {
  const src = read('supabase/functions/tec-enforcement-admin/index.ts');
  assert.match(src, /'Vary':'Origin'\}\}\)\n    : response\(403/);
  assert.doesNotMatch(src, /auth\.admin\.signOut\(/);
  assert.match(src, /rpc\('tec_action_session_revoke_sessions_server'/);
  const m = mig('20261203000030');
  assert.match(m, /DELETE FROM auth\.sessions WHERE user_id=target_user/);
  assert.match(m, /a\.status='started'/);
  assert.match(m, /REVOKE ALL ON FUNCTION public\.tec_action_session_revoke_sessions_server\(uuid,integer,uuid,uuid\) FROM PUBLIC,anon,authenticated/);
});

test('migrations already applied on TEST are unchanged; acceptance corrections are forward-only in 00030', () => {
  const { execFileSync } = require('node:child_process');
  for (const v of ['20261203000022', '20261203000024', '20261203000026', '20261203000027', '20261203000028', '20261203000029']) {
    const file = fs.readdirSync(path.join(__dirname, '..', 'supabase/migrations')).find((f) => f.startsWith(v));
    const original = execFileSync('git', ['show', `0703f82:supabase/migrations/${file}`], { cwd: path.join(__dirname, '..') }).toString();
    assert.equal(mig(v), original, `${file} must match the version applied on TEST`);
  }
  const m30 = mig('20261203000030');
  for (const fn of ['tec_attribute_financial_event', 'tec_security_scan_subject', 'tec_enforcement_assert_active', 'tec_action_session_revoke_sessions_server'])
    assert.match(m30, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`));
});
