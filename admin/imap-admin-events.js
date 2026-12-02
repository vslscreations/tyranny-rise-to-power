/* iMap Control Center — Live events. Owner edits of each event's text, visibility, status and dates.
 * Every save needs a reason (5–300 characters), is checked against the event's revision (so two
 * owners never overwrite each other), carries a request id (a retried save applies once) and is
 * recorded in the owner audit history. Winner determination is shown as locked off: it cannot be
 * enabled until the final competition rules are approved. All text is set with textContent.
 */
(function (root) {
  'use strict';

  const STATUSES = [['draft', 'Draft (hidden from citizens)'], ['active', 'Active'], ['paused', 'Paused'], ['concluded', 'Concluded']];

  // datetime-local <-> ISO (UTC). Empty stays null.
  function toLocalInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function fromLocalInput(value) {
    if (!value) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  // Builds the RPC arguments from the form values; throws a readable message when invalid.
  function eventEditArgs(event, form, reason, requestId) {
    const title = String(form.title || '').trim();
    if (!title || title.length > 100) throw new Error('Enter a title of 1–100 characters.');
    if (String(form.details || '').length > 10000) throw new Error('Details must be 10,000 characters or fewer.');
    if (String(form.announcement || '').length > 500) throw new Error('The announcement must be 500 characters or fewer.');
    if (!STATUSES.some(([key]) => key === form.status)) throw new Error('Choose a status.');
    const starts = fromLocalInput(form.starts_at), ends = fromLocalInput(form.ends_at);
    if (starts && ends && new Date(ends) <= new Date(starts)) throw new Error('The end must be after the start.');
    return {
      p_id: event.id, p_revision: event.revision, p_title: title, p_details: String(form.details || ''),
      p_announcement: String(form.announcement || ''), p_visible: !!form.visible, p_status: form.status,
      p_starts_at: starts, p_ends_at: ends, p_reason: reason, p_request_id: requestId,
    };
  }

  function eventsSection() {
    return {
      id: 'events',
      async render(c, mount) {
        const { h } = c;
        const wrap = h('div', { class: 'imap-admin-section', 'data-section-body': 'events' });
        mount.appendChild(wrap);
        let events = await c.rpc('imap_admin_events_get');
        let selected = events[0]?.id || null;
        let pendingRequest = null;      // reused if a save is retried after a network failure
        const message = h('p', { class: 'imap-admin-msg', role: 'status' });

        function field(label, input) { return h('label', { class: 'imap-admin-field' }, h('span', { text: label }), input); }

        function render() {
          while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
          wrap.appendChild(h('h3', { text: 'Live events' }));
          if (!events.length) { wrap.appendChild(h('p', { class: 'imap-admin-note', text: 'No events exist.' })); return; }
          const event = events.find((e) => e.id === selected) || events[0];
          if (events.length > 1) {
            const pick = h('select', { 'data-event-pick': '', onchange: (e) => { selected = e.target.value; pendingRequest = null; render(); } },
              ...events.map((e) => h('option', { value: e.id, text: e.title, selected: e.id === event.id || null })));
            wrap.appendChild(field('Event', pick));
          }
          wrap.appendChild(h('p', { class: 'imap-admin-note', text:
            `Revision ${event.revision}. Ranking: cash balance (owner account excluded). Target ${Number(event.target_value).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })}.` }));
          wrap.appendChild(h('p', { class: 'imap-admin-note', 'data-winner-locked': '',
            text: 'Automatic winner determination: off. It stays locked until the final competition rules are approved.' }));

          const title = h('input', { type: 'text', maxlength: 100, value: event.title, 'data-event-title': '' });
          const status = h('select', { 'data-event-status': '' }, ...STATUSES.map(([key, label]) => h('option', { value: key, text: label, selected: key === event.status || null })));
          const visible = h('input', { type: 'checkbox', 'data-event-visible': '' }); visible.checked = !!event.visible;
          const starts = h('input', { type: 'datetime-local', value: toLocalInput(event.starts_at), 'data-event-starts': '' });
          const ends = h('input', { type: 'datetime-local', value: toLocalInput(event.ends_at), 'data-event-ends': '' });
          const details = h('textarea', { rows: 8, maxlength: 10000, 'data-event-details': '' }); details.value = event.details || '';
          const announcement = h('textarea', { rows: 2, maxlength: 500, 'data-event-announcement': '' }); announcement.value = event.announcement || '';
          const reason = h('input', { type: 'text', maxlength: 300, placeholder: 'Reason for this change (5–300 characters)', 'data-event-reason': '' });
          const save = h('button', { type: 'button', class: 'imap-admin-btn imap-admin-btn-primary', text: 'Save event', 'data-event-save': '',
            onclick: () => void submit() });

          wrap.append(
            field('Title', title), field('Status', status),
            h('label', { class: 'imap-admin-field imap-admin-check' }, visible, h('span', { text: 'Visible to citizens (Draft is always hidden)' })),
            field('Starts (optional)', starts), field('Ends (optional)', ends),
            field('Event details', details), field('Announcement', announcement),
            field('Reason', reason), save, message);

          async function submit() {
            message.removeAttribute('data-error');
            const why = String(reason.value || '').trim();
            if (!c.validReason(why)) { message.textContent = 'Enter a reason of 5–300 characters.'; message.setAttribute('data-error', '1'); return; }
            let args;
            pendingRequest = pendingRequest || c.newRequestId();
            try {
              args = eventEditArgs(event, { title: title.value, status: status.value, visible: visible.checked, starts_at: starts.value,
                ends_at: ends.value, details: details.value, announcement: announcement.value }, why, pendingRequest);
            } catch (error) { message.textContent = error.message; message.setAttribute('data-error', '1'); return; }
            save.disabled = true;
            try {
              await c.rpc('imap_admin_event_update', args);
              pendingRequest = null;
              events = await c.rpc('imap_admin_events_get');
              render();
              message.textContent = 'Event saved. Citizens with iMap open see the change within a few seconds.';
            } catch (error) {
              if (error && error.code) pendingRequest = null;      // the server answered: a new attempt is a new request
              message.textContent = c.errorMessage(error); message.setAttribute('data-error', '1');
              save.disabled = false;
            }
          }
        }
        render();
      },
    };
  }

  const exported = { eventsSection, eventEditArgs, toLocalInput, fromLocalInput, STATUSES };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  if (typeof window !== 'undefined' && window.TyrannyIMapAdmin) window.TyrannyIMapAdmin.registerSection(eventsSection());
})(typeof window !== 'undefined' ? window : globalThis);
