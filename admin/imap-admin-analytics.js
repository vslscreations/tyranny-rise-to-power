/*
 * iMap Control Center — read-only Analytics section (owner only).
 * Data: imap_admin_analytics(p_days) (migration 20261202000041). Aggregates only; no citizen
 * identifiers, no encounter content. Unavailable values are shown as "Unavailable", never as 0.
 */
(function (root) {
  'use strict';

  const CATEGORY_LABEL = { moneytree: 'MoneyTree', trivia: 'Trivia', moral: 'Moral', financial: 'Financial', crime: 'Crime', social: 'Social', rare: 'Rare' };

  /* ---------- pure helpers (tested) ---------- */
  function fmt(v, kind) {
    if (v === null || v === undefined) return 'Unavailable';
    if (kind === 'pct') return `${(Number(v) * 100).toFixed(1)}%`;
    return Number(v).toLocaleString('en-US');
  }
  function walkingTotals(byDay) {
    const avail = (byDay || []).filter((d) => d.available);
    if (!avail.length) return { steps: null, laps: null, peakWalkers: null, days: 0 };
    return { steps: avail.reduce((n, d) => n + d.steps, 0), laps: avail.reduce((n, d) => n + d.laps, 0),
      peakWalkers: Math.max(...avail.map((d) => d.walkers)), days: avail.length };
  }

  function analyticsSection() {
    return {
      id: 'analytics',
      async render(c, mount) {
        const { h } = c;
        const wrap = h('div', { class: 'imap-admin-section', 'data-section-body': 'analytics' });
        mount.appendChild(wrap);
        let days = 7;
        const table = (head, rows) => h('table', { class: 'imap-admin-table' },
          h('thead', {}, h('tr', {}, ...head.map((x) => h('th', { text: x })))),
          h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((x) => h('td', { text: x }))))));

        async function load() {
          let a;
          try { a = await c.rpc('imap_admin_analytics', { p_days: days }); }
          catch (e) { while (wrap.firstChild) wrap.removeChild(wrap.firstChild); wrap.appendChild(h('p', { class: 'imap-admin-error', role: 'alert', text: c.errorMessage(e) })); return; }
          while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
          const range = h('div', { class: 'imap-admin-range' }, ...[1, 7, 30].map((d) =>
            h('button', { type: 'button', class: `imap-admin-btn${d === days ? ' primary' : ''}`, 'data-days': d, text: d === 1 ? 'Today' : `${d} days`,
              onclick: () => { days = d; void load(); } })));
          const w = walkingTotals(a.walking && a.walking.by_day);
          wrap.appendChild(h('h3', { text: 'Analytics' }));
          wrap.appendChild(h('p', { class: 'imap-admin-note', text: `Read-only totals, ${a.from_day} to ${a.to_day} (UTC days). No individual citizen data.` }));
          wrap.appendChild(range);
          wrap.appendChild(h('dl', { class: 'imap-admin-stats', 'data-metric': 'summary' },
            ...[['Citizens (all time)', fmt(a.citizens_total)], ['Steps', fmt(w.steps)], ['Laps completed', fmt(w.laps)],
              ['Most walkers in one day', fmt(w.peakWalkers)], ['Unresolved encounters now', fmt(a.encounters.open_now.approved)],
              ['…open longer than a day', fmt(a.encounters.open_now.approved_older_than_1_day)]]
              .flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])));
          if (a.walking.note) wrap.appendChild(h('p', { class: 'imap-admin-note', text: a.walking.note }));

          wrap.appendChild(h('h4', { text: 'Walking by day' }));
          wrap.appendChild(table(['Day', 'Steps', 'Walkers', 'Laps'], (a.walking.by_day || []).slice().reverse()
            .map((d) => [d.day, fmt(d.steps), fmt(d.walkers), fmt(d.laps)])));

          wrap.appendChild(h('h4', { text: 'Encounters in this period (approved content)' }));
          const cats = a.categories || [];
          wrap.appendChild(table(['Category', 'Enabled', 'Assigned', 'Resolved', 'Open', 'Resolution rate', 'Published'],
            cats.map((cat) => {
              const e = a.encounters.by_category[cat.key] || { assigned: 0, resolved: 0, open: 0, resolution_rate: null };
              const inv = (a.inventory || {})[cat.key] || { published_enabled: 0 };
              return [CATEGORY_LABEL[cat.key] || cat.key, cat.enabled ? 'Yes' : 'No', fmt(e.assigned), fmt(e.resolved), fmt(e.open),
                fmt(e.resolution_rate, 'pct'), fmt(inv.published_enabled)];
            })));

          wrap.appendChild(h('h4', { text: 'Community billboard' }));
          const b = a.billboards;
          wrap.appendChild(table(['Live', 'Scheduled', 'Disabled', 'Expired', 'Changes in period'],
            [[fmt(b.live), fmt(b.scheduled), fmt(b.disabled), fmt(b.expired), fmt(b.changes_in_window)]]));

          wrap.appendChild(h('h4', { text: 'Not available yet' }));
          wrap.appendChild(h('ul', { class: 'imap-admin-unavailable-list' }, ...(a.unavailable || []).map((u) => h('li', { text: `${u.metric}: ${u.reason}` }))));
        }
        await load();
      },
    };
  }

  const exported = { analyticsSection, fmt, walkingTotals };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  if (typeof window !== 'undefined' && window.TyrannyIMapAdmin) window.TyrannyIMapAdmin.registerSection(analyticsSection());
})(typeof window !== 'undefined' ? window : globalThis);
