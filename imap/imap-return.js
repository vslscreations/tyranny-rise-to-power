/*
 * iMap — context-aware building navigation (Phase 2E).
 *
 * Remembers that the current app visit started from an iMap building, and shows one shared
 * "Return to iMap" button (next to the phone's floating Home button) while it lasts.
 * The context belongs to the signed-in account that created it and ends when the citizen:
 *   - returns to iMap (button, or opening iMap any other way),
 *   - goes back to the phone (Home button / returnHome),
 *   - signs out, or another account is signed in.
 * Returning only reopens iMap: the camera is kept by iMap itself and the walking position is
 * re-read from the server (no step, no reset, no events).
 * No per-app code: app.js calls noteAppOpened() from openApp() and clear() from returnHome().
 */
(function (root) {
  'use strict';

  function createReturnNav(o) {
    const currentUser = o.currentUser || (() => null);
    let ctx = null; // { appId, user }

    function active() {
      if (!ctx) return false;
      if (ctx.user !== currentUser()) { ctx = null; return false; } // signed out or another account
      return true;
    }
    function sync() {
      try { (active() ? o.showButton : o.hideButton)?.(); } catch (e) { console.error('[iMap return] button update failed', e); }
    }

    return {
      /** Called by openApp(). source === 'imap' starts a building visit. Other opens keep an existing
       * visit (in-app links stay "inside" the visit); a visit never starts from the phone. */
      noteAppOpened(appId, source) {
        if (source === 'imap') ctx = { appId, user: currentUser() };
        else if (ctx) ctx.appId = appId;
        sync();
      },
      clear() { ctx = null; sync(); },
      isActive: active,
      context: () => (active() ? { ...ctx } : null),
      sync,
      /** Close the app and reopen iMap. Returns false (and does nothing) without a valid context. */
      returnToIMap() {
        if (!active()) { sync(); return false; }
        ctx = null;
        o.closeApps();      // reuses the phone's own returnHome()
        o.openIMap();       // iMap keeps its camera; walking state is re-read, never stepped
        sync();
        return true;
      },
    };
  }

  const api = { createReturnNav };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TyrannyIMapReturnNav = api;
})(typeof window !== 'undefined' ? window : globalThis);
