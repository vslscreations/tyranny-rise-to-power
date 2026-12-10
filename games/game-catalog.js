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
    Object.freeze({
      id: 'klipzi-city',
      title: 'Klipzi City',
      icon: './images/icons/klipzi-city.png',
      sourceUrl: 'https://play.city.klipzi.com/',
      launchType: 'external',
    }),
    Object.freeze({
      id: 'new-world-champions',
      title: 'New World Champions',
      icon: './images/icons/new-world-champions.png',
      sourceUrl: 'https://newworldchampions.tech/gioca/',
      launchType: 'external',
    }),
  ]);
});
