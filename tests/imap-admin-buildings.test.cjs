const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const walking = require('./helpers/imap-walking-env.cjs');
const { ownerCheckSql } = require('./helpers/imap-admin-env.cjs');
const { buildingsSection } = require('../admin/imap-admin-buildings.js');

class El {
  constructor(tag) { this.tagName = tag; this.attributes = {}; this.childNodes = []; this.parentNode = null; this.value = ''; this.checked = false; this.textContent = ''; }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  appendChild(node) { node.parentNode = this; this.childNodes.push(node); return node; }
  removeChild(node) { this.childNodes = this.childNodes.filter((child) => child !== node); node.parentNode = null; }
  get firstChild() { return this.childNodes[0] || null; }
  querySelectorAll(selector) {
    const match = (node) => {
      const attr = selector.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
      return attr && (attr[2] === undefined ? attr[1] in node.attributes : node.attributes[attr[1]] === attr[2]);
    };
    const found = [];
    const walk = (node) => { for (const child of node.childNodes) { if (match(child)) found.push(child); walk(child); } };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function h(tag, props = {}, ...children) {
  const node = new El(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'text') node.textContent = value;
    else if (key === 'value') node.value = value;
    else if (key === 'onclick') node.onclick = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) if (child) node.appendChild(child);
  return node;
}

const read = (file) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const notification = read('supabase/migrations/20261130000035_game_notifications.sql');
const notificationSetup = notification.slice(0, notification.indexOf('CREATE FUNCTION public.get_game_notifications')) + 'COMMIT;';
const files = [
  'supabase/migrations/20261202000005_imap_catalog.sql',
  'supabase/migrations/20261202000006_imap_townhall_display_name.sql',
  'supabase/migrations/20261202000030_imap_billboards.sql',
  'supabase/migrations/20261202000040_imap_admin_core.sql',
  'supabase/migrations/20261201000013_imap_phase5_category_unlock.sql',
  'supabase/migrations/20261202000050_imap_presence.sql',
  'supabase/migrations/20261202000051_imap_social_encounters.sql',
  'supabase/migrations/20261202000052_imap_buildings_chat.sql',
  'supabase/migrations/20261202000053_imap_buildings_admin_config.sql',
  'supabase/migrations/20261202000054_imap_billboard_destinations.sql',
];

async function setup() {
  const db = await PGlite.create();
  for (const sql of [walking.environmentSql(), walking.migrationSql(), walking.encounterPlatformSql(),
    walking.realtimeMigrationSql(), walking.encounterMigrationSql(), read(files[0]), read(files[1]),
    read(files[2]), ownerCheckSql(), read(files[3]), read(files[4]), read(files[5]), notificationSetup,
    read(files[6]), "CREATE FUNCTION public.is_newsroom_moderator_for_authenticated_user() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;",
    read(files[7]), read(files[8]), read(files[9])]) await db.exec(sql);
  return db;
}

test('owner building chat configuration is audited, versioned, and preserves defaults until apply', async (t) => {
  const db = await setup();
  t.after(() => db.close());
  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const owner = async (sql, params = []) => (await as('authenticated', walking.IDS.UA, `SELECT ${sql} AS value`, params)).rows[0].value;
  const config = await owner("public.imap_admin_config_get('buildings')");
  assert.deepEqual(config.payload, { chat_enabled: { townhall: true, nightclub: true, park: false } });
  assert.deepEqual((await owner('public.imap_admin_whoami()')).sections, ['overview', 'buildings', 'billboards', 'analytics', 'audit']);

  const desired = { chat_enabled: { townhall: true, nightclub: false, park: true } };
  const proposal = await owner("public.imap_admin_config_propose('buildings', $1::jsonb, $2, $3, $4::uuid)",
    [JSON.stringify(desired), config.version_id, 'Enable park chat', randomUUID()]);
  assert.deepEqual(proposal.current, config.payload);
  assert.equal((await db.query("SELECT public.imap_catalog_feature_enabled('park', 'chat') AS enabled")).rows[0].enabled, false, 'proposal alone changes nothing');
  await owner('public.imap_admin_config_apply($1, $2, $3::uuid)', [proposal.proposal_id, 'Confirm park chat', randomUUID()]);
  assert.equal((await db.query("SELECT public.imap_catalog_feature_enabled('park', 'chat') AS enabled")).rows[0].enabled, true);
  assert.equal((await db.query("SELECT public.imap_catalog_feature_enabled('nightclub', 'chat') AS enabled")).rows[0].enabled, false);
  assert.deepEqual((await owner("public.imap_admin_config_get('buildings')")).payload, desired);

  for (const invalid of [
    { chat_enabled: { townhall: true, nightclub: false } },
    { chat_enabled: { townhall: true, nightclub: false, park: 'true' } },
    { chat_enabled: { townhall: true, nightclub: false, park: true, presboard: true } },
    { chat_enabled: { townhall: true, nightclub: false, park: true }, extra: true },
  ]) {
    await assert.rejects(owner("public.imap_admin_config_propose('buildings', $1::jsonb, $2, $3, $4::uuid)",
      [JSON.stringify(invalid), config.version_id + 1, 'Invalid building config', randomUUID()]), (error) => error.code === '22023');
  }
  await assert.rejects(as('authenticated', walking.IDS.UB, "SELECT public.imap_admin_config_get('buildings')"), (error) => error.code === '42501');
  const audit = (await db.query("SELECT domain, action, before, after FROM public.imap_admin_audit WHERE domain = 'buildings' ORDER BY id")).rows;
  assert.deepEqual(audit.map((x) => x.action), ['config.propose', 'config.apply']);
  assert.deepEqual(audit[0].before, config.payload);
  assert.deepEqual(audit[1].after, desired);
  await assert.rejects(db.query("UPDATE public.imap_admin_audit SET reason = 'tampered' WHERE domain = 'buildings'"), /cannot be changed/);
});

test('buildings admin requires a reason, proposes selected toggles, and applies only after confirmation', async () => {
  const calls = [];
  let config = { version_id: 1, payload: { chat_enabled: { townhall: true, nightclub: true, park: false } } };
  const ctx = {
    h,
    validReason: (value) => value.trim().length >= 5 ? value.trim() : null,
    newRequestId: () => randomUUID(),
    errorMessage: (error) => error.message,
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'imap_admin_config_get') return config;
      if (name === 'imap_admin_config_propose') return { proposal_id: 9 };
      if (name === 'imap_admin_config_apply') { config = { version_id: 2, payload: args.payload || { chat_enabled: { townhall: true, nightclub: false, park: true } } }; return {}; }
      throw new Error(`Unexpected RPC: ${name}`);
    },
  };
  const mount = new El('main');
  await buildingsSection().render(ctx, mount);
  const wrap = mount.querySelector('[data-section-body="buildings"]');
  assert.equal(wrap.querySelector('[data-building-chat="townhall"]').checked, true);
  assert.equal(wrap.querySelector('[data-building-chat="park"]').checked, false);
  wrap.querySelector('[data-building-chat="nightclub"]').checked = false;
  wrap.querySelector('[data-building-chat="park"]').checked = true;
  wrap.querySelector('[data-building-reason]').value = 'Enable park chat';
  await wrap.querySelector('[data-building-propose]').onclick();
  const proposal = calls.find(([name]) => name === 'imap_admin_config_propose')[1];
  assert.deepEqual(proposal.p_payload, { chat_enabled: { townhall: true, nightclub: false, park: true } });
  assert.equal(proposal.p_reason, 'Enable park chat');
  assert.equal(wrap.querySelector('[data-building-reason]').value, 'Enable park chat');
  assert.ok(wrap.querySelector('[data-building-apply]'));
  assert.equal(calls.filter(([name]) => name === 'imap_admin_config_apply').length, 0);
  await wrap.querySelector('[data-building-apply]').onclick();
  assert.equal(calls.find(([name]) => name === 'imap_admin_config_apply')[1].p_proposal_id, 9);
  assert.deepEqual(config.payload, { chat_enabled: { townhall: true, nightclub: false, park: true } });
});

