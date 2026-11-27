#!/usr/bin/env node
// Local browser smoke test of a built Pages artifact under the GitHub Pages repository subpath.
// Serves .pages-build at http://127.0.0.1:<port>/<subpath>/ and loads it in headless Chrome via the
// DevTools protocol (Node built-ins only; no npm packages). Reports same-origin requests that failed,
// console errors, and whether the main modules initialised. No sign-in, no live backend calls are
// verified (external requests such as the Supabase CDN may be blocked in the test environment).
//
//   CHROME=/path/to/chrome node tools/pages-smoke.mjs [--dir .pages-build] [--subpath tyranny-rise-to-power]
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';

const a = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };
const DIR = path.resolve(a('--dir', '.pages-build'));
const SUB = `/${a('--subpath', 'tyranny-rise-to-power').replace(/^\/|\/$/g, '')}/`;
const CHROME = process.env.CHROME || 'google-chrome';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
  '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith(SUB)) { res.writeHead(404); return res.end(); }        // like GitHub Pages: only the subpath exists
  let rel = decodeURIComponent(url.pathname.slice(SUB.length)) || 'index.html';
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(DIR, rel);
  if (!file.startsWith(DIR + path.sep)) { res.writeHead(403); return res.end(); }
  try { const body = await fs.readFile(file); res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const origin = `http://127.0.0.1:${port}`;
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'pages-smoke-'));
const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((resolve, reject) => {
  let buf = ''; const t = setTimeout(() => reject(new Error('Chrome did not start')), 15000);
  chrome.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); resolve(m[1]); } });
});
const targets = await (await fetch(wsUrl.replace(/^ws/, 'http').replace(/\/devtools\/browser\/.*/, '/json/list'))).json();
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map(); const events = [];
ws.addEventListener('message', (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } else events.push(msg); });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Network.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await send('Page.navigate', { url: `${origin}${SUB}` });
await new Promise((r) => setTimeout(r, 6000));
const evalJs = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true })).result?.result?.value;
const checks = await evalJs(`({
  title: document.title,
  baseOk: location.pathname === '${SUB}',
  scripts: [...document.scripts].filter(s => s.src.startsWith(location.origin)).length,
  imap: typeof window.TyrannyIMap === 'object',
  catalog: !!(window.TyrannyIMapCatalog && window.TyrannyIMapCatalog.buildings().length === 12),
  admin: typeof window.TyrannyIMapAdmin === 'object' && typeof window.TyrannyIMapAdmin.open === 'function',
  adminVisible: !!document.querySelector('.imap-admin, .imap-admin-entry'),
  billboards: typeof window.TyrannyBillboards === 'object',
  stylesheets: [...document.styleSheets].filter(s => s.href && s.href.startsWith(location.origin)).length,
  manifest: !!document.querySelector('link[rel=manifest]'),
})`);
const failed = [];
const urls = new Map();
for (const e of events) {
  if (e.method === 'Network.requestWillBeSent') urls.set(e.params.requestId, e.params.request.url);
  if (e.method === 'Network.responseReceived' && e.params.response.url.startsWith(origin) && e.params.response.status >= 400) failed.push(`${e.params.response.status} ${e.params.response.url.slice(origin.length)}`);
  if (e.method === 'Network.loadingFailed') { const u = urls.get(e.params.requestId) || '?'; if (u.startsWith(origin)) failed.push(`failed ${u.slice(origin.length)} (${e.params.errorText})`); }
}
const external = [...new Set([...urls.values()].filter((u) => !u.startsWith(origin) && /^https?:/.test(u)).map((u) => new URL(u).host))];
const consoleErrors = events.filter((e) => (e.method === 'Runtime.exceptionThrown') || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error'))
  .map((e) => (e.params.exceptionDetails ? e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text : e.params.entry.text).split('\n')[0]);
ws.close(); chrome.kill('SIGKILL'); server.close();
const report = { url: `${origin}${SUB}`, checks, sameOriginFailures: failed, externalHosts: external, consoleErrors };
console.log(JSON.stringify(report, null, 2));
process.exitCode = failed.length === 0 && checks && checks.baseOk ? 0 : 1;
