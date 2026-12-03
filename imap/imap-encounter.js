/*
 * iMap — encounter interface (Phase 3C).
 *
 * Data-driven: everything shown comes from the server's encounter object
 * (imap_get_encounter / imap_take_step / imap_resolve_encounter, migration 0051).
 * There is no scenario-specific logic here, and outcomes are never decided in the browser.
 *
 *   createEncounterController(...)  state machine: load, present, select, confirm (idempotent,
 *                                   request id kept in sessionStorage per auth user), retry,
 *                                   cross-device resolution, acknowledge.
 *   createEncounterView(...)        DOM for the controller's view (portrait-first sheet).
 *   resolveArtwork(manifest, enc)   optional encounter / category artwork with graceful fallback.
 *
 * Exports module.exports for Node tests, or window.TyrannyIMapEncounter in the browser.
 */
(function (root) {
  'use strict';

  const BUSINESS_ERRORS = new Set(['28000', 'P0002', '22023', '42501', 'PGRST202']);
  const isBusinessError = (e) => {
    const code = String(e?.code || '');
    if (BUSINESS_ERRORS.has(code)) return true;
    return /^[0-9A-Z]{5}$/.test(code) && !/^(08|40|53|57)/.test(code);
  };

  const CATEGORY = {
    trivia:    { label: 'Trivia & Pop Culture',  glyph: '?' },
    moral:     { label: 'Moral Dilemma',         glyph: '⚖' },
    rare:      { label: 'Rare Encounter',        glyph: '✦' },
    moneytree: { label: 'MoneyTree',             glyph: '♣' },
    financial: { label: 'Financial Opportunity', glyph: '$' },
    crime:     { label: 'Crime',                 glyph: '!' },
    social:    { label: 'Social',                glyph: '☺' },
  };
  const categoryInfo = (key) => CATEGORY[key] || { label: 'Encounter', glyph: '•' };

  /* ------------------------------------------------------------------ controller */
  function createEncounterController(o) {
    const setTimer = o.setTimer || ((f, ms) => setTimeout(f, ms));
    const clearTimer = o.clearTimer || ((t) => clearTimeout(t));
    let user = null, gen = 0;
    let phase = 'hidden';        // hidden | loading | open | submitting | outcome | error
    let enc = null;              // server encounter object being shown
    let selected = null;
    let draft = '';
    let error = null;            // { kind: 'connection' | 'unavailable' | 'invalid', text }
    let elsewhere = false;       // resolved by another tab/device
    let retryTimer = null, retryDelay = 2000, loading = null;
    let expected = false;        // the walk says an encounter is open (so an error must be shown)

    const key = () => `tyranny_imap_pending_resolve:${user}`;
    const readPending = () => { try { const v = o.storage.getItem(key()); return v ? JSON.parse(v) : null; } catch { return null; } };
    const writePending = (p) => { try { if (p) o.storage.setItem(key(), JSON.stringify(p)); else o.storage.removeItem(key()); } catch { /* storage unavailable */ } };

    function view() {
      return {
        phase, encounter: enc, selected, draft, error, resolvedElsewhere: elsewhere,
        submitting: phase === 'submitting',
        canConfirm: phase === 'open' && !!selected,
        canSubmitMoneyTree: phase === 'open' && enc?.kind === 'moneytree'
          && draft.trim().split(/\s+/).filter(Boolean).length >= 25
          && draft.length <= 4000,
        active: phase !== 'hidden',
        blocking: !!enc && enc.status === 'open',
      };
    }
    function emit() { try { o.onChange?.(view()); } catch (e) { console.error('[iMap encounter] render failed', e); } }
    async function call(name, args) {
      const res = await o.rpc(name, args);
      if (res?.error) throw res.error;
      if (res?.data == null) throw Object.assign(new Error('Empty response'), { code: 'EMPTY' });
      return res.data;
    }
    function scheduleRetry(fn) {
      clearTimer(retryTimer);
      const g = gen;
      retryTimer = setTimer(() => { if (g === gen) return fn(); return null; }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30000);
    }
    function showOutcome(e, byOtherDevice) {
      enc = e; phase = 'outcome'; selected = e?.choice_key || null; error = null; elsewhere = !!byOtherDevice;
    }

    async function send(p) {
      const g = gen;
      phase = 'submitting'; error = null; selected = p.choiceKey; emit();
      try {
        const r = p.kind === 'moneytree'
          ? await call('submit_imap_moneytree_encounter_contribution', {
            p_encounter_id: p.encounterId,
            p_content: p.content,
            p_submission_request_id: p.requestId,
          })
          : await call('imap_resolve_encounter', { p_encounter_id: p.encounterId, p_request_id: p.requestId, p_choice_key: p.choiceKey });
        if (g !== gen) return null;
        retryDelay = 2000;
        if (r.result === 'resolved' || r.result === 'replayed') {
          writePending(null); showOutcome(r.encounter, false);
        } else if (r.result === 'already_resolved') {
          writePending(null); showOutcome(r.encounter, true);
        } else if (r.result === 'invalid_choice') {
          writePending(null); enc = r.encounter || enc; phase = 'open'; selected = null;
          error = { kind: 'invalid', text: 'That choice is not available. Please choose again.' };
        } else if (r.result === 'insufficient_funds' || r.result === 'no_recipient' || r.result === 'choice_locked') {
          writePending(null); enc = r.encounter || enc; phase = 'open'; selected = null;
          error = { kind: 'invalid', text: r.result === 'insufficient_funds' ? 'You need at least $50 to give a gift. Choose another option.'
            : r.result === 'no_recipient' ? 'There is no eligible citizen to receive a gift. Choose another option.'
            : 'Scam a Citizen is locked. It unlocks once you acquire the Criminal Handbook.' };
        } else if (r.result === 'question_unavailable') {
          writePending(null); enc = r.encounter || enc; phase = 'error';
          error = { kind: 'unavailable', text: 'This MoneyTree question is unavailable. Walking remains paused while it is reviewed.' };
        } else { // not_found or anything unexpected: the server state wins
          writePending(null); phase = 'hidden'; enc = null;
          emit(); await load(); return r.result;
        }
        try { o.onResolved?.(r); } catch (e) { console.error(e); }
        return r.result;
      } catch (e) {
        if (g !== gen) return null;
        if (p.kind === 'moneytree' && String(e?.code || '') === '23514') {
          writePending(null); phase = 'open'; draft = p.content;
          error = { kind: 'invalid', text: 'MoneyTree could not accept this response. Check the 25-word minimum, avoid duplicate content, and wait for the two-minute contribution cooldown if one applies.' };
        } else if (isBusinessError(e)) {
          writePending(null); phase = 'error';
          error = { kind: 'unavailable', text: 'This encounter cannot be resolved right now.' };
        } else {
          // Keep the same request id: if the first attempt reached the server, the retry is replayed.
          phase = 'error';
          error = { kind: 'connection', text: 'Connection problem. Your choice will be sent again.' };
          scheduleRetry(() => { const q = readPending(); if (q) return send(q); return null; });
        }
        return 'error';
      } finally {
        if (g === gen) emit();
      }
    }

    function load() {
      if (!user) return Promise.resolve();
      if (loading) return loading;
      const g = gen;
      loading = (async () => {
        if (phase === 'hidden') { phase = 'loading'; emit(); }
        try {
          const r = await call('imap_get_encounter');
          if (g !== gen) return;
          retryDelay = 2000;
          const pending = readPending();
          if (r.open) {
            if (enc?.id !== r.open.id || phase === 'loading' || phase === 'hidden' || phase === 'error') {
              enc = r.open; selected = null; error = null; elsewhere = false; phase = 'open';
            }
            if (pending && pending.encounterId === r.open.id && phase !== 'submitting') { loading = null; await send(pending); return; }
            if (pending && pending.encounterId !== r.open.id) writePending(null);
          } else {
            const shown = enc && enc.status === 'open' && (phase === 'open' || phase === 'error' || phase === 'loading');
            if (pending && r.last && r.last.id === pending.encounterId) {
              writePending(null); showOutcome(r.last, r.last.resolve_request_id !== pending.requestId);
            } else if (shown && r.last && r.last.id === enc.id) {
              showOutcome(r.last, true); // resolved (or cancelled) elsewhere while shown here
            } else if (phase !== 'outcome') {
              if (pending) writePending(null);
              phase = 'hidden'; enc = null; selected = null; error = null;
            }
          }
        } catch (e) {
          if (g !== gen) return;
          if (!enc && !expected) {
            // Nothing is known to be open: stay out of the way (walking still works); retry quietly.
            phase = 'hidden'; error = null;
            if (!isBusinessError(e)) scheduleRetry(() => { void load(); });
            return;
          }
          phase = 'error';
          error = isBusinessError(e)
            ? { kind: 'unavailable', text: 'Encounters are unavailable right now.' }
            : { kind: 'connection', text: 'Connection problem. Reconnecting…' };
          if (!isBusinessError(e)) scheduleRetry(() => { void load(); });
        } finally {
          if (g === gen) { loading = null; emit(); }
        }
      })();
      return loading;
    }

    return {
      /** Begin for an auth user (account switches never reuse another account's state). */
      start(authUserId) {
        if (user !== authUserId) { enc = null; selected = null; draft = ''; error = null; elsewhere = false; phase = 'hidden'; }
        this.stop();
        user = authUserId; gen++;
        return load();
      },
      stop() { gen++; clearTimer(retryTimer); retryTimer = null; loading = null; if (phase === 'submitting') phase = enc ? 'open' : 'hidden'; },
      /** A step's response carried a new encounter. */
      present(e) {
        if (!user || !e || e.status !== 'open') return;
        if (phase === 'submitting' || (enc && enc.id === e.id && phase !== 'hidden')) return;
        enc = e; selected = null; draft = ''; error = null; elsewhere = false; phase = 'open'; emit();
      },
      /** Walking state changed (block appeared, moved or disappeared): reconcile with the server. */
      syncBlock(block) {
        if (!user || phase === 'submitting') return Promise.resolve();
        const blockId = block?.kind === 'encounter' ? block.reference_id : null;
        expected = !!blockId;
        if (blockId && (!enc || enc.id !== blockId || phase === 'hidden')) return load();
        if (!blockId && enc && enc.status === 'open') return load();
        return Promise.resolve();
      },
      select(choiceKey) {
        if (phase !== 'open' || !enc?.choices?.some((c) => c.key === choiceKey)) return;
        selected = choiceKey; if (error?.kind === 'invalid') error = null; emit();
      },
      confirm() {
        if (phase !== 'open' || !selected || !enc) return Promise.resolve(null);
        if (readPending()) return Promise.resolve(null);
        const p = { encounterId: enc.id, requestId: o.uuid(), choiceKey: selected };
        writePending(p);
        return send(p);
      },
      setMoneyTreeDraft(value, notify = true) {
        if (phase !== 'open' || enc?.kind !== 'moneytree') return;
        draft = String(value ?? '').slice(0, 4000);
        if (error?.kind === 'invalid') error = null;
        if (notify) emit();
      },
      submitMoneyTree(value = draft) {
        if (phase !== 'open' || enc?.kind !== 'moneytree' || readPending()) return Promise.resolve(null);
        draft = String(value ?? '').trim();
        const words = draft.split(/\s+/).filter(Boolean).length;
        if (words < 25) {
          error = { kind: 'invalid', text: 'Your response must contain at least 25 words.' };
          emit();
          return Promise.resolve('invalid');
        }
        if (draft.length > 4000) {
          error = { kind: 'invalid', text: 'Your response must be 4,000 characters or fewer.' };
          emit();
          return Promise.resolve('invalid');
        }
        const p = { kind: 'moneytree', encounterId: enc.id, requestId: o.uuid(), content: draft };
        writePending(p);
        return send(p);
      },
      retryNow() {
        clearTimer(retryTimer);
        const p = readPending();
        if (p && phase !== 'submitting') return send(p);
        return load();
      },
      /** Continue walking after an outcome. */
      acknowledge() {
        if (phase !== 'outcome') return;
        phase = 'hidden'; enc = null; selected = null; error = null; elsewhere = false; emit();
      },
      refresh() { expected = true; return load(); },
      view,
      get user() { return user; },
    };
  }

  /* ------------------------------------------------------------------ artwork */
  function resolveArtwork(manifest, e) {
    if (!manifest || !e) return null;
    const base = typeof manifest.basePath === 'string' ? manifest.basePath : '';
    const join = (src) => {
      const resolved = /^(https?:|data:|\/|\.\/)/.test(src) ? src : base + src;
      return typeof root.TyrannyVersionedAssetUrl === 'function' ? root.TyrannyVersionedAssetUrl(resolved) : resolved;
    };
    const item = e.art_key && manifest.items ? manifest.items[e.art_key] : null;
    if (item && typeof item.src === 'string' && item.src) return { src: join(item.src), level: 'item' };
    const cat = manifest.categories ? manifest.categories[e.category] : null;
    if (cat && typeof cat.src === 'string' && cat.src) return { src: join(cat.src), level: 'category' };
    return null;
  }

  /* ------------------------------------------------------------------ view */
  function formatMoney(n) {
    const v = Number(n) || 0;
    return `${v < 0 ? '−' : '+'}$${Math.abs(v).toLocaleString('en-US')}`;
  }

  function createEncounterView(o) {
    const doc = o.document || root.document;
    const el = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const panel = el('section', 'imap-enc');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'imap-enc-title');
    panel.setAttribute('data-imap-enc', 'panel');
    panel.hidden = true;
    o.container.appendChild(panel);
    let artSrc = null;

    function button(cls, text, action) {
      const b = el('button', cls, text);
      b.type = 'button';
      b.setAttribute('data-imap-enc-action', action);
      return b;
    }

    function art(e) {
      const wrap = el('div', 'imap-enc-art');
      const info = categoryInfo(e.category);
      wrap.setAttribute('data-category', e.category || '');
      const fallback = el('div', 'imap-enc-art-fallback');
      fallback.appendChild(el('span', 'imap-enc-art-glyph', info.glyph));
      wrap.appendChild(fallback);
      const found = resolveArtwork(o.manifest?.(), e);
      artSrc = found?.src || null;
      if (found) {
        const img = el('img', 'imap-enc-art-img');
        img.alt = '';
        img.decoding = 'async';
        img.addEventListener('load', () => wrap.classList.add('has-image'));
        img.addEventListener('error', () => { img.remove(); wrap.classList.remove('has-image'); });
        img.src = found.src;
        wrap.appendChild(img);
      }
      return wrap;
    }

    function header(e) {
      const info = categoryInfo(e.category);
      const head = el('header', 'imap-enc-head');
      const chip = el('span', 'imap-enc-chip', info.label);
      chip.setAttribute('data-imap-enc', 'category');
      head.appendChild(chip);
      if (e.fixture) head.appendChild(el('span', 'imap-enc-chip imap-enc-chip-test', 'TEST content'));
      return head;
    }

    function simulatedBlock(outcome, e) {
      const rewards = root.TyrannyIMapRewards;
      if (e.kind === 'moneytree') {
        const box = el('div', 'imap-enc-sim');
        box.setAttribute('data-imap-enc', 'reward');
        if (outcome?.payable === true && outcome?.simulated === false) {
          box.appendChild(el('strong', null, 'Pending moderator review'));
          box.appendChild(el('span', null, 'Approval pays the canonical MoneyTree $10 + 5 XP reward. No iMap bonus is added.'));
        } else {
          box.appendChild(el('span', null, 'This simulated encounter does not pay money or XP.'));
        }
        return box;
      }
      if (rewards?.isRealReward?.(outcome)) {
        const described = rewards.describeEncounterReward(outcome, e);
        const box = el('div', 'imap-enc-sim');
        box.setAttribute('data-imap-enc', 'reward');
        if (described.headline) box.appendChild(el('strong', null, described.headline));
        box.appendChild(el('span', null, described.detail));
        return box;
      }
      const money = Number(outcome?.simulated_money) || 0;
      const xp = Number(outcome?.simulated_xp) || 0;
      const box = el('div', 'imap-enc-sim');
      box.setAttribute('data-imap-enc', 'simulated');
      if (money || xp) {
        const parts = [];
        if (money) parts.push(formatMoney(money));
        if (xp) parts.push(`+${xp.toLocaleString('en-US')} XP`);
        box.appendChild(el('strong', null, `TEST simulation: ${parts.join(' · ')}`));
        box.appendChild(el('span', null, 'Not real money or XP. Simulated outcomes are never paid.'));
      } else if (e.kind === 'trivia' && outcome?.correct === false) {
        box.appendChild(el('span', null, 'No reward and no penalty.'));
      } else {
        box.appendChild(el('span', null, 'No reward.'));
      }
      return box;
    }

    function render(v) {
      const e = v.encounter;
      panel.hidden = !v.active || (!e && v.phase !== 'error' && v.phase !== 'loading');
      panel.setAttribute('data-phase', v.phase);
      panel.replaceChildren();
      if (panel.hidden) return;
      const card = el('div', 'imap-enc-card');
      panel.appendChild(card);

      if (!e) { // loading or an error before anything could be shown
        card.appendChild(el('p', 'imap-enc-status', v.phase === 'loading' ? 'Loading encounter…' : (v.error?.text || 'Something went wrong.')));
        if (v.phase === 'error') card.appendChild(button('imap-primary', 'Try again', 'retry'));
        card.appendChild(button('imap-enc-secondary', 'Return to phone', 'phone'));
        return;
      }

      card.appendChild(header(e));
      card.appendChild(art(e));
      const title = el('h3', 'imap-enc-title', e.title || '');
      title.id = 'imap-enc-title';
      card.appendChild(title);
      card.appendChild(el('p', 'imap-enc-body', e.body || ''));
      if (e.category === 'social' && e.target?.public_name) {
        card.appendChild(el('p', 'imap-enc-target', `Active citizen: ${e.target.public_name}`));
      }

      if (v.phase === 'outcome') {
        const out = e.outcome || {};
        const res = el('div', 'imap-enc-result');
        res.setAttribute('data-imap-enc', 'outcome');
        if (e.status === 'cancelled' || e.cancelled) {
          res.appendChild(el('h4', null, 'Encounter cancelled'));
          res.appendChild(el('p', null, 'An administrator cancelled this encounter. No reward.'));
        } else {
          const chosen = (e.choices || []).find((c) => c.key === e.choice_key);
          const verdict = e.kind === 'trivia' ? (out.correct ? 'Correct!' : 'Not quite') : 'Decision made';
          const h = el('h4', e.kind === 'trivia' ? (out.correct ? 'is-correct' : 'is-wrong') : null, verdict);
          res.appendChild(h);
          if (chosen) res.appendChild(el('p', 'imap-enc-chosen', `Your choice: ${chosen.label}`));
          if (e.kind === 'trivia' && !out.correct && out.correct_choice_key) {
            const right = (e.choices || []).find((c) => c.key === out.correct_choice_key);
            if (right) res.appendChild(el('p', 'imap-enc-answer', `Correct answer: ${right.label}`));
          }
          if (out.result_text) res.appendChild(el('p', 'imap-enc-result-text', out.result_text));
          res.appendChild(simulatedBlock(out, e));
        }
        if (v.resolvedElsewhere) res.appendChild(el('p', 'imap-enc-note', 'This encounter was resolved on another device.'));
        card.appendChild(res);
        const actions = el('div', 'imap-enc-actions');
        actions.appendChild(button('imap-primary', 'Continue walking', 'continue'));
        actions.appendChild(button('imap-enc-secondary', 'Return to phone', 'phone'));
        card.appendChild(actions);
        return;
      }

      if (e.kind === 'moneytree') {
        const label = el('label', 'imap-enc-answer-label', 'Your response (25-word minimum)');
        label.setAttribute('for', 'imap-enc-moneytree-answer');
        const answer = el('textarea', 'imap-enc-answer');
        answer.id = 'imap-enc-moneytree-answer';
        answer.rows = 5;
        answer.maxLength = 4000;
        answer.placeholder = 'Write a thoughtful response to this question…';
        answer.value = v.draft || '';
        answer.disabled = v.phase === 'submitting';
        answer.addEventListener('input', () => {
          const words = answer.value.trim().split(/\s+/).filter(Boolean).length;
          const counter = card.querySelector('[data-imap-enc="word-count"]');
          if (counter) counter.textContent = `${words} / 25 words`;
          o.onMoneyTreeDraft?.(answer.value);
          const submit = card.querySelector('[data-imap-enc-action="moneytree-submit"]');
          if (submit) submit.disabled = words < 25 || answer.value.length > 4000 || v.phase === 'submitting';
        });
        const words = (v.draft || '').trim().split(/\s+/).filter(Boolean).length;
        const counter = el('p', 'imap-enc-hint', `${words} / 25 words`);
        counter.setAttribute('data-imap-enc', 'word-count');
        card.append(label, answer, counter);
        if (v.error) {
          const err = el('p', `imap-enc-error is-${v.error.kind}`, v.error.text);
          err.setAttribute('role', 'alert');
          card.appendChild(err);
        }
        const actions = el('div', 'imap-enc-actions');
        const submit = button('imap-primary', v.phase === 'submitting' ? 'Submitting…' : 'Submit response', 'moneytree-submit');
        submit.disabled = !v.canSubmitMoneyTree || v.phase === 'submitting';
        actions.appendChild(submit);
        actions.appendChild(el('p', 'imap-enc-hint', 'Automatic validation unlocks walking. Moderator approval is still required for any MoneyTree payment.'));
        actions.appendChild(button('imap-enc-secondary', 'Return to phone', 'phone'));
        card.appendChild(actions);
        return;
      }

      // Financial: show the server-fixed investment quote before any choice is made (consent to the stake).
      const quote = e.category === 'financial' ? root.TyrannyIMapRewards?.describeInvestmentQuote?.(e.investment) : null;
      if (quote?.text) {
        const q = el('p', `imap-enc-quote${quote.eligible ? '' : ' is-ineligible'}`, quote.text);
        q.setAttribute('data-imap-enc', 'investment-quote');
        card.appendChild(q);
      }

      const list = el('div', 'imap-enc-choices');
      list.setAttribute('role', 'radiogroup');
      list.setAttribute('aria-label', 'Choices');
      for (const c of e.choices || []) {
        const b = button('imap-enc-choice', null, 'select');
        b.setAttribute('role', 'radio');
        b.setAttribute('data-choice', c.key);
        const on = v.selected === c.key;
        b.setAttribute('aria-checked', String(on));
        b.classList.toggle('is-selected', on);
        const social = e.category === 'social';
        const scamLocked = social && c.key === 'scam';
        const noRecipient = social && c.key === 'gift' && !e.target?.public_name;
        b.disabled = v.phase === 'submitting' || scamLocked || noRecipient;
        if (scamLocked || noRecipient) b.classList.add('is-locked');
        b.appendChild(el('span', 'imap-enc-radio'));
        b.appendChild(el('span', 'imap-enc-choice-label', c.label));
        if (social && c.key === 'gift') b.appendChild(el('small', 'imap-enc-choice-note', noRecipient
          ? 'Unavailable: there is no eligible citizen to receive a gift.'
          : 'Show another citizen an act of generosity by giving them $50.'));
        if (scamLocked) b.appendChild(el('small', 'imap-enc-choice-note', 'Not every citizen earns their money honestly. Learn the art of deception by acquiring the Criminal Handbook. Locked: unlocks with the Criminal Handbook (coming soon).'));
        list.appendChild(b);
      }
      card.appendChild(list);
      if (v.error) {
        const err = el('p', `imap-enc-error is-${v.error.kind}`, v.error.text);
        err.setAttribute('role', 'alert');
        card.appendChild(err);
      }
      const actions = el('div', 'imap-enc-actions');
      if (v.phase === 'error' && v.error?.kind !== 'invalid') {
        actions.appendChild(button('imap-primary', 'Try again', 'retry'));
      } else {
        const confirm = button('imap-primary', v.phase === 'submitting' ? 'Submitting…' : 'Confirm choice', 'confirm');
        confirm.disabled = !v.canConfirm;
        actions.appendChild(confirm);
      }
      actions.appendChild(el('p', 'imap-enc-hint', 'Your choice is final. You must resolve this encounter before walking on.'));
      actions.appendChild(button('imap-enc-secondary', 'Return to phone', 'phone'));
      card.appendChild(actions);
    }

    panel.addEventListener('click', (ev) => {
      const b = ev.target.closest?.('[data-imap-enc-action]');
      if (!b || b.disabled) return;
      ev.stopPropagation();
      const a = b.getAttribute('data-imap-enc-action');
      if (a === 'select') o.onSelect?.(b.getAttribute('data-choice'));
      else if (a === 'confirm') o.onConfirm?.();
      else if (a === 'moneytree-submit') o.onMoneyTreeSubmit?.(panel.querySelector('#imap-enc-moneytree-answer')?.value || '');
      else if (a === 'retry') o.onRetry?.();
      else if (a === 'continue') o.onContinue?.();
      else if (a === 'phone') o.onPhone?.();
    });
    // Panning/zooming the map underneath must not start from inside the panel.
    for (const t of ['pointerdown', 'wheel', 'touchstart']) panel.addEventListener(t, (ev) => ev.stopPropagation(), { passive: true });

    return { render, element: panel, get artworkSrc() { return artSrc; } };
  }

  const api = { createEncounterController, createEncounterView, resolveArtwork, categoryInfo, isBusinessError };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TyrannyIMapEncounter = api;
})(typeof window !== 'undefined' ? window : globalThis);
