(function registerTyrannyGameCatalog(root, factory) {
  const catalog = factory();
  if (typeof module === 'object' && module.exports) module.exports = catalog;
  if (root) root.TyrannyGameCatalog = catalog;
})(typeof globalThis === 'object' ? globalThis : this, function createTyrannyGameCatalog() {
  return Object.freeze([
    Object.freeze({
      id: 'orbit-shift',
      title: 'Orbit Shift',
      icon: './images/icons/orbit-shift.png',
      sourceUrl: 'https://playgama.com/game/orbit-shift',
      launchType: 'external',
    }),
  ]);
});
