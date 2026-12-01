// Billboard adapter: connects the EXISTING billboard module (imap/imap-billboards.js,
// window.TyrannyBillboards) to the two 3D billboard screens. It adds no data source, no fetching,
// no authorization and no navigation of its own:
//
//   content      TyrannyBillboards fetches, validates, caches and schedules exactly as today. The module
//                draws into its SVG screens; the adapter gives it a hidden stand-in container with the
//                same two screen groups (#imPresContent / #imAdContent, same placeholder nodes as
//                imap.js), so the module runs unmodified. Every time the module redraws, the adapter
//                re-reads module.view() and repaints the 3D canvases.
//   images       only `ad.image` / `ad.imageNight` paths the module already validated, resolved against
//                the same storage base URL with the same https + path checks.
//   day/night    whatever the module chose (it marks its live group with class "night").
//   interaction  tap on the community board → module.activate(adId), which keeps the module's rules
//                (default-off navigation, server catalog, external-destination prompt). Returns false
//                when the module does not handle it, so the host falls back to its normal landmark tap.
import { drawPresidentScreen, drawCommunityScreen, wrap as localWrap } from './billboard-screens.js';

const PATH_RE = /^ads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg)$/;
const SVG = 'http://www.w3.org/2000/svg';

// Two modes:
//   screensRoot given  → the game already runs the module against its own (hidden) 2D screens
//                        (imap.js calls TyrannyBillboards.start(root)/stop()); the adapter only
//                        observes those screens. This is the mode used inside the game.
//   no screensRoot     → standalone: the adapter supplies a hidden stand-in and starts/stops the module.
export function createBillboardAdapter({ renderer, billboards, imageBase = null, screensRoot = null, document: doc = globalThis.document } = {}) {
  if (!renderer) throw new Error('billboard adapter: renderer required');
  const mod = billboards || globalThis.TyrannyBillboards;
  if (!mod) throw new Error('billboard adapter: TyrannyBillboards not loaded');
  const wrap = typeof mod.wrap === 'function' ? mod.wrap : localWrap;

  const observeOnly = !!screensRoot;
  // Hidden stand-in for the 2D screens (same ids, classes and placeholder text as imap.js).
  const host = observeOnly ? null : doc.createElement('div');
  let svg, pres, ad;
  if (observeOnly) {
    svg = screensRoot;
    pres = screensRoot.querySelector('#imPresContent'); ad = screensRoot.querySelector('#imAdContent');
    if (!pres || !ad) throw new Error('billboard adapter: screensRoot has no billboard screens');
  } else {
  host.hidden = true; host.setAttribute('aria-hidden', 'true'); host.dataset.tcrBillboardStub = '1';
  svg = doc.createElementNS(SVG, 'svg'); host.appendChild(svg);
  const el = (tag, attrs, parent, text) => { const n = doc.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); if (text != null) n.textContent = text; parent.appendChild(n); return n; };
  pres = el('g', { id: 'imPresContent', class: 'billboard-screen', 'data-screen': 'presboard' }, svg);
  el('rect', { class: 'screen', width: 144, height: 98 }, pres);
  el('text', { x: 72, y: 24 }, pres, 'THE PRESIDENT');
  el('text', { x: 72, y: 50, class: 'pres-line1' }, pres, 'Awaiting official');
  el('text', { x: 72, y: 67, class: 'pres-line2' }, pres, 'election results');
  ad = el('g', { id: 'imAdContent', class: 'billboard-screen', 'data-screen': 'commboard' }, svg);
  el('rect', { class: 'screen', width: 144, height: 98 }, ad);
  el('text', { x: 72, y: 30 }, ad, 'COMMUNITY');
  el('text', { x: 72, y: 50 }, ad, 'BILLBOARD');
  el('text', { x: 72, y: 78, class: 'ad-line' }, ad, 'Your ad here soon');
  doc.body.appendChild(host);
  }

  let started = false, scheduled = false, imgKey = null, img = null, unBuilt = null;
  const shown = { pres: undefined, ad: undefined };

  function imageUrl(path) {
    if (!path || !imageBase || !PATH_RE.test(path)) return null;
    let base; try { base = new URL(imageBase); } catch { return null; }
    if (base.protocol !== 'https:') return null;
    return new URL(path, base.href.endsWith('/') ? base.href : `${base.href}/`).href;
  }
  function view() { try { return mod.view() || { ad: null, president: null }; } catch { return { ad: null, president: null }; } }
  function isNight() { return !!ad.querySelector('[data-live="1"].night'); }

  function redraw(force = false) {
    scheduled = false;
    const v = view();
    const pc = renderer.billboardCanvas('presboard');
    const pk = JSON.stringify(v.president || null);
    if (pc && (force || pk !== shown.pres)) { drawPresidentScreen(pc, v.president || null, wrap); renderer.billboardUpdated('presboard'); shown.pres = pk; }
    const ac = renderer.billboardCanvas('commboard');
    const a = v.ad || null, night = isNight();
    const url = a ? imageUrl(night && a.imageNight ? a.imageNight : a.image) : null;
    const ak = a ? `${a.id}|${a.title}|${a.body}|${url}|${night}|${img && imgKey === url && img.complete ? 'img' : ''}` : 'placeholder';
    if (ac && (force || ak !== shown.ad)) {
      drawCommunityScreen(ac, { ad: a, image: url && imgKey === url && img?.complete && img.naturalWidth ? img : null, night }, wrap);
      renderer.billboardUpdated('commboard'); shown.ad = ak;
    }
    if (url && imgKey !== url) loadImage(url);
  }
  function loadImage(url) {
    imgKey = url; const i = new Image(); i.crossOrigin = 'anonymous'; i.decoding = 'async';
    i.onload = () => { if (imgKey === url) { img = i; schedule(); } };
    i.onerror = () => { if (imgKey === url) img = null; };    // text-only layout stays
    i.src = url;
  }
  function schedule() { if (scheduled) return; scheduled = true; queueMicrotask(() => redraw()); }
  const observer = new MutationObserver(schedule);
  observer.observe(svg, { subtree: true, childList: true, attributes: true, characterData: true });

  const api = {
    /** Call where imap.js calls TyrannyBillboards.start(root) (iMap open). */
    async start() {
      if (started) return; started = true;
      unBuilt = renderer.onBuilt(() => redraw(true));      // repaint after context loss / rebuild
      if (!observeOnly) await mod.start(host);
      redraw(true);
    },
    /** Call where imap.js calls TyrannyBillboards.stop() (iMap close). Screens keep their last frame. */
    stop() { if (!started) return; started = false; if (!observeOnly) { try { mod.stop(); } catch { /* ignore */ } } unBuilt?.(); unBuilt = null; },
    /** Landmark tap hook. Returns true when the billboard module handled the tap. */
    tap(key) {
      if (key !== 'commboard') return false;
      const a = view().ad;
      if (!a || !a.destination) return false;
      const r = mod.activate(a.id);
      return r !== false;
    },
    redraw: () => redraw(true),
    destroy() { api.stop(); observer.disconnect(); host?.remove(); },
    _stub: host,
  };
  return api;
}
