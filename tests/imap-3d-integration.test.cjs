'use strict';
// iMap 3D renderer integration: the bundle is current, demo-free, optional, and wired to authoritative state.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const imap = read('imap/imap.js');
const bundle = read('imap/imap-city-renderer.js');

test('the committed 3D bundle matches renderer3d/src (node renderer3d/build.mjs --check)', () => {
  execFileSync(process.execPath, [path.join(root, 'renderer3d/build.mjs'), '--check'], { cwd: root, stdio: 'pipe' });
});

test('the bundle carries no prototype simulation or placeholder data', () => {
  for (const banned of ['demo/', 'simulateCrowd', 'fakePresence', 'DEMO_', 'Math.random() * 40']) {
    assert.ok(!bundle.includes(banned), `bundle contains ${banned}`);
  }
  assert.match(bundle, /TyrannyCityRenderer/);
});

test('imap.js feeds the renderer only from server/walk state', () => {
  assert.match(imap, /city3d\.setPresence\(state\.open && !document\.hidden \? view\.members : \[\]\)/);
  assert.match(imap, /city3d\.setPlayerSquare\(to, \{ animate: to === GEO\.nextSquare\(from\) \}\)/);
  assert.match(imap, /city3d\?\.setDarkness\(dark\)/);
  assert.match(imap, /landmarkTap: \(key\) => openLocation\(key\)/);
  assert.match(imap, /fallback: \(reason\) => fallbackTo2D\(reason\)/);
  assert.match(imap, /city3d\?\.resetInputs\(\);\s+\/\/ never show the previous account/);
  assert.doesNotMatch(imap, /setPresence\(\s*\[\s*\{/);   // no hard-coded citizens
});

test('2D map stays available: opt-out switches and automatic fallback', () => {
  assert.match(imap, /imap2d/);
  assert.match(imap, /tyranny\.imap\.renderer/);
  assert.match(imap, /function fallbackTo2D\(reason\)/);
  assert.match(read('imap/imap.css'), /\.imap-overlay\.imap-3d-mode \.imap-stage \{ display: none; \}/);
});

test('sign-out releases the 3D renderer', () => {
  assert.match(read('app.js'), /window\.TyrannyIMap\?\.release\?\.\('logout'\)/);
  assert.match(imap, /release: \(reason\) => release3D\(reason\)/);
});

test('Club Tyranny keeps the internal nightclub id', () => {
  assert.match(imap, /nightclub:\s+\{ name: 'Club Tyranny'/);
  assert.match(read('supabase/migrations/20261202000060_imap_nightclub_display_name.sql'), /WHERE key = 'nightclub'/);
});
