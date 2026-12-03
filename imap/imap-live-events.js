/* iMap Live Events: the compact event card in the iMap HUD and the expanded event board.
 *
 * Everything shown comes from the server: the event text and state (imap_events_read) and the
 * cash leaderboard (imap_live_cash_leaderboard, which already excludes the owner account). Nothing
 * here decides a winner or grants anything.
 *
 * Updates: while iMap is open the board listens on the private 'imap-events:live' channel.
 * 'leaderboard_changed' (sent by the server at most every 5 s) and the player's own balance changes
 * schedule a reload after a short random delay, so many players never reload at the same instant.
 * 'event_changed' reloads the event text. If the channel cannot connect, a 60 s refresh is used
 * instead; nothing is polled while the channel works or while the tab is hidden.
 */
(function (root) {
  'use strict';

  const PAGE_SIZE = 50;
  const TOPIC = 'imap-events:live';
  const MIN_INTERVAL_MS = 4000;
  const JITTER_MS = 2000;
  const FALLBACK_MS = 60000;

  const money = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Number(n) || 0);
  // Compact HUD title: "RACE TO $1,000,000" → "RACE TO $1M". The dialog keeps the full title.
  const shortTitle = (t) => String(t ?? '').replace(/\$\s?(\d{1,3}),000,000\b/g, (_, n) => `$${n}M`);
  const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const paragraphs = (text) => String(text || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

  // Picks the event to feature: an active one first, then paused, then concluded.
  function featuredEvent(events) {
    const list = Array.isArray(events) ? events : [];
    for (const status of ['active', 'paused', 'concluded']) {
      const found = list.find((e) => e && e.status === status);
      if (found) return found;
    }
    return null;
  }

  // Decides when the next leaderboard reload may run: never sooner than MIN_INTERVAL_MS after the
  // previous one, plus a random spread so a server signal does not trigger every client at once.
  function nextReloadDelay(now, lastLoadAt, random = Math.random) {
    const wait = Math.max(0, lastLoadAt + MIN_INTERVAL_MS - now);
    return Math.round(wait + random() * JITTER_MS);
  }

  function pageLabel(offset, shown, total) {
    if (!total) return '0 of 0';
    return `${offset + 1}–${Math.min(offset + shown, total)} of ${total}`;
  }

  function create(options) {
    const { host, rpc, onProfile } = options;
    const doc = options.document || root.document;
    const win = options.window || root;
    const subscribe = options.subscribe || null;      // (topic, handlers) => unsubscribe
    const random = options.random || Math.random;

    let event = null;
    let top = null;            // first page (card)
    let page = null;           // current dialog page
    let offset = 0;
    let generation = 0;
    let loading = null;
    let lastLoadAt = -Infinity;
    let reloadTimer = null;
    let fallbackTimer = null;
    let unsubscribe = null;
    let destroyed = false;
    let tab = 'leaders';

    const card = doc.createElement('button');
    card.type = 'button';
    card.className = 'imap-live-card';
    card.hidden = true;
    card.setAttribute('aria-haspopup', 'dialog');
    host.append(card);

    const dialog = doc.createElement('dialog');
    dialog.className = 'imap-live-dialog';
    dialog.setAttribute('aria-labelledby', 'imap-live-title');
    (doc.querySelector('.phone-screen') || doc.body).append(dialog);

    function renderCard() {
      if (!event) { card.hidden = true; return; }
      card.hidden = false;
      const status = event.status === 'active' ? 'Live beta event' : event.status === 'paused' ? 'Event paused' : 'Event concluded';
      const rows = top?.rows?.slice(0, 5) || [];
      const list = rows.length
        ? `<ol>${rows.map((r) => `<li class="${r.is_self ? 'is-self' : ''}"><span>${escapeHtml(r.rank)}. ${escapeHtml(r.display_name)}</span><b>${escapeHtml(money(r.balance))}</b></li>`).join('')}</ol>`
        : `<span class="imap-live-card-note">${top ? 'No eligible citizens yet.' : 'Loading leaderboard…'}</span>`;
      const mine = top?.personal && !rows.some((r) => r.is_self)
        ? `<span class="imap-live-card-me">You: #${escapeHtml(top.personal.rank)} · ${escapeHtml(money(top.personal.balance))}</span>` : '';
      card.innerHTML = `<strong><i class="imap-live-dot${event.status === 'active' ? '' : ' is-off'}" aria-hidden="true"></i>${escapeHtml(shortTitle(event.title))}<span class="imap-live-chevron" aria-hidden="true"><svg viewBox="0 0 10 10" width="9" height="9" focusable="false"><path d="M3.4 1.6 6.8 5 3.4 8.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span></strong>${list}${mine}`;
      card.setAttribute('aria-label', `${event.title}. ${status}. Open the leaderboard and event details.`);
    }

    function renderDialog() {
      if (!event) return;
      const tabs = `<nav role="tablist"><button type="button" role="tab" data-tab="leaders" aria-selected="${tab === 'leaders'}">Leaderboard</button><button type="button" role="tab" data-tab="details" aria-selected="${tab === 'details'}">Event details</button></nav>`;
      let body;
      if (tab === 'details') {
        body = `${paragraphs(event.details).map((p) => `<p>${escapeHtml(p)}</p>`).join('')}`
          + (event.announcement ? `<p class="imap-live-announcement">${escapeHtml(event.announcement)}</p>` : '')
          + '<p class="imap-live-note">The winner will be confirmed once the final competition rules are published. No presidential powers are granted automatically.</p>';
      } else if (!page) {
        body = '<p class="imap-live-note">Loading leaderboard…</p>';
      } else {
        const personal = page.personal
          ? `<p class="imap-live-personal">Your rank: <b>#${escapeHtml(page.personal.rank)}</b> · ${escapeHtml(money(page.personal.balance))}</p>`
          : '<p class="imap-live-personal">You are not ranked in this event.</p>';
        const rows = page.rows.length ? page.rows.map((r) => `<button type="button" class="imap-live-row${r.is_self ? ' is-self' : ''}" data-citizen="${escapeHtml(r.citizen_id)}" aria-label="View ${escapeHtml(r.display_name)}'s profile"><span>#${escapeHtml(r.rank)}</span><b>${escapeHtml(r.display_name)}${r.is_self ? ' · You' : ''}</b><strong>${escapeHtml(money(r.balance))}</strong></button>`).join('')
          : '<p class="imap-live-note">No eligible citizens yet.</p>';
        const prev = Math.max(0, offset - PAGE_SIZE);
        body = `${personal}<div class="imap-live-rows">${rows}</div><footer><button type="button" data-page="${prev}" ${offset === 0 ? 'disabled' : ''}>Previous</button><span>${escapeHtml(pageLabel(offset, page.rows.length, page.total))}</span><button type="button" data-page="${page.next_offset ?? ''}" ${page.next_offset == null ? 'disabled' : ''}>Next</button></footer>`;
      }
      dialog.innerHTML = `<header><div><small>Beta event</small><h2 id="imap-live-title">${escapeHtml(event.title)}</h2></div><button type="button" class="imap-live-close" data-close aria-label="Close">×</button></header>${tabs}<section data-content>${body}</section>`;
    }

    async function loadEvent() {
      const ticket = generation;
      const { data, error } = await rpc('imap_events_read', {});
      if (error) throw error;
      if (ticket !== generation) return;
      event = featuredEvent(data);
      if (!event && dialog.open) dialog.close();
    }

    async function loadBoard(nextOffset = offset) {
      const ticket = generation;
      const { data, error } = await rpc('imap_live_cash_leaderboard', { p_offset: nextOffset, p_limit: PAGE_SIZE });
      if (error) throw error;
      if (ticket !== generation) return;
      if (nextOffset === 0) top = data;
      if (dialog.open || nextOffset === 0) { page = data; offset = nextOffset; }
    }

    // One load at a time; requests arriving meanwhile are folded into one follow-up load.
    let again = false;
    function refresh({ event: withEvent = false, pageOffset } = {}) {
      if (destroyed) return Promise.resolve();
      if (loading) { again = true; return loading; }
      lastLoadAt = Date.now();
      loading = (async () => {
        try {
          if (withEvent || !event) await loadEvent();
          if (event) {
            await loadBoard(0);
            if (dialog.open && (pageOffset ?? offset) !== 0) await loadBoard(pageOffset ?? offset);
          }
          renderCard();
          if (dialog.open) renderDialog();
        } catch {
          if (event && !top) { card.innerHTML = `<small>Beta event</small><strong>${escapeHtml(event.title)}</strong><span class="imap-live-card-note">Leaderboard unavailable · tap to retry</span>`; card.hidden = false; }
        } finally {
          loading = null;
          if (again && !destroyed) { again = false; scheduleReload(); }
        }
      })();
      return loading;
    }

    function scheduleReload(withEvent = false) {
      if (destroyed || doc.hidden) return;
      if (withEvent) pendingEvent = true;
      if (reloadTimer) return;
      reloadTimer = win.setTimeout(() => {
        reloadTimer = null;
        const ev = pendingEvent; pendingEvent = false;
        void refresh({ event: ev });
      }, nextReloadDelay(Date.now(), lastLoadAt, random));
    }
    let pendingEvent = false;

    function startFallback() {
      if (fallbackTimer || destroyed) return;
      fallbackTimer = win.setInterval(() => { if (!doc.hidden) void refresh({ event: true }); }, FALLBACK_MS);
    }
    function stopFallback() { if (fallbackTimer) { win.clearInterval(fallbackTimer); fallbackTimer = null; } }

    function connect() {
      if (!subscribe || unsubscribe || destroyed) { if (!subscribe) startFallback(); return; }
      unsubscribe = subscribe(TOPIC, {
        leaderboard_changed: () => scheduleReload(false),
        event_changed: () => scheduleReload(true),
        status: (status) => {
          if (status === 'SUBSCRIBED') { stopFallback(); scheduleReload(true); }      // catch up on anything missed
          else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) startFallback();
        },
      });
    }
    function disconnect() {
      if (unsubscribe) { try { unsubscribe(); } catch { /* ignore */ } unsubscribe = null; }
      stopFallback();
      if (reloadTimer) { win.clearTimeout(reloadTimer); reloadTimer = null; }
    }

    const onVisibility = () => { if (doc.hidden) disconnect(); else connect(); };
    const onPlayerState = (e) => { if (e?.detail?.kind === 'balance') scheduleReload(false); };
    doc.addEventListener('visibilitychange', onVisibility);
    win.addEventListener?.('tyranny:player-state', onPlayerState);

    function openBoard(nextTab = 'leaders') {
      if (!event) return false;
      tab = nextTab;
      renderDialog();
      if (!dialog.open) { try { dialog.showModal(); } catch { dialog.setAttribute('open', ''); } }
      if (tab === 'leaders') void refresh();
      return true;
    }

    card.addEventListener('click', () => { if (!top) void refresh({ event: true }); openBoard('leaders'); });
    dialog.addEventListener('click', (e) => {
      const b = e.target.closest?.('button');
      if (!b) { if (e.target === dialog) dialog.close(); return; }       // tap on the backdrop closes
      if (b.hasAttribute('data-close')) dialog.close();
      else if (b.dataset.tab) { tab = b.dataset.tab; renderDialog(); }
      else if (b.dataset.page !== undefined && b.dataset.page !== '') {
        const next = Number(b.dataset.page);
        b.disabled = true;
        void (async () => { try { await loadBoard(next); } catch { /* keep current page */ } renderDialog(); })();
      } else if (b.dataset.citizen) {
        dialog.close();
        onProfile?.(b.dataset.citizen);
      }
    });

    connect();
    void refresh({ event: true });

    return {
      refresh: () => refresh({ event: true }),
      openBoard,
      isVisible: () => !card.hidden,
      destroy() {
        destroyed = true; generation++;
        disconnect();
        doc.removeEventListener('visibilitychange', onVisibility);
        win.removeEventListener?.('tyranny:player-state', onPlayerState);
        if (dialog.open) dialog.close();
        card.remove(); dialog.remove();
      },
    };
  }

  const api = { create, shortTitle, featuredEvent, nextReloadDelay, pageLabel, escapeHtml, paragraphs, TOPIC, MIN_INTERVAL_MS, JITTER_MS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.TyrannyLiveEvents = api;
})(typeof window !== 'undefined' ? window : globalThis);
