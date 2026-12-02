const test = require('node:test');
const assert = require('node:assert/strict');
const { createPresenceController, HEARTBEAT_MS, TTL_MS } = require('../imap/imap-presence.js');

function harness({ hidden = false, snapshot = { online_count: 2, members: [] } } = {}) {
  let time = 0, timerId = 0;
  const timers = new Map();
  const calls = [];
  const channels = [];
  const listeners = new Map();
  const document = {
    hidden,
    addEventListener: (type, fn) => listeners.set(`doc:${type}`, fn),
    removeEventListener: (type) => listeners.delete(`doc:${type}`),
  };
  const window = {
    addEventListener: (type, fn) => listeners.set(`win:${type}`, fn),
    removeEventListener: (type) => listeners.delete(`win:${type}`),
  };
  const client = {
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'imap_presence_join') return { data: { session_id: `s${calls.filter((x) => x.name === name).length}`, online_count: 2 } };
      if (name === 'imap_presence_snapshot') return { data: snapshot };
      if (name === 'imap_presence_heartbeat') return { data: { ok: true, online_count: 2 } };
      if (name === 'imap_people_list') return { data: { items: [], next_cursor: null } };
      return { data: { ok: true } };
    },
    channel(topic, config) {
      const channel = {
        topic, config, handlers: {}, removed: false,
        on(_kind, filter, fn) { this.handlers[filter.event] = fn; return this; },
        subscribe(fn) { this.onStatus = fn; queueMicrotask(() => fn('SUBSCRIBED')); return this; },
      };
      channels.push(channel);
      return channel;
    },
    removeChannel(channel) { channel.removed = true; },
  };
  const setTimer = (fn, delay) => { const id = ++timerId; timers.set(id, { fn, at: time + delay }); return id; };
  const clearTimer = (id) => timers.delete(id);
  const advance = async (ms) => {
    const target = time + ms;
    while (true) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      time = next[1].at;
      timers.delete(next[0]);
      next[1].fn();
      await Promise.resolve(); await Promise.resolve();
    }
    time = target;
    await Promise.resolve(); await Promise.resolve();
  };
  const views = [];
  const controller = createPresenceController({ client, document, window, now: () => time, setTimer, clearTimer,
    getVisibleSectors: () => [0], onChange: (view) => views.push(view) });
  return { controller, calls, channels, listeners, views, advance, document, client, time: () => time };
}

test('joins only while visible, receives a viewport-filtered snapshot, and heartbeats every 45 seconds', async () => {
  const h = harness();
  await h.controller.start('auth-user');
  await h.advance(0);
  assert.equal(h.calls[0].name, 'imap_presence_join');
  assert.deepEqual(h.calls.find((x) => x.name === 'imap_presence_snapshot').args, { p_sectors: [0] });
  assert.deepEqual(h.channels.map((c) => c.topic).sort(), ['imap-city:0', 'imap-city:stats']);
  assert.ok(h.channels.every((c) => c.config.config.private));
  await h.advance(HEARTBEAT_MS);
  assert.equal(h.calls.filter((x) => x.name === 'imap_presence_heartbeat').length, 1);
  assert.equal(HEARTBEAT_MS, 45000);
  assert.equal(TTL_MS, 135000);
  h.controller.stop();
});

test('visibility loss leaves and releases subscriptions; returning visibly joins a fresh session', async () => {
  const h = harness();
  await h.controller.start('auth-user');
  h.document.hidden = true;
  h.listeners.get('doc:visibilitychange')();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(h.calls.filter((x) => x.name === 'imap_presence_leave').length, 1);
  assert.ok(h.channels.every((c) => c.removed));
  assert.equal(h.controller.view().state, 'hidden');
  h.document.hidden = false;
  h.listeners.get('doc:visibilitychange')();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(h.calls.filter((x) => x.name === 'imap_presence_join').length, 2);
  h.controller.stop();
});

