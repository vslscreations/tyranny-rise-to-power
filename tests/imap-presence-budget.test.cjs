const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');const h=require('./helpers/imap-walking-env.cjs');
const read=n=>fs.readFileSync(path.join(__dirname,'../supabase/migrations',n),'utf8');
test('1,000 queued citizens flush in bounded chunks, preserve the latest update and coalesce counts',async t=>{
 const db=await PGlite.create();t.after(()=>db.close());
 for(const sql of [h.environmentSql(),h.migrationSql(),h.encounterPlatformSql(),h.realtimeMigrationSql(),read('20261202000050_imap_presence.sql'),read('20261202000058_imap_presence_batch_hardening.sql')])await db.exec(sql);
 const jobs=(await db.query("SELECT name,schedule FROM cron.jobs WHERE name LIKE 'imap-presence-%' ORDER BY name")).rows;assert.deepEqual(jobs,[{name:'imap-presence-expiry',schedule:'30 seconds'},{name:'imap-presence-flush',schedule:'10 seconds'}]);
 assert.doesNotMatch(read('20261202000050_imap_presence.sql'),/\*\/\d+ \* \* \* \* \*/);
 await db.exec(`INSERT INTO public.imap_presence_outbox(presence_id,sector,event_kind,current_square,version,queued_at)
 SELECT ('30000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,0,'upsert',1,1,now()-interval '11 seconds' FROM generate_series(1,1000)i`);
 await db.query("SELECT public.imap_presence_queue('30000000-0000-4000-8000-000000000001',0::smallint,'upsert',2::smallint,2)");
 const queued=(await db.query("SELECT version,current_square,queued_at<now()-interval '10 seconds' AS due FROM public.imap_presence_outbox WHERE presence_id='30000000-0000-4000-8000-000000000001'")).rows[0];assert.deepEqual(queued,{version:2,current_square:2,due:true});
 const n=(await db.query('SELECT public.imap_presence_flush_batches() AS n')).rows[0].n;assert.equal(n,5);
 const batches=(await db.query("SELECT payload FROM realtime.sent WHERE event='presence_batch'")).rows;assert.equal(batches.reduce((n,r)=>n+r.payload.items.length,0),1000);
 for(const b of batches){assert.ok(b.payload.items.length<=200);assert.ok(Buffer.byteLength(JSON.stringify(b.payload))<64000);}
 assert.equal((await db.query('SELECT count(*)::int AS n FROM public.imap_presence_outbox')).rows[0].n,0);
 await db.exec("UPDATE public.imap_presence_stats SET updated_at=clock_timestamp();SELECT public.imap_presence_emit_count();SELECT public.imap_presence_emit_count();");
 assert.equal((await db.query("SELECT count(*)::int AS n FROM realtime.sent WHERE event='presence_count'")).rows[0].n,1);
 await db.exec("UPDATE public.imap_presence_stats SET published_at=now()-interval '11 seconds',updated_at=now();SELECT public.imap_presence_flush_batches();");
 assert.equal((await db.query("SELECT count(*)::int AS n FROM realtime.sent WHERE event='presence_count'")).rows[0].n,2);
});
