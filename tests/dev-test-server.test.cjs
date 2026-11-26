// tools/dev-test-server.cjs: serves the TEST config only, never secrets, and refuses non-TEST configs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const SERVER = path.join(__dirname, '..', 'tools', 'dev-test-server.cjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tyr-dev-'));
const write = (name, url) => { const f = path.join(tmp, name); fs.writeFileSync(f, `window.TYRANNY_SUPABASE_CONFIG = { url: '${url}', anonKey: 'sb_publishable_test' };`); return f; };
const get = (port, p) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, body: b })); }).on('error', reject);
});

test('refuses to start with the production project', () => {
  const r = spawnSync(process.execPath, [SERVER, '--port', '18790', '--test-config', write('prod.js', 'https://msbaewlbbipflcmvjkjf.supabase.co')], { encoding: 'utf8', timeout: 5000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Refusing to start/);
});

test('serves the TEST config, a self-removing service worker, and nothing private', async (t) => {
  const port = 18791;
  const child = spawn(process.execPath, [SERVER, '--port', String(port), '--test-config', write('test.js', 'https://lbudrtbplhztjsazbito.supabase.co')]);
  t.after(() => child.kill());
  await new Promise((r) => child.stdout.once('data', r));
  const cfg = await get(port, '/supabase-config.js');
  assert.match(cfg.body, /lbudrtbplhztjsazbito/);
  assert.doesNotMatch(cfg.body, /msbaewlbbipflcmvjkjf/);
  assert.match((await get(port, '/service-worker.js')).body, /unregister/);
  const page = await get(port, '/');
  assert.equal(page.status, 200);
  assert.match(page.body, /TEST DATABASE/);
  assert.doesNotMatch(page.body, /msbaewlbbipflcmvjkjf/);
  for (const p of ['/.env', '/.git/config', '/supabase/config.toml', '/tools/dev-test-server.cjs', '/tests/', '/%2e%2e/%2e%2e/etc/passwd', '/imap/../.env']) {
    assert.equal((await get(port, p)).status, 404, p);
  }
  assert.equal((await get(port, '/imap/imap-walk.js')).status, 200);
});
