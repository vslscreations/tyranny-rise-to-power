/*
 * iMap — Tips & Tricks carousel (pre-beta Phase 1).
 *
 * A compact strip directly above Go for a Walk. One tip at a time, left/right buttons, horizontal
 * swipe, and a small "3 / 14" position indicator. Tips come only from the published configuration
 * (RPC imap_tips_read); nothing is hard-coded on the client. Text is set with textContent only.
 * It advances on its own every 12 s, but never while the citizen is touching or hovering it, never
 * for 30 s after the citizen used it, and never while the page is hidden or the tutorial is open.
 */
(function (root) {
  'use strict';

  const AUTO_MS = 12000, IDLE_AFTER_USE_MS = 30000, SWIPE_PX = 36;

  // Pure helpers (tested).
  function normalizeTips(list) {
    if (!Array.isArray(list)) return [];
    return list.filter((t) => t && typeof t.title === 'string' && typeof t.body === 'string' && t.title.trim() && t.body.trim())
      .slice(0, 50).map((t) => ({ id: String(t.id ?? ''), title: t.title.trim().slice(0, 60), body: t.body.trim().slice(0, 240) }));
  }
  function step(index, delta, count) { return count ? ((index + delta) % count + count) % count : 0; }
  function swipeDelta(dx, dy) { return Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.2 ? (dx < 0 ? 1 : -1) : 0; }

  function create(o) {
    const doc = o.host.ownerDocument;
    const now = o.now || (() => Date.now());
    let tips = normalizeTips(o.initial || []), index = 0, timer = null, lastUse = -Infinity, hovering = false, destroyed = false, touch = null;

    const el = doc.createElement('section');
    el.className = 'imap-tips';
    el.setAttribute('aria-label', 'Tips & Tricks');
    el.setAttribute('aria-roledescription', 'carousel');
    el.hidden = true;
    el.innerHTML = '<button type="button" class="imap-tips-nav" data-tips="prev" aria-label="Previous tip">‹</button>'
      + '<div class="imap-tips-body" aria-live="polite"><b data-tips="title"></b><span data-tips="text"></span></div>'
      + '<span class="imap-tips-pos" data-tips="pos" aria-hidden="true"></span>'
      + '<button type="button" class="imap-tips-nav" data-tips="next" aria-label="Next tip">›</button>';
    o.host.insertBefore(el, o.before || null);
    const q = (k) => el.querySelector(`[data-tips="${k}"]`);

    function paint() {
      el.hidden = !tips.length;
      if (!tips.length) return;
      const tip = tips[index];
      q('title').textContent = tip.title;
      q('text').textContent = tip.body;
      q('pos').textContent = `${index + 1} / ${tips.length}`;
      el.querySelector('.imap-tips-body').setAttribute('aria-label', `Tip ${index + 1} of ${tips.length}`);
      el.querySelectorAll('.imap-tips-nav').forEach((b) => { b.disabled = tips.length < 2; });
    }
    function go(delta, byUser) {
      if (byUser) lastUse = now();
      index = step(index, delta, tips.length);
      paint();
    }
    function canAuto() {
      return !destroyed && tips.length > 1 && !hovering && !touch && !doc.hidden && now() - lastUse >= IDLE_AFTER_USE_MS && !(o.paused?.());
    }
    function schedule() {
      clearInterval(timer);
      timer = setInterval(() => { if (canAuto()) go(1, false); }, AUTO_MS);
    }

    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tips]');
      if (b?.dataset.tips === 'prev') go(-1, true);
      else if (b?.dataset.tips === 'next') go(1, true);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1, true); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(1, true); }
    });
    el.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hovering = true; });
    el.addEventListener('pointerleave', () => { hovering = false; });
    el.addEventListener('touchstart', (e) => { const t = e.touches[0]; touch = { x: t.clientX, y: t.clientY }; lastUse = now(); }, { passive: true });
    el.addEventListener('touchend', (e) => {
      const t = e.changedTouches[0];
      if (touch && t) { const d = swipeDelta(t.clientX - touch.x, t.clientY - touch.y); if (d) go(d, true); }
      touch = null;
    }, { passive: true });
    el.addEventListener('touchcancel', () => { touch = null; }, { passive: true });
    // The carousel sits inside iMap's pan/zoom area: keep its gestures from moving the city.
    ['pointerdown', 'wheel', 'touchmove'].forEach((type) => el.addEventListener(type, (e) => e.stopPropagation(), { passive: true }));

    async function load() {
      if (!o.rpc) return;
      try {
        const next = normalizeTips(await o.rpc('imap_tips_read'));
        if (destroyed) return;
        const currentId = tips[index]?.id;
        tips = next;
        const keep = tips.findIndex((t) => t.id === currentId);
        index = keep >= 0 ? keep : Math.min(index, Math.max(0, tips.length - 1));
        paint();
      } catch (error) {
        console.warn('[iMap tips] unavailable', error?.message || error);
      }
    }

    paint(); schedule();
    return {
      el, load, paint,
      next: () => go(1, true), prev: () => go(-1, true),
      view: () => ({ index, count: tips.length, tip: tips[index] || null, hidden: el.hidden }),
      setTips: (list) => { tips = normalizeTips(list); index = 0; paint(); },
      destroy() { destroyed = true; clearInterval(timer); el.remove(); },
      _autoTick: () => { if (canAuto()) go(1, false); },   // tests
    };
  }

  const api = { create, normalizeTips, step, swipeDelta, AUTO_MS, IDLE_AFTER_USE_MS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TyrannyIMapTips = api;
})(typeof window !== 'undefined' ? window : globalThis);
