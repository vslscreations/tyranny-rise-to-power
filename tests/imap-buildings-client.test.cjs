const test = require('node:test');
const assert = require('node:assert/strict');
const { createBuildingController } = require('../imap/imap-buildings.js');

function harness() {
  const calls = [];
  const channels = [];
  const presence = {
    async enterBuilding(key) { calls.push({ name: 'enterBuilding', key }); return { chat_enabled: true }; },
    async leaveBuilding() { calls.push({ name: 'leaveBuilding' }); },
  };
  const client = {
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'imap_building_occupants') return { data: { items: [{ citizen_id: 'c1', public_name: 'Walker A' }], next_cursor: null } };
      if (name === 'imap_building_chat_history') return { data: { items: [{ id: 1, body: 'Welcome.', public_name: 'Walker B' }], next_cursor: 1 } };
      if (name === 'imap_building_chat_send') return { data: { id: 2, body: args.p_body, public_name: 'Walker A' } };
      if (name === 'imap_building_chat_report') return { data: { report_id: 8, status: 'pending' } };
      return { data: { ok: true } };
    },
    channel(topic, config) {
      const entry = { topic, config, handlers: {}, removed: false,
        on(_kind, filter, fn) { this.handlers[filter.event] = fn; return this; },
        subscribe() { return this; } };
      channels.push(entry);
      return entry;
    },
    removeChannel(channel) { channel.removed = true; },
  };
  const views = [];
  const controller = createBuildingController({ client, presence, onChange: (view) => views.push(view) });
  return { calls, channels, controller, views, client, presence };
}

test('building entry loads occupants and chat, handles live events, and reports through RPCs', async () => {
  const h = harness();
  await h.controller.enter('townhall');
  assert.equal(h.controller.view().buildingKey, 'townhall');
  assert.equal(h.controller.view().chatEnabled, true);
  assert.deepEqual(h.controller.view().occupants.map((x) => x.public_name), ['Walker A']);
  assert.deepEqual(h.controller.view().messages.map((x) => x.body), ['Welcome.']);
  assert.equal(h.channels[0].topic, 'imap-building:townhall');
  assert.equal(h.channels[0].config.config.private, true);
  h.channels[0].handlers.message({ payload: { id: 3, body: 'Hello.', public_name: 'Walker C' } });
  h.channels[0].handlers.removed({ payload: { id: 1 } });
  assert.deepEqual(h.controller.view().messages.map((x) => x.id), [3]);
  await h.controller.send('Hello back.', 'client-message-id');
  assert.deepEqual(h.controller.view().messages.map((x) => x.id), [2, 3]);
  const report = await h.controller.report(3, 'Unwanted personal attack');
  assert.equal(report.status, 'pending');
  await h.controller.leave();
  assert.equal(h.channels[0].removed, true);
  assert.equal(h.controller.view().buildingKey, null);
  assert.ok(h.calls.some((x) => x.name === 'imap_building_chat_send'));
  assert.ok(h.calls.some((x) => x.name === 'imap_building_chat_report'));
  assert.ok(h.calls.some((x) => x.name === 'leaveBuilding'));
});

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
test('stopping during entry cannot restore occupants, messages, or a subscription', async () => {
  const h = harness(), entry = deferred(), started = deferred(); h.presence.enterBuilding = () => { started.resolve(); return entry.promise; };
  const pending = h.controller.enter('townhall'); await started.promise;
  h.controller.stop(); entry.resolve({ chat_enabled: true }); await pending;
  assert.equal(h.controller.view().buildingKey, null); assert.equal(h.channels.length, 0);
  assert.equal(h.calls.some(c => c.name === 'imap_building_chat_history'), false);
});
test('leaving during entry orders the server leave after the entry finishes', async () => {
  const h = harness(), entry = deferred(), started = deferred(); const order = [];
  h.presence.enterBuilding = async () => { order.push('enter'); started.resolve(); return entry.promise; };
  h.presence.leaveBuilding = async () => { order.push('leave'); };
  const pending = h.controller.enter('townhall'); await started.promise;
  const leave = h.controller.leave(); entry.resolve({ chat_enabled: true }); await pending; await leave;
  assert.deepEqual(order, ['enter', 'leave']); assert.equal(h.controller.view().buildingKey, null);
});
test('history arriving after broadcasts preserves new messages and removals', async () => {
  const h = harness(), history = deferred(), original = h.client.rpc;
  h.client.rpc = async (name, args) => name === 'imap_building_chat_history' ? history.promise : original(name, args);
  const entry = h.controller.enter('townhall');
  for (let i=0;i<10;i++) await Promise.resolve();
  h.channels[0].handlers.message({ payload: { id: 3, body: 'A live message' } });
  h.channels[0].handlers.removed({ payload: { id: 1 } });
  history.resolve({ data: { items: [{ id: 1, body: 'Removed before history returned' }, { id: 2, body: 'History' }], next_cursor: null } });
  await entry; assert.deepEqual(h.controller.view().messages.map(m=>m.id), [2,3]);
});

test('report review is lazy, permission-gated and removes every report for a removed message', async () => {
  const h = harness();
  await h.controller.enter('townhall');
  await assert.rejects(h.controller.loadReports(), /moderator access/);
  assert.equal(h.calls.some(c => c.name === 'imap_building_chat_reports'), false);
  h.presence.enterBuilding = async () => ({ chat_enabled: true, can_moderate: true });
  const original = h.client.rpc;
  h.client.rpc = async (name, args) => {
    if (name === 'imap_building_chat_reports') return { data: { items: [{ id: 8, message_id: 1 }, { id: 9, message_id: 1 }, { id: 10, message_id: 2 }], next_cursor: 10 } };
    if (name === 'imap_building_chat_report_resolve') { h.calls.push({ name, args }); return { data: { status: 'removed' } }; }
    return original(name, args);
  };
  await h.controller.enter('townhall');
  assert.equal(h.controller.view().reports, null);
  await h.controller.loadReports();
  assert.equal(h.controller.view().reportCursor, 10);
  await h.controller.resolveReport(8, 'remove', 'Personal attack', 'request-1');
  assert.deepEqual(h.controller.view().reports.map(r => r.id), [10]);
  assert.deepEqual(h.controller.view().messages, []);
  h.channels.at(-1).handlers.message({ payload: { id: 1, body: 'Late removed message' } });
  assert.deepEqual(h.controller.view().messages, []);
  assert.equal(h.calls.at(-1).args.p_reason, 'Personal attack');
});

test('a pending moderator queue cannot appear in another room', async () => {
  const h = harness(), pending = deferred();
  h.presence.enterBuilding = async () => ({ chat_enabled: true, can_moderate: true });
  const original = h.client.rpc;
  h.client.rpc = async (name, args) => name === 'imap_building_chat_reports' ? pending.promise : original(name, args);
  await h.controller.enter('townhall');
  const load = h.controller.loadReports();
  await h.controller.enter('nightclub');
  pending.resolve({ data: { items: [{ id: 8, message_id: 1 }] } });
  await load;
  assert.equal(h.controller.view().buildingKey, 'nightclub');
  assert.equal(h.controller.view().reports, null);
});
