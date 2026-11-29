(function (root) {
  'use strict';

  const HEARTBEAT_MS = 45000;
  const TTL_MS = 135000;
  const MAX_MEMBERS = 1000;

  function createPresenceController(options) {
    const now = options.now || (() => Date.now());
    const setTimer = options.setTimer || ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = options.clearTimer || ((id) => clearTimeout(id));
    const members = new Map();
    const tombstones = new Map();
    const changedAt = new Map();
    let revision = 0;
    const channels = new Map();
    let active = false;
    let requested = false;
    let generation = 0;
    let userId = null;
    let sessionId = null;
    let onlineCount = null;
    let state = 'idle';
    let heartbeatTimer = null;
    let expiryTimer = null;
    let snapshotTimer = null;
    let statsChannel = null;
    let visibilityHandler = null;
    let onlineHandler = null;
    let sectors = [];

    function view() {
      return { state, onlineCount, members: [...members.values()].map((x) => ({ ...x })) };
    }
    function emit() { try { options.onChange?.(view()); } catch (error) { console.error('[iMap presence] render failed', error); } }
    function call(name, args) {
      return options.client.rpc(name, args).then((result) => {
        if (result?.error) throw result.error;
        return result?.data;
      });
    }
    function removeChannel(channel) {
      if (!channel) return;
      try {
        const result = options.client.removeChannel ? options.client.removeChannel(channel) : channel.unsubscribe();
        Promise.resolve(result).catch(() => {});
      } catch { /* an expired channel must not block session cleanup */ }
    }
    function clearChannels() {
      if (statsChannel) removeChannel(statsChannel);
      statsChannel = null;
      for (const channel of channels.values()) removeChannel(channel);
      channels.clear();
    }
    function applySnapshot(snapshot, expectedGeneration, baseline = revision) {
      if (!active || expectedGeneration !== generation || !snapshot) return;
      onlineCount = Number.isFinite(Number(snapshot.online_count)) ? Number(snapshot.online_count) : onlineCount;
      const received = new Set();
      for (const item of snapshot.members || []) {
        if (!sectors.includes(Number(item.sector))) continue;
        received.add(item.presence_id);
        if (Number(item.version) <= (tombstones.get(item.presence_id)?.version || 0)) continue;
        const old = members.get(item.presence_id);
        if (!old || Number(item.version) >= old.version) members.set(item.presence_id, normalize(item));
      }
      for (const [id, member] of members) if (sectors.includes(member.sector) && !received.has(id) && (changedAt.get(id) || 0) <= baseline) members.delete(id);
      trimMembers();
      scheduleExpiry();
      emit();
    }
    function normalize(item) {
      return {
        presence_id: String(item.presence_id),
        square: Number(item.square),
        sector: Number(item.sector),
        version: Number(item.version),
        last_seen_at: item.last_seen_at || new Date(now()).toISOString(),
      };
    }
    function trimMembers() {
      while (members.size > MAX_MEMBERS) members.delete(members.keys().next().value);
      for (const id of changedAt.keys()) if (!members.has(id) && !tombstones.has(id)) changedAt.delete(id);
    }
    function scheduleExpiry() {
      clearTimer(expiryTimer);
      expiryTimer = null;
      if (!active || !members.size) return;
      let next = Infinity;
      for (const [id, member] of members) {
        const lastSeen = Date.parse(member.last_seen_at);
        const expiresAt = (Number.isFinite(lastSeen) ? lastSeen : now()) + TTL_MS;
        if (expiresAt <= now()) members.delete(id);
        else next = Math.min(next, expiresAt);
      }
      if (Number.isFinite(next)) expiryTimer = setTimer(() => {
        for (const [id, member] of members) {
          if (Date.parse(member.last_seen_at) + TTL_MS <= now()) members.delete(id);
        }
        trimMembers(); emit();
        scheduleExpiry();
      }, Math.max(0, next - now()));
    }
    function receiveBatch(message, expectedGeneration, sector) {
      if (!active || expectedGeneration !== generation) return;
      const payload = message?.payload || message;
      if (Number(payload?.sector) !== sector) return;
      for (const item of payload.items || []) {
        const id = String(item.presence_id || '');
        if (!id) continue;
        const old = members.get(id);
        const version = Number(item.version) || 0;
        if ((old && version < old.version) || version <= (tombstones.get(id)?.version || 0)) continue;
        changedAt.set(id, ++revision);
        if (item.kind === 'leave') { members.delete(id); tombstones.set(id, { version, time: now() }); }
        else if (item.kind === 'upsert' && Number(item.square) >= 1 && Number(item.square) <= 40) {
          members.set(id, normalize({ ...item, sector }));
        }
      }
      for (const [id, value] of tombstones) if (now() - value.time > TTL_MS * 2) { tombstones.delete(id); changedAt.delete(id); }
      while (tombstones.size > MAX_MEMBERS * 2) { const id = tombstones.keys().next().value; tombstones.delete(id); changedAt.delete(id); }
      trimMembers();
      scheduleExpiry();
      emit();
    }
    function scheduleSnapshot() {
      clearTimer(snapshotTimer);
      const expectedGeneration = generation;
      snapshotTimer = setTimer(async () => {
        snapshotTimer = null;
        if (!active || expectedGeneration !== generation || !sectors.length) return;
        const baseline = revision;
        try { applySnapshot(await call('imap_presence_snapshot', { p_sectors: sectors }), expectedGeneration, baseline); }
        catch (error) { if (expectedGeneration === generation) { state = 'stale'; emit(); } }
      }, 0);
    }
    function subscribeStats(expectedGeneration) {
      const channel = options.client.channel('imap-city:stats', { config: { private: true } });
      statsChannel = channel;
      channel.on('broadcast', { event: 'presence_count' }, (message) => {
        if (!active || expectedGeneration !== generation) return;
        const payload = message?.payload || message;
        const count = Number(payload?.online_count);
        if (Number.isFinite(count)) { onlineCount = count; emit(); }
      });
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED' && active && expectedGeneration === generation) scheduleSnapshot();
      });
    }
    function subscribeSector(sector, expectedGeneration) {
      const channel = options.client.channel(`imap-city:${sector}`, { config: { private: true } });
      channels.set(sector, channel);
      channel.on('broadcast', { event: 'presence_batch' }, (message) => receiveBatch(message, expectedGeneration, sector));
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED' && active && expectedGeneration === generation) scheduleSnapshot();
      });
    }
    function setVisibleSectors(value) {
      const next = [...new Set((value || []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 7))].sort((a, b) => a - b);
      if (next.length === sectors.length && next.every((n, i) => n === sectors[i])) return;
      sectors = next;
      if (!active) return;
      const expectedGeneration = generation;
      for (const [sector, channel] of channels) {
        if (!next.includes(sector)) { channels.delete(sector); removeChannel(channel); }
      }
      for (const sector of next) if (!channels.has(sector)) subscribeSector(sector, expectedGeneration);
      for (const [id, member] of members) if (!next.includes(member.sector)) members.delete(id);
      scheduleSnapshot();
      emit();
    }
    function scheduleHeartbeat(expectedGeneration) {
      clearTimer(heartbeatTimer);
      heartbeatTimer = setTimer(async () => {
        heartbeatTimer = null;
        if (!active || expectedGeneration !== generation || !sessionId) return;
        try {
          const result = await call('imap_presence_heartbeat', { p_session_id: sessionId });
          if (!active || expectedGeneration !== generation) return;
          if (!result?.ok && result?.expired) { await openSession(); return; }
          if (Number.isFinite(Number(result?.online_count))) onlineCount = Number(result.online_count);
          state = 'live';
          emit();
        } catch { if (expectedGeneration === generation) { state = 'stale'; emit(); } }
        finally { if (active && expectedGeneration === generation) scheduleHeartbeat(expectedGeneration); }
      }, HEARTBEAT_MS);
    }
    async function openSession() {
      if (!requested || options.document?.hidden || !userId || !options.client) return;
      clearChannels();
      clearTimer(heartbeatTimer);
      clearTimer(expiryTimer);
      active = false;
      const expectedGeneration = ++generation;
      state = 'joining';
      emit();
      try {
        const joined = await call('imap_presence_join');
        if (!requested || expectedGeneration !== generation || options.document?.hidden) {
          if (joined?.session_id) void call('imap_presence_leave', { p_session_id: joined.session_id }).catch(() => {});
          return;
        }
        sessionId = joined.session_id;
        onlineCount = Number(joined.online_count);
        active = true;
        state = 'live';
        subscribeStats(expectedGeneration);
        for (const sector of sectors) subscribeSector(sector, expectedGeneration);
        scheduleHeartbeat(expectedGeneration);
        emit();
      } catch {
        active = false;
        state = 'unavailable';
        emit();
      }
    }
    async function closeSession() {
      active = false;
      generation++;
      clearTimer(heartbeatTimer); clearTimer(expiryTimer); clearTimer(snapshotTimer);
      heartbeatTimer = expiryTimer = snapshotTimer = null;
      clearChannels();
      members.clear(); tombstones.clear(); changedAt.clear(); revision = 0;
      const oldSession = sessionId;
      sessionId = null;
      onlineCount = null;
      state = requested ? 'hidden' : 'idle';
      emit();
      if (oldSession) { try { await call('imap_presence_leave', { p_session_id: oldSession }); } catch { /* server expiry is the fallback */ } }
    }
    function onVisibilityChange() {
      if (!requested) return;
      if (options.document?.hidden) void closeSession();
      else void openSession();
    }
    function onOnline() { if (requested && !options.document?.hidden) void openSession(); }
    async function start(id) {
      if (!id || !options.client) return;
      if (requested && userId === id && active) return;
      if (requested) await closeSession();
      requested = true;
      userId = id;
      visibilityHandler = onVisibilityChange;
      onlineHandler = onOnline;
      options.document?.addEventListener('visibilitychange', visibilityHandler);
      options.window?.addEventListener('online', onlineHandler);
      if (options.getVisibleSectors) setVisibleSectors(options.getVisibleSectors());
      if (options.document?.hidden) { state = 'hidden'; emit(); return; }
      await openSession();
    }
    function stop() {
      requested = false;
      options.document?.removeEventListener('visibilitychange', visibilityHandler);
      options.window?.removeEventListener('online', onlineHandler);
      visibilityHandler = onlineHandler = null;
      void closeSession();
      userId = null;
    }
    function enterBuilding(buildingKey) {
      if (!active || !sessionId) return Promise.reject(new Error('Presence session is not active.'));
      return call('imap_enter_building', { p_session_id: sessionId, p_building_key: buildingKey });
    }
    function leaveBuilding() {
      if (!active || !sessionId) return Promise.resolve({ ok: false });
      return call('imap_leave_building', { p_session_id: sessionId });
    }
    async function peopleList(after = null, limit = 50) {
      const result = await call('imap_people_list', { p_after: after, p_limit: limit });
      return result || { items: [], next_cursor: null };
    }

    return { start, stop, setVisibleSectors, enterBuilding, leaveBuilding, peopleList, view, constants: { heartbeatMs: HEARTBEAT_MS, ttlMs: TTL_MS } };
  }

  const exported = { createPresenceController, HEARTBEAT_MS, TTL_MS, MAX_MEMBERS };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  else root.TyrannyIMapPresence = exported;
})(typeof window !== 'undefined' ? window : globalThis);