/* iMap Control Center — audited building chat settings. */
(function (root) {
  'use strict';

  const BUILDINGS = [
    ['townhall', 'Presidential Tower'],
    ['nightclub', 'Nightclub'],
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
          wrap.appendChild(h('label', { class: 'imap-admin-field' }, h('span', { text: 'Reason for this change' }),
            h('input', { type: 'text', maxlength: 300, 'data-building-reason': '', value: pendingReason })));
          if (proposal) {
            wrap.appendChild(h('p', { class: 'imap-admin-note', text: 'Review the proposed chat settings, then confirm to apply.' }));
            wrap.appendChild(h('button', { type: 'button', class: 'imap-admin-btn primary', 'data-building-apply': '', text: 'Confirm and apply', onclick: () => void apply() }));
          } else {
            wrap.appendChild(h('button', { type: 'button', class: 'imap-admin-btn primary', 'data-building-propose': '', text: 'Review change', onclick: () => void propose() }));
          }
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
