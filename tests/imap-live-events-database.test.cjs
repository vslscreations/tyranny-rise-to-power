const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const fs=require('node:fs');
test('leaderboard excludes owner, ranks cash, paginates and denies anonymous access',async()=>{
 const db=await PGlite.create();
 try {
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY,email text);
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 CREATE TABLE citizens(id uuid PRIMARY KEY,auth_user_id uuid,public_name text);
 CREATE TABLE citizen_private(citizen_id uuid PRIMARY KEY,balance numeric);
 INSERT INTO auth.users SELECT ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,CASE WHEN i=1 THEN 'vslsphoto@gmail.com' ELSE 'test@example.test' END FROM generate_series(1,120) i;
 INSERT INTO citizens SELECT id,id,'Citizen' FROM auth.users;
 INSERT INTO citizen_private SELECT id,1000000-row_number() OVER (ORDER BY id)*100 FROM citizens;`);
 await db.exec(fs.readFileSync(require('node:path').join(__dirname,'../supabase/migrations/20261203000011_imap_live_events.sql'),'utf8'));
 await db.exec('SET ROLE anon');
 await assert.rejects(db.query('SELECT imap_live_cash_leaderboard()'),/permission denied/);
 await db.exec('RESET ROLE; SET ROLE authenticated');
 await assert.rejects(db.query('SELECT imap_live_cash_leaderboard()'),/Authentication required/);
 await db.query("SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false)");
 const first=(await db.query('SELECT imap_live_cash_leaderboard(0,5) AS v')).rows[0].v;
 assert.equal(first.total,119); assert.equal(first.rows.length,5); assert.equal(first.personal.rank,1); assert.equal(first.next_offset,5);
 assert.equal(first.rows[0].citizen_id,'00000000-0000-0000-0000-000000000002');
 assert.ok(!JSON.stringify(first).includes('email')); assert.ok(!JSON.stringify(first).includes('auth_user_id'));
 const last=(await db.query('SELECT imap_live_cash_leaderboard(105,100) AS v')).rows[0].v;
 assert.equal(last.rows.length,14); assert.equal(last.next_offset,null);
 await assert.rejects(db.query('SELECT imap_live_cash_leaderboard(-1,5)'),/Invalid page/);
 await assert.rejects(db.query('SELECT * FROM citizen_private'),/permission denied/);
 } finally { await db.close(); }
});

const read = (name) => fs.readFileSync(require('node:path').join(__dirname, '../supabase/migrations', name), 'utf8');
const OWNER = '00000000-0000-0000-0000-000000000001';
const CITIZEN = '00000000-0000-0000-0000-000000000002';

async function eventsDb() {
  const db = await PGlite.create();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY,email text);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE TABLE public.citizens(id uuid PRIMARY KEY,auth_user_id uuid,public_name text);
    CREATE TABLE public.citizen_private(citizen_id uuid PRIMARY KEY,balance numeric);
    INSERT INTO auth.users VALUES ('${OWNER}','vslsphoto@gmail.com'),('${CITIZEN}','a@example.test');
    INSERT INTO public.citizens SELECT id,id,'Citizen '||right(id::text,1) FROM auth.users;
    INSERT INTO public.citizen_private SELECT id,100 FROM public.citizens;
    CREATE FUNCTION public.is_owner_for_authenticated_user(p uuid DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE
      AS $$ SELECT auth.uid() = '${OWNER}'::uuid $$;
    CREATE TABLE public.imap_admin_audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
      request_id uuid NOT NULL UNIQUE, actor_citizen_id uuid NOT NULL, actor_auth_uid uuid NOT NULL, capability text NOT NULL,
      action text NOT NULL, domain text NOT NULL, target_id text, reason text NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 300),
      before jsonb, after jsonb, result jsonb NOT NULL, db_role text NOT NULL DEFAULT current_user);
    CREATE SCHEMA realtime;
    CREATE TABLE realtime.messages(id bigint GENERATED ALWAYS AS IDENTITY, topic text, extension text, payload jsonb, private boolean);
    CREATE TABLE realtime.sent(event text, topic text, private boolean);
    CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('realtime.topic',true),'') $$;
    CREATE FUNCTION realtime.send(payload jsonb, event text, topic text, private boolean) RETURNS void LANGUAGE sql
      AS $$ INSERT INTO realtime.sent VALUES (event, topic, private) $$;
    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA realtime TO authenticated;
    GRANT SELECT ON realtime.messages TO authenticated;
    INSERT INTO realtime.messages(topic,extension,payload,private) VALUES ('imap-events:live','broadcast','{}',true);`);
  await db.exec(read('20261203000011_imap_live_events.sql'));
  await db.exec(read('20261203000012_imap_event_management.sql'));
  return db;
}
const as = async (db, user, sql, params = []) => {
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user || '']);
  await db.exec('SET ROLE authenticated');
  try { return (await db.query(sql, params)).rows; } finally { await db.exec('RESET ROLE'); }
};
const save = (db, user, rev, over = {}) => as(db, user,
  'SELECT public.imap_admin_event_update($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS v',
  ['race-to-million', rev, over.title ?? 'RACE TO $1,000,000', over.details ?? 'Details', over.announcement ?? 'Soon',
    over.visible ?? true, over.status ?? 'active', null, null, over.reason ?? 'Launch the beta event', over.request ?? '10000000-0000-4000-8000-000000000001']);

