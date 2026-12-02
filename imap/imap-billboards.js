/*
 * iMap billboards — Phase 9 core (data provider + screen renderer).
 *
 * Fills the two existing billboard screens drawn by imap.js (#imPresContent, #imAdContent) with
 * server data from `imap_get_billboards`. The frames, screen backgrounds, positions and the
 * placeholder artwork are never changed: the placeholder content stays as the loading, empty and
 * vacancy state, and live content is drawn in a separate group on top of the screen background.
 *
 *  - Presidential: shows a holder only when the server returns a certified officeholder; otherwise
 *    the existing "Awaiting official election results" placeholder stays visible. Never invented.
 *  - Community ads: the server returns only live ads. The client re-checks each ad's schedule
 *    against server time (so cached data can never show an expired ad) and picks the ad shown with
 *    floor(serverTime / rotation) mod n, so every device shows the same ad at the same moment.
 *  - Clock provider: { now(): serverMs, gameTime(ms) }. Defaults to TyrannyWorldClock (Phase 6
 *    patch) when present, otherwise the device clock plus the server time seen in the last response.
 *  - Refresh: on start (iMap open), page visible again (≥ 60 s since last fetch), back online, the
 *    next schedule change reported by the server, and every 15 min while open. etag → not_modified.
 *  - Failure: keep what is shown; otherwise use the last cached payload (still schedule-filtered);
 *    otherwise the placeholder. Retry after 10 s, 30 s, 120 s.
 *  - Safety: text is set with textContent (never HTML); images only from a configured storage
 *    base URL and a strictly validated path; navigation uses the server-approved catalog or a freshly revalidated owner-managed HTTPS
 *    destination; `navigate` remains an explicit, default-off boundary for embedded consumers.
 *  - Timers: at most one rotation timeout and one refresh timeout; stop() removes everything.
 */
