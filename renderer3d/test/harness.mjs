// Minimal headless-Chrome (CDP) harness shared by the test and measurement scripts.
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
export async function launch({ root = 'dist', width = 390, height = 844, dpr = 2, mobile = true, flags = [] } = {}) {
  const abs = path.resolve(root);
  const server = http.createServer((req, res) => { const u = decodeURIComponent(req.url.split('?')[0]); const p = path.join(abs, u === '/' ? 'index.html' : u); fs.readFile(p, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : 'text/html' }); res.end(d); }); }).listen(0);
  await new Promise((r) => server.on('listening', r));
  const port = server.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chr-'));
  const chrome = spawn(chromePath(), ['--headless=new', '--no-sandbox', ...gpuFlags(), '--ignore-gpu-blocklist', '--js-flags=--expose-gc', `--user-data-dir=${profile}`, '--remote-debugging-port=0', ...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((res, rej) => { let b = ''; const t = setTimeout(() => rej(new Error('no chrome')), 20000); chrome.stderr.on('data', (d) => { b += d; const m = b.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); res(m[1]); } }); });
  const list = await (await fetch(wsUrl.replace('ws://', 'http://').replace(/\/devtools\/browser.*/, '/json/list'))).json();
  const ws = new WebSocket(list.find((x) => x.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pend = new Map(); const logs = [];
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description).join(' ')); if (m.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)); });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval failed'); return r.result?.result?.value; };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
  return {
    port, send, ev, logs,
    async goto(p) { await send('Page.navigate', { url: `http://127.0.0.1:${port}/${p}` }); const t = Date.now(); while (!(await ev('document.readyState === "complete"').catch(() => false)) && Date.now() - t < 30000) await new Promise((r) => setTimeout(r, 100)); },
    async screenshot(file) { const s = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(s.result.data, 'base64')); },
    close() { ws.close(); chrome.kill('SIGKILL'); server.close(); },
  };
}

// Chrome location: CHROME_PATH, else the standard macOS / Linux installs.
function chromePath() {
  const candidates = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('Chrome not found. Install Google Chrome or set CHROME_PATH to its executable.');
  return found;
}

// GPU: Linux CI containers have no GPU, so they use SwiftShader. On macOS SwiftShader is a slow
// software path (well under 1 fps for this scene on an Intel MacBook), which measures the
// emulator rather than the renderer, so the real GPU (ANGLE/Metal) is used unless
// IMAP_TEST_SWIFTSHADER=1 asks for software rendering.
function gpuFlags() {
  const software = process.platform !== 'darwin' || process.env.IMAP_TEST_SWIFTSHADER === '1';
  return software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [];
}
