#!/usr/bin/env node
// Release preflight for the GitHub Pages artifact (Phase 11).
// Checks a built artifact directory (default .pages-build) and prints findings WITHOUT printing any
// secret value (only file, line and the kind of finding).
//
//   node tools/release-preflight.mjs [--dir .pages-build] [--env production|test]
//
// What it checks: required runtime files; forbidden files; unsafe names and symlinks; broken local
// references from HTML, CSS, JS, the web manifest and the service worker; missing script/style
// dependencies; root-absolute paths that break under the GitHub Pages repository subpath; TEST
// configuration in a production artifact; administrative module wiring; service-worker cache safety;
// secrets (service-role keys, private keys, tokens).
// What it does NOT check: database authorization, RLS, RPC grants. Those are verified by the database
// test suites and the privilege audit; a clean preflight says nothing about server security.
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const IMG = ['.png', '.webp', '.svg', '.jpg', '.jpeg', '.gif', '.ico'];
export const ALLOWLIST = {
  rootFiles: new Set(['index.html', 'manifest.webmanifest', 'service-worker.js', 'scipt.css', 'supabase-config.js', 'supabase-client.js',
    'asset-version.js', 'activity-center.js', 'app-launch.js', 'app.js', 'creator-notifications.js', 'notifications.js', 'live-balance.js', 'leveling.js',
    'tutorials.js', 'push-notifications.js', 'stock-market.js']),
  dirs: {
    assets: { extensions: new Set(IMG), exclude: ['assets/references/', 'assets/skill tree asset pack.0/'] },
    images: { extensions: new Set(IMG), exclude: [] },
    games: { extensions: new Set(['.js']), exclude: [] },
    imap: { extensions: new Set(['.js', '.css', ...IMG]), exclude: ['imap/assets/landmarks/presidential-billboard.webp', 'imap/assets/landmarks/community-billboard.webp'] },
    admin: { extensions: new Set(['.js', '.css']), exclude: [] },
  },
  generated: new Set(['version.json']),
};
// Always required for the game shell to start.
export const REQUIRED = ['index.html', 'manifest.webmanifest', 'service-worker.js', 'scipt.css', 'asset-version.js', 'supabase-config.js', 'supabase-client.js', 'app.js', 'imap/imap.js', 'games/game-catalog.js'];
// Supabase project references that must never ship in a production artifact.
export const TEST_PROJECT_REFS = ['lbudrtbplhztjsazbito'];
export const PRODUCTION_PROJECT_REF = 'msbaewlbbipflcmvjkjf';

const FORBIDDEN = [
  [/(^|\/)\.(env|git|github)(\/|$|\.)/i, 'dotfile/secret or repository metadata'],
  [/^(supabase|docs|tests|test-bootstrap|tools|node_modules|Claude outputs)(\/|$)/, 'non-runtime directory'],
  [/\.(sql|md|map|zip|tar|tgz|gz|7z|bak|log|pem|key|p12|env|sh|cjs|mjs|ts|lock|csv|txt|url)$/i, 'non-runtime file type'],
  [/(^|\/)(package(-lock)?\.json|\.npmrc|\.supabase|config\.toml)$/i, 'tooling or CLI state'],
];
const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  [/\bsb_secret_[A-Za-z0-9_-]{10,}/, 'Supabase secret key'],
  [/\bservice_role\b/, 'service_role reference'],
  [/\b(ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}/, 'GitHub token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS access key'],
  [/\bsk_(live|test)_[A-Za-z0-9]{16,}/, 'Stripe secret key'],
  [/\bxox[abpr]-[A-Za-z0-9-]{10,}/, 'Slack token'],
  [/\bpostgres(ql)?:\/\/[^\s'"]*:[^\s'"@]+@/, 'database connection string with password'],
];
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}/g;

async function listFiles(dir, rel = '') {
  const out = [];
  for (const e of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isSymbolicLink()) out.push({ rel: r, symlink: true });
    else if (e.isDirectory()) out.push(...(await listFiles(dir, r)));
    else out.push({ rel: r });
  }
  return out;
}
const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;
function decodeRef(ref) { try { return decodeURIComponent(ref); } catch { return ref; } }

