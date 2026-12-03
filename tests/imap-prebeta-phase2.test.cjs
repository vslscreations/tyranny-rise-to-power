// Pre-beta Phase 2 invariants: walk-then-encounter ordering, character-centred camera, reopen
// restore, owner icon placement, compact race card, night route lighting and the plain $ sign.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const imap = read('imap/imap.js');
const renderer = read('renderer3d/src/renderer.js');
const life = read('renderer3d/src/life.js');
const bundle = read('imap/imap-city-renderer.js');

test('encounter waits for arrival: held while arriving, released on walk completion with a safety timeout', () => {
  assert.match(imap, /if \(state\.arriving && v\.active && v\.phase === 'open'\) \{ heldEncounterView = v;/);
  assert.match(imap, /state\.arrivalTimer = setTimeout\(endArrival, 4000\)/);
  // The encounter is presented (held) only after the server accepted the step, then the walk animates.
  assert.match(imap, /beginArrival\(\);\s*\n\s*if \(result\?\.encounter\) encounter\?\.present\(result\.encounter\);[^\n]*\n\s*animateStep\(from, to, \(\) => \{ endArrival\(\); renderWalk\(\); \}\);/);
  // No further movement while the move is unresolved.
  assert.match(imap, /v\.pending \|\| state\.moving \|\| state\.arriving/);
  assert.match(imap, /pendingWalk3d = \{ to, done: release, timer: setTimeout\(\(\) => \{ pendingWalk3d = null; release\(\); \}, 3500\) \}/);
  // Closing iMap clears any hold (the server keeps the encounter; it is restored on reopen).
  assert.match(imap, /state\.moving = false; state\.arriving = false; clearTimeout\(state\.arrivalTimer\); heldEncounterView = null;/);
});

test('walk is brief with a gait, and reduced motion removes the gait', () => {
  assert.match(life, /dur: reduced \? 0\.3 : Math\.min\(2\.2, Math\.max\(1\.1, len \/ 7\)\)/);
  assert.match(life, /const swing = w\.reduced \? 0 :/);
  assert.match(life, /prefers-reduced-motion: reduce/);
});

test('camera: citizen centred in the HUD-free area at every zoom, overview kept, view restored on reopen', () => {
  assert.match(renderer, /function focusTarget\(p, out = new THREE\.Vector3\(\)\)/);
  assert.match(renderer, /st\.safeArea\.top \|\| 0\) - \(st\.safeArea\.bottom \|\| 0\)\) \/ 2 \/ ppu/);
  assert.match(renderer, /if \(st\.follow && !homing && focused\(\)\)/);
  assert.match(renderer, /if \(!focused\(\)\) \{ st\.follow = false; homing = true; \}/);
  assert.match(renderer, /restoreView: \(\) => core\?\.restoreView\(\) \|\| null/);
  assert.match(imap, /else city3d\.restoreView\?\.\(\);/);
  // A hidden (0×0) container must not reset the remembered zoom.
  assert.match(renderer, /if \(r\.width < 40 \|\| r\.height < 40\) return; resize\(\); computeHome\(\);/);
});

test('night route lighting: two cheap meshes, no dynamic lights, invisible by day', () => {
  assert.match(renderer, /name = 'route-night-strip'/);
  assert.match(renderer, /name = 'route-night-glows'/);
  assert.match(renderer, /\{ mat: stripMat, prop: 'opacity', day: 0, night: 0\.8 \}/);
  assert.match(renderer, /\{ mat: glowMat, prop: 'opacity', day: 0, night: 0\.75 \}/);
  const block = renderer.slice(renderer.indexOf('const routeLights = []'), renderer.indexOf('const buildMs'));
  assert.doesNotMatch(block, /PointLight|SpotLight/);
  assert.match(bundle, /route-night-strip/, 'bundle rebuilt');
});

test('owner Control Center entry joins the right-side control stack; race card and $ sign are compact', () => {
  assert.match(read('admin/imap-admin.js'), /\(scr\.querySelector\('\.imap-zoom'\) \|\| scr\)\.appendChild/);
  assert.match(read('admin/imap-admin.css'), /\.imap-zoom \.imap-admin-entry \{ position: static;/);
  assert.match(read('imap/imap-live-events.css'), /width: min\(192px, 52%\)/);
  const coin = read('imap/imap.css').match(/\.imap-coin\s*\{[^}]*\}/)[0];
  assert.doesNotMatch(coin, /border-radius:\s*50%/);
});

test('tutorial card 5 highlights a real nearby citizen in 3D (never an invented one)', () => {
  assert.match(imap, /const r = city3d\.peerRect\?\.\(\); if \(!r\) return null;/);
  assert.match(renderer, /peerRect: \(\) => core\?\.peerRect\(\) \|\| null/);
});
