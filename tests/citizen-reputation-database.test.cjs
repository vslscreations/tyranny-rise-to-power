const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Client } = require('pg');
const { default: EmbeddedPostgres } = require('embedded-postgres');
const { environmentSql, IDS } = require('./helpers/imap-walking-env.cjs');

const read = name => fs.readFileSync(path.join(__dirname, '../supabase/migrations', name), 'utf8');

test('reputation rights, publication evidence and concurrent settlement in PostgreSQL', async t => {
  const { A, B, UA, UB, UNREGISTERED } = IDS;
  const port = 57000 + Math.floor(Math.random() * 1000);
  const server = new EmbeddedPostgres({ databaseDir: path.join(os.tmpdir(), 'reputation-' + randomUUID()),
    user: 'postgres', password: 'postgres', port, persistent: false, onLog() {} });
  const sessions = [];
  await server.initialise();
  await server.start();
  t.after(async () => {
    await Promise.all(sessions.map(s => s.end()));
    await server.stop();
  });
  async function connect(role, user) {
    const c = new Client({ host: 'localhost', port, database: 'postgres', user: 'postgres', password: 'postgres' });
    await c.connect();
    sessions.push(c);
    if (role) await c.query('SET ROLE ' + role);
    if (user) await c.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user]);
    return c;
  }
  const db = await connect();
  const one = async (connection, sql, args) => (await connection.query(sql,args)).rows[0];
  await db.query(environmentSql());
  const prerequisite = read('20261202000039_authoritative_access_notification_prerequisites.sql');
  await db.query(prerequisite.slice(prerequisite.indexOf('CREATE TABLE public.moneytree_owners'),
    prerequisite.indexOf('-- Existing newsroom moderator')));
  await db.query('INSERT INTO public.moneytree_owners(citizen_id) VALUES($1)', [A]);
  await db.query(`CREATE TABLE public.news_articles(id uuid PRIMARY KEY, status text, published_at timestamptz,
    author_citizen_id uuid, published_by_citizen_id uuid)`);
  await db.query(read('20261203000000_citizen_reputation.sql'));
  const citizen = await connect('authenticated', UB), owner = await connect('authenticated', UA);
  const anon = await connect('anon'), unregistered = await connect('authenticated', UNREGISTERED);
  const profile = 'SELECT public.get_citizen_reputation_class($1) AS classification';
  const configure = (points, reason) => owner.query("SELECT public.owner_set_reputation_rule('news_article_published',$1,$2)", [points, reason]);
  const inspect = (conn, reason) => one(conn, 'SELECT public.owner_inspect_citizen_reputation($1,$2) AS audit', [B, reason]);
  const score = async () => (await one(db, 'SELECT score FROM citizen_reputation.accounts WHERE citizen_id=$1',[B])).score;
  const count = async () => (await one(db,'SELECT count(*)::int AS n FROM citizen_reputation.events')).n;

  await t.test('existing and newly registered citizens start at 50, independent of their wallet', async () => {
    await db.query("INSERT INTO public.citizens VALUES ($1,$2,'New Citizen')", [randomUUID(),randomUUID()]);
    assert.deepEqual(await one(db,'SELECT count(*)::int AS n,min(score),max(score) FROM citizen_reputation.accounts'), {n:4,min:50,max:50});
    assert.deepEqual(await one(citizen,profile,[A]), {classification:'Neutral'});
    assert.deepEqual(await one(unregistered,profile,[B]), {classification:null});
    assert.deepEqual(await one(citizen,profile,[randomUUID()]), {classification:null});
  });
  await t.test('every score maps to its exact tier', async () => {
    const rows = (await db.query('SELECT citizen_reputation.classify(i) AS tier FROM generate_series(0,100) i ORDER BY i')).rows;
    const expected = [[10,'Notorious'],[15,'Disgraced'],[15,'Questionable'],[20,'Neutral'],
      [15,'Respected'],[15,'Honorable'],[11,'Revered']].flatMap(([n,name])=>Array(n).fill(name));
    assert.deepEqual(rows.map(r=>r.tier),expected);
    for (const n of [-1,101]) await assert.rejects(db.query('UPDATE citizen_reputation.accounts SET score=$1',[n]),{code:'23514'});
  });
  await t.test('only owners configure and inspect; private storage is inaccessible to API roles', async () => {
    for (const c of [anon,citizen,owner,await connect('service_role')]) {
      for (const table of ['accounts','events','rules','admin_audit'])
        await assert.rejects(c.query('SELECT * FROM citizen_reputation.' + table), {code:'42501'});
      await assert.rejects(c.query('UPDATE citizen_reputation.accounts SET score=90'),{code:'42501'});
      await assert.rejects(c.query("SELECT citizen_reputation.settle('news_article_published',$1,$2)",[randomUUID(),B]),{code:'42501'});
    }
    await assert.rejects(anon.query(profile,[B]), {code:'42501'});
    for (const c of [anon,citizen,unregistered]) {
      await assert.rejects(inspect(c,'test audit'), {code:'42501'});
      await assert.rejects(c.query("SELECT public.owner_set_reputation_rule('news_article_published',2,'test')"),{code:'42501'});
      await assert.rejects(c.query('SELECT * FROM public.owner_get_reputation_rules()'),{code:'42501'});
    }
    assert.deepEqual(await one(owner,"SELECT * FROM public.owner_get_reputation_rules() WHERE event_type='news_article_published'" ),{event_type:'news_article_published',points:null});
    await assert.rejects(configure(101,'invalid'),{code:'23514'});
    await assert.rejects(configure(2,'  '),{code:'23514'});
    assert.equal((await one(owner,"SELECT * FROM public.owner_get_reputation_rules() WHERE event_type='news_article_published'" )).points,null);
  });
  const publish = (id,status) => db.query('INSERT INTO public.news_articles VALUES($1,$2,now(),$3,$4)',[id,status,B,A]);
  await t.test('Phase 1 has no wired gameplay source, even with a staged rule', async () => {
    await configure(3,'stage candidate value');
    await publish(randomUUID(),'published');
    assert.equal(await score(),50);
    assert.equal(await count(),0);
  });
  await t.test('only verified publication can settle through the candidate hook', async () => {
    // Attach the candidate only in this disposable database to exercise its future activation.
    await db.query('CREATE TRIGGER test_publication AFTER INSERT OR UPDATE ON public.news_articles FOR EACH ROW EXECUTE FUNCTION citizen_reputation.on_news_publication()');
    await configure(null,'disable rule');
    await publish(randomUUID(),'published');
    await configure(3,'test candidate');
    const article = randomUUID();
    await publish(article,'draft');
    await db.query("INSERT INTO public.news_articles VALUES($1,'published',now(),$2,NULL)",[randomUUID(),B]);
    assert.equal(await score(),50);
    await db.query("UPDATE public.news_articles SET status='published' WHERE id=$1",[article]);
    await db.query("UPDATE public.news_articles SET status='archived' WHERE id=$1",[article]);
    await db.query("UPDATE public.news_articles SET status='published' WHERE id=$1",[article]);
    assert.equal(await score(),53);
    assert.equal(await count(),1);
  });
  await t.test('parallel distinct events accumulate and concurrent replay settles exactly once', async () => {
    const clients = await Promise.all(Array.from({length:8},()=>connect()));
    const settle = 'SELECT citizen_reputation.settle(\'news_article_published\',$1,$2)';
    const shared = randomUUID();
    await Promise.all(clients.map(c=>c.query(settle,[shared,B])));
    await Promise.all(clients.map(c=>c.query(settle,[randomUUID(),B])));
    assert.equal(await score(),80);
    assert.equal(await count(),10);
    assert.deepEqual(await one(citizen,profile,[B]),{classification:'Honorable'});
  });
  await t.test('bounded settlements and private reasoned audits agree with the ledger', async () => {
    await configure(100,'test upper bound');
    await publish(randomUUID(),'published');
    assert.equal(await score(),100);
    await configure(-100,'test lower bound');
    await publish(randomUUID(),'published');
    await publish(randomUUID(),'published');
    assert.equal(await score(),0);
    const { audit } = await inspect(owner,'investigate adjustments');
    assert.equal(audit.score,0);
    assert.equal(audit.events.length,13);
    assert.equal(audit.events[0].score_before,0);
    assert.equal(audit.events[0].score_after,0);
    assert.equal(audit.events[0].rule_points,-100);
    assert.deepEqual(await one(citizen,profile,[B]),{classification:'Notorious'});
    assert.deepEqual(await one(db,"SELECT actor_user_id,reason FROM citizen_reputation.admin_audit WHERE operation='inspect'"),{actor_user_id:UA,reason:'investigate adjustments'});
  });
  await t.test('MoneyTree accepts a reviewed public root answer and ignores private or unverified outcomes', async () => {
    await db.query(`CREATE TABLE public.moneytree_discussions(id uuid PRIMARY KEY, is_active boolean, imap_exclusive boolean,
        discussion_type text, profession_gate text);
      CREATE TABLE public.moneytree_contributions(id uuid PRIMARY KEY, discussion_id uuid, citizen_id uuid,
        moderation_state text, contribution_type text, parent_contribution_id uuid, moderated_by_citizen_id uuid, moderated_at timestamptz);
      CREATE TRIGGER test_answer AFTER UPDATE ON public.moneytree_contributions FOR EACH ROW
        EXECUTE FUNCTION citizen_reputation.on_public_answer_approval()`);
    await owner.query("SELECT public.owner_set_reputation_rule('public_answer_approved',2,'test-only approval')");
    async function review({active=true,exclusive=false,gate=null,type='question_answer',parent=null,mod=A,decision='approved'}={}) {
      const discussion = randomUUID(), answer = randomUUID();
      await db.query("INSERT INTO public.moneytree_discussions VALUES($1,$2,$3,'question',$4)", [discussion,active,exclusive,gate]);
      await db.query("INSERT INTO public.moneytree_contributions VALUES($1,$2,$3,'pending',$4,$5,NULL,NULL)", [answer,discussion,B,type,parent]);
      await db.query("UPDATE public.moneytree_contributions SET moderation_state=$2,moderated_by_citizen_id=$3,moderated_at=now() WHERE id=$1",
        [answer,decision,mod]);
    }
    for (const hidden of [{exclusive:true},{active:false},{gate:'private career'},{type:'challenge',parent:randomUUID()},
      {parent:randomUUID()},{mod:null},{decision:'rejected'}]) await review(hidden);
    assert.equal(await score(),0);
    await review();
    assert.equal(await score(),2);
  });
});
