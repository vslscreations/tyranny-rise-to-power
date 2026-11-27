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
  function errorMessage(e) {
    const code = e && e.code;
    if (code === '42501' || code === '28000') return 'You do not have access to this.';
    if (code === '40001') return (e.message || 'Someone else changed this.') + '';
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

  function createAdmin(opts = {}) {
    const doc = opts.document || root.document;
    const rpcRaw = opts.rpc;                                       // async (fn, args) => data (throws {code,message})
    const sections = new Map();
    let shell = null, whoami = null, current = null, cleanup = [];

    async function rpc(fn, args) { return rpcRaw(fn, args || {}); }

    function registerSection(def) {
      if (!def || typeof def.id !== 'string' || typeof def.render !== 'function') throw new Error('Invalid section');
      sections.set(def.id, def);
    }

    async function checkAccess() {
      try { whoami = await rpc('imap_admin_whoami'); } catch { whoami = { is_owner: false }; }
      return !!(whoami && whoami.is_owner === true);
    }

    function ctx() {
      return {
        doc, h: (...a) => h(doc, ...a), rpc, newRequestId, validReason, errorMessage,
        refreshPublicBillboards: opts.refreshPublicBillboards || (() => {}),
        onCleanup: (fn) => cleanup.push(fn),
      };
    }

    async function open(sectionId) {
      if (!(await checkAccess())) return false;                     // non-owners get nothing rendered
      if (!shell) shell = buildShell();
      (opts.host || doc.body).appendChild(shell.root);
      shell.root.setAttribute('data-open', '1');
      await show(sectionId || current || 'overview');
      return true;
    }

    function close() {
      runCleanup();
      if (shell && shell.root.parentNode) shell.root.parentNode.removeChild(shell.root);
      if (shell) shell.root.removeAttribute('data-open');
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
      runCleanup();
      current = SECTIONS.some((s) => s.id === id) ? id : 'overview';
      const states = renderNav();
      const st = states.find((s) => s.id === current);
      while (shell.main.firstChild) shell.main.removeChild(shell.main.firstChild);
      if (!st.available) {
        shell.main.appendChild(h(doc, 'div', { class: 'imap-admin-unavailable', 'data-unavailable': current },
          h(doc, 'h3', { text: st.title }),
          h(doc, 'p', { text: 'This section is not available yet. Its server controls have not been built, so nothing is shown here.' })));
        return;
      }
      try { await sections.get(current).render(ctx(), shell.main); }
      catch (e) { shell.main.appendChild(h(doc, 'p', { class: 'imap-admin-error', role: 'alert', text: errorMessage(e) })); }
    }

    return { open, close, show, registerSection, checkAccess, isOpen: () => !!(shell && shell.root.parentNode), current: () => current, _sections: sections };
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
          c.h('p', { class: 'imap-admin-note', text: 'Only figures backed by live server data are shown. Payout controls are not part of this release.' }),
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
        const more = c.h('button', { type: 'button', class: 'imap-admin-btn', text: 'Load older', onclick: () => void load() });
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

  const exported = { createAdmin, sectionStates, newRequestId, validReason, errorMessage, overviewSection, auditSection, SECTIONS, h };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  /* ---------- browser wiring ---------- */
  let admin = null;
  function instance() {
    const client = window.TYRANNY_SUPABASE;
    if (!client || typeof client.rpc !== 'function') return null;
    if (!admin) {
      admin = createAdmin({
        rpc: async (fn, args) => { const { data, error } = await client.rpc(fn, args); if (error) throw error; return data; },
        host: document.querySelector('.phone-screen') || document.body,
        // Phase 9 billboards re-fetch (etag) when restarted; only while iMap is open.
        refreshPublicBillboards: () => {
          const scr = document.getElementById('imap-screen');
          if (scr && window.TyrannyBillboards && window.TyrannyIMap && window.TyrannyIMap.isOpen()) {
            try { window.TyrannyBillboards.stop(); window.TyrannyBillboards.start(scr); } catch { /* optional */ }
          }
        },
      });
      admin.registerSection(overviewSection());
      admin.registerSection(auditSection());
      for (const s of pending) admin.registerSection(s);
      pending.length = 0;
    }
    return admin;
  }
  const pending = [];

  // Entry point: an owner-only button added to the iMap overlay once the server confirms ownership.
  async function addEntryButton() {
    const a = instance();
    if (!a || !(await a.checkAccess())) return;
    const place = () => {
      const scr = document.getElementById('imap-screen');
      if (!scr || scr.querySelector('.imap-admin-entry')) return !!scr;
      scr.appendChild(h(document, 'button', { type: 'button', class: 'imap-admin-entry', 'aria-label': 'Open iMap Control Center',
        text: '⚙', onclick: () => void a.open() }));
      return true;
    };
    if (place()) return;
    const mo = new MutationObserver(() => { if (place()) mo.disconnect(); });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  window.TyrannyIMapAdmin = {
    open: (section) => (instance() ? instance().open(section) : Promise.resolve(false)),
    close: () => admin && admin.close(),
    registerSection: (def) => (admin ? admin.registerSection(def) : pending.push(def)),
    ...exported,
  };
  const client = window.TYRANNY_SUPABASE;
  if (client && client.auth && typeof client.auth.onAuthStateChange === 'function') {
    client.auth.onAuthStateChange((event) => { if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') void addEntryButton(); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
