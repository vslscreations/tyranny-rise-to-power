const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const source = (file) => fs.readFileSync(file, 'utf8');

test('administrative proposals render explicit owner approval and execution confirmation controls', () => {
  const workstation = source('admin/tec-citizen-management.js');
  assert.match(workstation, /Only an owner can approve or execute administrative actions/);
  assert.match(workstation, /Record owner decision/);
  assert.match(workstation, /root\.confirm\(summary\)/);
  assert.match(workstation, /actionReview/);
  assert.match(workstation, /actionExecute/);
  assert.match(workstation, /options\.initialRoute==='approvals'/);
});

test('security delegates reach only the proposal queue; database and TEST Auth Admin remain authority boundaries', () => {
  const app = source('app.js');
  const sql = source('supabase/migrations/20261203000025_tec_enforcement_approvals.sql');
  const admin = source('supabase/functions/tec-enforcement-admin/index.ts');
  assert.match(app, /initialRoute: ownerAllowed \? 'security' : 'approvals'/);
  assert.match(sql, /kind='owner' OR p\.proposed_by=auth\.uid\(\)/);
  assert.match(sql, /owner_id:=public\.tec_authorized_owner\(\)/);
  assert.match(sql, /approval_snapshot IS DISTINCT FROM public\.tec_action_snapshot/);
  assert.match(admin, /TEC_ENFORCEMENT_ENVIRONMENT/);
  assert.match(admin, /auth\.admin\.signOut\(begin\.auth_user_id,'global'\)/);
  assert.match(admin, /Already-issued access tokens may remain valid until expiry/);
});

test('suspension gate covers REST/RPC, authenticated Edge functions, and realtime policies', () => {
  const sql = source('supabase/migrations/20261203000025_tec_enforcement_approvals.sql');
  assert.match(sql, /ALTER ROLE authenticator SET pgrst\.db_pre_request='public\.tec_enforcement_pre_request'/);
  assert.match(sql, /imap_realtime_can_receive_city/);
  assert.match(sql, /imap_realtime_can_receive_building/);
  for (const file of [
    'create-citizen', 'get-citizen-profile', 'get-moneytree-dashboard', 'get-moneytree-discussions',
    'get-moneytree-feed', 'get-moneytree-moderation-queue', 'lucky7-history', 'lucky7-play',
    'store-checkout-quote', 'store-checkout-status', 'web-push',
  ]) assert.match(source(`supabase/functions/${file}/index.ts`), /activeAccountError/);
});
