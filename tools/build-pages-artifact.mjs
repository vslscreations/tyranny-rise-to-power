#!/usr/bin/env node
// GitHub Pages artifact builder (positive allowlist).
// Copies ONLY browser runtime files into the output directory, deterministically (sorted, byte copies,
// no timestamps), then runs the release preflight on the result. Fails before anything is uploaded if a
// required runtime file is missing, a forbidden file would be published, a path is unsafe, a symlink is
// present or a secret pattern is found.
//
// Usage: node tools/build-pages-artifact.mjs [--out .pages-build] [--env production|test] [--build-id <sha>]
//
// Note: this limits what the WEBSITE serves. It does not make files private: everything committed to a
// public GitHub repository (migrations, docs, tests, history) stays publicly readable on GitHub.
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { preflight, ALLOWLIST, TEST_PROJECT_REFS, PRODUCTION_PROJECT_REF } from './release-preflight.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : dflt; };
const VERSIONED_RESOURCE = /\.(?:m?js|css|webmanifest|png|webp|svg|jpe?g|gif|ico|woff2?|ttf|otf)$/i;

export function versionReference(ref, buildId) {
  if (typeof ref !== 'string' || /^(?:[a-z][a-z\d+.-]*:|\/\/|\/|#)/i.test(ref)) return ref;
  const hashAt = ref.indexOf('#');
  const hash = hashAt < 0 ? '' : ref.slice(hashAt);
  const withoutHash = hashAt < 0 ? ref : ref.slice(0, hashAt);
  const queryAt = withoutHash.indexOf('?');
  const pathname = queryAt < 0 ? withoutHash : withoutHash.slice(0, queryAt);
  const search = queryAt < 0 ? '' : withoutHash.slice(queryAt + 1);
  if (!VERSIONED_RESOURCE.test(pathname)) return ref;
  const params = new URLSearchParams(search);
  params.set('v', buildId);
  return `${pathname}?${params.toString()}${hash}`;
}

export function rewriteHtmlResources(text, buildId) {
  return text.replace(/(<(?:script|link|img|source)\b[^>]*?\b(?:src|href)\s*=\s*)(["'])([^"']+)\2/gi,
    (_match, prefix, quote, ref) => `${prefix}${quote}${versionReference(ref, buildId)}${quote}`)
    .replace(/(\bsrcset\s*=\s*)(["'])([^"']+)\2/gi, (_match, prefix, quote, refs) => {
      const versioned = refs.split(',').map((candidate) => {
        const parts = candidate.trim().split(/\s+/);
        parts[0] = versionReference(parts[0], buildId);
        return parts.join(' ');
      }).join(', ');
      return `${prefix}${quote}${versioned}${quote}`;
    });
}

export function rewriteCssResources(text, buildId) {
  return text.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi,
    (_match, quote, ref) => `url(${quote}${versionReference(ref.trim(), buildId)}${quote})`)
    .replace(/(@import\s+)(["'])([^"']+\.css(?:\?[^"']*)?)\2/gi,
      (_match, prefix, quote, ref) => `${prefix}${quote}${versionReference(ref, buildId)}${quote}`);
}

export function rewriteManifest(text, buildId) {
  const manifest = JSON.parse(text);
  for (const icon of manifest.icons || []) if (typeof icon.src === 'string') icon.src = versionReference(icon.src, buildId);
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export function rewriteServiceWorker(text, buildId) {
  return text.replace(/(new URL\(\s*)(["'])([^"']+)(\2\s*,)/g,
    (_match, prefix, quote, ref, suffix) => `${prefix}${quote}${versionReference(ref, buildId)}${suffix}`);
}

export function isSafeRelPath(rel) {
  if (!rel || rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) return false;
  const parts = rel.split('/');
  return parts.every((p) => p !== '' && p !== '.' && p !== '..' && !/[\u0000-\u001f\u007f]/.test(p));
}

// Decide whether one repository file belongs in the artifact. Returns { include, reason }.
export function classify(rel) {
  if (!isSafeRelPath(rel)) return { include: false, reason: 'unsafe path', fatal: true };
  const base = rel.split('/').pop();
  if (base === '.DS_Store') return { include: false, reason: 'OS metadata' };
  if (!rel.includes('/')) return ALLOWLIST.rootFiles.has(rel) ? { include: true } : { include: false, reason: 'not an allowlisted root file' };
  const top = rel.split('/')[0];
  const dir = ALLOWLIST.dirs[top];
  if (!dir) return { include: false, reason: 'directory not allowlisted' };
  if (dir.exclude.some((prefix) => rel.startsWith(prefix))) return { include: false, reason: 'excluded development material' };
  if (base.startsWith('.')) return { include: false, reason: 'hidden file' };
  const ext = path.extname(base).toLowerCase();
  if (!dir.extensions.has(ext)) return { include: false, reason: `extension ${ext || '(none)'} not allowed in ${top}/` };
  return { include: true };
}

async function walk(dir, rel = '') {
  const out = [];
  const entries = await fs.readdir(path.join(dir, rel), { withFileTypes: true });
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isSymbolicLink()) out.push({ rel: r, symlink: true });
    else if (e.isDirectory()) out.push(...(await walk(dir, r)));
    else if (e.isFile()) out.push({ rel: r });
    else out.push({ rel: r, special: true });
  }
  return out;
}

export async function buildArtifact({ root = ROOT, out, env = 'production', buildId = null, testConfig = null, log = console.log } = {}) {
  if (!['production','test'].includes(env)) throw new Error('Choose production or test explicitly.');
  let testSource = null;
  if (env === 'test') {
    testSource = await fs.readFile(testConfig ? path.resolve(root, testConfig) : path.join(root, 'supabase-config.js'), 'utf8');
    const host = (testSource.match(/url\s*:\s*['"]https:\/\/([a-z0-9]+)\.supabase\.co['"]/) || [])[1];
    if (!TEST_PROJECT_REFS.includes(host) || testSource.includes(PRODUCTION_PROJECT_REF)) throw new Error('TEST build requires a TEST-only config; pass --test-config.');
    testSource = "window.TYRANNY_ENV = 'TEST';\n" + testSource;
  }
  const version = buildId || 'local';
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(version)) throw new Error('Build ID must use only letters, numbers, dot, underscore, or hyphen.');
  const outDir = path.resolve(root, out || '.pages-build');
  if (!outDir.startsWith(path.resolve(root) + path.sep)) throw new Error('Output directory must be inside the repository.');
  const outRel = path.relative(root, outDir).split(path.sep)[0];
  await fs.rm(outDir, { recursive: true, force: true });

  const included = [];
  for (const top of [...ALLOWLIST.rootFiles].sort()) {
    const st = await fs.lstat(path.join(root, top)).catch(() => null);
    if (!st) continue;                                             // missing required files are reported by preflight
    if (st.isSymbolicLink()) throw new Error(`Symlink not allowed: ${top}`);
    included.push(top);
  }
  for (const top of Object.keys(ALLOWLIST.dirs).sort()) {
    const st = await fs.lstat(path.join(root, top)).catch(() => null);
    if (!st) continue;
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`Allowlisted directory must be a real directory: ${top}/`);
    for (const f of await walk(root, top)) {
      if (f.rel.startsWith(`${outRel}/`)) continue;
      if (f.symlink) throw new Error(`Symlink not allowed in the Pages input: ${f.rel}`);
      if (f.special) throw new Error(`Special file not allowed in the Pages input: ${f.rel}`);
      const c = classify(f.rel);
      if (c.fatal) throw new Error(`Unsafe path in the Pages input: ${JSON.stringify(f.rel)}`);
      if (c.include) included.push(f.rel);
    }
  }

  for (const rel of included) {
    await fs.mkdir(path.dirname(path.join(outDir, rel)), { recursive: true });
    if (env === 'test' && rel === 'supabase-config.js') await fs.writeFile(path.join(outDir, rel), testSource);
    else await fs.copyFile(path.join(root, rel), path.join(outDir, rel));
  }
  const htmlPath = path.join(outDir, 'index.html');
  let html = await fs.readFile(htmlPath, 'utf8');
  if (env === 'test') html = html.split(`https://${PRODUCTION_PROJECT_REF}.supabase.co`).join(`https://${TEST_PROJECT_REFS[0]}.supabase.co`);
  if (!/<head\b[^>]*>/i.test(html)) throw new Error('index.html must contain a head element for the build identity.');
  const versionMeta = `<meta name="tyranny-build-id" content="${version}">`;
  const withMeta = html.replace(/<head\b[^>]*>/i, (head) => `${head}\n    ${versionMeta}`);
  await fs.writeFile(htmlPath, rewriteHtmlResources(withMeta, version));
  for (const rel of included.filter((file) => file.endsWith('.css'))) {
    const filePath = path.join(outDir, rel);
    await fs.writeFile(filePath, rewriteCssResources(await fs.readFile(filePath, 'utf8'), version));
  }
  const manifestPath = path.join(outDir, 'manifest.webmanifest');
  if (included.includes('manifest.webmanifest')) await fs.writeFile(manifestPath, rewriteManifest(await fs.readFile(manifestPath, 'utf8'), version));
  const serviceWorkerPath = path.join(outDir, 'service-worker.js');
  if (included.includes('service-worker.js')) await fs.writeFile(serviceWorkerPath, rewriteServiceWorker(await fs.readFile(serviceWorkerPath, 'utf8'), version));
  // Build identity for update checks (no timestamp, so identical inputs give identical artifacts).
  await fs.writeFile(path.join(outDir, 'version.json'), `${JSON.stringify({ build: version, env })}\n`);

  const report = await preflight({ dir: outDir, env, log });
  if (!report.ok) throw new Error(`Pages artifact failed preflight with ${report.errors.length} error(s): ${report.errors.join('; ')}`);
  log(`Built GitHub Pages artifact: ${included.length + 1} files in ${path.relative(root, outDir)}/`);
  return { outDir, files: [...included, 'version.json'], report };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildArtifact({ out: arg('--out', '.pages-build'), env: arg('--env', 'production'), buildId: arg('--build-id', process.env.GITHUB_SHA || null), testConfig: arg('--test-config', null) })
    .catch((e) => { console.error(`ERROR: ${e.message}`); process.exitCode = 1; });
}
