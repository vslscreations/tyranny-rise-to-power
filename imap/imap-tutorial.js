/*
 * iMap Tutorial (pre-beta Phase 1). Replaces the old phone-based introductory tour.
 *
 * Nine cinematic cards over the live city. Each card dims the interface, frames the camera and
 * spotlights the real object it talks about (the citizen, the Phone button, Go for a Walk, the Store,
 * Presidential Tower, the Race to $1,000,000 card…). A missing target never breaks a card: the card
 * is shown centred without a spotlight.
 *
 * Safety: the overlay captures every pointer and key event while it is open, so the tutorial can never
 * take a step, open an encounter, buy, claim or post anything. Tapping the spotlight only advances the
 * tutorial; the real control underneath is never pressed.
 *
 * Progress is per citizen and versioned on the server (imap_tutorial_state / imap_tutorial_record):
 * the tutorial is shown automatically while completed_version < VERSION, resumes at the last card,
 * and Skip or Start Your Journey both mark it delivered. A local copy avoids a flash on later visits
 * and keeps it working if the server is unreachable. Replay is always available from the Tutorial app.
 */
(function (root) {
  'use strict';

  const KEY = 'imap-intro';
  const VERSION = 1;

  // `alt` = wording for citizens who were already playing before this update.
  const CARDS = [
    { id: 'welcome', chapter: 'Prologue', title: 'Welcome to Tyranny', target: 'city', camera: 'home',
      text: ['A city of opportunity, ambition and power. Your story begins here.'],
      alt: ['A city of opportunity, ambition and power. Your story continues here, now on the streets of iMap.'] },
    { id: 'this-is-you', chapter: 'Chapter I', title: 'This Is You', target: 'you', camera: 'player',
      text: ['Every citizen has a story. This character represents you as you navigate the streets of Tyranny.'] },
    { id: 'from-nothing', chapter: 'Chapter II', title: 'Starting From Nothing', target: 'phone', camera: 'player',
      text: ['Your journey begins homeless, broke and with nothing but a smartphone. What happens next is entirely up to you.',
        'Your phone holds every app. The encampment beside the start of the route is where every citizen begins.'],
      alt: ['Every citizen’s journey begins homeless, broke and with nothing but a smartphone. What happens next is still entirely up to you.',
        'Your phone holds every app. The encampment beside the start of the route is where every citizen begins.'] },
    { id: 'opportunity', chapter: 'Chapter III', title: 'Opportunity Is Everywhere', target: 'walk', camera: 'player',
      text: ['Not sure how to make money? Go for a walk. Every step through this city could lead to a new opportunity, reward or unexpected consequence.'] },
    { id: 'not-alone', chapter: 'Chapter IV', title: 'You Are Not Alone', target: 'peer', fallbackTarget: 'people', camera: 'home',
      text: ['You will encounter other citizens throughout your journey. Build connections, form alliances and choose carefully who you trust.'],
      fallbackNote: 'Nobody else is on your streets right now. Citizens who are walking appear on the map, the online counter shows who is active, and People lists them.' },
    { id: 'build-future', chapter: 'Chapter V', title: 'Build Your Future', target: 'store', camera: 'home',
      text: ['Your first objective is to earn enough money to purchase your high school diploma. Education is the foundation for unlocking greater opportunities in Tyranny.'],
      alt: ['If you have not yet bought it, your first objective is to earn enough money to purchase your high school diploma. Education is the foundation for unlocking greater opportunities in Tyranny.'] },
    { id: 'power', chapter: 'Chapter VI', title: 'Money. Assets. Power.', target: 'tower', camera: 'home',
      text: ['Build your wealth, acquire assets and establish your influence. If your ambitions extend far enough, you may one day become president.'] },
    { id: 'race', chapter: 'Chapter VII', title: 'Race to $1,000,000', target: 'race', camera: null,
      text: ['During beta, the first eligible citizen to save $1,000,000 will earn the presidency and replace the sitting president.',
        'If nobody reaches the target before launch, the richest eligible citizen will win.',
        'No election necessary.',
        'Presidential powers and responsibilities will be revealed at a later date.'] },
    { id: 'journey', chapter: 'Epilogue', title: 'Your Journey Starts Now', target: null, camera: 'home', final: true,
      text: ['The streets are yours. Every decision matters, every opportunity counts, and every citizen has an agenda.', 'How far will you rise?'] },
  ];

  /* ---------- pure helpers (tested) ---------- */
  function shouldAutoStart(state) { return !state || !(Number(state.completed_version) >= VERSION); }
  function resumeIndex(state) {
    if (!state || Number(state.started_version) < VERSION || !state.last_card) return 0;
    const i = CARDS.findIndex((c) => c.id === state.last_card);
    return i > 0 && i < CARDS.length ? i : 0;
  }
  function cardText(card, established) { return (established && card.alt) || card.text; }
  // Where the card sits: away from the spotlight. rect = target rect or null; h = viewport height.
  function cardPlacement(rect, h) {
    if (!rect) return 'center';
    const mid = rect.top + rect.height / 2;
    return mid > h * 0.5 ? 'top' : 'bottom';
  }
  function usableRect(r, w, h) {
    if (!r || !(r.width > 0) || !(r.height > 0)) return null;
    if (r.right < 0 || r.bottom < 0 || r.left > w || r.top > h) return null;
    return r;
  }

  const localKey = (citizenId) => `tyranny-imap-tutorial:${KEY}:${citizenId}`;
  function readLocal(citizenId) { try { return JSON.parse(root.localStorage?.getItem(localKey(citizenId)) || 'null'); } catch { return null; } }
  function writeLocal(citizenId, v) { try { root.localStorage?.setItem(localKey(citizenId), JSON.stringify(v)); } catch { /* storage unavailable */ } }

  /* ---------- controller ---------- */
  function createController(o) {
    // o: { host, target(name) → Element|null, camera(kind), rpc(name,args), onOpen(), onClose() }
    let active = false, index = 0, ctx = null, overlay = null, raf = 0, lastFocus = null, busyStart = null;
    const doc = o.host.ownerDocument;

    function record(status, card) {
      if (!ctx?.citizenId) return;
      const local = readLocal(ctx.citizenId) || {};
      if (status === 'completed') writeLocal(ctx.citizenId, { completed_version: Math.max(VERSION, Number(local.completed_version) || 0) });
      else writeLocal(ctx.citizenId, { ...local, started_version: VERSION, last_card: card });
      if (!o.rpc) return;
      Promise.resolve(o.rpc('imap_tutorial_record', { p_key: KEY, p_version: VERSION, p_status: status, p_card: card || null }))
        .catch((e) => console.warn('[iMap tutorial] progress not saved', e?.message || e));
    }

    function resolveTarget(card) {
      let el = card.target ? o.target(card.target) : null;
      let fallback = false;
      const w = doc.documentElement.clientWidth || root.innerWidth, h = doc.documentElement.clientHeight || root.innerHeight;
      const visible = (node) => {
        if (!node?.isConnected) return null;
        const style = typeof Element !== 'undefined' && node instanceof Element ? root.getComputedStyle?.(node) : null;
        if (style && (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0')) return null;
        return usableRect(node.getBoundingClientRect(), w, h);
      };
      let rect = visible(el);
      if (!rect && card.fallbackTarget) { el = o.target(card.fallbackTarget); rect = visible(el); fallback = true; }
      return { el: rect ? el : null, rect, fallback: fallback || (!!card.target && !rect), w, h };
    }

    function build() {
      overlay = doc.createElement('div');
      overlay.className = 'imap-tut';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'imapTutTitle');
      overlay.innerHTML = `
        <div class="imap-tut-shade" data-tut="shade"></div>
        <button type="button" class="imap-tut-spot" data-tut="spot" aria-label="Continue"></button>
        <div class="imap-tut-arrow" data-tut="arrow" aria-hidden="true"></div>
        <div class="imap-tut-card" data-tut="card">
          <div class="imap-tut-top"><span class="imap-tut-chapter" data-tut="chapter"></span>
            <button type="button" class="imap-tut-skip" data-tut-act="skip">Skip tutorial</button></div>
          <h2 id="imapTutTitle" tabindex="-1" data-tut="title"></h2>
          <div class="imap-tut-text" data-tut="text"></div>
          <ol class="imap-tut-dots" data-tut="dots" aria-hidden="true"></ol>
          <div class="imap-tut-controls">
            <button type="button" class="imap-tut-back" data-tut-act="back">‹ Back</button>
            <button type="button" class="imap-tut-next" data-tut-act="next">Next ›</button>
          </div>
        </div>`;
      // Swallow every interaction: nothing below the tutorial can be pressed while it is open.
      ['pointerdown', 'pointerup', 'click', 'wheel', 'touchstart', 'touchmove', 'dblclick', 'contextmenu'].forEach((type) =>
        overlay.addEventListener(type, (e) => { e.stopPropagation(); if (type === 'wheel' || type === 'touchmove') e.preventDefault(); }, { passive: false }));
      overlay.addEventListener('click', (e) => {
        const act = e.target.closest('[data-tut-act]')?.dataset.tutAct;
        if (act === 'skip') finish('skipped');
        else if (act === 'back') go(-1);
        else if (act === 'next') go(1);
        else if (e.target.closest('[data-tut="spot"]')) go(1);
      });
      overlay.addEventListener('keydown', onKey);
      o.host.appendChild(overlay);
    }
    const q = (k) => overlay.querySelector(`[data-tut="${k}"]`);

    function onKey(e) {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); finish('skipped'); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); go(1); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); return; }
      if (e.key === 'Tab') {                                  // focus stays inside the card
        const items = [...overlay.querySelectorAll('.imap-tut-card button:not([hidden])')];
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && (doc.activeElement === first || doc.activeElement === q('title'))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    }

    function paintCard() {
      const card = CARDS[index];
      q('chapter').textContent = `${card.chapter} · ${index + 1} of ${CARDS.length}`;
      q('title').textContent = card.title;
      const text = q('text');
      text.replaceChildren(...cardText(card, ctx?.established).map((line) => { const p = doc.createElement('p'); p.textContent = line; return p; }));
      q('dots').replaceChildren(...CARDS.map((_, i) => { const li = doc.createElement('li'); if (i === index) li.className = 'on'; else if (i < index) li.className = 'done'; return li; }));
      const back = overlay.querySelector('[data-tut-act="back"]'), next = overlay.querySelector('[data-tut-act="next"]');
      back.hidden = index === 0;
      next.textContent = card.final ? 'Start Your Journey' : 'Next ›';
      next.classList.toggle('imap-tut-start', !!card.final);
      overlay.querySelector('[data-tut-act="skip"]').hidden = !!card.final;
      overlay.dataset.card = card.id;
      overlay.classList.remove('imap-tut-enter'); void overlay.offsetWidth; overlay.classList.add('imap-tut-enter');
    }

    // Spotlight, arrow and card position follow the target every frame (the 3D camera glides).
    function layout() {
      if (!active || !overlay) return;
      const card = CARDS[index];
      const t = resolveTarget(card);
      const spot = q('spot'), arrow = q('arrow'), cardEl = q('card');
      const hostRect = o.host.getBoundingClientRect();
      if (t.rect) {
        const pad = card.target === 'city' ? -24 : 10;
        const x = t.rect.left - hostRect.left - pad, y = t.rect.top - hostRect.top - pad;
        Object.assign(spot.style, { left: `${x}px`, top: `${y}px`, width: `${t.rect.width + pad * 2}px`, height: `${t.rect.height + pad * 2}px` });
        spot.hidden = false; q('shade').hidden = true;
        spot.classList.toggle('imap-tut-spot-wide', card.target === 'city');
        const placement = cardPlacement(t.rect, t.h);
        cardEl.dataset.place = placement;
        arrow.hidden = card.target === 'city';
        arrow.dataset.dir = placement === 'top' ? 'down' : 'up';
        const ax = t.rect.left - hostRect.left + t.rect.width / 2;
        const ay = placement === 'top' ? y - 34 : y + t.rect.height + pad * 2 + 6;
        Object.assign(arrow.style, { left: `${ax}px`, top: `${ay}px` });
      } else {
        spot.hidden = true; arrow.hidden = true; q('shade').hidden = false;
        cardEl.dataset.place = 'center';
      }
      const note = overlay.querySelector('.imap-tut-fallback');
      const wantNote = t.fallback && card.fallbackNote;
      if (wantNote && !note) { const p = doc.createElement('p'); p.className = 'imap-tut-fallback'; p.textContent = card.fallbackNote; q('text').appendChild(p); }
      else if (!wantNote && note) note.remove();
      overlay.dataset.target = t.rect ? (t.fallback ? 'fallback' : 'found') : 'missing';
    }
    function loop() { layout(); raf = root.requestAnimationFrame(loop); }

    function show() {
      const card = CARDS[index];
      try { if (card.camera) o.camera?.(card.camera); } catch (e) { console.warn('[iMap tutorial] camera', e); }
      paintCard(); layout();
      q('title').focus({ preventScroll: true });
    }
    function go(delta) {
      if (!active) return;
      const card = CARDS[index];
      if (delta > 0 && card.final) { finish('completed'); return; }
      const next = Math.min(CARDS.length - 1, Math.max(0, index + delta));
      if (next === index) return;
      index = next; record('started', CARDS[index].id); show();
    }

    function start(context, { replay = false, at = 0 } = {}) {
      if (active || !context?.citizenId) return false;      // one tutorial at a time
      ctx = context; active = true; index = Math.min(Math.max(0, at), CARDS.length - 1);
      lastFocus = doc.activeElement;
      build();
      o.host.classList.add('imap-tutorial-active');
      o.onOpen?.();
      record('started', CARDS[index].id);
      show();
      raf = root.requestAnimationFrame(loop);
      overlay.dataset.replay = replay ? '1' : '0';
      return true;
    }
    function finish(how) {
      if (!active) return;
      record('completed');
      teardown();
      try { o.camera?.('player'); } catch { /* ignore */ }
      if (lastFocus?.isConnected) lastFocus.focus?.({ preventScroll: true });
      o.onClose?.(how);
    }
    function teardown() {
      active = false;
      root.cancelAnimationFrame(raf); raf = 0;
      overlay?.remove(); overlay = null;
      o.host.classList.remove('imap-tutorial-active');
    }

    // Shown automatically once per version. Uses the local copy first (no flash), then the server.
    async function auto(context) {
      if (active || !context?.citizenId || busyStart) return false;
      const local = readLocal(context.citizenId);
      if (local && !shouldAutoStart(local)) return false;
      busyStart = (async () => {
        let state = local;
        if (o.rpc) {
          try { state = await o.rpc('imap_tutorial_state', { p_key: KEY }); } catch (e) { console.warn('[iMap tutorial] state unavailable', e?.message || e); }
        }
        if (state && !shouldAutoStart(state)) { writeLocal(context.citizenId, { completed_version: state.completed_version }); return false; }
        if (!o.ready?.()) return false;                    // iMap closed meanwhile
        return start(context, { at: resumeIndex(state) });
      })();
      try { return await busyStart; } finally { busyStart = null; }
    }

    return {
      auto, start, finish,
      stop: teardown,                                        // iMap closed / sign-out: no progress change
      active: () => active,
      view: () => ({ active, index, card: CARDS[index]?.id, target: overlay?.dataset.target || null }),
      next: () => go(1), back: () => go(-1),
    };
  }

  const api = { createController, CARDS, KEY, VERSION, shouldAutoStart, resumeIndex, cardText, cardPlacement, usableRect };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TyrannyIMapTutorial = api;
})(typeof window !== 'undefined' ? window : globalThis);
