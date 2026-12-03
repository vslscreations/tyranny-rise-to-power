const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const fs = require('node:fs');
const path = require('node:path');

const OWNER = '00000000-0000-0000-0000-000000000001';
const A = '00000000-0000-0000-0000-000000000002';
const B = '00000000-0000-0000-0000-000000000003';
const sql = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261203000013_imap_tutorial_and_tips.sql'), 'utf8');
const rid = (n) => `10000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

async function makeDb() {
  const db = await PGlite.create();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY,email text);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE TABLE public.citizens(id uuid PRIMARY KEY,auth_user_id uuid,public_name text);
    CREATE TABLE public.citizen_private(citizen_id uuid PRIMARY KEY,balance numeric);
    INSERT INTO auth.users VALUES ('${OWNER}','owner@example.test'),('${A}','a@example.test'),('${B}','b@example.test');
    INSERT INTO public.citizens SELECT id,id,'Citizen' FROM auth.users;
    INSERT INTO public.citizen_private SELECT id,42 FROM public.citizens;
    CREATE FUNCTION public.is_owner_for_authenticated_user(p uuid DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE
      AS $$ SELECT auth.uid() = '${OWNER}'::uuid $$;
    CREATE TABLE public.imap_events(id text PRIMARY KEY);
    CREATE TABLE public.imap_admin_audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
      request_id uuid NOT NULL UNIQUE, actor_citizen_id uuid NOT NULL, actor_auth_uid uuid NOT NULL, capability text NOT NULL,
      action text NOT NULL, domain text NOT NULL, target_id text, reason text NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 300),
      before jsonb, after jsonb, result jsonb NOT NULL, db_role text NOT NULL DEFAULT current_user);
`);
  await db.exec(sql);
  return db;
}
async function as(db, uid) { await db.exec('RESET ROLE; SET ROLE authenticated'); await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [uid || '']); }
const one = async (db, q, p) => (await db.query(q, p)).rows[0].v;

test('tutorial state is per citizen, versioned, forward-only and never touches balances', async () => {
  const db = await makeDb();
  try {
    await db.exec('SET ROLE anon');
    await assert.rejects(db.query("SELECT imap_tutorial_state('imap-intro')"), /permission denied/);
    await as(db, null);
    await assert.rejects(db.query("SELECT imap_tutorial_state('imap-intro')"), /Authentication required/);
    await as(db, A);
    assert.equal((await one(db, "SELECT imap_tutorial_state('imap-intro') v")).completed_version, 0);
    let s = await one(db, "SELECT imap_tutorial_record('imap-intro',1,'started','this-is-you') v");
    assert.equal(s.started_version, 1); assert.equal(s.completed_version, 0); assert.equal(s.last_card, 'this-is-you');
    s = await one(db, "SELECT imap_tutorial_record('imap-intro',1,'completed') v");
    assert.equal(s.completed_version, 1); assert.equal(s.last_card, null); assert.ok(s.completed_at);
    // Replaying (started again) never lowers the completed version.
    s = await one(db, "SELECT imap_tutorial_record('imap-intro',1,'started','welcome') v");
    assert.equal(s.completed_version, 1);
    await assert.rejects(db.query("SELECT imap_tutorial_record('imap-intro',0,'completed')"), /Invalid tutorial state/);
    await assert.rejects(db.query("SELECT imap_tutorial_record('imap-intro',1,'done')"), /Invalid tutorial state/);
    await assert.rejects(db.query("SELECT imap_tutorial_record('Bad Key',1,'started')"), /Invalid tutorial state/);
    await assert.rejects(db.query('SELECT * FROM citizen_tutorial_state'), /permission denied/);
    // Citizen B is independent.
    await as(db, B);
    assert.equal((await one(db, "SELECT imap_tutorial_state('imap-intro') v")).completed_version, 0);
    await db.exec('RESET ROLE');
    assert.deepEqual((await db.query('SELECT DISTINCT balance FROM citizen_private')).rows, [{ balance: '42' }]);
  } finally { await db.close(); }
});

