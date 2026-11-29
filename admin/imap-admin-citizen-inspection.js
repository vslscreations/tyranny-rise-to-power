/* iMap Control Center — reasoned, read-only citizen gameplay inspection. */
(function (root) {
  'use strict';

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function citizenInspectionSection() {
    return {
      id: 'citizens',
      async render(c, mount) {
        const { h } = c;
        const wrap = h('div', { class: 'imap-admin-section', 'data-section-body': 'citizens' });
        mount.appendChild(wrap);
        const citizenId = h('input', { type: 'text', maxlength: 36, autocomplete: 'off', 'data-citizen-id': '', placeholder: 'Citizen UUID' });
        const days = h('select', { 'data-citizen-days': '', 'aria-label': 'Inspection period' },
          ...[7, 30, 90].map((value) => h('option', { value, text: `${value} days` })));
        const reason = h('input', { type: 'text', maxlength: 300, 'data-citizen-reason': '', placeholder: 'Reason for access' });
        const output = h('div', { 'data-citizen-result': '' });
        const status = h('p', { class: 'imap-admin-msg', role: 'status', 'data-citizen-status': '' });

        function table(title, headings, rows) {
          output.appendChild(h('h4', { text: title }));
          if (!rows.length) { output.appendChild(h('p', { class: 'imap-admin-note', text: 'No records in this period.' })); return; }
          output.appendChild(h('table', { class: 'imap-admin-table' },
            h('thead', {}, h('tr', {}, ...headings.map((label) => h('th', { text: label })))),
            h('tbody', {}, ...rows.map((row) => h('tr', {},
              ...row.map((value) => h('td', { text: value == null ? '' : String(value) })))))));
        }
        function renderResult(data) {
          while (output.firstChild) output.removeChild(output.firstChild);
          output.appendChild(h('h4', { text: data.citizen.public_name }));
          output.appendChild(h('p', { class: 'imap-admin-note', text: `iMap activity, ${data.from_day} to ${data.to_day}. Audit record ${data.audit_id}.` }));
          if (data.walking.unavailable_before) {
            output.appendChild(h('p', { class: 'imap-admin-note', text: `Step history before ${data.walking.available_from} is not retained.` }));
          }
          table('Walking by day', ['UTC day', 'Steps'], (data.walking.by_day || []).map((r) => [r.day, r.steps]));
          table('Completed laps', ['UTC day', 'Lap', 'Completed'], (data.walking.laps || []).map((r) => [r.day, r.lap_number, r.completed_at]));
          table('Encounters', ['Category', 'Status', 'UTC day', 'Assigned', 'Resolved'], (data.encounters || []).map((r) => [r.category, r.status, r.walk_day, r.assigned_at, r.resolved_at]));
          table('Rewards and losses', ['Type', 'Category', 'Status', 'Cash', 'XP', 'UTC day', 'Reason'], (data.rewards || []).map((r) => [r.kind, r.category, r.status, r.cash, r.xp, r.walk_day, r.reason]));
        }
        async function inspect() {
          const id = citizenId.value.trim();
          const auditReason = c.validReason(reason.value);
          if (!UUID_RE.test(id)) { status.textContent = 'Enter a valid citizen UUID.'; status.setAttribute('data-error', '1'); return; }
          if (!auditReason) { status.textContent = 'Enter a reason of 5–300 characters.'; status.setAttribute('data-error', '1'); return; }
          status.textContent = 'Loading inspection…'; status.setAttribute('data-error', '0');
          try {
            const result = await c.rpc('imap_admin_citizen_inspection', {
              p_citizen_id: id, p_days: Number(days.value), p_reason: auditReason, p_request_id: c.newRequestId(),
            });
            renderResult(result);
            status.textContent = 'Read-only inspection recorded.';
          } catch (error) {
            status.textContent = c.errorMessage(error); status.setAttribute('data-error', '1');
          }
        }

        wrap.appendChild(h('h3', { text: 'Citizen activity' }));
        wrap.appendChild(h('p', { class: 'imap-admin-note', text: 'Read-only iMap gameplay history. Access is permanently audited; history is limited to 90 days.' }));
        wrap.appendChild(h('label', { class: 'imap-admin-field' }, h('span', { text: 'Citizen ID' }), citizenId));
        wrap.appendChild(h('label', { class: 'imap-admin-field' }, h('span', { text: 'Period' }), days));
        wrap.appendChild(h('label', { class: 'imap-admin-field' }, h('span', { text: 'Reason for access' }), reason));
        wrap.appendChild(h('button', { type: 'button', class: 'imap-admin-btn primary', 'data-citizen-inspect': '', text: 'Inspect activity', onclick: () => void inspect() }));
        wrap.appendChild(status);
        wrap.appendChild(output);
      },
    };
  }

  const exported = { citizenInspectionSection, UUID_RE };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  if (typeof window !== 'undefined' && window.TyrannyIMapAdmin) window.TyrannyIMapAdmin.registerSection(citizenInspectionSection());
})(typeof window !== 'undefined' ? window : globalThis);
