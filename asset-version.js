(function (root) {
  'use strict';

  const RESOURCE = /\.(?:js|css|webmanifest|png|webp|svg|jpe?g|gif|ico|woff2?|ttf|otf)$/i;

  function withBuildVersion(value, buildId, baseUrl, locationOrigin) {
    if (typeof value !== 'string' || !value || !buildId || /^(?:[a-z][a-z\d+.-]*:|\/\/|\/|#)/i.test(value)) return value;
    let url;
    try { url = new URL(value, baseUrl); } catch { return value; }
    if (!RESOURCE.test(url.pathname)) return value;
    const origin = locationOrigin || (() => { try { return new URL(baseUrl).origin; } catch { return null; } })();
    if (!origin || url.origin !== origin) return value;
    url.searchParams.set('v', String(buildId));
    return url.href;
  }

  function versionedAssetUrl(value) {
    const buildId = root.document?.querySelector('meta[name="tyranny-build-id"]')?.content;
    return withBuildVersion(value, buildId, root.document?.baseURI || root.location?.href, root.location?.origin);
  }

  if (typeof module === 'object' && module.exports) module.exports = { withBuildVersion };
  if (root.document) root.TyrannyVersionedAssetUrl = versionedAssetUrl;
})(typeof window !== 'undefined' ? window : globalThis);