test('events: hidden draft by default, owner-only audited edits, idempotent retries, revision conflicts', async () => {
  const db = await eventsDb();
  try {
    assert.deepEqual((await as(db, CITIZEN, 'SELECT public.imap_events_read() AS v'))[0].v, [], 'draft is hidden');
    await assert.rejects(as(db, CITIZEN, 'SELECT public.imap_admin_events_get()'), /Owner access required/);
    await assert.rejects(save(db, CITIZEN, 1), /Owner access required/);
    await assert.rejects(as(db, CITIZEN, 'SELECT * FROM public.imap_events'), /permission denied/);
    const [seed] = (await as(db, OWNER, 'SELECT public.imap_admin_events_get() AS v'))[0].v;
    assert.equal(seed.status, 'draft'); assert.equal(seed.visible, false); assert.equal(seed.winner_determination_enabled, false);
    assert.match(seed.details, /first president of Tyranny/);

    await assert.rejects(save(db, OWNER, 1, { reason: 'no' }), /reason of 5/);
    const saved = (await save(db, OWNER, 1))[0].v;
    assert.equal(saved.revision, 2); assert.equal(saved.status, 'active');
    const again = (await save(db, OWNER, 1))[0].v;                       // retried request: same result, no second edit
    assert.deepEqual(again, saved);
    assert.equal((await db.query('SELECT count(*)::int n FROM public.imap_admin_audit')).rows[0].n, 1);
    const audit = (await db.query('SELECT domain, capability, target_id, actor_auth_uid::text a, before->>\'status\' b, after->>\'status\' f FROM public.imap_admin_audit')).rows[0];
    assert.deepEqual(audit, { domain: 'events', capability: 'events.edit', target_id: 'race-to-million', a: OWNER, b: 'draft', f: 'active' });
    await assert.rejects(save(db, OWNER, 1, { request: '10000000-0000-4000-8000-000000000002' }), /changed by someone else/);

    const visible = (await as(db, CITIZEN, 'SELECT public.imap_events_read() AS v'))[0].v;
    assert.equal(visible.length, 1); assert.equal(visible[0].revision, undefined, 'citizens see public fields only');
    assert.deepEqual((await db.query('SELECT event, topic, private FROM realtime.sent')).rows,
      [{ event: 'event_changed', topic: 'imap-events:live', private: true }]);
    await assert.rejects(db.query("UPDATE public.imap_events SET winner_determination_enabled = true"), /check constraint/);
    assert.deepEqual((await as(db, OWNER, 'SELECT public.imap_admin_whoami() AS v'))[0].v.sections.includes('events'), true);
    assert.equal((await as(db, CITIZEN, 'SELECT public.imap_admin_whoami() AS v'))[0].v.is_owner, false);
  } finally { await db.close(); }
});

test('events: leaderboard signal only while an event is active, throttled; live topic readable by any citizen', async () => {
  const db = await eventsDb();
  try {
    await db.exec('UPDATE public.citizen_private SET balance = balance + 1');
    assert.equal((await db.query('SELECT count(*)::int n FROM realtime.sent')).rows[0].n, 0, 'no active event: no signal');
    await save(db, OWNER, 1);
    await db.exec('TRUNCATE realtime.sent');
    for (let i = 0; i < 5; i++) await db.exec('UPDATE public.citizen_private SET balance = balance + 1');
    assert.deepEqual((await db.query('SELECT event FROM realtime.sent')).rows, [{ event: 'leaderboard_changed' }], 'a burst sends one signal');
    await db.exec("UPDATE public.imap_event_signal_state SET last_sent_at = now() - interval '6 seconds'");
    await db.exec('UPDATE public.citizen_private SET balance = balance + 1');
    assert.equal((await db.query('SELECT count(*)::int n FROM realtime.sent')).rows[0].n, 2, 'sent again after the window');

    await db.query("SELECT set_config('realtime.topic','imap-events:live',false)");
    assert.equal((await as(db, CITIZEN, "SELECT count(*)::int n FROM realtime.messages WHERE topic='imap-events:live'"))[0].n, 1);
    await db.query("SELECT set_config('realtime.topic','citizen-balance:x',false)");
    assert.equal((await as(db, CITIZEN, "SELECT count(*)::int n FROM realtime.messages WHERE topic='imap-events:live'"))[0].n, 0, 'only on its own topic');
  } finally { await db.close(); }
});
