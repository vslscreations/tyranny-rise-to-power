// App launch screen: one shared overlay that shows an app's icon, name and a subtle loading
// indicator while the app initializes. It is shown only while real work is pending, removed as soon
// as the app reports it is ready, shows measured progress where the app can report it, and offers
// Retry / Home when loading fails. No artificial delays: for fast loads the overlay fades in after a
// short CSS delay, so an app that is ready within that time never flashes a loading screen.
(function (root) {
  'use strict';

  function createAppLaunch(options = {}) {
    const win = options.window || root;
    const doc = options.document || win.document;
    let el = null;
    let token = 0;

    function assetUrl(src) {
      return typeof win.TyrannyVersionedAssetUrl === 'function' ? win.TyrannyVersionedAssetUrl(src) : src;
    }
    function isImage(icon) { return typeof icon === 'string' && /[./]/.test(icon) && !/^\p{Extended_Pictographic}/u.test(icon); }

    function ensure() {
      if (el && el.isConnected) return el;
      const host = doc.querySelector('.phone-screen') || doc.body;
      el = doc.createElement('section');
      el.className = 'app-launch';
      el.hidden = true;
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.innerHTML = `
        <div class="app-launch-card">
          <span class="app-launch-icon" data-launch-icon aria-hidden="true"></span>
          <strong class="app-launch-name" data-launch-name></strong>
          <span class="app-launch-spinner" data-launch-spinner aria-hidden="true"></span>
          <span class="app-launch-bar" data-launch-bar hidden><span data-launch-fill></span></span>
          <span class="app-launch-text" data-launch-text>Loading…</span>
          <span class="app-launch-actions" data-launch-actions hidden>
            <button type="button" class="app-launch-retry" data-launch-retry>Retry</button>
            <button type="button" class="app-launch-home" data-launch-home>Home</button>
          </span>
        </div>`;
      host.appendChild(el);
      return el;
    }

    function hide(t) {
      if (t !== token || !el) return;
      el.hidden = true;
      el.classList.remove('is-failed', 'is-immediate');
    }

    // show({ name, icon, color, immediate }) → handle. A later show() supersedes an earlier one.
    function show(app = {}) {
      const node = ensure();
      const t = ++token;
      const icon = node.querySelector('[data-launch-icon]');
      icon.textContent = '';
      icon.style.backgroundImage = '';
      if (isImage(app.icon)) icon.style.backgroundImage = `url("${assetUrl(app.icon)}")`;
      else icon.textContent = app.icon || '';
      icon.style.setProperty('--launch-color', app.color || '#d3b06a');
      const nameEl = node.querySelector('[data-launch-name]');
      nameEl.textContent = '';
      // Brand title: "Tyranny: Rise To Power" set as two lines (wordmark), built from text nodes only.
      const parts = app.brand ? String(app.name || '').split(/(?<=:)\s+/) : [app.name || ''];
      parts.forEach((part) => { const line = doc.createElement('span'); line.textContent = part; nameEl.appendChild(line); });
      node.querySelector('[data-launch-bar]').hidden = true;
      node.querySelector('[data-launch-fill]').style.transform = 'scaleX(0)';
      node.querySelector('[data-launch-text]').textContent = app.brand ? 'Loading...' : 'Loading…';
      node.querySelector('[data-launch-actions]').hidden = true;
      node.querySelector('[data-launch-spinner]').hidden = false;
      node.classList.remove('is-failed');
      node.classList.toggle('is-immediate', !!app.immediate);
      node.classList.toggle('is-brand', !!app.brand);   // game title screen (iMap): wordmark, no app icon
      node.setAttribute('aria-label', `Loading ${app.name || 'app'}`);
      node.hidden = false;

      return {
        get active() { return t === token && !node.hidden; },
        progress(fraction, label) {
          if (t !== token) return;
          const f = Math.max(0, Math.min(1, Number(fraction) || 0));
          node.querySelector('[data-launch-bar]').hidden = false;
          node.querySelector('[data-launch-fill]').style.transform = `scaleX(${f})`;
          if (label) node.querySelector('[data-launch-text]').textContent = label;
        },
        ready() { hide(t); },
        fail(message, actions = {}) {
          if (t !== token) return;
          node.classList.add('is-failed', 'is-immediate');
          node.querySelector('[data-launch-spinner]').hidden = true;
          node.querySelector('[data-launch-bar]').hidden = true;
          node.querySelector('[data-launch-text]').textContent = message || 'This app could not load. Check your connection and try again.';
          const box = node.querySelector('[data-launch-actions]');
          box.hidden = false;
          const retry = box.querySelector('[data-launch-retry]');
          const home = box.querySelector('[data-launch-home]');
          retry.onclick = () => { hide(t); actions.retry?.(); };
          home.onclick = () => { hide(t); actions.home?.(); };
          try { retry.focus({ preventScroll: true }); } catch { /* focus is best effort */ }
        },
      };
    }

    function cancel() { token += 1; if (el) { el.hidden = true; el.classList.remove('is-failed', 'is-immediate'); } }

    return { show, cancel, isVisible: () => !!el && !el.hidden };
  }

  if (typeof module === 'object' && module.exports) module.exports = { createAppLaunch };
  if (typeof window !== 'undefined' && window.document) window.TyrannyAppLaunch = createAppLaunch({ window, document: window.document });
})(typeof window !== 'undefined' ? window : globalThis);
