/*
 * iMap — server-authoritative walking controller (Phase 2C).
 *
 * All walking rules live in the database (migration 20261130000047). This module only:
 *   - loads the citizen's walking state,
 *   - sends one step at a time (request id + expected version + expected walk day),
 *   - keeps an unanswered step's request id in sessionStorage so a retry or page refresh
 *     re-sends the SAME request (the server replays it instead of taking a second step),
 *   - refreshes on realtime signals, tab focus, reconnects and the midnight-UTC reset.
 * The avatar moves only after the server confirms a step. Nothing here is used for
 * signed-out preview walking, which never calls the server.
 */
(function (root) {
  'use strict';

  const BUSINESS_ERRORS = new Set(['28000', 'P0002', '22023', '42501', 'PGRST202']);
  const MAX_TIMER = 2147483647;

  function createWalkController(o) {
    const now = o.now || (() => Date.now());
    const setTimer = o.setTimer || ((f, ms) => setTimeout(f, ms));
    const clearTimer = o.clearTimer || ((t) => clearTimeout(t));
    let gen = 0, user = null, mode = 'idle', state = null, notice = null;
    let pending = false, dirty = false, refreshing = null, unsubscribe = null;
    let retryTimer = null, resetTimer = null, retryDelay = 2000, offset = 0;

    const key = () => `tyranny_imap_pending_step:${user}`;
    function readPending() { try { const v = o.storage.getItem(key()); return v ? JSON.parse(v) : null; } catch { return null; } }
    function writePending(p) { try { if (p) o.storage.setItem(key(), JSON.stringify(p)); else o.storage.removeItem(key()); } catch { /* storage unavailable */ } }
    function serverNow() { return now() + offset; }
    function countdownMs() { return state?.next_reset_at ? Math.max(0, Date.parse(state.next_reset_at) - serverNow()) : null; }

    function view() {
      const unresolved = !!(user && readPending());
      return {
        mode, state, notice, pending, unresolved,
        canStep: mode === 'live' && !!state?.can_step && !pending && !unresolved,
        countdownMs: countdownMs(),
      };
    }
    function emit() { try { o.onChange?.(view()); } catch (e) { console.error('[iMap walk] render failed', e); } }

    // A database error (SQLSTATE) means the request reached the server and its transaction rolled back,
    // so retrying the same request forever would never help. Only transient classes are retried:
    // 08 connection, 40 serialization/deadlock, 53 resources, 57 operator intervention / timeout.
    function isBusinessError(e) {
      const code = String(e?.code || '');
      if (BUSINESS_ERRORS.has(code)) return true;
      return /^[0-9A-Z]{5}$/.test(code) && !/^(08|40|53|57)/.test(code);
    }
    async function call(name, args) {
      const res = await o.rpc(name, args);
      if (res?.error) throw res.error;
      if (res?.data == null) throw Object.assign(new Error('Empty response'), { code: 'EMPTY' });
      return res.data;
    }

    function apply(s) {
      state = s;
      mode = 'live';
      const sn = Date.parse(s.server_now);
      if (Number.isFinite(sn)) offset = sn - now();
      clearTimer(resetTimer);
      const ms = countdownMs();
      if (ms != null) resetTimer = setTimer(() => { void refresh(); }, Math.min(ms + 1500, MAX_TIMER));
    }

    function scheduleRetry(fn) {
      clearTimer(retryTimer);
      const g = gen;
      retryTimer = setTimer(() => { if (g === gen) fn(); }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30000);
    }

    function refresh() {
      if (!user) return Promise.resolve();
      if (refreshing) return refreshing;
      const g = gen;
      refreshing = (async () => {
        try {
          const s = await call('imap_get_walk_state');
          if (g !== gen) return;
          apply(s);
          retryDelay = 2000;
          if (notice && notice.kind === 'connection') notice = null;
        } catch (e) {
          if (g !== gen) return;
          if (isBusinessError(e)) {
            mode = 'unavailable';
            notice = { kind: 'unavailable', text: 'Walking is unavailable for this account right now.' };
          } else {
            if (!state) mode = 'unavailable';
            notice = { kind: 'connection', text: 'Connection problem. Reconnecting…' };
            scheduleRetry(() => { void refresh(); });
          }
        } finally {
          if (g === gen) { refreshing = null; emit(); }
          if (g === gen && dirty && !pending) { dirty = false; void refresh(); }
        }
      })();
      return refreshing;
    }

    async function send(p) {
      const g = gen;
      pending = true;
      emit();
      const before = state?.current_square;
      try {
        const r = await call('imap_take_step', { p_request_id: p.id, p_expected_version: p.version, p_expected_walk_day: p.walk_day });
        if (g !== gen) return null;
        writePending(null);
        retryDelay = 2000;
        pending = false;
        apply(r.state);
        if ((r.result === 'moved' || r.result === 'replayed') && before != null && before !== r.state.current_square) {
          try { o.onMove?.(before, r.state.current_square, r); } catch (e) { console.error(e); }
        }
        if (r.result === 'stale') notice = { kind: 'info', text: 'Updated from another tab or device.' };
        else if (r.result === 'moved' && r.step?.lap_completed) notice = { kind: 'lap', text: `Lap ${r.step.lap_completed} complete!` };
        else notice = null;
        return r.result;
      } catch (e) {
        if (g !== gen) return null;
        pending = false;
        if (isBusinessError(e)) {
          writePending(null);
          mode = 'unavailable';
          notice = { kind: 'unavailable', text: 'Walking is unavailable for this account right now.' };
        } else {
          // Keep the same request id: the retry is replayed if the first attempt actually succeeded.
          notice = { kind: 'connection', text: 'Connection problem. Your step will be retried.' };
          scheduleRetry(() => { const q = readPending(); if (q) void send(q); });
        }
        return 'error';
      } finally {
        if (g === gen) emit();
        if (g === gen && dirty) { dirty = false; void refresh(); }
      }
    }

    function step() {
      if (!user || mode !== 'live' || pending || !state?.can_step) return Promise.resolve(null);
      let p = readPending();
      if (p) return Promise.resolve(null); // an unanswered step is being retried
      p = { id: o.uuid(), version: state.version, walk_day: state.walk_day };
      writePending(p);
      return send(p);
    }

    function retryNow() {
      const p = readPending();
      clearTimer(retryTimer);
      if (p && !pending) return send(p);
      return refresh();
    }

    async function start(authUserId) {
      if (user !== authUserId) { state = null; notice = null; }
      stop();
      user = authUserId;
      const g = ++gen;
      mode = state ? 'live' : 'loading';
      emit();
      try {
        unsubscribe = o.subscribe?.(() => { if (g !== gen) return; if (pending) dirty = true; else void refresh(); }) || null;
      } catch (e) { unsubscribe = null; console.warn('[iMap walk] realtime unavailable', e); }
      await refresh();
      // Resolve a step that was sent before a refresh/close but never answered.
      const p = readPending();
      if (g === gen && p && mode === 'live' && !pending) await send(p);
    }

    function stop() {
      gen++;
      clearTimer(retryTimer); clearTimer(resetTimer);
      retryTimer = resetTimer = null;
      pending = false; dirty = false; refreshing = null;
      if (unsubscribe) { try { unsubscribe(); } catch { /* ignore */ } unsubscribe = null; }
    }

    return {
      start, stop, step, refresh, retryNow,
      view, get user() { return user; },
    };
  }

  const api = { createWalkController };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TyrannyIMapWalk = api;
})(typeof window !== 'undefined' ? window : globalThis);
