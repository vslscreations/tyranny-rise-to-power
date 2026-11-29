#!/usr/bin/env node
// Offline preparation only. No network, credentials, CLI link, history repair or deployment.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const i = args.indexOf('--out');
const out = path.resolve(root, i < 0 ? '.imap-test-rollout' : args[i + 1] || '');
if (fs.existsSync(out)) throw new Error('Choose a new output folder; existing delivery files are preserved.');
if (out === root || root.startsWith(out + path.sep)) throw new Error('Unsafe output folder.');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'docs/imap/IMAP_TEST_ROLLOUT_MANIFEST.json')));
if (manifest.targetProject !== 'lbudrtbplhztjsazbito' || manifest.migrations.length !== 17) throw new Error('Invalid TEST release manifest.');
const prepared = manifest.migrations.map(m => {
  if (!/^202612020000\d{2}_imap_[a-z_]+\.sql$/.test(m.file)) throw new Error('Unapproved migration filename.');
  const source = path.join(root, 'supabase/migrations', m.file);
  if (fs.lstatSync(source).isSymbolicLink()) throw new Error('Symlink migration rejected.');
  const bytes = fs.readFileSync(source);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== m.sha256) throw new Error('Migration changed after review: ' + m.file);
  return { ...m, bytes };
});
fs.mkdirSync(out, { recursive: true });
for (const m of prepared) fs.writeFileSync(path.join(out, m.file), m.bytes, { flag: 'wx' });
for (const file of ['IMAP_TEST_ROLLOUT_MANIFEST.json','IMAP_CLOSED_BETA_RELEASE_CHECKLIST.md']) fs.copyFileSync(path.join(root, 'docs/imap', file), path.join(out, file), fs.constants.COPYFILE_EXCL);
fs.writeFileSync(path.join(out, 'SHA256SUMS'), prepared.map(m => `${m.sha256}  ${m.file}`).join('\n') + '\n', { flag: 'wx' });
console.log(`Prepared ${prepared.length} reviewed migrations for TEST ${manifest.targetProject} in ${out}. Nothing applied or deployed.`);
