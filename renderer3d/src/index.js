// Production entry: window.TyrannyCityRenderer. No demo data, no HUD, no gameplay controls.
import { createCityRenderer, detectSupport, VERSION, SQUARE_COUNT, CORNERS } from './renderer.js';
import { createBillboardAdapter } from './billboard-adapter.js';
import { prewarmTextures, texturesReady } from './textures.js';
import { prewarmAtlas, atlasReady, loadCachedAtlas } from './atlas.js';

const api = {
  version: VERSION, SQUARE_COUNT, CORNERS,
  /** { ok, reason?, maxTexture? } — call before create(); on !ok keep the existing 2D renderer. */
  isSupported: detectSupport,
  /** Create (or return) the page's renderer; see renderer.js for options. */
  create: createCityRenderer,
  /** Connect window.TyrannyBillboards to the 3D screens. */
  createBillboardAdapter,
  /**
   * Optional idle-time preparation before the first create()/open(): generates the city's procedural
   * textures in small steps (`wait` resolves when the page is idle; resolve false to stop). No WebGL,
   * no network, no change to the rendered result. Returns a promise of true when ready.
   */
  prewarm: async (wait = () => new Promise((r) => setTimeout(() => r(true), 0))) => (await loadCachedAtlas()) || ((await prewarmTextures(wait)) && prewarmAtlas(wait)),
  /** Starts (or returns) the persistent atlas-cache read; resolves true when the next build can use it. */
  loadCache: loadCachedAtlas,
  prewarmed: () => texturesReady() && atlasReady(),
};
if (typeof window !== 'undefined') window.TyrannyCityRenderer = api;
export default api;
