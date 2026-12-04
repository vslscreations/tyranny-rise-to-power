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
