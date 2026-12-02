// Production entry: window.TyrannyCityRenderer. No demo data, no HUD, no gameplay controls.
import { createCityRenderer, detectSupport, VERSION, SQUARE_COUNT, CORNERS } from './renderer.js';
import { createBillboardAdapter } from './billboard-adapter.js';

const api = {
  version: VERSION, SQUARE_COUNT, CORNERS,
  /** { ok, reason?, maxTexture? } — call before create(); on !ok keep the existing 2D renderer. */
  isSupported: detectSupport,
  /** Create (or return) the page's renderer; see renderer.js for options. */
  create: createCityRenderer,
  /** Connect window.TyrannyBillboards to the 3D screens. */
  createBillboardAdapter,
};
if (typeof window !== 'undefined') window.TyrannyCityRenderer = api;
export default api;
