// GitHub Pages artifact builder + release preflight tests (self-contained temporary fixture).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { withBuildVersion } = require('../asset-version.js');

const ROOT = path.join(__dirname, '..');
const load = async () => ({
  build: await import(path.join(ROOT, 'tools/build-pages-artifact.mjs')),
  pre: await import(path.join(ROOT, 'tools/release-preflight.mjs')),
});
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (role) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'supabase', ref: 'msbaewlbbipflcmvjkjf', role })}.${'S'.repeat(30)}`;
const SECRET_JWT = jwt('service_role');

function fixture({ adminScripts = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-fixture-'));
  const put = (rel, data = 'x') => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), data); };
  const scripts = ['asset-version.js', 'supabase-config.js', 'supabase-client.js', 'activity-center.js', 'creator-notifications.js', 'notifications.js', 'live-balance.js', 'leveling.js',
    'tutorials.js', 'push-notifications.js', 'stock-market.js', 'app.js', 'imap/imap.js', ...(adminScripts ? ['admin/imap-admin.js'] : [])];
  put('index.html', `<!doctype html><html><head>
    <link rel="manifest" href="./manifest.webmanifest" />
    <link rel="stylesheet" href="./scipt.css" /><link rel="stylesheet" href="./imap/imap.css" />
    <link rel="preconnect" href="https://msbaewlbbipflcmvjkjf.supabase.co" crossorigin />
    </head><body><script defer src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
    ${scripts.map((s) => `<script defer src="./${s}"></script>`).join('\n')}
    <img src="./images/icons/pwa-192.png" alt="" /></body></html>`);
  put('manifest.webmanifest', JSON.stringify({ start_url: './', scope: './', icons: [{ src: './images/icons/pwa-192.png' }] }));
  put('service-worker.js', "self.addEventListener('push', () => {}); const u = new URL('images/icons/pwa-192.png', self.registration.scope);");
  put('scipt.css', "body { background: url('./images/wallpaper.webp'); } .c { background: url('./assets/lucky%207/bg.webp'); }");
  put('supabase-config.js', `window.TYRANNY_SUPABASE_CONFIG = { url: 'https://msbaewlbbipflcmvjkjf.supabase.co', anonKey: '${jwt('anon')}' };`);
  for (const s of scripts.filter((x) => x !== 'supabase-config.js')) put(s, `// ${s}\nconst icon = './images/icons/pwa-192.png';`);
  put('imap/imap.css', '.x{}');
  for (const img of ['images/icons/pwa-192.png', 'images/wallpaper.webp', 'assets/lucky 7/bg.webp', 'assets/avatars/a.svg']) put(img);
  // Development material that must be excluded.
  for (const rel of ['.env', 'supabase/migrations/1.sql', 'docs/x.md', 'tests/a.test.cjs', 'tools/dev.cjs', 'Claude outputs/p.patch', 'node_modules/x/i.js',
    'package.json', 'README.md', 'preview.png', 'assets/references/ref.png', 'assets/skill tree asset pack.0/a.png', 'assets/lucky 7/License.txt',
    'assets/lucky 7/.DS_Store', 'imap/assets/README.md', 'archive.zip']) put(rel, 'NOT-FOR-PUBLICATION');
  return { dir, put };
}
const quiet = () => { const lines = []; return { log: (l) => lines.push(l), lines }; };
const hashTree = (d) => { const h = crypto.createHash('sha256'); const walk = (r) => { for (const n of fs.readdirSync(path.join(d, r)).sort()) { const p = path.join(r, n); if (fs.statSync(path.join(d, p)).isDirectory()) walk(p); else h.update(p + '\0').update(fs.readFileSync(path.join(d, p))); } }; walk(''); return h.digest('hex'); };

