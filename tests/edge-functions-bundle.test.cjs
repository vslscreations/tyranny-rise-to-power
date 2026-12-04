// Every Edge Function must parse and bundle (a syntax error once made tec-enforcement-admin undeployable).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.join(__dirname, '..', 'supabase', 'functions');

test('all Edge Functions parse and bundle', async () => {
  const names = fs.readdirSync(root).filter((n) => !n.startsWith('_') && fs.existsSync(path.join(root, n, 'index.ts')));
  assert.ok(names.length >= 10);
  for (const name of names) {
    await esbuild.build({ entryPoints: [path.join(root, name, 'index.ts')], bundle: true, write: false, format: 'esm',
      platform: 'neutral', logLevel: 'silent', external: ['https://*', 'npm:*', 'jsr:*'] })
      .catch((error) => assert.fail(`${name}: ${error.message}`));
  }
});
