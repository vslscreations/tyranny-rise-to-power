const test = require('node:test');
const assert = require('node:assert/strict');
const { createEncounterController } = require('../imap/imap-encounter.js');

const answer = (word = 'citizens') => `A fair society protects ${word} through transparent laws, equal opportunities, accountable leaders, and shared responsibilities. ${'People should participate openly and respect the rights of others. '.repeat(3)}`;

function setup({ loseFirstResponse = false, rejectValidation = false } = {}) {
  const storage = new Map();
  const calls = [];
  const timers = [];
  let sequence = 0;
  let open = {
    id: 'enc-moneytree', status: 'open', category: 'moneytree', kind: 'moneytree',
    title: 'MoneyTree question', body: 'How should a fair society be built?',
    discussion_id: 'discussion-1', choices: [{ key: 'challenge', label: 'Submit a response' }],
  };
  let last = null;
  const controller = createEncounterController({
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'imap_get_encounter') return { data: { open, last }, error: null };
      if (rejectValidation) return { data: null, error: { code: '23514', message: 'validation rejected' } };
      if (!open && last?.resolve_request_id === args.p_submission_request_id) {
        return { data: { result: 'replayed', encounter: last, state: { can_step: true } }, error: null };
      }
      const completed = {
        ...open,
        status: 'resolved',
        resolve_request_id: args.p_submission_request_id,
        choice_key: 'challenge',
        outcome: { result_text: 'Submitted and validated.', payable: false, simulated: true },
      };
      last = completed;
      open = null;
      if (loseFirstResponse) {
        loseFirstResponse = false;
        return { data: null, error: { message: 'connection lost after commit' } };
      }
      return { data: { result: 'resolved', encounter: completed, state: { can_step: true } }, error: null };
    },
    storage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    uuid: () => `request-${++sequence}`,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: () => {},
  });
  return { controller, calls, storage, timers };
}

test('MoneyTree encounter requires 25 words and submits through the atomic contribution RPC', async () => {
  const h = setup();
  await h.controller.start('citizen-a');
  assert.equal(await h.controller.submitMoneyTree('too few words'), 'invalid');
  assert.equal(h.calls.filter((call) => call.name === 'submit_imap_moneytree_encounter_contribution').length, 0);
  assert.equal(h.controller.view().phase, 'open');
  const text = answer();
  await h.controller.submitMoneyTree(text);
  const call = h.calls.find((item) => item.name === 'submit_imap_moneytree_encounter_contribution');
  assert.ok(call);
  assert.equal(call.args.p_encounter_id, 'enc-moneytree');
  assert.equal(call.args.p_content, text.trim());
  assert.equal(call.args.p_submission_request_id, 'request-1');
  assert.equal(h.calls.some((item) => item.name === 'imap_resolve_encounter'), false);
  assert.equal(h.controller.view().phase, 'outcome');
  assert.equal(h.storage.size, 0);
});

test('lost MoneyTree submission response retries the same answer and request id', async () => {
  const h = setup({ loseFirstResponse: true });
  await h.controller.start('citizen-a');
  const text = answer('neighbors');
  await h.controller.submitMoneyTree(text);
  assert.equal(h.controller.view().phase, 'error');
  const pending = JSON.parse(h.storage.get('tyranny_imap_pending_resolve:citizen-a'));
  assert.equal(pending.content, text.trim());
  assert.equal(h.timers.length, 1);
  await h.timers[0].fn();
  const submits = h.calls.filter((call) => call.name === 'submit_imap_moneytree_encounter_contribution');
  assert.equal(submits.length, 2);
  assert.deepEqual(submits[0].args, submits[1].args);
  assert.equal(h.controller.view().phase, 'outcome');
  assert.equal(h.storage.size, 0);
});

test('server automatic-validation failure leaves the MoneyTree encounter open and preserves draft', async () => {
  const h = setup({ rejectValidation: true });
  await h.controller.start('citizen-a');
  const text = answer('residents');
  await h.controller.submitMoneyTree(text);
  assert.equal(h.controller.view().phase, 'open');
  assert.equal(h.controller.view().encounter.status, 'open');
  assert.equal(h.controller.view().draft, text.trim());
  assert.equal(h.controller.view().error.kind, 'invalid');
  assert.match(h.controller.view().error.text, /two-minute contribution cooldown/i);
  assert.equal(h.storage.size, 0);
});
