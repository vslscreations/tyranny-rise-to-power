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
import { preflight, ALLOWLIST } from './release-preflight.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : dflt; };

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

export async function buildArtifact({ root = ROOT, out, env = 'production', buildId = null, log = console.log } = {}) {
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
    await fs.copyFile(path.join(root, rel), path.join(outDir, rel));
  }
  // Build identity for update checks (no timestamp, so identical inputs give identical artifacts).
  await fs.writeFile(path.join(outDir, 'version.json'), `${JSON.stringify({ build: buildId || 'local', env })}\n`);

  const report = await preflight({ dir: outDir, env, log });
  if (!report.ok) throw new Error(`Pages artifact failed preflight with ${report.errors.length} error(s).`);
  log(`Built GitHub Pages artifact: ${included.length + 1} files in ${path.relative(root, outDir)}/`);
  return { outDir, files: [...included, 'version.json'], report };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildArtifact({ out: arg('--out', '.pages-build'), env: arg('--env', 'production'), buildId: arg('--build-id', process.env.GITHUB_SHA || null) })
    .catch((e) => { console.error(`ERROR: ${e.message}`); process.exitCode = 1; });
}
