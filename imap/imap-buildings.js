(function (root) {
  'use strict';

  function createBuildingController(options) {
    const client = options.client;
    const presence = options.presence;
    const onChange = options.onChange || (() => {});
    let buildingKey = null;
    let chatEnabled = false;
    let occupants = [];
    let occupantCount = null;
    let messages = [];
    let nextCursor = null;
    let channel = null;
    let canModerate = false, reports = null, reportCursor = null;
    let generation = 0;
    let transition = Promise.resolve();
    const removedMessages = new Set();
    const serial = (fn) => { const result = transition.catch(() => {}).then(fn); transition = result.catch(() => {}); return result; };

    function view() {
      return { buildingKey, chatEnabled, canModerate, reports: reports?.map(r => ({ ...r })) || null, reportCursor, occupants: occupants.map((x) => ({ ...x })), occupantCount,
        messages: messages.map((x) => ({ ...x })), nextCursor };
    }
    function emit() { onChange(view()); }
    async function rpc(name, args) {
      const result = await client.rpc(name, args);
      if (result?.error) throw result.error;
      return result?.data;
    }
    function removeChannel() {
      if (!channel) return;
      const old = channel;
      channel = null;
      try { Promise.resolve(client.removeChannel ? client.removeChannel(old) : old.unsubscribe()).catch(() => {}); }
      catch { /* a room channel can expire independently of the session */ }
    }
    function addMessage(item, notify = true) {
      if (!item || item.id == null || removedMessages.has(String(item.id)) || messages.some((message) => String(message.id) === String(item.id))) return;
      messages.push({ ...item });
      messages.sort((a, b) => Number(a.id) - Number(b.id));
      if (messages.length > 200) messages.splice(0, messages.length - 200);
      if (notify) emit();
    }
    function subscribe(key) {
      const subscribedKey = key;
      const subscribedGeneration = generation;
      const next = client.channel(`imap-building:${key}`, { config: { private: true } });
      channel = next;
      next.on('broadcast', { event: 'message' }, (message) => {
        if (buildingKey !== subscribedKey || generation !== subscribedGeneration) return;
        addMessage(message?.payload || message);
      });
      next.on('broadcast', { event: 'removed' }, (message) => {
        if (buildingKey !== subscribedKey || generation !== subscribedGeneration) return;
        const payload = message?.payload || message;
        removedMessages.add(String(payload?.id));
        if (removedMessages.size > 1000) removedMessages.delete(removedMessages.values().next().value);
        messages = messages.filter((item) => String(item.id) !== String(payload?.id));
        emit();
      });
      next.subscribe();
    }
    async function loadOccupants(after = null, limit = 50) {
      if (!buildingKey) return { items: [], next_cursor: null };
      const key = buildingKey;
      const token = generation;
      const result = await rpc('imap_building_occupants', {
        p_building_key: key, p_after: after, p_limit: limit,
      });
      if (buildingKey !== key || generation !== token) return result;
      const page = result || { items: [], next_cursor: null };
      occupants = after ? [...occupants, ...(page.items || [])] : (page.items || []);
      emit();
      return page;
    }
    async function enter(key) {
      const token = ++generation;
      removedMessages.clear(); canModerate = false; reports = null; reportCursor = null;
      removeChannel();
      buildingKey = null;
      occupants = [];
      occupantCount = null;
      messages = [];
      nextCursor = null;
      chatEnabled = false;
      emit();
      return serial(async () => {
        if (token !== generation) return { stale: true };
        const result = await presence.enterBuilding(key);
        if (token !== generation) return { stale: true };
        buildingKey = key;
        chatEnabled = result?.chat_enabled === true;
        canModerate = result?.can_moderate === true;
        occupantCount = Number.isFinite(Number(result?.occupants)) ? Number(result.occupants) : null;
        if (chatEnabled) subscribe(key);
        await loadOccupants();
        if (token !== generation) return { stale: true };
        if (chatEnabled) {
          const history = await rpc('imap_building_chat_history', {
            p_building_key: key, p_before_id: null, p_limit: 50,
          });
          if (buildingKey !== key || token !== generation) return { stale: true };
          const live = messages; messages = [];
          for (const item of [...(history?.items || []), ...live]) addMessage(item, false);
          nextCursor = history?.next_cursor || null;
        }
        emit();
        return result;
      });
    }
    async function leave() {
      const token = ++generation; canModerate = false; reports = null; reportCursor = null;
      removeChannel();
      buildingKey = null;
      chatEnabled = false;
      occupants = [];
      occupantCount = null;
      messages = [];
      nextCursor = null;
      emit();
      // Also leave after an in-flight entry; serialize the server transitions.
      await serial(() => token === generation ? presence.leaveBuilding() : { stale: true });
    }
    async function loadOlder() {
      if (!buildingKey || !chatEnabled || !nextCursor) return { items: [], next_cursor: null };
      const key = buildingKey;
      const token = generation;
      const page = await rpc('imap_building_chat_history', {
        p_building_key: key, p_before_id: nextCursor, p_limit: 50,
      });
      if (buildingKey !== key || token !== generation) return page;
      const known = new Set(messages.map((item) => String(item.id)));
      messages = [...(page?.items || []).filter((item) => !known.has(String(item.id)) && !removedMessages.has(String(item.id))), ...messages].slice(-200);
      nextCursor = page?.next_cursor || null;
      emit();
      return page;
    }
    async function send(body, clientMessageId) {
      if (!buildingKey || !chatEnabled) throw new Error('Building chat is not available.');
      const token = generation;
      const result = await rpc('imap_building_chat_send', {
        p_building_key: buildingKey, p_body: body, p_client_msg_id: clientMessageId,
      });
      if (token === generation) addMessage(result);
      return result;
    }
    async function report(messageId, reason) {
      if (!buildingKey || !chatEnabled) throw new Error('Building chat is not available.');
      return rpc('imap_building_chat_report', { p_message_id: messageId, p_reason: reason });
    }
    async function loadReports(after = null) {
      if (!buildingKey || !canModerate) throw new Error('Chat moderator access required.');
      const token = generation;
      const result = await rpc('imap_building_chat_reports', { p_building_key: buildingKey, p_after: after, p_limit: 25 });
      if (token !== generation) return result;
      reports = after ? [...(reports || []), ...(result?.items || [])].slice(-100) : (result?.items || []);
      reportCursor = result?.next_cursor || null; emit(); return result;
    }
    async function resolveReport(reportId, action, reason, requestId) {
      if (!buildingKey || !canModerate) throw new Error('Chat moderator access required.');
      const token = generation, selected = reports?.find(r => String(r.id) === String(reportId));
      const result = await rpc('imap_building_chat_report_resolve', { p_report_id: reportId, p_action: action, p_reason: reason, p_request_id: requestId });
      if (token !== generation) return result;
      reports = (reports || []).filter(r => String(r.id) !== String(reportId) && !(action === 'remove' && String(r.message_id) === String(selected?.message_id)));
      if (action === 'remove' && selected) { removedMessages.add(String(selected.message_id)); messages = messages.filter(m => String(m.id) !== String(selected.message_id)); }
      emit(); return result;
    }
    function stop() { canModerate = false; reports = null; reportCursor = null; generation++; transition = Promise.resolve(); removedMessages.clear(); removeChannel(); buildingKey = null; chatEnabled = false; occupants = []; occupantCount = null; messages = []; nextCursor = null; emit(); }

    return { enter, leave, loadOccupants, loadOlder, send, report, loadReports, resolveReport, stop, view };
  }

  const exported = { createBuildingController };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  else root.TyrannyIMapBuildings = exported;
})(typeof window !== 'undefined' ? window : globalThis);