// Local references in a text file. Returns [{ ref, line, kind }].
export function extractRefs(rel, text) {
  const refs = [];
  const push = (ref, idx, kind) => refs.push({ ref, line: lineOf(text, idx), kind });
  if (rel.endsWith('.html')) {
    for (const m of text.matchAll(/<(script|link|img|source)\b[^>]*?\b(src|href)\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      const tag = m[0].toLowerCase();
      if (m[1].toLowerCase() === 'link' && !/rel\s*=\s*["']?(stylesheet|manifest|icon|apple-touch-icon|preload|modulepreload)/.test(tag)) continue;
      push(m[3], m.index, m[1].toLowerCase() === 'script' ? 'script' : m[1].toLowerCase() === 'link' && /stylesheet/.test(tag) ? 'style' : 'asset');
    }
  }
  if (rel.endsWith('.css')) for (const m of text.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) push(m[1], m.index, 'asset');
  if (rel.endsWith('.webmanifest')) for (const m of text.matchAll(/"(?:src|start_url|scope)"\s*:\s*"([^"]+)"/g)) push(m[1], m.index, 'asset');
  if (rel.endsWith('.js')) {
    for (const m of text.matchAll(/['"`]((?:\.\/|\/)?(?:assets|images|imap|admin|games)\/[^'"`\s${}]+?\.(?:png|webp|svg|jpe?g|gif|ico|js|css)(?:\?[^'"`#\s]*)?(?:#[^'"`\s]*)?)['"`]/gi)) push(m[1], m.index, 'asset');
    for (const m of text.matchAll(/['"`](\/(?!\/)[A-Za-z0-9_.-][^'"`\s]*\.(?:png|webp|svg|jpe?g|gif|ico|js|css|html|webmanifest))['"`]/g)) push(m[1], m.index, 'absolute');
  }
  return refs;
}

export async function preflight({ dir = '.pages-build', env = 'production', log = console.log } = {}) {
  const root = path.resolve(dir);
  const errors = [], warnings = [], info = [];
  const err = (msg) => errors.push(msg), warn = (msg) => warnings.push(msg);
  let files;
  try { files = await listFiles(root); } catch { err(`Artifact directory not found: ${dir}`); return finish(); }
  const names = new Set(files.map((f) => f.rel));
  let buildId = null;
  try { buildId = JSON.parse(await fs.readFile(path.join(root, 'version.json'), 'utf8')).build; } catch { err('version.json: missing or invalid build identity'); }

  // 1. Shape: symlinks, unsafe names, forbidden files, anything outside the allowlist.
  for (const f of files) {
    if (f.symlink) { err(`${f.rel}: symlink not allowed`); continue; }
    if (f.rel.split('/').some((p) => p === '..' || p.startsWith('.') || /[\u0000-\u001f\\]/.test(p))) { err(`${JSON.stringify(f.rel)}: unsafe or hidden path`); continue; }
    const hit = FORBIDDEN.find(([re]) => re.test(f.rel));
    if (hit) { err(`${f.rel}: forbidden (${hit[1]})`); continue; }
    const top = f.rel.split('/')[0];
    const allowed = f.rel.includes('/') ? !!ALLOWLIST.dirs[top] && ALLOWLIST.dirs[top].extensions.has(path.extname(f.rel).toLowerCase())
      && !ALLOWLIST.dirs[top].exclude.some((p) => f.rel.startsWith(p))
      : ALLOWLIST.rootFiles.has(f.rel) || ALLOWLIST.generated.has(f.rel);
    if (!allowed) err(`${f.rel}: not on the deployment allowlist`);
  }
  for (const r of REQUIRED) if (!names.has(r)) err(`${r}: required runtime file missing`);

  // 2. References (HTML, CSS, JS, manifest, service worker).
  const texts = {};
  for (const f of files) if (!f.symlink && /\.(html|css|js|webmanifest|json)$/i.test(f.rel)) texts[f.rel] = await fs.readFile(path.join(root, f.rel), 'utf8');
  for (const [rel, text] of Object.entries(texts)) {
    for (const { ref, line, kind } of extractRefs(rel, text)) {
      if (/^(https?:|data:|blob:|mailto:|#|\/\/)/i.test(ref) || ref.includes('${')) continue;
      if ((rel === 'index.html' || rel.endsWith('.css') || rel === 'manifest.webmanifest' || rel === 'service-worker.js')
        && /\.(?:m?js|css|webmanifest|png|webp|svg|jpe?g|gif|ico|woff2?|ttf|otf)(?:[?#]|$)/i.test(ref)) {
        const query = ref.split('#')[0].split('?')[1] || '';
        if (!buildId || new URLSearchParams(query).get('v') !== buildId) err(`${rel}:${line}: local runtime resource is missing the current build-version query`);
      }
      if (kind === 'absolute' || /^\/(?!\/)/.test(ref)) { err(`${rel}:${line}: root-absolute path "${ref}" breaks under the GitHub Pages repository subpath; use a relative path`); continue; }
      // Script/style/asset references from index.html, CSS and JS resolve from the site root;
      // CSS url() resolves relative to the stylesheet.
      const base = rel.endsWith('.css') ? path.posix.dirname(rel) : '';
      const target = path.posix.normalize(path.posix.join(base, decodeRef(ref.split(/[?#]/)[0]).replace(/^\.\//, '')));
      if (target.startsWith('..')) { err(`${rel}:${line}: reference escapes the site root`); continue; }
      if (target === '' || target === '.') continue;                    // "./" (start_url / scope)
      if (!names.has(target)) {
        const msg = `${rel}:${line}: ${kind === 'script' ? 'missing script' : kind === 'style' ? 'missing stylesheet' : 'broken reference'} "${ref}"`;
        if (kind === 'script' || kind === 'style' || rel === 'index.html' || rel === 'manifest.webmanifest' || rel === 'service-worker.js') err(msg); else warn(msg);
      }
    }
  }

  // 3. Supabase configuration: production artifacts must point at production, never TEST.
  const allText = Object.entries(texts);
  for (const [rel, text] of allText) for (const ref of TEST_PROJECT_REFS) {
    if (text.includes(ref) && env === 'production') err(`${rel}: contains a TEST Supabase project reference (production artifact)`);
  }
  if (env === 'test') for (const [rel,text] of allText) if (text.includes(PRODUCTION_PROJECT_REF)) err(`${rel}: contains a production project reference in a TEST artifact`);
  const cfg = texts['supabase-config.js'];
  if (cfg) {
    const host = (cfg.match(/url\s*:\s*['"]https:\/\/([a-z0-9]+)\.supabase\.co['"]/) || [])[1];
    if (!host) err('supabase-config.js: no https://<ref>.supabase.co URL found');
    else if (env === 'production' && host !== PRODUCTION_PROJECT_REF) err('supabase-config.js: URL is not the production project');
    if (env === 'test' && host && !TEST_PROJECT_REFS.includes(host)) err('supabase-config.js: URL is not the TEST project');
    if (!/anonKey\s*:/.test(cfg)) err('supabase-config.js: anonKey missing (the public anon key is required for the game to run)');
  }

  // 4. Secrets. JWTs are decoded to check their role; only "anon" keys may appear, and only in
  //    supabase-config.js. Values are never printed.
  for (const [rel, text] of allText) {
    for (const [re, kind] of SECRET_PATTERNS) {
      const m = text.match(re);
      if (m) err(`${rel}:${lineOf(text, m.index)}: possible secret (${kind})`);
    }
    for (const m of text.matchAll(JWT)) {
      let role = 'unknown';
      try { role = JSON.parse(Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')).role || 'unknown'; } catch { /* unreadable */ }
      if (role !== 'anon') err(`${rel}:${lineOf(text, m.index)}: JWT with role "${role}" (only the public anon key may be shipped)`);
      else if (rel !== 'supabase-config.js') err(`${rel}:${lineOf(text, m.index)}: anon key outside supabase-config.js`);
    }
  }

  // 5. Administrative modules: if index.html loads admin code it must be present; the modules must
  //    not contain data, only RPC calls (server authorization is checked elsewhere).
  const html = texts['index.html'] || '';
  const appJs = texts['app.js'] || '';
  const adminRefs = [...html.matchAll(/src=["']\.\/(admin\/[^"']+)["']/g)].map((m) => m[1].split(/[?#]/)[0]);
  for (const a of adminRefs) if (!names.has(a)) err(`index.html loads ${a}, which is missing`);
  for (const f of files.filter((x) => x.rel.startsWith('admin/') && x.rel.endsWith('.js'))) {
    const escaped = f.rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lazyLoaded = /createElement\(\s*['"]script['"]\s*\)/.test(appJs)
      && new RegExp(`versionAssetUrl\\(\\s*['"]\\.\\/${escaped}['"]\\s*\\)`).test(appJs);
    if (!adminRefs.includes(f.rel) && !lazyLoaded) warn(`${f.rel}: administrative module not loaded by index.html or app.js lazy loader`);
    if (/\b(INSERT|UPDATE|DELETE)\s+(INTO|FROM)?\s*public\./i.test(texts[f.rel])) err(`${f.rel}: contains SQL; admin modules must only call RPCs`);
  }
  if (adminRefs.length) info.push(`Administrative modules included: ${adminRefs.join(', ')}`);

  // 6. Service worker: push-only is safe. If it ever caches, the cache name must be versioned and it
  //    must not cache authenticated API responses.
  const sw = texts['service-worker.js'];
  if (sw) {
    if (/addEventListener\(\s*['"]fetch['"]/.test(sw)) {
      if (!/caches\.open\(\s*[`'"][^`'"]*(\$\{|v\d|build)/.test(sw)) err('service-worker.js: fetch handler without a versioned cache name');
      if (/supabase\.co|\/rest\/v1|\/auth\/v1/.test(sw)) err('service-worker.js: must not cache Supabase API responses');
    } else info.push('Service worker is push-only (no fetch caching): no stale-cache risk.');
    if (/['"]\/(?!\/)/.test(sw.replace(/new URL\([^)]*\)/g, ''))) warn('service-worker.js: root-absolute path; prefer registration.scope-relative URLs');
  }

  return finish();
  function finish() {
    const ok = errors.length === 0;
    for (const e of errors) log(`ERROR  ${e}`);
    for (const w of warnings) log(`WARN   ${w}`);
    for (const i of info) log(`INFO   ${i}`);
    log(ok ? `Preflight passed (${env}).` : `Preflight FAILED (${env}): ${errors.length} error(s).`);
    log('Note: this checks the static website only. Database authorization and RLS are verified by the database tests and privilege audit.');
    return { ok, errors, warnings, info };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };
  preflight({ dir: a('--dir', '.pages-build'), env: a('--env', 'production') }).then((r) => { process.exitCode = r.ok ? 0 : 1; });
}
