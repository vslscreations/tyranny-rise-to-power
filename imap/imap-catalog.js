/*
 * iMap shared catalog — client provider.
 *
 * One read-only view of buildings and apps for every iMap feature, derived from the EXISTING
 * definitions (no new client-side source of truth):
 *   buildings ← TyrannyIMap.geometry.LOCATIONS (imap/imap.js): name, app, soon/locked, position
 *   apps      ← appCatalog (app.js): name, locked
 * The server catalog (imap_get_catalog, migration 20261202000005) mirrors the same identifiers for
 * server-side validation; `verifyAgainstServer()` reports any drift without changing behaviour.
 *
 * Boundaries for later phases (all inert today):
 *   - navigation:   canNavigate(dest) → false unless navigation is enabled by integration AND the
 *                   server allows that destination (billboards: owner decision D16).
 *   - presence:     buildingForLocation(key) → stable key/name for "where is this citizen".
 *   - occupancy:    occupancyStatus(key) / chatStatus(key) → 'planned' | 'enabled' | 'disabled' | 'none'
 *                   from the server catalog when loaded; never enables anything itself.
 *   - admin:        describe() → merged view for the Control Center (read-only).
 * Existing building navigation (imap.js openLocation → openApp) is unchanged; navigateTo(dest)
 * routes through the same openApp / TyrannyIMap paths when an integration explicitly allows it.
 */
