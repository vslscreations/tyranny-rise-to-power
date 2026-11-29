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
  return { calls, channels, controller, views };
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
