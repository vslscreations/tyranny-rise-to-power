/*
 * iMap Control Center — Community billboard management section (Phase 10, owner only).
 * Management changes use server RPCs from migration 20261202000040 (authorized, audited,
 * idempotent and version-checked). Image bytes use the owner-scoped Storage bucket and attachment
 * RPC. Internal destinations are limited to server-approved catalog entries; presidential changes
 * and purchased ads remain unavailable.
 */
(function (root) {
  'use strict';

  const KINDS = [['announcement', 'Announcement'], ['promotion', 'Promotion'], ['event', 'Community event'], ['employment', 'Now hiring']];
  const LIMITS = { title: 40, body: 120 };
  const DESTINATIONS = [
    ['app', 'FakeBook', 'social'], ['app', 'Contacts', 'associates'], ['app', 'Messages', 'messages'],
    ['app', 'MoneyTree', 'moneytree'], ['app', 'MyLife', 'mylife'], ['app', 'Store', 'store'],
    ['app', 'LUCKY 7', 'lucky7'], ['app', 'Local News', 'localnews'], ['app', 'Voting booth', 'voting'],
    ['app', 'Tutorial', 'tutorial'], ['building', 'Presidential Tower', 'townhall'],
    ['building', 'Community Park', 'park'], ['building', 'Club Tyranny', 'nightclub'], ['building', 'Apartment Building', 'apartments'],
  ];

  /* ---------- pure helpers (tested) ---------- */
  // <input type="datetime-local"> value (local time) ⇄ ISO UTC.
  function toLocalInput(iso) {
    if (!iso) return '';
    const d = new Date(iso); if (isNaN(d)) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function fromLocalInput(v) {
    if (!v) return null;
    const d = new Date(v); return isNaN(d) ? undefined : d.toISOString();
  }
  // Client-side checks mirror the server (the server remains authoritative).
  function validateDraft(d) {
    const errors = [];
    const title = String(d.title ?? ''), body = String(d.body ?? '');
    if (!KINDS.some(([k]) => k === d.kind)) errors.push('Choose an advertisement type.');
    if (!title.trim() || title !== title.trim() || title.length > LIMITS.title) errors.push('Title must be 1–40 characters with no leading or trailing spaces.');
    if (body !== body.trim() || body.length > LIMITS.body) errors.push('Text must be at most 120 characters with no leading or trailing spaces.');
    if (/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/.test(title + body)) errors.push('Text contains characters that are not allowed.');
    const s = fromLocalInput(d.starts), e = d.ends ? fromLocalInput(d.ends) : null;
    if (!s) errors.push('Choose a valid start time.');
    if (e === undefined) errors.push('Choose a valid end time.');
    if (s && e && new Date(e) <= new Date(s)) errors.push('The end time must be after the start time.');
    return { ok: errors.length === 0, errors, fields: { kind: d.kind, title, body, starts_at: s, ends_at: e ?? null } };
  }
  // Only changed fields are sent on edit.
  function diffFields(ad, fields) {
    const out = {};
    for (const k of ['kind', 'title', 'body']) if (fields[k] !== ad[k]) out[k] = fields[k];
    const same = (a, b) => (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null);
    if (!same(fields.starts_at, ad.starts_at)) out.starts_at = fields.starts_at;
    if (!same(fields.ends_at, ad.ends_at)) out.ends_at = fields.ends_at;
    return out;
  }
  function moved(ids, index, delta) {
    const j = index + delta;
    if (j < 0 || j >= ids.length) return null;
    const out = ids.slice(); [out[index], out[j]] = [out[j], out[index]]; return out;
  }
  async function uploadAndAttachImage({ storage, rpc, ad, variant, file, reason, newRequestId, prepare }) {
    if (!storage || typeof storage.upload !== 'function' || typeof storage.remove !== 'function') throw new Error('Billboard image storage is unavailable.');
    const processImage = prepare || (root.TyrannyBillboards && root.TyrannyBillboards.prepareBillboardImage);
    if (typeof processImage !== 'function') throw new Error('Image processing is unavailable in this browser.');
    const prepared = await processImage(file);
    const extensions = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' };
    if (!prepared || !prepared.blob || prepared.blob.size < 1 || prepared.blob.size > 524288
        || extensions[prepared.type] !== prepared.extension) throw new Error('The processed image is invalid or larger than 512 KB.');
    const path = `ads/${newRequestId()}.${prepared.extension}`;
    const uploaded = await storage.upload(path, prepared.blob, { contentType: prepared.type, upsert: false, cacheControl: '31536000' });
    if (uploaded && uploaded.error) throw uploaded.error;
    try {
      const result = await rpc('imap_admin_ad_attach_image', {
        p_id: ad.id, p_expected_version: ad.version, p_variant: variant, p_image_path: path,
        p_reason: reason, p_request_id: newRequestId(),
      });
      return { result, path };
    } catch (error) {
      try { await storage.remove([path]); } catch { /* the attachment error is the actionable failure */ }
      throw error;
    }
  }
  const STATUS = { live: 'Live', scheduled: 'Scheduled', disabled: 'Disabled', expired: 'Expired' };

  function billboardsSection() {
    return {
      id: 'billboards',
      async render(c, mount) {
        const { h } = c;
        const wrap = h('div', { class: 'imap-admin-section', 'data-section-body': 'billboards' });
        mount.appendChild(wrap);
        const msg = h('p', { class: 'imap-admin-msg', role: 'status' });
        let state = null;
        const listReason = h('input', { name: 'list-reason', maxlength: 300, 'aria-label': 'Reason for list changes', placeholder: 'Reason for reorder / enable / disable / delete (required)' });

        function say(text, isError) { msg.textContent = text; msg.setAttribute('data-error', isError ? '1' : '0'); }
        async function act(fn, args, done) {
          try {
            const r = await c.rpc(fn, { ...args, p_request_id: c.newRequestId() });
            say(done); c.refreshPublicBillboards(); await reload(); return r;
          } catch (e) { say(c.errorMessage(e), true); if (e && e.code === '40001') await reload(); return null; }
        }

        function preview(fields) {
          const NS = 'http://www.w3.org/2000/svg';
          const svg = c.doc.createElementNS(NS, 'svg');
          svg.setAttribute('viewBox', '0 0 144 98'); svg.setAttribute('class', 'imap-admin-preview'); svg.setAttribute('role', 'img');
          svg.setAttribute('aria-label', 'Billboard preview');
          const add = (tag, attrs, text) => { const n = c.doc.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); if (text != null) n.textContent = text; svg.appendChild(n); return n; };
          add('rect', { x: 0, y: 0, width: 144, height: 98, rx: 3, fill: '#2a2470' });
          const wrapText = (root.TyrannyBillboards && root.TyrannyBillboards.wrap) || ((t, n, m) => [t.slice(0, n)].slice(0, m));
          const kind = (KINDS.find(([k]) => k === fields.kind) || [, ''])[1].toUpperCase();
          add('text', { x: 72, y: 16, 'text-anchor': 'middle', 'font-size': 8, 'font-weight': 800, fill: '#ffe27a' }, kind);
          const tl = wrapText(fields.title || ' ', 20, 2);
          tl.forEach((l, i) => add('text', { x: 72, y: 30 + i * 15, 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 800, fill: '#fff' }, l));
          if (fields.body) wrapText(fields.body, 26, 2).forEach((l, i) => add('text', { x: 72, y: 34 + tl.length * 15 + i * 12, 'text-anchor': 'middle', 'font-size': 10, fill: '#e6dcff' }, l));
          return svg;
        }

        function editor(ad) {
          const f = {
            kind: h('select', { name: 'kind', 'aria-label': 'Type' }, ...KINDS.map(([k, l]) => { const o = h('option', { value: k, text: l }); if ((ad ? ad.kind : 'announcement') === k) o.setAttribute('selected', ''); return o; })),
            title: h('input', { name: 'title', maxlength: LIMITS.title, 'aria-label': 'Title', value: ad ? ad.title : '' }),
            body: h('input', { name: 'body', maxlength: LIMITS.body, 'aria-label': 'Text', value: ad ? ad.body : '' }),
            starts: h('input', { name: 'starts', type: 'datetime-local', 'aria-label': 'Starts', value: toLocalInput(ad ? ad.starts_at : new Date().toISOString()) }),
            ends: h('input', { name: 'ends', type: 'datetime-local', 'aria-label': 'Ends (optional)', value: toLocalInput(ad && ad.ends_at) }),
            reason: h('input', { name: 'reason', maxlength: 300, 'aria-label': 'Reason for this change', placeholder: 'Reason (required)' }),
          };
          f.kind.value = ad ? ad.kind : 'announcement';
          const read = () => validateDraft({ kind: f.kind.value, title: f.title.value, body: f.body.value, starts: f.starts.value, ends: f.ends.value });
          const pv = h('div', { class: 'imap-admin-preview-box' });
          const refreshPreview = () => { while (pv.firstChild) pv.removeChild(pv.firstChild); pv.appendChild(preview(read().fields)); };
          for (const k of ['kind', 'title', 'body']) f[k].addEventListener('input', refreshPreview);
          refreshPreview();
          const submit = h('button', { type: 'button', class: 'imap-admin-btn primary', text: ad ? 'Save changes' : 'Create (disabled)', onclick: async () => {
            const v = read(); const reason = c.validReason(f.reason.value);
            if (!v.ok) return say(v.errors.join(' '), true);
            if (!reason) return say('Enter a reason of 5–300 characters.', true);
            if (!ad) {
              await act('imap_admin_ad_create', { p_ad: v.fields, p_enabled: false, p_reason: reason }, 'Advertisement created. It stays disabled until you enable it.');
            } else {
              const changes = diffFields(ad, v.fields);
              if (!Object.keys(changes).length) return say('Nothing changed.');
              await act('imap_admin_ad_update', { p_id: ad.id, p_expected_version: ad.version, p_changes: changes, p_reason: reason }, 'Saved.');
            }
          } });
          return h('form', { class: 'imap-admin-form', 'data-editor': ad ? ad.id : 'new', onsubmit: (e) => e.preventDefault() },
            h('label', { text: 'Type' }), f.kind, h('label', { text: 'Title' }), f.title, h('label', { text: 'Text' }), f.body,
            h('label', { text: 'Starts' }), f.starts, h('label', { text: 'Ends (optional)' }), f.ends,
            h('label', { text: 'Reason' }), f.reason, pv, submit);
        }

        function row(ad, i, ids) {
          const reasonFor = () => { const r = c.validReason(listReason.value); if (!r) say('Enter a reason (5–300 characters) above the list first.', true); return r; };
          const btn = (text, onclick, disabled) => h('button', { type: 'button', class: 'imap-admin-btn', text, onclick, disabled: disabled || null });
          const imageControl = (variant, imagePath) => {
            const label = variant === 'day' ? 'Day' : 'Night';
            const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', 'aria-label': `${label} billboard image` });
            const attach = btn(`Upload ${label.toLowerCase()} image`, async () => {
              const reason = reasonFor(), file = input.files && input.files[0];
              if (!reason) return;
              if (!file) return say(`Choose a ${label.toLowerCase()} image first.`, true);
              try {
                await uploadAndAttachImage({ storage: c.storage, rpc: c.rpc, ad, variant, file, reason, newRequestId: c.newRequestId });
                say(`${label} billboard image saved.`); c.refreshPublicBillboards(); await reload();
              } catch (error) { say(c.errorMessage(error), true); }
            }, !c.storage || (variant === 'night' && !ad.image_path));
            const remove = btn(`Remove ${label.toLowerCase()} image`, async () => {
              const reason = reasonFor(); if (!reason) return;
              try {
                await c.rpc('imap_admin_ad_attach_image', {
                  p_id: ad.id, p_expected_version: ad.version, p_variant: variant, p_image_path: null,
                  p_reason: reason, p_request_id: c.newRequestId(),
                });
                say(`${label} billboard image removed.`); c.refreshPublicBillboards(); await reload();
              } catch (error) { say(c.errorMessage(error), true); if (error && error.code === '40001') await reload(); }
            }, !imagePath);
            return h('div', { class: 'imap-admin-image-control', 'data-image-variant': variant },
              h('strong', { text: `${label} artwork: ${imagePath ? 'set' : 'not set'}` }), input, attach, remove);
          };
          const destination = h('select', { 'aria-label': `Destination for ${ad.title}`, 'data-destination': ad.id },
            h('option', { value: 'none:', text: 'No destination' }),
            ...(state.destination_options ? Object.values(state.destination_options).flat().map(d => [d.type, d.name, d.key]) : DESTINATIONS).map(([type, name, key]) => {
              const option = h('option', { value: `${type}:${key}`, text: name });
              if (ad.destination_type === type && ad.destination_key === key) option.setAttribute('selected', '');
              return option;
            }));
          destination.value = ad.destination_type && ad.destination_key ? `${ad.destination_type}:${ad.destination_key}` : 'none:';
          return h('li', { class: 'imap-admin-ad', 'data-ad': ad.id, 'data-status': ad.status },
            h('div', { class: 'imap-admin-ad-head' },
              h('strong', { text: ad.title }), h('span', { class: `imap-admin-status ${ad.status}`, text: STATUS[ad.status] || ad.status })),
            ad.body ? h('div', { class: 'imap-admin-ad-body', text: ad.body }) : null,
            h('div', { class: 'imap-admin-ad-time', text: `${new Date(ad.starts_at).toLocaleString()} → ${ad.ends_at ? new Date(ad.ends_at).toLocaleString() : 'no end'}` }),
            h('div', { class: 'imap-admin-ad-actions' },
              destination,
              btn('Save destination', async () => {
                const r = reasonFor(); if (!r) return;
                const [type, key] = destination.value.split(':');
                await act('imap_admin_ad_destination_set', { p_id: ad.id, p_expected_version: ad.version,
                  p_type: type, p_key: key || null, p_reason: r }, 'Destination saved.');
              }),
              btn('↑', async () => { const r = reasonFor(); const n = moved(ids, i, -1); if (r && n) await act('imap_admin_ads_reorder', { p_ids: n, p_list_etag: state.list_etag, p_reason: r }, 'Order saved.'); }, i === 0),
              btn('↓', async () => { const r = reasonFor(); const n = moved(ids, i, 1); if (r && n) await act('imap_admin_ads_reorder', { p_ids: n, p_list_etag: state.list_etag, p_reason: r }, 'Order saved.'); }, i === ids.length - 1),
              btn(ad.enabled ? 'Disable' : 'Enable', async () => { const r = reasonFor(); if (r) await act('imap_admin_ad_set_enabled', { p_id: ad.id, p_expected_version: ad.version, p_enabled: !ad.enabled, p_reason: r }, ad.enabled ? 'Disabled.' : 'Enabled.'); }),
              btn('Edit', () => { const old = wrap.querySelector('[data-editor]'); if (old) old.parentNode.removeChild(old); wrap.appendChild(editor(ad)); }),
              btn('Delete', async () => { const r = reasonFor(); if (r) await act('imap_admin_ad_delete', { p_id: ad.id, p_expected_version: ad.version, p_reason: r }, 'Deleted.'); })),
            h('div', { class: 'imap-admin-images' }, imageControl('day', ad.image_path), imageControl('night', ad.image_path_night)));
        }

        function externalEditor(item = null) {
          const form = h('form', { class: 'imap-admin-editor', 'data-external-editor': item?.key || 'new' });
          const key = h('input', { name: 'external-key', value: item?.key || '', maxlength: 48, required: true, 'aria-label': 'Stable website key', placeholder: 'Stable key, e.g. city-help' });
          if (item) key.setAttribute('readonly', '');
          const name = h('input', { name: 'external-name', value: item?.name || '', maxlength: 80, required: true, 'aria-label': 'Website name', placeholder: 'Website name' });
          const url = h('input', { name: 'external-url', value: item?.url || '', maxlength: 2048, type: 'url', required: true, 'aria-label': 'Approved HTTPS URL', placeholder: 'https://approved.example/' });
          const enabled = h('input', { name: 'external-enabled', type: 'checkbox', checked: item?.enabled === true });
          const reason = h('input', { name: 'external-reason', maxlength: 300, required: true, 'aria-label': 'Website approval reason', placeholder: 'Reason for approving or disabling this website' });
          form.appendChild(h('strong', { text: item ? `${item.name} · version ${item.version}` : 'Approve a website destination' }));
          for (const node of [key, name, url, h('label', {}, enabled, h('span', { text: 'Allow this website' })), reason]) form.appendChild(node);
          form.appendChild(h('button', { type: 'submit', text: item ? 'Save website approval' : 'Create website approval' }));
          form.addEventListener('submit', async (event) => {
            event.preventDefault(); const why = c.validReason(reason.value);
            if (!why) return say('A reason of 5–300 characters is required.', true);
            await act('imap_admin_external_destination_save', { p_key: key.value, p_name: name.value, p_url: url.value,
              p_enabled: enabled.checked, p_expected_version: item?.version || 0, p_reason: why }, 'Website approval saved.');
          });
          return form;
        }

        async function reload() {
          try { state = await c.rpc('imap_admin_ads_list'); }
          catch (e) { say(c.errorMessage(e), true); return; }
          while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
          wrap.appendChild(h('h3', { text: 'Community billboard' }));
          wrap.appendChild(h('p', { class: 'imap-admin-note', text: `Ads rotate every ${state.rotation_seconds} seconds in this order. New ads start disabled. Images are cropped to the billboard ratio and limited to 512 KB. Choose an available in-game destination or an owner-approved website. Website links are checked again when opened.` }));
          wrap.appendChild(msg);
          wrap.appendChild(listReason);
          const ids = state.ads.map((a) => a.id);
          const list = h('ol', { class: 'imap-admin-ads' }, ...state.ads.map((a, i) => row(a, i, ids)));
          if (!state.ads.length) list.appendChild(h('li', { class: 'imap-admin-empty', text: 'No advertisements yet. The billboard shows its placeholder.' }));
          wrap.appendChild(list);
          wrap.appendChild(h('h4', { text: 'New advertisement' }));
          wrap.appendChild(editor(null));
          if (Array.isArray(state.external_destinations)) {
            wrap.appendChild(h('h4', { text: 'Approved website destinations' }));
            wrap.appendChild(h('p', { class: 'imap-admin-note', text: 'Only the owner can approve websites. A changed URL affects every ad using its stable key. Disabling a website blocks new navigation immediately. No websites are approved by default.' }));
            for (const item of state.external_destinations) wrap.appendChild(externalEditor(item));
            wrap.appendChild(externalEditor());
          }
        }
        await reload();
      },
    };
  }

  const exported = { billboardsSection, validateDraft, diffFields, moved, toLocalInput, fromLocalInput, uploadAndAttachImage, KINDS };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  if (typeof window !== 'undefined' && window.TyrannyIMapAdmin) window.TyrannyIMapAdmin.registerSection(billboardsSection());
})(typeof window !== 'undefined' ? window : globalThis);