test('viewport changes unsubscribe old sectors and subscribe only new ones', async () => {
  const h = harness();
  await h.controller.start('auth-user');
  await h.advance(0);
  h.controller.setVisibleSectors([1, 2]);
  await h.advance(0);
  assert.ok(h.channels.find((c) => c.topic === 'imap-city:0').removed);
  assert.deepEqual([...h.controller.view().members], []);
  assert.ok(h.channels.some((c) => c.topic === 'imap-city:1'));
  assert.ok(h.channels.some((c) => c.topic === 'imap-city:2'));
  const snapshot = h.calls.filter((x) => x.name === 'imap_presence_snapshot').at(-1);
  assert.deepEqual(snapshot.args, { p_sectors: [1, 2] });
  h.controller.stop();
});

test('sector batches apply only newer versions and leave events remove departed citizens', async () => {
  const snapshot = { online_count: 2, members: [{ presence_id: 'p1', square: 1, sector: 0, version: 3, last_seen_at: new Date(0).toISOString() }] };
  const h = harness({ snapshot });
  await h.controller.start('auth-user');
  await h.advance(0);
  assert.equal(h.controller.view().members[0].presence_id, 'p1');
  const city = h.channels.find((c) => c.topic === 'imap-city:0');
  city.handlers.presence_batch({ payload: { sector: 0, items: [{ kind: 'upsert', presence_id: 'p1', square: 2, version: 2 }] } });
  assert.equal(h.controller.view().members[0].square, 1);
  city.handlers.presence_batch({ payload: { sector: 0, items: [{ kind: 'leave', presence_id: 'p1', version: 4 }] } });
  assert.deepEqual(h.controller.view().members, []);
  h.controller.stop();
});

test('expired roster entries disappear at the approved 135-second limit', async () => {
  const snapshot = { online_count: 2, members: [{ presence_id: 'p1', square: 1, sector: 0, version: 1, last_seen_at: new Date(0).toISOString() }] };
  const h = harness({ snapshot });
  await h.controller.start('auth-user');
  await h.advance(0);
  await h.advance(TTL_MS);
  assert.deepEqual(h.controller.view().members, []);
  h.controller.stop();
});

test('building entry and exit use the active server presence session', async () => {
  const h = harness();
  await h.controller.start('auth-user');
  await h.controller.enterBuilding('townhall');
  await h.controller.leaveBuilding();
  assert.deepEqual(h.calls.filter((x) => x.name.startsWith('imap_') && x.name.includes('building')), [
    { name: 'imap_enter_building', args: { p_session_id: 's1', p_building_key: 'townhall' } },
    { name: 'imap_leave_building', args: { p_session_id: 's1' } },
  ]);
  h.controller.stop();
});
test('leave tombstones reject stale upserts and batches inherit their subscribed sector', async () => {
  const h = harness(); await h.controller.start('auth-user'); await h.advance(0);
  const sector = h.channels.find(c=>c.topic==='imap-city:0');
  const send = item => sector.handlers.presence_batch({ payload: { sector:0, items:[item] } });
  send({ kind:'upsert', presence_id:'p1', square:3, version:2, last_seen_at:new Date(h.time()).toISOString() });
  assert.equal(h.controller.view().members[0].sector,0);
  send({ kind:'leave', presence_id:'p1', version:3 });
  send({ kind:'upsert', presence_id:'p1', square:3, version:2 });
  assert.equal(h.controller.view().members.length,0); h.controller.stop();
});
test('an older snapshot cannot erase a new broadcast or resurrect a departed citizen', async () => {
  const h = harness(); let resolve;
  h.client.rpc = async (name,args) => {
    if(name==='imap_presence_join')return {data:{session_id:'s1',online_count:2}};
    if(name==='imap_presence_snapshot')return {data:await new Promise(r=>{resolve=r})};
    return {data:{ok:true}};
  };
  await h.controller.start('auth-user'); await h.advance(0);
  const sector=h.channels.find(c=>c.topic==='imap-city:0');const send=items=>sector.handlers.presence_batch({payload:{sector:0,items}});
  send([{kind:'upsert',presence_id:'fresh',square:4,version:2},{kind:'leave',presence_id:'gone',version:3}]);
  resolve({online_count:2,members:[{presence_id:'gone',sector:0,square:1,version:2}]});
  for(let i=0;i<8;i++)await Promise.resolve();
  assert.deepEqual(h.controller.view().members.map(m=>m.presence_id),['fresh']);h.controller.stop();
});
