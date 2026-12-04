const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const workstation = require('../admin/tec-citizen-management.js');

test('workstation exports bounded reusable investigation contracts', () => {
  assert.equal(workstation.PAGE_SIZE, 50);
  assert.deepEqual(Object.values(workstation.RPC), [
    'tec_directory_list', 'tec_profile_overview', 'tec_financial_breakdown',
    'tec_financial_transaction_search', 'tec_activity_search', 'tec_related_transfer_summary',
    'tec_related_transfers', 'tec_administrative_history', 'tec_inspect_financial_transaction',
    'tec_security_dashboard', 'tec_security_scan', 'tec_security_scan_history', 'tec_security_flag_inspect',
    'tec_security_flag_evidence', 'tec_security_flag_review', 'tec_security_case_search',
    'tec_security_case_create', 'tec_security_case_detail', 'tec_security_case_append',
    'tec_action_proposal_create', 'tec_action_proposal_update', 'tec_action_proposal_submit',
    'tec_action_proposal_review', 'tec_action_proposal_search', 'tec_action_proposal_detail',
    'tec_action_proposal_execute', 'tec_action_session_revoke_begin', 'tec_action_session_revoke_finish',
  ]);
  assert.throws(() => workstation.mount(null, { rpc() {} }), /mount point/);
  assert.throws(() => workstation.mount({}, {}), /RPC adapter/);
});

test('workstation formats missing values honestly and escapes untrusted labels', () => {
  assert.match(workstation.formatMoney(1250.5), /1,250\.50/);
  assert.equal(workstation.formatMoney(null), 'Unavailable');
  assert.equal(workstation.transactionLabel({ event_kind: 'opening_balance' }), 'Opening balance snapshot');
  assert.equal(workstation.transactionLabel({ transaction_category: 'stock_sale_proceeds' }), 'stock sale proceeds');
  assert.equal(workstation.escapeHtml('<script>&"\''), '&lt;script&gt;&amp;&quot;&#39;');
});

test('workstation view contracts never request private messages or device/authentication telemetry', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000023_tec_citizen_management_workstation.sql'), 'utf8');
  const activity = sql.slice(sql.indexOf('CREATE FUNCTION public.tec_activity_search'), sql.indexOf('CREATE FUNCTION public.tec_related_transfer_summary'));
  assert.match(activity, /entity_type NOT IN \('messages'/);
  assert.doesNotMatch(activity, /device_id|auth_token|password_hash/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.tec_directory_list[\s\S]+FROM PUBLIC,anon,service_role/);
});

test('Moderator App loads Citizen Management only after authorized navigation and supports targeted scan refresh', () => {
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const app=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
  const client=fs.readFileSync(path.join(__dirname,'../admin/tec-citizen-management.js'),'utf8');
  assert.doesNotMatch(html,/admin\/tec-citizen-management\.js/);
  assert.match(app,/function loadTecCitizenWorkstationScript\(\)/);
  assert.match(app,/if \(!moderatorAppState\.canOpenWorkstation\)/);
  assert.match(app,/Citizen Management workstation/);
  assert.match(app,/tec_security_self_capabilities/);
  assert.match(client,/p_citizen:requestedCitizen,p_limit:requestedCitizen\?1:250/);
  assert.match(client,/Scan this citizen/);
  assert.match(client,/async function refresh\(\)/);
});

test('Security Intelligence rules keep scans opt-in and expose only bounded evidence contracts', () => {
  const sql=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261203000024_tec_security_intelligence.sql'),'utf8');
  assert.match(sql,/CREATE TABLE public\.tec_security_flags/);
  assert.match(sql,/UNIQUE\(rule_key,citizen_id,fingerprint\)/);
  assert.match(sql,/CREATE FUNCTION public\.tec_security_scheduled_scan/);
  assert.doesNotMatch(sql,/SELECT\s+cron\.schedule\(/i);
  assert.match(sql,/p_limit NOT BETWEEN 1 AND 500/);
  assert.match(sql,/CREATE FUNCTION public\.tec_security_flag_evidence/);
  assert.doesNotMatch(sql,/private_message|device_fingerprint|password_hash/i);
});
