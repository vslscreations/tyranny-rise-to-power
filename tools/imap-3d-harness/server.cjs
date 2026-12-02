#!/usr/bin/env node
/*
 * TEST-ONLY browser harness for the integrated iMap (not part of the Pages artifact).
 *
 * Serves the game folder and a local PGlite database running the REAL iMap migrations
 * (walking engine, lap activity, walk realtime, presence, encounter engine with dev fixtures),
 * so browser tests exercise server-authoritative behaviour without any remote project.
 *   POST /rpc   { user, name, args }  → { data } | { error: { code, message } }
 *   POST /admin { sql }               → rows (local test control only: other citizens, rolls)
 * No credentials, no network, no Production or TEST project access.
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const env = require('../../tests/helpers/imap-walking-env.cjs');

const ROOT = path.resolve(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const PORT = Number(process.env.PORT || 8799);
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.json': 'application/json' };

async function boot() {
  const db = await PGlite.create();
  const steps = [
    ['environment', env.environmentSql()],
    ['world activity', env.worldActivitySql()],
    ['walking engine', env.migrationSql()],
    ['lap activity', env.lapActivitySql()],
    ['encounter platform', env.encounterPlatformSql()],
    ['walk realtime', read('supabase/migrations/20261130000049_imap_walk_realtime.sql')],
    ['presence', read('supabase/migrations/20261202000050_imap_presence.sql')],
  ];
  const optional = [
    ['encounter engine', read('supabase/migrations/20261130000051_imap_encounter_engine.sql')],
    ['encounter fixtures', read('supabase/fixtures/imap_encounter_dev_fixtures.sql')],
    ['deterministic rolls', env.deterministicRollsSql()],
  ];
  for (const [name, sql] of steps) { await db.exec(sql); console.log('applied', name); }
  for (const [name, sql] of optional) {
    try { await db.exec(sql); console.log('applied', name); } catch (e) { console.log('skipped', name, '-', e.message.split('\n')[0]); break; }
  }
  return db;
}

const ARG_SQL = (v) => (Array.isArray(v) ? `{${v.join(',')}}` : v);

async function main() {
  const db = await boot();
  let queue = Promise.resolve();
  const serial = (fn) => (queue = queue.then(fn, fn));
  const rpc = (user, name, args = {}) => serial(async () => {
    if (!/^imap_[a-z_]+$/.test(name)) throw Object.assign(new Error('unknown rpc'), { code: 'PGRST202' });
    const keys = Object.keys(args).filter((k) => /^p_[a-z_]+$/.test(k));
    const call = `SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) AS v`;
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec('SET ROLE authenticated');
    try { return (await db.query(call, keys.map((k) => (args[k] == null ? null : ARG_SQL(args[k]))))).rows[0].v; }
    finally { await db.exec('RESET ROLE'); }
  });
  // pg_cron stand-in: run the presence flush (10 s) and expiry sweep (30 s) jobs as scheduled.
  let tick = 0;
  setInterval(() => {
    tick++;
    void serial(async () => {
      const jobs = (await db.query("SELECT name, command FROM cron.jobs WHERE schedule IN ('10 seconds', '30 seconds')")).rows;
      for (const j of jobs) if (j.name === 'imap-presence-flush' || tick % 3 === 0) { try { await db.exec(j.command); } catch (e) { console.warn('cron', j.name, e.message); } }
    });
  }, 10000);
  const body = (req) => new Promise((r) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => r(b ? JSON.parse(b) : {})); });
  const json = (res, code, v) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };

  http.createServer(async (req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (req.method === 'POST' && url === '/rpc') {
      const { user, name, args } = await body(req);
      try { json(res, 200, { data: await rpc(user, name, args) }); }
      catch (e) { json(res, 200, { data: null, error: { code: e.code || 'XX000', message: e.message } }); }
      return;
    }
    if (req.method === 'POST' && url === '/realtime') {
      // Realtime stand-in: broadcasts written by realtime.send() since `after`, for the subscribed topics.
      const { after, topics } = await body(req);
      const rows = await serial(async () => (await db.query('SELECT id, topic, event, payload FROM realtime.sent WHERE id > $1 AND topic = ANY($2) ORDER BY id LIMIT 500', [after || 0, topics || []])).rows);
      const last = await serial(async () => (await db.query('SELECT coalesce(max(id), 0)::int AS m FROM realtime.sent')).rows[0].m);
      return json(res, 200, { rows, last });
    }
    if (req.method === 'POST' && url === '/admin') {
      const { sql, params } = await body(req);
      try { json(res, 200, await serial(async () => (await db.query(sql, params || [])).rows)); }
      catch (e) { json(res, 500, { error: e.message }); }
      return;
    }
    if (url === '/supabase-config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end('/* harness: no remote project */'); }
    const file = path.join(ROOT, url === '/' ? 'tools/imap-3d-harness/index.html' : url);
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (e, d) => {
      if (e) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(d);
    });
  }).listen(PORT, '127.0.0.1', () => console.log(`harness http://127.0.0.1:${PORT}/`));
}
main().catch((e) => { console.error(e); process.exit(1); });
