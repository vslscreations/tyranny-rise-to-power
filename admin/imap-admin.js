/*
 * iMap Control Center — Phase 10 dashboard shell (owner only).
 *
 * Security: the browser never decides access. Every section loads data through admin RPCs that
 * check ownership on the server (imap_admin_require → is_owner_for_authenticated_user). The shell
 * only hides the entry point for non-owners; calling these functions manually as a citizen returns
 * permission errors and no data.
 *
 * Sections are registered modules: TyrannyIMapAdmin.registerSection({ id, render(ctx, mount) }).
 * Sections without completed backend support are listed as "Not available yet" with no controls
 * and no numbers. All text is set with textContent (no HTML from data).
 */
(function (root) {
  'use strict';

  // Navigation order (assignment). `backend` = the server reports the section as supported.
  const SECTIONS = [
    { id: 'overview', title: 'Overview' },
    { id: 'encounters', title: 'Encounters' },
    { id: 'economy', title: 'Economy' },
    { id: 'walking', title: 'Walking' },
    { id: 'citizens', title: 'Citizens & presence' },
    { id: 'buildings', title: 'Buildings & chat' },
    { id: 'billboards', title: 'Billboards' },
    { id: 'events', title: 'Live events' },
    { id: 'tips', title: 'Tips & Tricks' },
    { id: 'analytics', title: 'Analytics' },
    { id: 'audit', title: 'Audit history' },
  ];
  const REASON_MIN = 5, REASON_MAX = 300;

  /* ---------- pure helpers (tested) ---------- */
  function sectionStates(serverSections, registered) {
    const allowed = new Set(Array.isArray(serverSections) ? serverSections : []);
    return SECTIONS.map((s) => ({ ...s, available: allowed.has(s.id) && registered.has(s.id) }));
  }
  function newRequestId(c = root.crypto) {
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    const b = new Uint8Array(16); c.getRandomValues(b); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const x = [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
    return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
  }
  function validReason(r) { const t = String(r ?? '').trim(); return t.length >= REASON_MIN && t.length <= REASON_MAX ? t : null; }
  // Conflict ("changed by someone else"): PT409 from the server (HTTP 409, never retried); 40001 kept
  // for compatibility with databases that have not yet applied the PT409 migration.
  const isConflict = (e) => !!e && (e.code === 'PT409' || e.code === '40001');
  function errorMessage(e) {
    const code = e && e.code;
    if (code === '42501' || code === '28000') return 'You do not have access to this.';
    if (isConflict(e)) return (e.message || 'Someone else changed this.') + '';
    if (code === '22023' || code === 'P0002') return String(e.message || 'That change is not valid.');
    return 'Something went wrong. Nothing was changed.';
  }

  /* ---------- DOM helper (textContent only) ---------- */
  function h(doc, tag, props, ...children) {
    const n = doc.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') n.textContent = String(v);
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v;
      else n.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children.flat()) if (c) n.appendChild(c);
    return n;
  }

  // Errors that mean the session can no longer use the Control Center (not an owner any more,
  // expired/invalid JWT). Only acted on when the integration passes `onAccessLost`.
  const ACCESS_LOST = new Set(['42501', '28000', 'PGRST301', 'PGRST302', 'PGRST303']);
  function isAccessLost(e) { return !!e && (ACCESS_LOST.has(String(e.code)) || e.status === 401); }
  function staleError() { return Object.assign(new Error('The session changed; this response was discarded.'), { code: 'STALE_SESSION', stale: true }); }

  function createAdmin(opts = {}) {
    const doc = opts.document || root.document;
    const rpcRaw = opts.rpc;                                       // async (fn, args) => data (throws {code,message})
    const sections = new Map();
    let shell = null, whoami = null, current = null, cleanup = [];
    // Session lifecycle: `epoch` changes on reset() (sign-out, account switch, access lost);
    // `view` changes whenever the visible section changes or the shell closes. A response is only
    // delivered to the code that asked for it if both are unchanged when it arrives; otherwise the
    // caller receives a STALE_SESSION error and nothing from that response reaches the interface.
    let epoch = 0, view = 0;

    async function call(fn, args, myEpoch, myView) {
      const live = () => myEpoch === epoch && (myView === undefined || myView === view);
      let out;
      try { out = await rpcRaw(fn, args || {}); }
      catch (e) {
        if (!live()) throw staleError();
        if (opts.onAccessLost && isAccessLost(e)) {               // fail closed: drop everything
          reset();
          try { opts.onAccessLost(e); } catch { /* integration hook */ }
          throw staleError();
        }
        throw e;
      }
      if (!live()) throw staleError();
      return out;
    }
    const rpc = (fn, args) => call(fn, args, epoch, undefined);

    function registerSection(def) {
      if (!def || typeof def.id !== 'string' || typeof def.render !== 'function') throw new Error('Invalid section');
      sections.set(def.id, def);
    }

    // Always asks the server. Fails closed: any error, a non-owner answer, or a session change
    // while waiting all mean "no access".
    async function checkAccess() {
      const my = epoch;
      let w = null;
      try { w = await call('imap_admin_whoami', {}, my); } catch { w = null; }
      if (my !== epoch) return false;
      whoami = w && w.is_owner === true ? w : null;
      return !!whoami;
    }

    function ctx(myEpoch, myView) {
      return {
        doc, h: (...a) => h(doc, ...a), rpc: (fn, args) => call(fn, args, myEpoch, myView), newRequestId, validReason, errorMessage, isConflict,
        storage: typeof opts.getStorage === 'function' ? opts.getStorage() : (opts.storage || null),
        refreshPublicBillboards: opts.refreshPublicBillboards || (() => {}),
        onCleanup: (fn) => cleanup.push(fn),
      };
    }

    async function open(sectionId) {
      const my = epoch;
      if (!(await checkAccess())) {                                // non-owners get nothing rendered
        if (my === epoch) reset();                                 // access revoked/expired: clear any old shell
        return false;
      }
      if (my !== epoch) return false;
      if (!shell) shell = buildShell();
      (opts.host || doc.body).appendChild(shell.root);
      shell.root.setAttribute('data-open', '1');
      await show(sectionId || current || 'overview');
      return my === epoch;
    }

    function close() {
      view++;
      runCleanup();
      if (shell && shell.root.parentNode) shell.root.parentNode.removeChild(shell.root);
      if (shell) shell.root.removeAttribute('data-open');
    }

    // Sign-out / account switch / access lost: close the interface, discard the shell (and with it
    // every section closure holding protected data), forget the owner answer, and invalidate all
    // pending requests. The next open() starts from a fresh server-side owner check.
    function reset() {
      epoch++; view++;
      runCleanup();
      if (shell) {
        shell.root.removeAttribute('data-open');
        if (shell.root.parentNode) shell.root.parentNode.removeChild(shell.root);
      }
      shell = null; whoami = null; current = null;
    }

    function runCleanup() { while (cleanup.length) { try { cleanup.pop()(); } catch { /* ignore */ } } }

    function buildShell() {
      const nav = h(doc, 'nav', { class: 'imap-admin-nav', 'aria-label': 'Control center sections' });
      const main = h(doc, 'main', { class: 'imap-admin-main', 'aria-live': 'polite' });
      const rootEl = h(doc, 'section', { class: 'imap-admin', role: 'dialog', 'aria-label': 'iMap Control Center' },
        h(doc, 'header', { class: 'imap-admin-head' },
          h(doc, 'h2', { text: 'iMap Control Center' }),
          h(doc, 'span', { class: 'imap-admin-badge', text: 'Owner' }),
          h(doc, 'button', { type: 'button', class: 'imap-admin-close', 'aria-label': 'Close', text: '×', onclick: () => close() })),
        h(doc, 'div', { class: 'imap-admin-body' }, nav, main));
      return { root: rootEl, nav, main };
    }

    function renderNav() {
      const states = sectionStates(whoami && whoami.sections, new Set(sections.keys()));
      while (shell.nav.firstChild) shell.nav.removeChild(shell.nav.firstChild);
      for (const s of states) {
        shell.nav.appendChild(h(doc, 'button', {
          type: 'button', class: `imap-admin-tab${s.id === current ? ' active' : ''}${s.available ? '' : ' unavailable'}`,
          'data-section': s.id, 'aria-current': s.id === current ? 'page' : null,
          onclick: () => void show(s.id),
        }, h(doc, 'span', { text: s.title }), s.available ? null : h(doc, 'small', { text: 'Not available yet' })));
      }
      return states;
    }

    async function show(id) {
      if (!shell || !whoami) return;                               // nothing to show without a confirmed owner
      runCleanup();
      const myView = ++view, myEpoch = epoch, main = shell.main;
      current = SECTIONS.some((s) => s.id === id) ? id : 'overview';
      const states = renderNav();
      const st = states.find((s) => s.id === current);
      while (main.firstChild) main.removeChild(main.firstChild);
      if (!st.available) {
        main.appendChild(h(doc, 'div', { class: 'imap-admin-unavailable', 'data-unavailable': current },
          h(doc, 'h3', { text: st.title }),
          h(doc, 'p', { text: 'This section is not available yet. Its server controls have not been built, so nothing is shown here.' })));
        return;
      }
      try { await sections.get(current).render(ctx(myEpoch, myView), main); }
      catch (e) {
        if ((e && e.stale) || myView !== view || myEpoch !== epoch) return;
        main.appendChild(h(doc, 'p', { class: 'imap-admin-error', role: 'alert', text: errorMessage(e) }));
      }
    }

    return {
      open, close, reset, show, registerSection, checkAccess,
      isOpen: () => !!(shell && shell.root.parentNode), current: () => current, _sections: sections,
      // Test/diagnostic view: whether any owner-only state is still held in memory.
      _holdsProtectedState: () => !!(shell || whoami || cleanup.length),
    };
  }

  /* ---------- built-in sections: Overview and Audit history ---------- */
  function overviewSection() {
    return {
      id: 'overview',
      async render(c, mount) {
        const o = await c.rpc('imap_admin_overview');
        const ads = o.ads || {};
        mount.appendChild(c.h('div', { class: 'imap-admin-section', 'data-section-body': 'overview' },
          c.h('h3', { text: 'Overview' }),
          c.h('p', { class: 'imap-admin-note', text: 'Only figures backed by live server data are shown. Game-rule changes use reviewed, audited proposals.' }),
          c.h('dl', { class: 'imap-admin-stats' },
            ...[['Live ads', ads.live], ['Scheduled ads', ads.scheduled], ['Disabled ads', ads.disabled], ['Expired ads', ads.expired],
              ['Ad rotation (seconds)', o.rotation_seconds], ['Audit entries', o.audit_entries]]
              .flatMap(([k, v]) => [c.h('dt', { text: k }), c.h('dd', { text: v ?? '—' })]))));
      },
    };
  }
  function describeAudit(a) {
    const when = new Date(a.at);
    return `${isNaN(when) ? '' : when.toLocaleString()} · ${a.action}${a.target_id ? ` · ${String(a.target_id).slice(0, 8)}` : ''}`;
  }
  function auditSection() {
    return {
      id: 'audit',
      async render(c, mount) {
        const wrap = c.h('div', { class: 'imap-admin-section', 'data-section-body': 'audit' }, c.h('h3', { text: 'Audit history' }));
        const list = c.h('ol', { class: 'imap-admin-audit' });
        wrap.appendChild(list); mount.appendChild(wrap);
        let before = null;
        const more = c.h('button', { type: 'button', class: 'imap-admin-btn', text: 'Load older', onclick: () => void load().catch(() => {}) });
        async function load() {
          const rows = await c.rpc('imap_admin_audit_list', { p_domain: null, p_before_id: before, p_limit: 50 });
          for (const a of rows) {
            const li = c.h('li', { 'data-audit': a.id },
              c.h('div', { class: 'imap-admin-audit-line', text: describeAudit(a) }),
              c.h('div', { class: 'imap-admin-audit-reason', text: `Reason: ${a.reason}` }));
            const det = c.h('details', {}, c.h('summary', { text: 'Before / after' }),
              c.h('pre', { text: `Before: ${JSON.stringify(a.before, null, 1)}\nAfter: ${JSON.stringify(a.after, null, 1)}` }));
            li.appendChild(det); list.appendChild(li);
            before = a.id;
          }
          if (rows.length < 50 && more.parentNode) more.parentNode.removeChild(more);
          if (!rows.length && !list.firstChild) list.appendChild(c.h('li', { text: 'No administrative changes yet.' }));
        }
        await load();
        if (list.childNodes.length >= 50) wrap.appendChild(more);
      },
    };
  }

  /* ---------- browser wiring (session lifecycle) ---------- */
  // One wiring per page. Tracks the signed-in user id from Supabase auth events:
  //  - SIGNED_OUT / no session      → teardown (button removed, dashboard closed, data dropped)
  //  - a different user id          → teardown, then a fresh server-side owner check
  //  - same user (token refresh, tab refocus) → keep the current decision
  // The entry button is a convenience only; every dashboard action is authorized by the server.
  function wireBrowser(env) {
    const win = env.window, d = env.document;
    const getClient = env.getClient || (() => win.TYRANNY_SUPABASE);
    const pending = [];
    let admin = null, observer = null, sessionUser = null, gen = 0, entry = 'none';  // none|checking|shown|denied

    function instance() {
      const client = getClient();
      if (!client || typeof client.rpc !== 'function') return null;
      if (!admin) {
        admin = createAdmin({
          document: d,
          rpc: async (fn, args) => { const { data, error } = await client.rpc(fn, args); if (error) throw error; return data; },
          getStorage: () => {
            try { return typeof client.storage?.from === 'function' ? client.storage.from('imap-billboards') : null; }
            catch { return null; }
          },
          host: d.querySelector('.phone-screen') || d.body,
          // Phase 9 billboards re-fetch (etag) when restarted; only while iMap is open.
          refreshPublicBillboards: () => {
            const scr = d.getElementById('imap-screen');
            if (scr && win.TyrannyBillboards && win.TyrannyIMap && win.TyrannyIMap.isOpen()) {
              try { win.TyrannyBillboards.stop(); win.TyrannyBillboards.start(scr); } catch { /* optional */ }
            }
          },
          // Server says this session may no longer use the Control Center: hide the entry point too.
          onAccessLost: () => { gen++; removeEntry(); entry = 'denied'; },
        });
        admin.registerSection(overviewSection());
        admin.registerSection(auditSection());
        for (const s of pending) admin.registerSection(s);
        pending.length = 0;
      }
      return admin;
    }

    function removeEntry() {
      if (observer) { observer.disconnect(); observer = null; }
      for (const b of d.querySelectorAll('.imap-admin-entry')) if (b.parentNode) b.parentNode.removeChild(b);
    }

    function teardown() {
      gen++;                                   // invalidates in-flight owner checks and placements
      removeEntry();
      if (admin) admin.reset();                // closes the dashboard, clears owner data, voids pending requests
      entry = 'none';
    }

    function placeEntry(a, my) {
      const place = () => {
        if (my !== gen) return true;           // superseded: stop trying
        const scr = d.getElementById('imap-screen');
        if (!scr) return false;
        if (!scr.querySelector('.imap-admin-entry')) {
          // Right-hand control column, directly under zoom / overview / recenter (same size and spacing).
          (scr.querySelector('.imap-zoom') || scr).appendChild(h(d, 'button', { type: 'button', class: 'imap-admin-entry', 'aria-label': 'Open iMap Control Center', text: '⚙',
            onclick: async () => {
              const ok = await a.open();       // re-checks ownership on the server every time
              if (!ok && my === gen) { removeEntry(); entry = 'denied'; }
            } }));
        }
        return true;
      };
      if (place()) return;
      if (observer) observer.disconnect();
      observer = new win.MutationObserver(() => { if (place() && observer) { observer.disconnect(); observer = null; } });
      observer.observe(d.body, { childList: true, subtree: true });
    }

    async function evaluate() {
      const my = ++gen;
      removeEntry();
      const a = instance();
      if (!a) { entry = 'none'; return false; }
      entry = 'checking';
      let ok = false;
      try { ok = await a.checkAccess(); } catch { ok = false; }
      if (my !== gen) return false;            // signed out / switched while waiting
      if (!ok) { entry = 'denied'; return false; }
      entry = 'shown';
      placeEntry(a, my);
      return true;
    }

    function onAuth(event, session) {
      const uid = (session && session.user && session.user.id) || null;
      if (event === 'SIGNED_OUT' || !uid) { sessionUser = null; teardown(); return; }
      if (uid !== sessionUser) { sessionUser = uid; teardown(); void evaluate(); return; }
      // Same user: a repeated SIGNED_IN (e.g. tab refocus) re-checks only if no answer is held.
      if (event === 'SIGNED_IN' && entry !== 'shown' && entry !== 'checking') void evaluate();
    }

    let subscription = null;
    const client = getClient();
    if (client && client.auth && typeof client.auth.onAuthStateChange === 'function') {
      try { const r = client.auth.onAuthStateChange(onAuth); subscription = r && r.data && r.data.subscription; } catch { /* auth unavailable */ }
    }

    const api = {
      open: (section) => (instance() && sessionUser ? instance().open(section) : Promise.resolve(false)),
      close: () => admin && admin.close(),
      registerSection: (def) => (admin ? admin.registerSection(def) : pending.push(def)),
      _session: () => ({ user: sessionUser, entry, generation: gen, observing: !!observer, holdsProtectedState: !!(admin && admin._holdsProtectedState()) }),
      _onAuth: onAuth,
      _unsubscribe: () => { try { subscription && subscription.unsubscribe(); } catch { /* ignore */ } },
    };
    return api;
  }

  const exported = { createAdmin, wireBrowser, sectionStates, newRequestId, validReason, errorMessage, isConflict, isAccessLost, overviewSection, auditSection, SECTIONS, h };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.TyrannyIMapAdmin && window.TyrannyIMapAdmin.__wired) return;   // loaded twice: keep the first wiring

  const wired = wireBrowser({ window, document });
  window.TyrannyIMapAdmin = { ...exported, ...wired, __wired: true };
})(typeof window !== 'undefined' ? window : globalThis);