test('billboard destinations accept only available catalog slugs and are audited', async (t) => {
  const db = await setup();
  t.after(() => db.close());
  const asOwner = async (sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [walking.IDS.UA]);
    await db.exec('SET ROLE authenticated');
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const created = await db.query(`INSERT INTO public.imap_ads (kind, title, starts_at, enabled, sort_order)
    VALUES ('event', 'Local festival', now() - interval '1 minute', true, 1) RETURNING id, version`);
  const ad = created.rows[0];
  const destinations = await asOwner('SELECT public.imap_admin_destinations_list() AS value');
  assert.ok(destinations.rows[0].value.apps.some((x) => x.key === 'localnews'));
  assert.ok(!destinations.rows[0].value.apps.some((x) => x.key === 'darkweb'));
  assert.ok(!destinations.rows[0].value.buildings.some((x) => x.key === 'stocks'));
  const set = await asOwner("SELECT public.imap_admin_ad_destination_set($1::uuid, $2, 'app', 'localnews', $3, $4::uuid) AS value",
    [ad.id, ad.version, 'Link to local news', randomUUID()]);
  assert.deepEqual(set.rows[0].value.ad && { type: set.rows[0].value.ad.destination_type, key: set.rows[0].value.ad.destination_key },
    { type: 'app', key: 'localnews' });
  await assert.rejects(asOwner("SELECT public.imap_admin_ad_destination_set($1::uuid, 2, 'app', 'darkweb', $2, $3::uuid)",
    [ad.id, 'Try locked app', randomUUID()]), (error) => error.code === '22023');
  const live = await asOwner('SELECT public.imap_get_billboards(NULL) AS value');
  assert.deepEqual({ type: live.rows[0].value.ads[0].destination_type, key: live.rows[0].value.ads[0].destination_key },
    { type: 'app', key: 'localnews' });
  const audit = (await db.query("SELECT action, after FROM public.imap_admin_audit WHERE action = 'ad.destination'")).rows;
  assert.equal(audit.length, 1);
  assert.deepEqual(audit[0].after, { type: 'app', key: 'localnews' });
});