(function (root) {
  'use strict';

  const SVG = 'http://www.w3.org/2000/svg';
  const CACHE_KEY = 'tyranny.imap.billboards.v1';
  const REFRESH_MS = 15 * 60 * 1000;
  const VISIBLE_REFETCH_MS = 60 * 1000;
  const RETRY_MS = [10000, 30000, 120000];
  const SCREEN_W = 144;
  const SCREEN_H = 98;
  const SCREEN_RATIO_W = 72;
  const SCREEN_RATIO_H = 49;
  const IMAGE_MAX_BYTES = 524288;
  const IMAGE_MAX_WIDTH = 1440;
  const PATH_RE = /^ads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg)$/;
  const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
  const KIND_LABEL = { announcement: 'ANNOUNCEMENT', promotion: 'PROMOTION', event: 'COMMUNITY EVENT', employment: 'NOW HIRING' };
  const UNSAFE = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/;

  /* ---------------- pure helpers (tested) ---------------- */
  function cleanText(v, max) {
    if (typeof v !== 'string' || UNSAFE.test(v)) return null;
    const t = v.trim();
    return t.length > max ? null : t;
  }
  function validAd(a) {
    if (!a || typeof a !== 'object' || !KIND_LABEL[a.kind]) return null;
    const title = cleanText(a.title, 40), body = cleanText(a.body ?? '', 120);
    if (!title || body === null) return null;
    const img = (p) => (p == null ? null : (typeof p === 'string' && PATH_RE.test(p) ? p : undefined));
    const day = img(a.image_path), night = img(a.image_path_night);
    if (day === undefined || night === undefined) return null;
    const s = Number(a.starts_at_ms), e = a.ends_at_ms == null ? null : Number(a.ends_at_ms);
    if (!Number.isFinite(s) || (e !== null && !(Number.isFinite(e) && e > s))) return null;
    const destination = a.destination_type === 'none' && a.destination_key == null ? null
      : ((a.destination_type === 'app' || a.destination_type === 'building') && typeof a.destination_key === 'string'
        ? { type: a.destination_type, key: a.destination_key }
        : (a.destination_type === 'external' && typeof a.destination_key === 'string' && /^[a-z][a-z0-9_-]{1,47}$/.test(a.destination_key)
          ? { type: 'external', key: a.destination_key } : undefined));
    if (destination === undefined) return null;
    return { id: String(a.id), kind: a.kind, title, body, image: day, imageNight: night, startsAt: s, endsAt: e, destination };
  }
  function liveAds(ads, nowMs) {
    return (ads || []).filter((a) => a.startsAt <= nowMs && (a.endsAt === null || a.endsAt > nowMs));
  }
  function rotationIndex(nowMs, rotationSeconds, n) {
    if (!n) return -1;
    return Math.floor(nowMs / (rotationSeconds * 1000)) % n;
  }
  function msToNextSlot(nowMs, rotationSeconds) {
    const p = rotationSeconds * 1000;
    return p - (((nowMs % p) + p) % p);
  }
  function wrap(text, perLine, maxLines) {
    const words = text.split(/\s+/).filter(Boolean), lines = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (next.length <= perLine) { cur = next; continue; }
      if (cur) lines.push(cur);
      cur = w.length > perLine ? `${w.slice(0, perLine - 1)}…` : w;
      if (lines.length === maxLines) break;
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
      const last = lines[maxLines - 1];
      lines[maxLines - 1] = last.length >= perLine ? `${last.slice(0, perLine - 1)}…` : `${last}…`;
    }
    return lines.slice(0, maxLines);
  }
  function normalize(payload) {
    if (!payload || typeof payload !== 'object' || typeof payload.etag !== 'string') return null;
    const rot = Number(payload.rotation_seconds);
    const pres = payload.president && payload.president.state === 'holder' && cleanText(payload.president.name, 60)
      ? { state: 'holder', name: cleanText(payload.president.name, 60) } : { state: 'vacant' };
    return {
      etag: payload.etag,
      rotationSeconds: Number.isFinite(rot) && rot >= 5 && rot <= 120 ? rot : 12,
      ads: (Array.isArray(payload.ads) ? payload.ads : []).map(validAd).filter(Boolean),
      president: pres,
      nextChangeMs: Number.isFinite(Number(payload.next_change_ms)) && payload.next_change_ms !== null ? Number(payload.next_change_ms) : null,
    };
  }

  async function prepareBillboardImage(file, options = {}) {
    if (!file || !IMAGE_TYPES[file.type]) throw new Error('Choose a PNG, JPEG or WebP image.');
    const decode = options.decode || (typeof root.createImageBitmap === 'function' ? root.createImageBitmap.bind(root) : null);
    if (!decode) throw new Error('Image processing is unavailable in this browser.');
    const image = await decode(file);
    try {
      const sourceWidth = Number(image.width), sourceHeight = Number(image.height);
        if (!Number.isInteger(sourceWidth) || !Number.isInteger(sourceHeight) || sourceWidth <= 0 || sourceHeight <= 0) {
          throw new Error('The image dimensions are invalid.');
        }
        const targetRatio = SCREEN_RATIO_W / SCREEN_RATIO_H;
        const sourceRatio = sourceWidth / sourceHeight;
        const cropWidth = sourceRatio > targetRatio ? Math.floor(sourceHeight * targetRatio) : sourceWidth;
        const cropHeight = sourceRatio < targetRatio ? Math.floor(sourceWidth / targetRatio) : sourceHeight;
        const cropX = Math.floor((sourceWidth - cropWidth) / 2), cropY = Math.floor((sourceHeight - cropHeight) / 2);
      const makeCanvas = options.createCanvas || (() => root.document && root.document.createElement('canvas'));
      const canvas = makeCanvas();
      const context = canvas && canvas.getContext('2d', { alpha: false });
      if (!canvas || !context || typeof canvas.toBlob !== 'function') throw new Error('Image processing is unavailable in this browser.');
      const initialWidth = Math.max(SCREEN_RATIO_W, Math.floor(Math.min(sourceWidth, IMAGE_MAX_WIDTH) / SCREEN_RATIO_W) * SCREEN_RATIO_W);
      const scales = [1, 0.85, 0.7, 0.55, 0.4, 0.28];
      const qualities = [0.9, 0.78, 0.66];
      for (const scale of scales) {
        const width = Math.max(SCREEN_RATIO_W, Math.floor((initialWidth * scale) / SCREEN_RATIO_W) * SCREEN_RATIO_W);
        const height = width * SCREEN_RATIO_H / SCREEN_RATIO_W;
        canvas.width = width; canvas.height = height;
        context.drawImage(image, cropX, cropY, cropWidth, cropHeight, 0, 0, width, height);
        for (const quality of qualities) {
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
          if (!blob || !IMAGE_TYPES[blob.type]) continue;
          if (blob.size <= IMAGE_MAX_BYTES) return { blob, type: blob.type, extension: IMAGE_TYPES[blob.type], width, height };
        }
      }
      throw new Error('The processed image is larger than 512 KB. Choose a simpler image.');
    } finally {
      if (typeof image.close === 'function') image.close();
    }
  }

  function publicImageBase(projectUrl) {
    try {
      const url = new URL(projectUrl);
      if (url.protocol !== 'https:') return null;
      return `${url.origin}${url.pathname.replace(/\/+$/, '')}/storage/v1/object/public/imap-billboards`;
    } catch { return null; }
  }

  function validExternalDestination(value) {
    if (!value || value.type !== 'external' || !/^[a-z][a-z0-9_-]{1,47}$/.test(value.key || '') || typeof value.url !== 'string' || value.url.length > 2048 || !/^https:\/\//.test(value.url) || /[\s\\\u0000-\u001f\u007f-\uffff]/.test(value.url)) return null;
    try {
      const url = new URL(value.url);
      if (url.protocol !== 'https:' || url.username || url.password || url.port || !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname)) return null;
      return { url: url.href, host: url.hostname, name: String(value.name || url.hostname).slice(0, 80) };
    } catch { return null; }
  }
  function showExternalPrompt(doc, value, errorText) {
    const target = validExternalDestination(value);
    doc.querySelector('.imap-external-prompt')?.remove();
    const previous = doc.activeElement;
    const dialog = doc.createElement('dialog'); dialog.className = 'imap-external-prompt';
    dialog.setAttribute('aria-label', 'Open approved website');
    const heading = doc.createElement('h3'); heading.textContent = target ? target.name : 'Website unavailable';
    const text = doc.createElement('p'); text.textContent = target ? `This opens ${target.host} outside Tyranny in a new tab.` : errorText || 'This website link is no longer available.';
    dialog.appendChild(heading); dialog.appendChild(text);
    const close = () => { if (typeof dialog.close === 'function') dialog.close(); dialog.remove(); previous?.focus?.(); };
    if (target) {
      const link = doc.createElement('a'); link.textContent = 'Open approved website'; link.href = target.url;
      link.target = '_blank'; link.rel = 'noopener noreferrer'; link.addEventListener('click', close); dialog.appendChild(link);
    }
    const cancel = doc.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Return to iMap'; cancel.addEventListener('click', close); dialog.appendChild(cancel);
    dialog.addEventListener('cancel', close); doc.body.appendChild(dialog);
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    cancel.focus?.(); return dialog;
  }

  /* ---------------- controller ---------------- */
  function createBillboards(opts = {}) {
    const env = {
      rpc: opts.rpc,                                            // async (etag) => payload
      clock: opts.clock || null,                                // { now(), gameTime?(ms) }
      gameTime: opts.gameTime || null,                          // (serverMs) => { isDaylight, minutes }
      imageBase: opts.imageBase || null,                        // storage base URL (unset → text only)
      navigate: opts.navigate || null,
      storage: opts.storage === undefined ? safeStorage(root) : opts.storage,
      setTimeout: opts.setTimeout || root.setTimeout.bind(root),
      clearTimeout: opts.clearTimeout || root.clearTimeout.bind(root),
      now: opts.now || (() => Date.now()),
      doc: opts.document || root.document || null,
      win: opts.window || (typeof root.addEventListener === 'function' ? root : null),
    };
    let data = null, screens = null, started = false, lastFetch = -Infinity, failures = 0, inflight = null;
    let rotateTimer = null, refreshTimer = null, serverSkew = 0, shown = { ad: undefined, night: undefined, pres: undefined };
    const listeners = [];
    let state = 'idle';

    const now = () => (env.clock && typeof env.clock.now === 'function' ? env.clock.now() : env.now() + serverSkew);
    const isNight = (ms) => { try { const g = env.gameTime && env.gameTime(ms); return g ? !g.isDaylight : false; } catch { return false; } };

    function readCache() {
      try { const raw = env.storage && env.storage.getItem(CACHE_KEY); return raw ? normalize(JSON.parse(raw)) : null; } catch { return null; }
    }
    function writeCache(payload) {
      try { if (env.storage) env.storage.setItem(CACHE_KEY, JSON.stringify(payload)); } catch { /* quota / private mode */ }
    }

    function currentAd() {
      if (!data) return null;
      const live = liveAds(data.ads, now());
      const i = rotationIndex(now(), data.rotationSeconds, live.length);
      return i < 0 ? null : live[i];
    }

    function render() {
      if (!screens) return;
      const ad = currentAd(), night = isNight(now());
      const key = ad ? `${ad.id}:${ad.title}:${ad.body}:${ad.image}:${ad.imageNight}:${ad.destination?.type || ''}:${ad.destination?.key || ''}` : (data ? 'empty' : 'loading');
      if (key !== shown.ad || night !== shown.night) { drawAd(screens.ad, ad, night); shown.ad = key; shown.night = night; }
      const pk = data ? JSON.stringify(data.president) : null;
      if (pk !== shown.pres) { drawPresident(screens.pres, data ? data.president : null); shown.pres = pk; }
    }

    function scheduleRotation() {
      if (rotateTimer) { env.clearTimeout(rotateTimer); rotateTimer = null; }
      if (!started || !data) return;
      const live = liveAds(data.ads, now());
      if (!data.ads.length) return;                              // empty inventory: nothing to rotate
      // ≥ 2 live ads: wake at the next shared rotation slot. Otherwise re-check once a minute for
      // schedule edges and the day/night switch (no network).
      const wait = live.length >= 2 ? msToNextSlot(now(), data.rotationSeconds) + 20 : 60 * 1000;
      rotateTimer = env.setTimeout(() => { rotateTimer = null; render(); scheduleRotation(); }, wait);
    }

    function scheduleRefresh(ms) {
      if (refreshTimer) { env.clearTimeout(refreshTimer); refreshTimer = null; }
      if (started) refreshTimer = env.setTimeout(() => { refreshTimer = null; void refresh(); }, Math.max(1000, ms));
    }

    function refresh() {
      if (!started) return Promise.resolve(false);
      if (inflight) return inflight;
      inflight = (async () => {
        state = data ? 'refreshing' : 'loading';
        try {
          const p = await env.rpc(data ? data.etag : null);
          if (!p || typeof p !== 'object') throw new Error('Invalid billboard response');
          if (Number.isFinite(Number(p.server_now_ms))) serverSkew = Number(p.server_now_ms) - env.now();
          if (!p.not_modified) {
            const n = normalize(p);
            if (!n) throw new Error('Invalid billboard response');
            data = n; writeCache(p);
          } else if (data) {
            data.nextChangeMs = p.next_change_ms == null ? null : Number(p.next_change_ms);
          }
          failures = 0; lastFetch = env.now(); state = 'ready';
          render(); scheduleRotation();
          const untilChange = data && data.nextChangeMs ? data.nextChangeMs - now() + 500 : Infinity;
          scheduleRefresh(Math.min(REFRESH_MS, untilChange));
          return true;
        } catch (e) {
          failures += 1;
          if (!data) { data = readCache(); if (data) { render(); scheduleRotation(); } }
          state = data ? 'stale' : 'failed';
          scheduleRefresh(RETRY_MS[Math.min(failures, RETRY_MS.length) - 1]);
          return false;
        } finally { inflight = null; }
      })();
      return inflight;
    }

    function on(target, type, fn) {
      if (!target) return;
      target.addEventListener(type, fn);
      listeners.push(() => target.removeEventListener(type, fn));
    }

    function start(container) {
      if (started) return api;
      screens = findScreens(container);
      if (!screens) return api;                                  // renderer not built: do nothing
      started = true;
      if (!data) { data = readCache(); }
      render();
      on(env.doc, 'visibilitychange', () => {
        if (env.doc.hidden) return;
        render(); scheduleRotation();
        if (env.now() - lastFetch >= VISIBLE_REFETCH_MS) void refresh();
      });
      on(env.win, 'online', () => void refresh());
      void refresh();
      return api;
    }

    function stop() {
      started = false;
      if (rotateTimer) { env.clearTimeout(rotateTimer); rotateTimer = null; }
      if (refreshTimer) { env.clearTimeout(refreshTimer); refreshTimer = null; }
      while (listeners.length) listeners.pop()();
      state = 'idle';
    }

    /* ---- drawing (SVG, textContent only) ---- */
    function findScreens(container) {
      const doc = env.doc;
      const q = (id) => (container && container.querySelector ? container.querySelector(`#${id}`) : doc && doc.getElementById(id));
      const pres = q('imPresContent'), ad = q('imAdContent');
      return pres && ad ? { pres, ad } : null;
    }
    function make(tag, attrs, parent) {
      const n = env.doc.createElementNS(SVG, tag);
      for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
      if (parent) parent.appendChild(n);
      return n;
    }
    function textNode(parent, x, y, value, attrs) {
      const t = make('text', Object.assign({ x, y, 'text-anchor': 'middle' }, attrs), parent);
      t.textContent = value;                                      // never innerHTML
      return t;
    }
    function placeholderNodes(screen) {
      return [...screen.childNodes].filter((n) => n.getAttribute && !n.classList.contains('screen') && n.getAttribute('data-live') !== '1');
    }
    function setPlaceholder(screen, visible) {
      for (const n of placeholderNodes(screen)) {
        if (visible) n.removeAttribute('display'); else n.setAttribute('display', 'none');
      }
    }
    function clearLive(screen) {
      for (const n of [...screen.childNodes]) if (n.getAttribute && n.getAttribute('data-live') === '1') screen.removeChild(n);
    }
    function imageUrl(path) {
      if (!path || !env.imageBase || !PATH_RE.test(path)) return null;
      let base;
      try { base = new URL(env.imageBase); } catch { return null; }
      if (base.protocol !== 'https:') return null;
      return new URL(path, base.href.endsWith('/') ? base.href : `${base.href}/`).href;
    }
    function drawAd(screen, ad, night) {
      clearLive(screen);
      if (!ad) { setPlaceholder(screen, true); screen.setAttribute('data-state', data ? 'empty' : 'loading'); return; }
      setPlaceholder(screen, false);
      screen.setAttribute('data-state', 'ad');
      const g = make('g', { 'data-live': '1', class: `ad-live${night ? ' night' : ''}`, 'data-ad': ad.id }, screen);
      if (ad.destination) {
        g.setAttribute('role', 'link'); g.setAttribute('tabindex', '0');
        g.setAttribute('aria-label', `Open ${ad.title}`); g.setAttribute('style', 'cursor:pointer');
        g.addEventListener('click', (event) => { event.stopPropagation(); void api.activate(); });
        g.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void api.activate(); }
        });
      }
      const url = imageUrl(night && ad.imageNight ? ad.imageNight : ad.image);
      if (url) {
        make('image', { href: url, x: 0, y: 0, width: SCREEN_W, height: 98, preserveAspectRatio: 'xMidYMid slice' }, g);
        make('rect', { x: 0, y: 52, width: SCREEN_W, height: 46, fill: '#000', opacity: 0.55 }, g);
      }
      const top = url ? 62 : 16;
      textNode(g, 72, top, KIND_LABEL[ad.kind], { 'font-size': 8, 'font-weight': 800, fill: '#ffe27a', 'letter-spacing': 1 });
      const tl = wrap(ad.title, url ? 26 : 20, url ? 1 : 2);
      tl.forEach((line, i) => textNode(g, 72, top + 14 + i * 15, line, { 'font-size': url ? 11 : 14, 'font-weight': 800, fill: '#fff' }));
      if (ad.body && !url) wrap(ad.body, 26, 2).forEach((line, i) => textNode(g, 72, top + 14 + tl.length * 15 + 4 + i * 12, line, { 'font-size': 10, fill: night ? '#d8e2ff' : '#e6dcff' }));
      if (url && ad.body) textNode(g, 72, 92, wrap(ad.body, 30, 1)[0], { 'font-size': 8, fill: '#e6dcff' });
    }
    function drawPresident(screen, pres) {
      clearLive(screen);
      if (!pres || pres.state !== 'holder') { setPlaceholder(screen, true); screen.setAttribute('data-state', 'vacant'); return; }
      // Keep the title and the colour bar; replace only the two vacancy lines.
      for (const n of placeholderNodes(screen)) {
        const c = n.getAttribute('class') || '';
        if (/pres-line[12]/.test(c)) n.setAttribute('display', 'none'); else n.removeAttribute('display');
      }
      screen.setAttribute('data-state', 'holder');
      const g = make('g', { 'data-live': '1', class: 'pres-live' }, screen);
      wrap(pres.name, 20, 2).forEach((line, i) => textNode(g, 72, 50 + i * 16, line, { 'font-size': 13, 'font-weight': 800, fill: '#fff' }));
    }

    const api = {
      start, stop, refresh: () => refresh(), render,
      state: () => state,
      view: () => ({ ad: currentAd(), president: data ? data.president : null, rotationSeconds: data ? data.rotationSeconds : null }),
      // Navigation boundary (default off). Returns false unless an integration supplies `navigate`
      // AND the ad carries an allowed destination (none are allowed until D16 and the catalog exist).
      activate: (expectedId = null) => {
        const ad = currentAd(); if ((expectedId && ad?.id !== expectedId) || !ad || !env.navigate || !ad.destination) return false;
        try { const result = env.navigate(ad.destination, ad); return result && typeof result.then === 'function' ? result.then(Boolean).catch(() => false) : !!result; }
        catch { return false; }
      },
      _timers: () => ({ rotate: !!rotateTimer, refresh: !!refreshTimer, listeners: listeners.length }),
    };
    return api;
  }

  function safeStorage(r) { try { return r.localStorage || null; } catch { return null; } }

  const exported = { createBillboards, validAd, liveAds, rotationIndex, msToNextSlot, wrap, normalize, prepareBillboardImage, publicImageBase, validExternalDestination, showExternalPrompt, CACHE_KEY, REFRESH_MS };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // Browser wiring: one instance; imap.js calls start(root) on open and stop() on close.
  let instance = null;
  window.TyrannyBillboards = {
    async start(container) {
      const client = window.TYRANNY_SUPABASE;
      if (!client || typeof client.rpc !== 'function') return;
      try { if (!(await client.auth.getSession())?.data?.session?.user || !window.TyrannyIMap?.isOpen()) return; } catch { return; }
      if (!instance) {
        instance = createBillboards({
          rpc: async (etag) => {
            const { data, error } = await client.rpc('imap_get_billboards', { p_etag: etag });
            if (error) throw error;
            return data;
          },
          // Phase 6 clock provider when its patch is present; otherwise device time corrected by the
          // server time in each billboard response.
          clock: window.TyrannyWorldClock && typeof window.TyrannyWorldClock.serverNow === 'function'
            ? { now: () => window.TyrannyWorldClock.serverNow() } : null,
          gameTime: (ms) => window.TyrannyIMap && window.TyrannyIMap.clock ? window.TyrannyIMap.clock.gameTime(ms) : null,
          imageBase: window.TYRANNY_BILLBOARD_IMAGE_BASE || publicImageBase(window.TYRANNY_SUPABASE_CONFIG?.url || client.supabaseUrl),
          navigate: async (destination, ad) => {
            if (destination.type === 'external') {
              try {
                const { data, error } = await client.rpc('imap_resolve_external_destination', { p_ad_id: ad.id });
                if (error) throw error;
                if (!window.TyrannyIMap?.isOpen()) return false;
                if (!validExternalDestination(data)) throw new Error('Invalid destination');
                showExternalPrompt(document, data); return true;
              } catch {
                if (window.TyrannyIMap?.isOpen()) showExternalPrompt(document, null);
                return false;
              }
            }
            const catalog = window.TyrannyIMapCatalog;
            if (!catalog) return false;
            await catalog.load(); return catalog.navigateTo(destination);
          },
        });
      }
      instance.start(container);
    },
    stop() { if (instance) instance.stop(); },
    view() { return instance ? instance.view() : null; },
    activate(id) { return instance ? instance.activate(id) : false; },
    ...exported,
  };
})(typeof window !== 'undefined' ? window : globalThis);