test('tips: citizens read published tips only; the owner edits with audit, revisions and idempotency', async () => {
  const db = await makeDb();
  try {
    await as(db, A);
    const pub = await one(db, 'SELECT imap_tips_read() v');
    assert.equal(pub.length, 14);
    assert.deepEqual(Object.keys(pub[0]).sort(), ['body', 'id', 'title']);
    assert.equal(pub[0].title, 'iMap');
    for (const t of pub) assert.ok(!/Take a Step/.test(t.body) && t.body.length <= 240);
    await assert.rejects(db.query('SELECT imap_admin_tips_get()'), /Owner access required/);
    await assert.rejects(db.query(`SELECT imap_admin_tip_save(NULL,NULL,'x','y',true,false,'a reason','${rid(1)}')`), /Owner access required/);
    await assert.rejects(db.query('SELECT * FROM imap_tips'), /permission denied/);

    await as(db, OWNER);
    await assert.rejects(db.query(`SELECT imap_admin_tip_save(NULL,NULL,'<b>x</b>','y',true,false,'a reason','${rid(2)}')`), /Invalid tip/);
    await assert.rejects(db.query(`SELECT imap_admin_tip_save(NULL,NULL,'x','y',true,false,'no','${rid(3)}')`), /reason/);
    const created = await one(db, `SELECT imap_admin_tip_save(NULL,NULL,'New tip','Fresh text.',false,false,'Add a tip','${rid(4)}') v`);
    assert.equal(created.revision, 1); assert.equal(created.enabled, false);
    // Retried request → same result, no second row.
    const again = await one(db, `SELECT imap_admin_tip_save(NULL,NULL,'New tip','Fresh text.',false,false,'Add a tip','${rid(4)}') v`);
    assert.equal(again.id, created.id);
    assert.equal((await one(db, 'SELECT jsonb_array_length(imap_admin_tips_get()) v')), 15);
    const enabled = await one(db, `SELECT imap_admin_tip_save('${created.id}',1,'New tip','Fresh text.',true,false,'Enable it','${rid(5)}') v`);
    assert.equal(enabled.revision, 2);
    await assert.rejects(db.query(`SELECT imap_admin_tip_save('${created.id}',1,'Stale','x',true,false,'Stale save','${rid(6)}')`), /changed by someone else/);
    // Reorder: new tip first.
    const all = (await one(db, 'SELECT imap_admin_tips_get() v')).filter((t) => !t.archived);
    const order = [created.id, ...all.filter((t) => t.id !== created.id).map((t) => t.id)];
    await one(db, `SELECT imap_admin_tips_reorder($1::uuid[],'Feature the new tip','${rid(7)}') v`, [order]);
    await assert.rejects(db.query(`SELECT imap_admin_tips_reorder($1::uuid[],'Partial order','${rid(8)}')`, [order.slice(1)]), /list changed/);
    // Archive one.
    const victim = all.find((t) => t.title === 'Tutorial');
    const fresh = (await one(db, 'SELECT imap_admin_tips_get() v')).find((t) => t.id === victim.id);
    await one(db, `SELECT imap_admin_tip_save('${victim.id}',${fresh.revision},'${victim.title}',$1,true,true,'Archive tutorial tip','${rid(9)}') v`, [victim.body]);

    await as(db, A);
    const pub2 = await one(db, 'SELECT imap_tips_read() v');
    assert.equal(pub2[0].title, 'New tip');
    assert.ok(!pub2.some((t) => t.title === 'Tutorial'));
    assert.equal(pub2.length, 14);

    await db.exec('RESET ROLE');
    const audit = (await db.query("SELECT action FROM imap_admin_audit WHERE domain='tips' ORDER BY id")).rows.map((r) => r.action);
    assert.deepEqual(audit, ['create', 'update', 'reorder', 'archive']);
    await as(db, OWNER);
    assert.ok((await one(db, 'SELECT imap_admin_whoami() v')).sections.includes('tips'));
  } finally { await db.close(); }
});
