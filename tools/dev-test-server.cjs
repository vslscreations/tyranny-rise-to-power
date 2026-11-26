#!/usr/bin/env node
/*
 * Development-only launcher: serves this game folder with the TEST Supabase project.
 *
 *   node tools/dev-test-server.cjs                 # Mac only (http://localhost:8787)
 *   node tools/dev-test-server.cjs --lan           # also reachable from a phone on the same Wi-Fi
 *   node tools/dev-test-server.cjs --test-config "/path/to/TEST repo/supabase-config.js"
 *
 * Nothing on disk changes. supabase-config.js (production) is never read or modified: requests
 * for it get the TEST project's config instead, taken from the TEST repo's own supabase-config.js.
 * The server refuses to start unless that config points at the TEST project.
 * The service worker is replaced by one that unregisters itself, so nothing is cached.
 * Never deploy this file's output; it only exists for local testing.
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const TEST_REF = 'lbudrtbplhztjsazbito';
const PROD_REF = 'msbaewlbbipflcmvjkjf';
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const LAN = args.includes('--lan');
const PORT = Number(opt('--port', 8787));
const TEST_CONFIG = path.resolve(opt('--test-config', path.join(ROOT, '..', 'tyranny rise to power - TEST', 'supabase-config.js')));

function readTestConfig() {
  let src;
  try { src = fs.readFileSync(TEST_CONFIG, 'utf8'); } catch {
    throw new Error(`TEST config not found: ${TEST_CONFIG}\nPass --test-config "<TEST repo>/supabase-config.js".`);
  }
  const url = (src.match(/url:\s*['"]([^'"]+)['"]/) || [])[1];
  const anonKey = (src.match(/anonKey:\s*['"]([^'"]+)['"]/) || [])[1];
  if (!url || !anonKey) throw new Error('Could not read url/anonKey from the TEST config.');
  if (url !== `https://${TEST_REF}.supabase.co`) throw new Error(`Refusing to start: TEST config points at ${url}, not the TEST project ${TEST_REF}.`);
  if (src.includes(PROD_REF)) throw new Error('Refusing to start: the TEST config mentions the production project.');
  return { url, anonKey };
}

let cfg;
try { cfg = readTestConfig(); } catch (e) { console.error(e.message); process.exit(1); }
const CONFIG_JS = `// Served by tools/dev-test-server.cjs — TEST project only. Not a file on disk.
window.TYRANNY_ENV = 'TEST';
window.TYRANNY_SUPABASE_CONFIG = ${JSON.stringify(cfg)};
`;
const SW_JS = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.registration.unregister()));
`;
const BANNER = `<div id="tyranny-test-banner" style="position:fixed;left:0;right:0;top:0;z-index:2147483647;background:#b00020;color:#fff;font:600 11px/18px system-ui,sans-serif;text-align:center;pointer-events:none;letter-spacing:.04em">TEST DATABASE · ${TEST_REF} · local development only</div>`;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
// Never serve secrets, history, tooling or server-side code.
const BLOCKED = /(^|\/)(\.|node_modules\/|supabase\/|tests\/|tools\/|test-bootstrap\/|Claude outputs\/)/;

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  let rel;
  try { rel = decodeURIComponent(String(req.url).split(/[?#]/)[0]).replace(/^\/+/, ''); } catch { return send(res, 400, 'text/plain', 'Bad request'); }
  if (rel === '') rel = 'index.html';
  if (rel === 'supabase-config.js') return send(res, 200, TYPES['.js'], CONFIG_JS);
  if (rel === 'service-worker.js') return send(res, 200, TYPES['.js'], SW_JS);
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep) || BLOCKED.test(rel)) return send(res, 404, 'text/plain', 'Not found');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'text/plain', 'Not found');
    const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
    if (rel === 'index.html') {
      const html = buf.toString('utf8')
        .split(`https://${PROD_REF}.supabase.co`).join(cfg.url)
        .replace(/<title>/i, '<title>[TEST] ')
        .replace(/<body([^>]*)>/i, (m) => `${m}\n${BANNER}`);
      return send(res, 200, type, html);
    }
    send(res, 200, type, buf);
  });
});

const host = LAN ? '0.0.0.0' : '127.0.0.1';
server.listen(PORT, host, () => {
  console.log(`\nTyranny TEST build (project ${TEST_REF}) — development only`);
  console.log(`  Mac:   http://localhost:${PORT}`);
  if (LAN) {
    for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) console.log(`  Phone: http://${a.address}:${PORT}   (same Wi-Fi)`);
    }
  }
  console.log('  Stop:  Ctrl+C\n');
});
