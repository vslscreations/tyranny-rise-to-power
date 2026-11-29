// iMap Phase 5B — reward presentation helpers (imap/imap-rewards.js). Pure functions; no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../imap/imap-rewards.js');
const { IMAP_SCRIPTS } = require('../imap/imap-loader.js');

const paid = (tier, money, xp) => ({ simulated: false, payable: true, reward: { status: 'paid', reason: null, tier, money, xp } });

test('only server-settled payable outcomes count as real rewards', () => {
  assert.equal(R.isRealReward(paid('high', '15.00', 3)), true);
  assert.equal(R.isRealReward({ simulated: true, payable: false, simulated_money: 500, simulated_xp: 50 }), false);
  assert.equal(R.isRealReward({ simulated: false, payable: true }), false, 'no reward block');
  assert.equal(R.isRealReward({ simulated: true, payable: true, reward: {} }), false, 'contradictory flags');
  assert.equal(R.isRealReward(null), false);
  // A browser-forged amount without the server flags is ignored.
  assert.equal(R.describeEncounterReward({ reward: { status: 'paid', money: '9999.00', xp: 999 } }, { kind: 'choice' }).state, 'simulated');
});

test('paid rewards show the server amounts verbatim', () => {
  for (const [tier, money, xp, line] of [
    ['common', '3.00', 1, 'Common reward: $3.00 · +1 XP'], ['moderate', '6.00', 2, 'Moderate reward: $6.00 · +2 XP'],
    ['high', '15.00', 3, 'High reward: $15.00 · +3 XP'], ['exceptional', '50.00', 5, 'Exceptional reward: $50.00 · +5 XP']]) {
    const d = R.describeEncounterReward(paid(tier, money, xp), { kind: 'choice' });
    assert.equal(d.state, 'paid');
    assert.equal(d.headline, line);
  }
  assert.equal(R.describeEncounterReward(paid('common', '3.00', 0), {}).headline, 'Common reward: $3.00', 'XP paused');
});

test('no-reward, incorrect trivia and withheld outcomes', () => {
  const nr = (reason) => ({ simulated: false, payable: true, reward: { status: 'no_reward', reason, tier: 'none', money: '0.00', xp: 0 } });
  assert.equal(R.describeEncounterReward(nr('incorrect'), { kind: 'trivia' }).detail, 'No reward and no penalty.');
  assert.equal(R.describeEncounterReward(nr('no_reward_tier'), { kind: 'choice' }).detail, 'No reward.');
  const w = { simulated: false, payable: true, reward: { status: 'withheld', reason: 'payouts_disabled', tier: 'high', money: '0.00', xp: 0 } };
  assert.deepEqual(R.describeEncounterReward(w, {}), { state: 'withheld', headline: 'No reward paid', detail: 'Rewards are paused right now.' });
});

test('daily summary and lap lines', () => {
  assert.equal(R.describeDailySummary({ payouts_enabled: false, today: { money: '40.00' } }), null);
  assert.equal(R.describeDailySummary({ payouts_enabled: true, today: { money: '0.00', xp: 0, encounters_paid: 0, laps_paid: 0 } }), 'No iMap rewards yet today.');
  assert.equal(R.describeDailySummary({ payouts_enabled: true, today: { money: '58.00', xp: 13, encounters_paid: 3, laps_paid: 1 } }),
    'Today on iMap: $58.00 · +13 XP from 3 encounters and 1 lap.');
  const summary = { payouts_enabled: true, recent: [{ kind: 'lap', lap_number: 2, walk_day: '2026-12-01', status: 'paid', money: '20.00', xp: 5 }] };
  assert.equal(R.describeLapReward({ lap_completed: 2, walk_day: '2026-12-01' }, summary), 'Lap 2 complete: $20.00 · +5 XP');
  assert.equal(R.describeLapReward({ lap_completed: 1, walk_day: '2026-12-01' }, summary), null);
  assert.equal(R.describeLapReward({ lap_completed: null }, summary), null);
});

