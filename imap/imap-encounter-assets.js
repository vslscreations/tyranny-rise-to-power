/*
 * iMap encounter artwork manifest (Phase 3C). Every entry is optional.
 *
 * Lookup order for an encounter: items[encounter.art_key] → categories[encounter.category] →
 * built-in fallback (category colour + glyph). A missing or broken file always falls back,
 * so encounters work with no artwork at all.
 *
 * Files are relative to basePath. Suggested format: WebP, 4:3 landscape, at least 960 × 720,
 * no text baked in (titles and choices are drawn live). See docs/imap/IMAP_ASSET_PRODUCTION_MANIFEST.md.
 * `art_key` is not sent by the server yet (proposed with the Phase 3C follow-up migration);
 * until then only category images are used.
 */
window.TyrannyIMapEncounterAssets = {
  version: 1,
  basePath: './imap/assets/encounters/',
  categories: {
    trivia:    { src: null }, // categories/trivia.webp
    moral:     { src: null }, // categories/moral.webp
    rare:      { src: null }, // categories/rare.webp
    moneytree: { src: null }, // categories/moneytree.webp  (Phase 4)
    financial: { src: null }, // categories/financial.webp  (disabled)
    crime:     { src: null }, // categories/crime.webp      (Phase 5)
    social:    { src: null }, // categories/social.webp     (Phase 7)
  },
  // Encounter-specific images, keyed by the encounter's art_key: { 'lost-wallet': { src: 'items/lost-wallet.webp' } }
  items: {},
};
