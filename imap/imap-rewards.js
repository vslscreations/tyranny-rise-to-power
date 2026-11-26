/*
 * iMap Phase 5B — reward presentation helpers (browser + Node tests).
 *
 * Pure functions only: the server decides every reward. This module turns the server's
 * `outcome.reward` block (written atomically when an encounter is resolved) and the
 * `imap_get_reward_summary()` RPC result into display text. It never computes amounts.
 *
 * Integration point (pending Copilot's Phase 4 work on imap/imap-encounter.js): in
 * simulatedBlock(outcome, e), when TyrannyIMapRewards.isRealReward(outcome) is true,
 * render TyrannyIMapRewards.describeEncounterReward(outcome, e) instead of the
 * simulation text (wired by Copilot in Phase 4). Phase 5C adds charged / settled / avoided / declined states and quote text. Balance and XP refresh already arrive through live-balance.js
 * ('balance_changed' / 'xp_changed' on the private citizen-balance channel).
 *
 * Exports module.exports for Node tests, or window.TyrannyIMapRewards in the browser.
 */
(function (root) {
  'use strict';

  const TIER_LABELS = { common: 'Common', moderate: 'Moderate', high: 'High', exceptional: 'Exceptional' };

  function money(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '$0.00';
    return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function xpText(value) {
    const n = Math.max(0, Math.trunc(Number(value) || 0));
    return `+${n.toLocaleString('en-US')} XP`;
  }

  /** True only for outcomes settled by the server as real (payable) rewards. */
  function isRealReward(outcome) {
    return !!outcome && outcome.payable === true && outcome.simulated === false
      && !!outcome.reward && typeof outcome.reward === 'object';
  }

  /**
   * Display model for a resolved encounter's reward.
   * Returns { state, headline, detail } where state is one of:
   *   'paid' | 'no_reward' | 'withheld' | 'simulated' | 'none'
   */
  function describeEncounterReward(outcome, encounter) {
    if (!isRealReward(outcome)) {
      return { state: 'simulated', headline: null, detail: 'Simulated outcome. Not real money or XP.' };
    }
    const r = outcome.reward;
    if (r.status === 'paid') {
      const parts = [];
      if (Number(r.money) > 0) parts.push(money(r.money));
      if (Number(r.xp) > 0) parts.push(xpText(r.xp));
      const label = TIER_LABELS[r.tier] ? `${TIER_LABELS[r.tier]} reward` : 'Reward';
      return { state: 'paid', headline: parts.length ? `${label}: ${parts.join(' · ')}` : label,
               detail: 'Added to your account.' };
    }
    if (r.status === 'charged') {
      return { state: 'charged', headline: `Loss: ${money(r.loss)}`,
               detail: 'Deducted from your account. Your XP is unchanged.' };
    }
    if (r.status === 'settled') {
      const net = Number(r.net) || 0;
      const xpPart = Number(r.xp) > 0 ? ` · ${xpText(r.xp)}` : '';
      return { state: 'settled', headline: `Investment: staked ${money(r.stake)}, returned ${money(r.money)}`,
               detail: net === 0 ? 'You broke even.' : `Net ${net > 0 ? '+' : '−'}${money(Math.abs(net))}${xpPart}.` };
    }
    if (r.status === 'avoided') {
      return { state: 'avoided', headline: 'You got away clean',
               detail: Number(r.xp) > 0 ? `No money was lost · ${xpText(r.xp)}.` : 'No money was lost.' };
    }
    if (r.status === 'declined') {
      return { state: 'declined', headline: null, detail: 'You declined. Nothing was risked.' };
    }
    if (r.status === 'withheld') {
      const detail = r.reason === 'payouts_disabled' ? 'Rewards are paused right now.'
        : r.reason === 'rounding_unresolved' ? 'Investments are not available yet. Nothing was risked.'
        : 'This encounter has no reward.';
      return { state: 'withheld', headline: 'No reward paid', detail };
    }
    if (r.status === 'no_reward') {
      const trivia = encounter && encounter.kind === 'trivia';
      const detail = trivia && r.reason === 'incorrect' ? 'No reward and no penalty.'
        : r.reason === 'no_loss' ? 'No money was lost.'
        : r.reason === 'below_minimum' ? 'Investing needs at least $10 in your account. Nothing was risked.'
        : 'No reward.';
      return { state: 'no_reward', headline: null, detail };
    }
    return { state: 'none', headline: null, detail: 'No reward.' };
  }

  /**
   * Consent text for a financial encounter's server quote (encounter.investment, set at creation).
   * Returns null when there is no quote (simulated encounter or not a financial one).
   */
  function describeInvestmentQuote(investment) {
    if (!investment || typeof investment !== 'object') return null;
    if (!investment.eligible) {
      return { eligible: false, text: `Investing needs at least $${investment.minimum_balance || '10'} in your account. You can still decline.` };
    }
    return { eligible: true,
      text: `Stake: ${money(investment.stake)} (10% of your balance, up to $100). You will never be charged more than this.` };
  }

  /** Short line for today's iMap earnings from imap_get_reward_summary(). */
  function describeDailySummary(summary) {
    if (!summary || !summary.payouts_enabled) return null;
    const t = summary.today || {};
    const laps = Number(t.laps_paid) || 0;
    const enc = Number(t.encounters_paid) || 0;
    if (!laps && !enc) return 'No iMap rewards yet today.';
    const bits = [`${money(t.money)}`, xpText(t.xp)];
    if (Number(t.losses) > 0) bits.push(`losses ${money(t.losses)}`);
    const what = [];
    if (enc) what.push(`${enc} encounter${enc === 1 ? '' : 's'}`);
    if (laps) what.push(`${laps} lap${laps === 1 ? '' : 's'}`);
    return `Today on iMap: ${bits.join(' · ')} from ${what.join(' and ')}.`;
  }

  /** Lap reward line for a step result that completed a lap, given the latest summary. */
  function describeLapReward(step, summary) {
    if (!step || !step.lap_completed || !summary || !summary.payouts_enabled) return null;
    const lap = (summary.recent || []).find((r) => r.kind === 'lap' && Number(r.lap_number) === Number(step.lap_completed)
      && r.walk_day === step.walk_day);
    if (!lap || lap.status !== 'paid') return null;
    return `Lap ${lap.lap_number} complete: ${money(lap.money)} · ${xpText(lap.xp)}`;
  }

  /** Fetch the signed-in citizen's summary through the read-only RPC. */
  async function fetchRewardSummary(client) {
    const { data, error } = await client.rpc('imap_get_reward_summary');
    if (error) throw error;
    return data;
  }

  const api = { isRealReward, describeEncounterReward, describeInvestmentQuote, describeDailySummary, describeLapReward, fetchRewardSummary, money, xpText };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TyrannyIMapRewards = api;
})(typeof window !== 'undefined' ? window : globalThis);