test('summary fetch uses only the read-only RPC and surfaces errors', async () => {
  const calls = [];
  const client = { rpc: async (name, args) => { calls.push([name, args]); return { data: { payouts_enabled: false }, error: null }; } };
  assert.deepEqual(await R.fetchRewardSummary(client), { payouts_enabled: false });
  assert.deepEqual(calls, [['imap_get_reward_summary', undefined]]);
  const bad = { rpc: async () => ({ data: null, error: new Error('nope') }) };
  await assert.rejects(R.fetchRewardSummary(bad), /nope/);
});

test('formatting is defensive', () => {
  assert.equal(R.money('1234.5'), '$1,234.50');
  assert.equal(R.money('abc'), '$0.00');
  assert.equal(R.xpText(-4), '+0 XP');
});

test('encounter UI loads the reward helper before use and renders only server-settled rewards', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const view = fs.readFileSync(path.join(__dirname, '..', 'imap', 'imap-encounter.js'), 'utf8');
  assert.match(html, /<script defer src="\.\/imap\/imap-loader\.js"><\/script>/);
  const rewardsIndex = IMAP_SCRIPTS.indexOf('imap/imap-rewards.js');
  const encounterIndex = IMAP_SCRIPTS.indexOf('imap/imap-encounter.js');
  assert.ok(rewardsIndex >= 0 && encounterIndex >= 0 && rewardsIndex < encounterIndex);
  assert.match(view, /rewards\?\.isRealReward\?\.\(outcome\)/);
  assert.match(view, /describeEncounterReward\(outcome, e\)/);
  assert.match(view, /Pending moderator review/);
  assert.match(view, /No iMap bonus is added/);
});

test('Phase 5C: losses, investments, declines and their reasons', () => {
  const base = { simulated: false, payable: true };
  const d = (reward, e = { kind: 'choice' }) => R.describeEncounterReward({ ...base, reward }, e);
  assert.deepEqual(d({ status: 'charged', reason: null, tier: 'high', money: '0.00', loss: '15.00', net: '-15.00', xp: 0 }),
    { state: 'charged', headline: 'Loss: $15.00', detail: 'Deducted from your account. Your XP is unchanged.' });
  assert.deepEqual(d({ status: 'settled', reason: null, money: '150.00', loss: '100.00', net: '50.00', stake: '100.00', xp: 0 }),
    { state: 'settled', headline: 'Investment: staked $100.00, returned $150.00', detail: 'Net +$50.00.' });
  assert.equal(d({ status: 'settled', money: '150.00', loss: '100.00', net: '50.00', stake: '100.00', xp: 5 }).detail, 'Net +$50.00 · +5 XP.');
  assert.equal(d({ status: 'settled', money: '0.00', loss: '3.00', net: '-3.00', stake: '3.00' }).detail, 'Net −$3.00.');
  assert.equal(d({ status: 'settled', money: '4.50', loss: '4.50', net: '0.00', stake: '4.50' }).detail, 'You broke even.');
  assert.equal(d({ status: 'declined', reason: 'declined' }).detail, 'You declined. Nothing was risked.');
  assert.equal(d({ status: 'no_reward', reason: 'no_loss' }).detail, 'No money was lost.');
  assert.equal(d({ status: 'no_reward', reason: 'below_minimum' }).detail, 'Investing needs at least $10 in your account. Nothing was risked.');
  assert.deepEqual(d({ status: 'avoided', reason: null, money: '0.00', loss: '0.00', xp: 1 }), { state: 'avoided', headline: 'You got away clean', detail: 'No money was lost · +1 XP.' });
  assert.equal(R.describeInvestmentQuote({ eligible: true, stake: '73', minimum_balance: '10' }).text, 'Stake: $73.00 (10% of your balance, up to $100). You will never be charged more than this.');
  assert.deepEqual(R.describeInvestmentQuote({ eligible: false, stake: null, minimum_balance: '10' }), { eligible: false, text: 'Investing needs at least $10 in your account. You can still decline.' });
  assert.equal(R.describeInvestmentQuote(undefined), null);
  assert.equal(d({ status: 'withheld', reason: 'rounding_unresolved' }).detail, 'Investments are not available yet. Nothing was risked.');
  assert.equal(R.describeDailySummary({ payouts_enabled: true, today: { money: '20.00', losses: '13.00', xp: 5, encounters_paid: 0, laps_paid: 1 } }),
    'Today on iMap: $20.00 · +5 XP · losses $13.00 from 1 lap.');
});
