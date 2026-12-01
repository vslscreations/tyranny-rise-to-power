/* iMap Control Center — audited building chat settings. */
(function (root) {
  'use strict';

  const BUILDINGS = [
    ['townhall', 'Presidential Tower'],
    ['nightclub', 'Club Tyranny'],
    ['park', 'Community Park'],
  ];

  function buildingsSection() {
    return {
      id: 'buildings',
      async render(c, mount) {
        const { h } = c;
        let current = await c.rpc('imap_admin_config_get', { p_domain: 'buildings' });
        let proposal = null;
        let pendingReason = '';
        const wrap = h('div', { class: 'imap-admin-section', 'data-section-body': 'buildings' });
        mount.appendChild(wrap);

        function message(text, isError = false) {
          const old = wrap.querySelector('[data-building-message]');
          if (old) old.parentNode.removeChild(old);
          wrap.appendChild(h('p', { class: isError ? 'imap-admin-error' : 'imap-admin-note', 'data-building-message': '', role: isError ? 'alert' : null, text }));
        }
        function render() {
          while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
          wrap.appendChild(h('h3', { text: 'Buildings & chat' }));
          wrap.appendChild(h('p', { class: 'imap-admin-note', text: `Version ${current.version_id}. Changes require a reason and a separate confirmation.` }));
          const list = h('fieldset', { class: 'imap-admin-building-settings' }, h('legend', { text: 'Public room chat' }));
          for (const [key, name] of BUILDINGS) {
            const input = h('input', { type: 'checkbox', 'data-building-chat': key });
            input.checked = current.payload.chat_enabled[key] === true;
            list.appendChild(h('label', { class: 'imap-admin-toggle' }, input, h('span', { text: name })));
          }
          wrap.appendChild(list);
          wrap.appendChild(h('button', { type: 'button', text: 'Review reported room messages', 'data-chat-moderation-open': '', onclick: () => void loadReports() }));
          wrap.appendChild(h('label', { class: 'imap-admin-field' }, h('span', { text: 'Reason for this change' }),
            h('input', { type: 'text', maxlength: 300, 'data-building-reason': '', value: pendingReason })));
          if (proposal) {
            wrap.appendChild(h('p', { class: 'imap-admin-note', text: 'Review the proposed chat settings, then confirm to apply.' }));
            wrap.appendChild(h('button', { type: 'button', class: 'imap-admin-btn primary', 'data-building-apply': '', text: 'Confirm and apply', onclick: () => void apply() }));
          } else {
            wrap.appendChild(h('button', { type: 'button', class: 'imap-admin-btn primary', 'data-building-propose': '', text: 'Review change', onclick: () => void propose() }));
          }
        }
        async function loadReports(after = null) {
          let panel = wrap.querySelector('[data-chat-moderation]');
          if (!panel) { panel = h('section', { 'data-chat-moderation': '' }); wrap.appendChild(panel); }
          try {
            const page = await c.rpc('imap_building_chat_reports', { p_building_key: null, p_after: after, p_limit: 25 });
            while (panel.firstChild) panel.removeChild(panel.firstChild);
            panel.appendChild(h('h4', { text: 'Reported room messages' }));
            if (!page.items?.length) panel.appendChild(h('p', { text: 'No pending reports.' }));
            for (const r of page.items || []) {
              const reason = h('input', { maxlength: 300, 'aria-label': 'Moderation decision reason', 'data-chat-decision-reason': r.id });
              const item = h('article', { 'data-chat-report': r.id }, h('strong', { text: `${r.building_key} · ${r.author_name}` }), h('p', { text: r.body }), h('p', { text: `Report from ${r.reporter_name}: ${r.reason}` }), reason);
              for (const [action, label] of [['remove','Remove message'],['dismiss','Dismiss report']]) item.appendChild(h('button', { type: 'button', text: label, onclick: async () => {
                const why = c.validReason(reason.value); if (!why) return message('Add a reason of 5–300 characters.', true);
                try { await c.rpc('imap_building_chat_report_resolve', { p_report_id:r.id,p_action:action,p_reason:why,p_request_id:c.newRequestId() }); await loadReports(after); }
                catch (error) { message(c.errorMessage(error), true); }
              } }));
              panel.appendChild(item);
            }
            if (page.next_cursor) panel.appendChild(h('button', { type:'button', text:'Next reports', onclick:()=>void loadReports(page.next_cursor) }));
          } catch(error) { message(c.errorMessage(error),true); }
        }
        function selectedPayload() {
          const values = {};
          for (const [key] of BUILDINGS) values[key] = !!wrap.querySelector(`[data-building-chat="${key}"]`)?.checked;
          return { chat_enabled: values };
        }
        async function propose() {
          const reason = String(wrap.querySelector('[data-building-reason]')?.value || '').trim();
          if (!c.validReason(reason)) { message('Enter a reason of 5–300 characters.', true); return; }
          try {
            pendingReason = reason;
            proposal = await c.rpc('imap_admin_config_propose', {
              p_domain: 'buildings', p_payload: selectedPayload(), p_base_version_id: current.version_id,
              p_reason: reason, p_request_id: c.newRequestId(),
            });
            render();
            message('Proposal saved. Confirm it to change chat availability.');
          } catch (error) { message(c.errorMessage(error), true); }
        }
        async function apply() {
          const reason = String(wrap.querySelector('[data-building-reason]')?.value || '').trim();
          if (!c.validReason(reason)) { message('Enter a reason of 5–300 characters.', true); return; }
          try {
            await c.rpc('imap_admin_config_apply', {
              p_proposal_id: proposal.proposal_id, p_reason: reason, p_request_id: c.newRequestId(),
            });
            current = await c.rpc('imap_admin_config_get', { p_domain: 'buildings' });
            proposal = null;
            pendingReason = '';
            render();
            message('Building chat settings applied.');
          } catch (error) { message(c.errorMessage(error), true); }
        }
        render();
      },
    };
  }

  const exported = { buildingsSection, BUILDINGS };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  if (typeof window !== 'undefined' && window.TyrannyIMapAdmin) window.TyrannyIMapAdmin.registerSection(buildingsSection());
})(typeof window !== 'undefined' ? window : globalThis);