test('runtime asset version helper versions local files without touching external or navigation URLs', () => {
  const base = 'https://example.test/tyranny-rise-to-power/';
  assert.equal(withBuildVersion('./imap/imap.js', 'abc123', base), 'https://example.test/tyranny-rise-to-power/imap/imap.js?v=abc123');
  assert.equal(withBuildVersion('./assets/lucky%207/bg.webp?theme=night#roof', 'def456', base), 'https://example.test/tyranny-rise-to-power/assets/lucky%207/bg.webp?theme=night&v=def456#roof');
  assert.equal(withBuildVersion('./?push=inbox', 'abc123', base), './?push=inbox');
  assert.equal(withBuildVersion('https://cdn.example.net/app.js', 'abc123', base), 'https://cdn.example.net/app.js');
  assert.equal(withBuildVersion('data:image/svg+xml,abc', 'abc123', base), 'data:image/svg+xml,abc');
  assert.equal(withBuildVersion('./index.html', 'abc123', base), './index.html');
});

test('builds only allowlisted runtime files, excludes development material, and is reproducible', async () => {
  const { build } = await load();
  const { dir } = fixture();
  const q = quiet();
  const r = await build.buildArtifact({ root: dir, out: '.pages-build', log: q.log, buildId: 'abc123' });
  assert.ok(r.report.ok, q.lines.join('\n'));
  const files = r.files.sort();
  for (const must of ['index.html', 'app.js', 'stock-market.js', 'asset-version.js', 'supabase-config.js', 'service-worker.js', 'manifest.webmanifest', 'imap/imap.js', 'admin/imap-admin.js',
    'images/icons/pwa-192.png', 'assets/lucky 7/bg.webp', 'version.json']) assert.ok(files.includes(must), must);
  for (const f of files) assert.ok(!/\.(sql|md|env|zip|txt|cjs)$|^(supabase|docs|tests|tools|node_modules|Claude outputs)\/|references\/|skill tree|\.DS_Store|package\.json|preview\.png/.test(f), `excluded: ${f}`);
  const art = path.join(dir, '.pages-build');
  assert.ok(!fs.readFileSync(path.join(art, 'app.js'), 'utf8').includes('NOT-FOR-PUBLICATION'));
  const h1 = hashTree(art);
  await build.buildArtifact({ root: dir, out: '.pages-build', log: () => {}, buildId: 'abc123' });
  assert.equal(hashTree(art), h1, 'identical inputs produce an identical artifact');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(art, 'version.json'))), { build: 'abc123', env: 'production' });
  const html = fs.readFileSync(path.join(art, 'index.html'), 'utf8');
  assert.match(html, /name="tyranny-build-id" content="abc123"/);
  assert.match(html, /src="\.\/asset-version\.js\?v=abc123"/);
  assert.match(html, /href="\.\/imap\/imap\.css\?v=abc123"/);
  assert.match(html, /src="\.\/images\/icons\/pwa-192\.png\?v=abc123"/);
  assert.match(html, /src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2"/);
  const css = fs.readFileSync(path.join(art, 'scipt.css'), 'utf8');
  assert.match(css, /url\('\.\/images\/wallpaper\.webp\?v=abc123'\)/);
  assert.match(css, /url\('\.\/assets\/lucky%207\/bg\.webp\?v=abc123'\)/);
  const manifest = JSON.parse(fs.readFileSync(path.join(art, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.icons[0].src, './images/icons/pwa-192.png?v=abc123');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.match(fs.readFileSync(path.join(art, 'service-worker.js'), 'utf8'), /pwa-192\.png\?v=abc123/);
});

test('missing runtime files and missing script/style dependencies fail the build', async () => {
  const { build } = await load();
  for (const breakIt of [(d) => fs.rmSync(path.join(d, 'app.js')), (d) => fs.rmSync(path.join(d, 'imap/imap.css')),
    (d) => fs.rmSync(path.join(d, 'admin/imap-admin.js')), (d) => fs.rmSync(path.join(d, 'images/icons/pwa-192.png'))]) {
    const { dir } = fixture(); breakIt(dir);
    const q = quiet();
    await assert.rejects(build.buildArtifact({ root: dir, out: '.pages-build', log: q.log }), /failed preflight/);
    assert.ok(q.lines.some((l) => /^ERROR .*(missing|broken)/.test(l)), q.lines.join('\n'));
  }
});

test('forbidden files, unsafe names and symlinks are rejected', async () => {
  const { build, pre } = await load();
  const { dir } = fixture();
  await build.buildArtifact({ root: dir, out: '.pages-build', log: () => {} });
  const art = path.join(dir, '.pages-build');
  for (const rel of ['supabase-schema.sql', 'notes.md', '.env', 'imap/x.map', 'admin/x.cjs', 'docs/a.html', 'tools/x.js', 'package.json', 'assets/references/r.png', 'unknown.js']) {
    fs.mkdirSync(path.dirname(path.join(art, rel)), { recursive: true }); fs.writeFileSync(path.join(art, rel), 'x');
    const q = quiet(); const r = await pre.preflight({ dir: art, log: q.log });
    assert.equal(r.ok, false, rel); fs.rmSync(path.join(art, rel));
  }
  assert.equal((await pre.preflight({ dir: art, log: () => {} })).ok, true, 'clean again after removal');
  for (const rel of ['../x', 'a/../b', '/abs', 'a\\b', 'a/./b', '']) assert.equal(build.isSafeRelPath(rel), false, rel);
  assert.equal(build.classify('assets/x\u0001.png').fatal, true);
  const { dir: d2 } = fixture();
  fs.symlinkSync('/etc/passwd', path.join(d2, 'assets', 'link.png'));
  await assert.rejects(build.buildArtifact({ root: d2, out: '.pages-build', log: () => {} }), /Symlink/);
  const { dir: d3 } = fixture();
  fs.rmSync(path.join(d3, 'imap'), { recursive: true }); fs.symlinkSync('/tmp', path.join(d3, 'imap'));
  await assert.rejects(build.buildArtifact({ root: d3, out: '.pages-build', log: () => {} }), /real directory/);
  await assert.rejects(build.buildArtifact({ root: d3, out: '../escape', log: () => {} }), /inside the repository/);
});

test('TEST configuration, secrets and root-absolute paths are caught without printing secret values', async () => {
  const { build } = await load();
  const cases = [
    ['supabase-config.js', (t) => t.replace(/msbaewlbbipflcmvjkjf\.supabase/, 'lbudrtbplhztjsazbito.supabase'), /TEST Supabase project|not the production project/],
    ['app.js', (t) => `${t}\nconst k = '${SECRET_JWT}';`, /role "service_role"/],
    ['app.js', (t) => `${t}\nconst a = '${jwt('anon')}';`, /anon key outside supabase-config/],
    ['imap/imap.js', (t) => `${t}\n// -----BEGIN RSA PRIVATE KEY-----`, /private key/],
    ['admin/imap-admin.js', (t) => `${t}\nconst s = 'sb_secret_abcdefghijklmnop';`, /Supabase secret key/],
    ['app.js', (t) => `${t}\nconst img = '/assets/avatars/a.svg';`, /root-absolute path/],
    ['index.html', (t) => t.replace('./app.js', '/app.js'), /root-absolute path/],
    ['supabase-config.js', () => "window.TYRANNY_SUPABASE_CONFIG = { url: 'https://msbaewlbbipflcmvjkjf.supabase.co' };", /anonKey missing/],
    ['service-worker.js', (t) => `${t}\nself.addEventListener('fetch', (e) => e.respondWith(caches.open('static').then(() => fetch(e.request))));`, /versioned cache/],
    ['admin/imap-admin.js', (t) => `${t}\nconst q = 'DELETE FROM public.imap_ads';`, /contains SQL/],
  ];
  for (const [file, edit, expect] of cases) {
    const { dir } = fixture();
    fs.writeFileSync(path.join(dir, file), edit(fs.readFileSync(path.join(dir, file), 'utf8')));
    const q = quiet();
    await assert.rejects(build.buildArtifact({ root: dir, out: '.pages-build', log: q.log }), /failed preflight/, `${file}: ${expect}`);
    const out = q.lines.join('\n');
    assert.match(out, expect);
    assert.ok(!out.includes(SECRET_JWT) && !out.includes('sb_secret_abcdefghijklmnop') && !out.includes('S'.repeat(30)), 'secret values are never printed');
  }
  const { dir } = fixture();
  fs.writeFileSync(path.join(dir, 'supabase-config.js'), fs.readFileSync(path.join(dir, 'supabase-config.js'), 'utf8').replace('msbaewlbbipflcmvjkjf', 'lbudrtbplhztjsazbito'));
  const r = await build.buildArtifact({ root: dir, out: '.pages-build', env: 'test', log: () => {} });
  assert.ok(r.report.ok, 'a TEST artifact may point at TEST when built explicitly with --env test');
});

test('admin modules are included and wired, carry no backend data; preflight states its limits', async () => {
  const { build } = await load();
  const { dir } = fixture();
  const q = quiet();
  const r = await build.buildArtifact({ root: dir, out: '.pages-build', log: q.log });
  assert.ok(r.files.includes('admin/imap-admin.js'));
  assert.ok(q.lines.some((l) => /Administrative modules included: admin\/imap-admin\.js/.test(l)));
  assert.ok(q.lines.some((l) => /Database authorization and RLS are verified by the database tests/.test(l)));
  const { dir: d2 } = fixture({ adminScripts: false });                         // admin file present but not loaded
  fs.mkdirSync(path.join(d2, 'admin'), { recursive: true }); fs.writeFileSync(path.join(d2, 'admin/imap-admin.js'), '// x');
  const q2 = quiet(); await build.buildArtifact({ root: d2, out: '.pages-build', log: q2.log });
  assert.ok(q2.lines.some((l) => /WARN .*not loaded by index.html/.test(l)));
  const { dir: d3, put } = fixture({ adminScripts: false });
  put('admin/tec-citizen-management.js', '// lazy module');
  fs.writeFileSync(path.join(d3, 'app.js'), "const s=document.createElement('script'); s.src=versionAssetUrl('./admin/tec-citizen-management.js');");
  const q3 = quiet(); await build.buildArtifact({ root: d3, out: '.pages-build', log: q3.log });
  assert.ok(!q3.lines.some((l) => /tec-citizen-management\.js: administrative module not loaded/.test(l)), 'explicit app-level lazy loaders are recognized');
});

test('repository files: workflow is least-privilege and main-only; Pages docs state the public-repo limitation', () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/pages-deploy.yml'), 'utf8');
  assert.match(wf, /^permissions:\n  contents: read\n/m, 'top-level permissions read-only');
  assert.match(wf, /deploy:[\s\S]*permissions:\n      pages: write\n      id-token: write/);
  assert.ok(!/pull_request|workflow_run/.test(wf), 'no PR or chained triggers');
  assert.match(wf, /github\.ref == 'refs\/heads\/main'/);
  assert.ok(!/secrets\./.test(wf), 'no repository secrets used');
  assert.match(wf, /--env production/);
  const doc = fs.readFileSync(path.join(ROOT, 'docs/github-pages-security.md'), 'utf8');
  assert.match(doc, /does not make files private/i);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.scripts['pages:build'] && pkg.scripts['pages:preflight']);
});

 test('TEST artifacts fail closed on production config and omit deferred billboard concepts', async () => {
  const { build, pre } = await load(); const { dir } = fixture();
  await assert.rejects(build.buildArtifact({ root: dir, out: '.pages-build', env: 'test', log: () => {} }), /TEST-only config/);
  assert.equal(build.classify('imap/assets/landmarks/presidential-billboard.webp').include, false);
  assert.equal(build.classify('imap/assets/landmarks/community-billboard.webp').include, false);
  const config = path.join(dir, 'test-only.js');
  fs.writeFileSync(config, fs.readFileSync(path.join(dir,'supabase-config.js'),'utf8').replaceAll('msbaewlbbipflcmvjkjf','lbudrtbplhztjsazbito'));
  const result = await build.buildArtifact({ root: dir, out: '.pages-build', env: 'test', testConfig: config, log: () => {} });
  assert.equal(result.report.ok,true);
  assert.match(fs.readFileSync(path.join(result.outDir,'index.html'),'utf8'),/lbudrtbplhztjsazbito/);
  fs.writeFileSync(path.join(result.outDir,'supabase-config.js'),fs.readFileSync(path.join(dir,'supabase-config.js')));
  assert.equal((await pre.preflight({dir:result.outDir,env:'test',log:()=>{}})).ok,false);
});
