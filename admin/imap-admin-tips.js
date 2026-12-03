/* iMap Control Center — Tips & Tricks. The owner creates, edits, enables/disables, archives (and
 * restores) and reorders the tips shown in the iMap carousel, and previews the published carousel.
 * Every change needs a reason (5–300 characters), carries a request id (a retried save applies once),
 * is checked against the tip's revision and is written to the owner audit history (domain 'tips').
 * Tips are plain text: < and > are refused here and by the server, and everything is set with
 * textContent.
 */
(function (root) {
  'use strict';

  const TITLE_MAX = 60, BODY_MAX = 240;

  // Validates one tip form; returns trimmed values or throws a readable message.
  function tipValues(form) {
    const title = String(form.title || '').trim(), body = String(form.body || '').trim();
    if (!title || title.length > TITLE_MAX) throw new Error(`Enter a title of 1–${TITLE_MAX} characters.`);
    if (!body || body.length > BODY_MAX) throw new Error(`Enter tip text of 1–${BODY_MAX} characters.`);
    if (/[<>]/.test(title) || /[<>]/.test(body)) throw new Error('Tips are plain text: remove < and >.');
    return { title, body };
  }
  function tipSaveArgs(tip, form, reason, requestId) {
    const v = tipValues(form);
    return { p_id: tip?.id || null, p_revision: tip?.revision ?? null, p_title: v.title, p_body: v.body,
      p_enabled: !!form.enabled, p_archived: !!form.archived, p_reason: reason, p_request_id: requestId };
  }
  // Moves id one place up (-1) or down (+1) among the active tips; returns the new id order.
  function moveOrder(ids, id, delta) {
    const list = ids.slice(), i = list.indexOf(id), j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return list;
    [list[i], list[j]] = [list[j], list[i]];
    return list;
  }

  function tipsSection() {
    return {
      id: 'tips',
      async render(c, mount) {
        const { h } = c;
        const wrap = h('div', { class: 'imap-admin-section', 'data-section-body': 'tips' });
        mount.appendChild(wrap);
        let tips = await c.rpc('imap_admin_tips_get');
        let editing = null;            // tip id, 'new', or null
        let pending = null;            // { key, id } reused when a save is retried after a network failure
        const message = h('p', { class: 'imap-admin-msg', role: 'status' });
        const requestFor = (key) => { if (pending?.key !== key) pending = { key, id: c.newRequestId() }; return pending.id; };
        const fail = (text) => { message.textContent = text; message.setAttribute('data-error', '1'); };
        const field = (label, input) => h('label', { class: 'imap-admin-field' }, h('span', { text: label }), input);
        // One reason box for list actions (reorder, enable/disable, archive, restore); kept across re-renders.
        const listReason = h('input', { type: 'text', maxlength: 300, placeholder: 'Reason for list changes (5–300 characters)', 'data-tip-list-reason': '' });
        const listWhy = () => { const why = c.validReason(listReason.value); if (!why) fail('Enter a reason of 5–300 characters in “Reason for list changes”.'); return why; };

        async function run(key, fn, ok) {
          message.removeAttribute('data-error');
          try {
            await fn(requestFor(key));
            pending = null; editing = null; listReason.value = '';
            tips = await c.rpc('imap_admin_tips_get');
            render();
            message.textContent = ok;
          } catch (error) {
            if (error && error.code) pending = null;
            fail(c.errorMessage(error));
          }
        }

        function preview(active) {
          const box = h('div', { class: 'imap-admin-tips-preview', 'data-tips-preview': '' });
          if (!active.length) { box.appendChild(h('p', { class: 'imap-admin-note', text: 'No published tips: the carousel is hidden in iMap.' })); return box; }
          let i = 0;
          const title = h('b'), text = h('span'), pos = h('small');
          const paint = () => { title.textContent = `${active[i].title} `; text.textContent = active[i].body; pos.textContent = ` ${i + 1} / ${active.length}`; };
          box.append(
            h('button', { type: 'button', class: 'imap-admin-btn', text: '‹', 'aria-label': 'Previous tip', onclick: () => { i = (i + active.length - 1) % active.length; paint(); } }),
            h('div', { class: 'imap-admin-tips-preview-body' }, title, text, pos),
            h('button', { type: 'button', class: 'imap-admin-btn', text: '›', 'aria-label': 'Next tip', onclick: () => { i = (i + 1) % active.length; paint(); } }));
          paint();
          return box;
        }

        function editor(tip) {
          const title = h('input', { type: 'text', maxlength: TITLE_MAX, value: tip?.title || '', 'data-tip-title': '' });
          const body = h('textarea', { rows: 3, maxlength: BODY_MAX, 'data-tip-body': '' }); body.value = tip?.body || '';
          const enabled = h('input', { type: 'checkbox', 'data-tip-enabled': '' }); enabled.checked = tip ? !!tip.enabled : true;
          const reason = h('input', { type: 'text', maxlength: 300, placeholder: 'Reason for this change (5–300 characters)', 'data-tip-reason': '' });
          const save = h('button', { type: 'button', class: 'imap-admin-btn imap-admin-btn-primary', text: tip ? 'Save tip' : 'Create tip', 'data-tip-save': '',
            onclick: () => {
              const why = c.validReason(reason.value);
              if (!why) { fail('Enter a reason of 5–300 characters.'); return; }
              let args;
              try { args = tipSaveArgs(tip, { title: title.value, body: body.value, enabled: enabled.checked, archived: !!tip?.archived }, why, null); }
              catch (error) { fail(error.message); return; }
              save.disabled = true;
              void run(`save:${tip?.id || 'new'}`, (rid) => c.rpc('imap_admin_tip_save', { ...args, p_request_id: rid }), tip ? 'Tip saved.' : 'Tip created.')
                .finally(() => { save.disabled = false; });
            } });
          const cancel = h('button', { type: 'button', class: 'imap-admin-btn', text: 'Cancel', onclick: () => { editing = null; pending = null; render(); } });
          return h('div', { class: 'imap-admin-tip-editor', 'data-tip-editor': tip?.id || 'new' },
            field('Title', title), field('Tip text (one sentence)', body),
            h('label', { class: 'imap-admin-field imap-admin-check' }, enabled, h('span', { text: 'Enabled (shown to citizens)' })),
            field('Reason', reason), h('div', { class: 'imap-admin-row' }, save, cancel));
        }

        function quickAction(tip, label, form, ok, key) {
          return h('button', { type: 'button', class: 'imap-admin-btn', text: label, [`data-tip-${key}`]: tip.id, onclick: () => {
            const why = listWhy(); if (!why) return;
            void run(`${key}:${tip.id}`, (rid) => c.rpc('imap_admin_tip_save', tipSaveArgs(tip, { title: tip.title, body: tip.body, ...form }, why, rid)), ok);
          } });
        }

        function render() {
          while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
          const active = tips.filter((t) => !t.archived), archived = tips.filter((t) => t.archived);
          const published = active.filter((t) => t.enabled);
          wrap.appendChild(h('h3', { text: 'Tips & Tricks' }));
          wrap.appendChild(h('p', { class: 'imap-admin-note', text: `${published.length} published · ${active.length - published.length} disabled · ${archived.length} archived. Citizens see published tips in this order above Go for a Walk.` }));
          wrap.appendChild(h('h4', { text: 'Published carousel preview' }));
          wrap.appendChild(preview(published));
          wrap.appendChild(h('div', { class: 'imap-admin-row' },
            h('button', { type: 'button', class: 'imap-admin-btn imap-admin-btn-primary', text: 'New tip', 'data-tip-new': '', onclick: () => { editing = 'new'; pending = null; render(); } })));
          if (editing === 'new') wrap.appendChild(editor(null));

          wrap.appendChild(field('Reason for list changes', listReason));
          const ids = active.map((t) => t.id);
          const list = h('ol', { class: 'imap-admin-tip-list' });
          active.forEach((tip, i) => {
            const move = (delta) => h('button', { type: 'button', class: 'imap-admin-btn', text: delta < 0 ? '↑' : '↓', disabled: (delta < 0 ? i === 0 : i === active.length - 1) || null,
              'aria-label': `Move “${tip.title}” ${delta < 0 ? 'up' : 'down'}`, [`data-tip-move-${delta < 0 ? 'up' : 'down'}`]: tip.id, onclick: () => {
                const why = listWhy(); if (!why) return;
                const order = moveOrder(ids, tip.id, delta);
                void run(`order:${order.join(',')}`, (rid) => c.rpc('imap_admin_tips_reorder', { p_order: order, p_reason: why, p_request_id: rid }), 'Order saved.');
              } });
            const item = h('li', { class: 'imap-admin-tip', 'data-tip': tip.id },
              h('div', { class: 'imap-admin-tip-copy' }, h('b', { text: tip.title }), h('span', { text: tip.body }),
                h('small', { text: `${tip.enabled ? 'Enabled' : 'Disabled'} · revision ${tip.revision}` })),
              h('div', { class: 'imap-admin-row' }, move(-1), move(1),
                h('button', { type: 'button', class: 'imap-admin-btn', text: 'Edit', 'data-tip-edit': tip.id, onclick: () => { editing = tip.id; pending = null; render(); } }),
                quickAction(tip, tip.enabled ? 'Disable' : 'Enable', { enabled: !tip.enabled, archived: false }, tip.enabled ? 'Tip disabled.' : 'Tip enabled.', 'toggle'),
                quickAction(tip, 'Archive', { enabled: tip.enabled, archived: true }, 'Tip archived.', 'archive')));
            if (editing === tip.id) item.appendChild(editor(tip));
            list.appendChild(item);
          });
          wrap.appendChild(list);
          if (archived.length) {
            wrap.appendChild(h('h4', { text: 'Archived' }));
            wrap.appendChild(h('ul', { class: 'imap-admin-tip-list' }, ...archived.map((tip) => h('li', { class: 'imap-admin-tip is-archived', 'data-tip': tip.id },
              h('div', { class: 'imap-admin-tip-copy' }, h('b', { text: tip.title }), h('span', { text: tip.body })),
              quickAction(tip, 'Restore', { enabled: false, archived: false }, 'Tip restored (disabled until you enable it).', 'restore')))));
          }
          wrap.appendChild(message);
        }
        render();
      },
    };
  }

  const exported = { tipsSection, tipValues, tipSaveArgs, moveOrder, TITLE_MAX, BODY_MAX };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  if (typeof window !== 'undefined' && window.TyrannyIMapAdmin) window.TyrannyIMapAdmin.registerSection(tipsSection());
})(typeof window !== 'undefined' ? window : globalThis);
