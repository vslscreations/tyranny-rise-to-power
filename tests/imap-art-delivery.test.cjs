const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, 'imap/imap-assets.js'), 'utf8'), context);
const manifest = context.window.TyrannyIMapAssets;
const approved = require('../docs/imap/approved-artwork.json');

function dimensions(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) {
    assert.equal(bytes.readUInt8(24), 8, 'PNG depth');
    assert.equal(bytes.readUInt8(25), 6, 'PNG RGBA color type');
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
  for (let pos = 12; pos + 8 <= bytes.length;) {
    const tag = bytes.toString('ascii', pos, pos + 4), size = bytes.readUInt32LE(pos + 4), start = pos + 8;
    assert.ok(start + size <= bytes.length, 'complete WebP chunk');
    if (tag === 'VP8X') return [1 + bytes.readUIntLE(start + 4, 3), 1 + bytes.readUIntLE(start + 7, 3)];
    if (tag === 'VP8L') {
      assert.equal(bytes[start], 0x2f);
      const packed = bytes.readUInt32LE(start + 1);
      return [1 + (packed & 0x3fff), 1 + ((packed >>> 14) & 0x3fff)];
    }
    if (tag === 'VP8 ') return [bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff];
    pos = start + size + (size % 2);
  }
  assert.fail('Missing WebP image data');
}

test('all approved delivered artwork keeps its accepted bytes and exact canvas sizes', () => {
  assert.equal(approved.length, 80);
  const hashes = new Set();
  for (const asset of approved) {
    const bytes = fs.readFileSync(path.join(root, 'imap/assets', asset.file));
    assert.deepEqual(dimensions(bytes), asset.dimensions, asset.file);
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');
    assert.equal(hash, asset.sha256, `${asset.file}: approved artwork changed`);
    assert.ok(!hashes.has(hash), `${asset.file}: accidental duplicate`);
    hashes.add(hash);
  }
});

test('registry activates all 80 delivered assets and never activates billboard concepts', () => {
  const paths = [];
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if ((key === 'src' || key === 'nightSrc') && child) paths.push(child);
      else if (typeof child === 'object') visit(child);
    }
  }
  visit(manifest);
  assert.equal(paths.length, 80);
  assert.deepEqual(paths.sort(), approved.map(a => a.file).sort());
  assert.equal(manifest.landmarks.presboard.src, null);
  assert.equal(manifest.landmarks.commboard.src, null);
  for (const [style, list] of Object.entries(manifest.ordinary)) {
    assert.deepEqual(Array.from(list, a => a.width), [160, 260, 400, 532], style);
    for (const asset of list) {
      assert.equal(asset.height, 544);
      assert.equal(asset.nightSrc, asset.src.replace('.webp', '-night.webp'));
    }
  }
});