(function (root) {
  'use strict';

  const KEY_RE = /^[a-z][a-z0-9]{1,23}$/;
  const BILLBOARDS = new Set(['presboard', 'commboard']);

  /* ---------- pure helpers (tested) ---------- */
  function availabilityOf(loc) {
    if (BILLBOARDS.has(loc.key)) return 'display';
    if (loc.locked) return 'locked';
    if (loc.appId) return 'open';
    return 'coming_soon';
  }
  function buildLocal(locations, apps) {
    const buildings = {}, appMap = {};
    for (const [key, a] of Object.entries(apps || {})) {
      if (!KEY_RE.test(key)) continue;
      appMap[key] = { key, name: String(a.name || key), availability: a.locked ? 'locked' : 'open' };
    }
    for (const [key, loc] of Object.entries(locations || {})) {
      if (!KEY_RE.test(key)) continue;
      buildings[key] = {
        key, name: String(loc.name), kind: BILLBOARDS.has(key) ? 'billboard' : 'landmark',
        app_key: loc.appId || null, availability: availabilityOf({ ...loc, key }),
        map_col: loc.col, map_row: loc.row,
      };
    }
    return { buildings, apps: appMap };
  }
  // Compares the client definitions with the server catalog. Server-only fields (features,
  // destination_allowed) and client-only apps that are not tiles are ignored.
  function diffCatalogs(local, server) {
    const issues = [];
    const sb = Object.fromEntries((server.buildings || []).map((b) => [b.key, b]));
    for (const [k, b] of Object.entries(local.buildings)) {
      const s = sb[k];
      if (!s) { issues.push(`building ${k} missing on server`); continue; }
      for (const f of ['name', 'kind', 'app_key', 'availability', 'map_col', 'map_row']) if (s[f] !== b[f]) issues.push(`building ${k}.${f}: client ${b[f]} ≠ server ${s[f]}`);
    }
    for (const k of Object.keys(sb)) if (!local.buildings[k]) issues.push(`building ${k} missing on client`);
    const sa = Object.fromEntries((server.apps || []).map((a) => [a.key, a]));
    for (const [k, a] of Object.entries(local.apps)) {
      const s = sa[k];
      if (!s) { issues.push(`app ${k} missing on server`); continue; }
      if (s.name !== a.name) issues.push(`app ${k}.name: client ${a.name} ≠ server ${s.name}`);
      if (a.availability === 'locked' && s.availability !== 'locked') issues.push(`app ${k} is locked on the client but not on the server`);
    }
    return issues;
  }
  function validDestination(dest) {
    if (!dest || typeof dest !== 'object') return null;
    if (dest.type === 'none') return dest.key == null ? { type: 'none', key: null } : null;
    if ((dest.type === 'app' || dest.type === 'building') && typeof dest.key === 'string' && KEY_RE.test(dest.key)) return { type: dest.type, key: dest.key };
    return null;                                                   // URLs and anything else are rejected
  }

  function createCatalog(opts = {}) {
    const env = {
      locations: opts.locations || (() => (root.TyrannyIMap && root.TyrannyIMap.geometry ? root.TyrannyIMap.geometry.LOCATIONS : {})),
      apps: opts.apps || (() => (typeof appCatalog !== 'undefined' ? appCatalog /* global from app.js */ : {})),
      rpc: opts.rpc || null,
      openApp: opts.openApp || null,
      openBuilding: opts.openBuilding || null,
      navigationEnabled: opts.navigationEnabled === true,          // default off (D16)
    };
    let server = null;

    const local = () => buildLocal(env.locations(), env.apps());
    function building(key) { return local().buildings[key] || null; }
    function app(key) { return local().apps[key] || null; }
    function serverBuilding(key) { return server ? (server.buildings || []).find((b) => b.key === key) || null : null; }
    function featureStatus(key, feature) {
      if (!building(key)) return 'none';
      const s = serverBuilding(key);
      return s && s.features && s.features[feature] ? s.features[feature] : 'none';
    }

    async function load() {
      if (!env.rpc) return null;
      try { server = await env.rpc(); } catch { server = null; }
      return server;
    }
    async function verifyAgainstServer() {
      const s = server || (await load());
      if (!s) return { checked: false, issues: [] };
      return { checked: true, issues: diffCatalogs(local(), s) };
    }

    function canNavigate(dest) {
      const d = validDestination(dest);
      if (!d || d.type === 'none' || !env.navigationEnabled || !server) return false;
      if (d.type === 'app') {
        const s = (server.apps || []).find((a) => a.key === d.key), l = app(d.key);
        return !!(s && l && s.destination_allowed && s.availability === 'open' && l.availability === 'open');
      }
      const s = serverBuilding(d.key), l = building(d.key);
      return !!(s && l && s.destination_allowed && (l.availability === 'open' || l.availability === 'coming_soon'));
    }
    function navigateTo(dest) {
      if (!canNavigate(dest)) return false;
      if (dest.type === 'app' && env.openApp) { env.openApp(dest.key); return true; }
      if (dest.type === 'building' && env.openBuilding) { env.openBuilding(dest.key); return true; }
      return false;
    }

    return {
      buildings: () => Object.values(local().buildings),
      apps: () => Object.values(local().apps),
      building, app,
      buildingForLocation: (key) => { const b = building(key); return b ? { key: b.key, name: b.name } : null; },
      occupancyStatus: (key) => featureStatus(key, 'occupancy'),
      chatStatus: (key) => featureStatus(key, 'chat'),
      canNavigate, navigateTo, load, verifyAgainstServer,
      describe: () => ({ local: local(), server, loaded: !!server }),
    };
  }

  const exported = { createCatalog, buildLocal, diffCatalogs, validDestination, availabilityOf, KEY_RE };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // Browser instance: local data immediately; the server catalog loads on demand (no polling).
  const client = window.TYRANNY_SUPABASE;
  window.TyrannyIMapCatalog = Object.assign(createCatalog({
    rpc: client && typeof client.rpc === 'function'
      ? async () => { const { data, error } = await client.rpc('imap_get_catalog'); if (error) throw error; return data; } : null,
    // Existing navigation paths only; server-approved internal billboard targets use D16.
    openApp: (key) => { if (typeof openApp === 'function') openApp(key, 'normal', { source: 'imap' }); },
    openBuilding: (key) => { if (window.TyrannyIMap) window.TyrannyIMap.openBuilding(key); },
    navigationEnabled: true,
  }), exported);
})(typeof window !== 'undefined' ? window : globalThis);
