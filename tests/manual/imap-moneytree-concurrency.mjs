// Phase 4 independent-session race harness for a later explicitly authorized TEST run.
// This sends two separate PostgREST RPC requests; it does not use PGlite or a live DB URL.
// Required environment: IMAP_TEST_ANON_KEY, IMAP_TEST_ACCESS_TOKEN,
// IMAP_TEST_MODERATOR_TOKEN, IMAP_TEST_ACCOUNT_EMAIL.
// Refuses any account except a disposable imap-phase4-test-*@example.invalid identity.
'use strict';

import { randomUUID } from 'node:crypto';

const PROJECT_REF = 'lbudrtbplhztjsazbito';
const BASE_URL = `https://${PROJECT_REF}.supabase.co`;
const anonKey = process.env.IMAP_TEST_ANON_KEY;
const accessToken = process.env.IMAP_TEST_ACCESS_TOKEN;
const moderatorToken = process.env.IMAP_TEST_MODERATOR_TOKEN;
const expectedEmail = process.env.IMAP_TEST_ACCOUNT_EMAIL;

function requireEnv(name, value) {
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
}

async function request(path, token, body) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let value;
  try { value = text ? JSON.parse(text) : null; } catch { value = null; }
  if (!response.ok) {
    const message = value?.message || value?.error_description || `HTTP ${response.status}`;
    throw new Error(`TEST request ${path} failed: ${message}`);
  }
  return value;
}

const words = (label, nonce) =>
  `${label} ${nonce} supports accountable public institutions through transparent decisions, equal rights, responsible participation, thoughtful review, fair access, community trust, consistent standards, and open communication. Citizens should have meaningful opportunities to contribute, raise concerns, understand outcomes, and help improve shared services over time.`;

async function main() {
  requireEnv('IMAP_TEST_ANON_KEY', anonKey);
  requireEnv('IMAP_TEST_ACCESS_TOKEN', accessToken);
  requireEnv('IMAP_TEST_MODERATOR_TOKEN', moderatorToken);
  requireEnv('IMAP_TEST_ACCOUNT_EMAIL', expectedEmail);
  if (!/^imap-phase4-test-[a-z0-9-]+@example\.invalid$/i.test(expectedEmail)) {
    throw new Error('Refusing to run: use a disposable imap-phase4-test-*@example.invalid account.');
  }

  const user = await request('/auth/v1/user', accessToken);
  if (user?.email?.toLowerCase() !== expectedEmail.toLowerCase()) {
    throw new Error('Refusing to run: access token does not match IMAP_TEST_ACCOUNT_EMAIL.');
  }

  const state = await request('/rest/v1/rpc/imap_get_encounter', accessToken, {});
  const encounter = state?.open;
  if (!encounter?.id || encounter.category !== 'moneytree' || encounter.status !== 'open') {
    throw new Error('The disposable TEST account must already have an open MoneyTree encounter. No changes were made.');
  }

  const nonce = randomUUID();
  const payloads = [
    { p_encounter_id: encounter.id, p_content: words('Concurrent test response alpha', nonce), p_submission_request_id: randomUUID() },
    { p_encounter_id: encounter.id, p_content: words('Concurrent test response beta', nonce), p_submission_request_id: randomUUID() },
  ];

  // Distinct HTTP requests with the same signed-in citizen create independent server sessions.
  const results = await Promise.all(payloads.map((payload) =>
    request('/rest/v1/rpc/submit_imap_moneytree_encounter_contribution', accessToken, payload)));
  const winners = results.filter((result) => result?.result === 'resolved');
  const losers = results.filter((result) => result?.result === 'already_resolved');
  if (winners.length === 1 && winners[0]?.contribution?.id) {
    // Cleanup before evaluating all assertions, so even an unexpected loser result
    // cannot leave an approved/payable test contribution behind.
    const moderation = await request('/rest/v1/rpc/moderate_moneytree_contribution', moderatorToken, {
      p_contribution_id: winners[0].contribution.id,
      p_decision: 'rejected',
      p_reason: `Disposable Phase 4 concurrency test ${nonce}`,
    });
    const moderationRow = Array.isArray(moderation) ? moderation[0] : moderation;
    if (moderationRow?.moderation_state !== 'rejected') {
      throw new Error('Race produced one contribution, but cleanup rejection could not be confirmed. Have a TEST moderator inspect the disposable account.');
    }
  }
  if (winners.length !== 1 || losers.length !== 1 || !winners[0]?.contribution?.id) {
    throw new Error(`Unexpected race result: ${results.map((result) => result?.result || 'invalid').join(', ')}. Inspect TEST before retrying.`);
  }

  console.log('PASS: two separate TEST RPC sessions raced one open MoneyTree encounter.');
  console.log('PASS: exactly one request resolved; the other observed already_resolved.');
  console.log('PASS: the accepted test contribution was rejected for cleanup; no approval path was called.');
  console.log('NOTE: the rejected contribution remains in the disposable account history; retire/delete that dedicated TEST account using the approved TEST-only admin workflow.');
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
