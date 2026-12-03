const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto'),{PGlite}=require('@electric-sql/pglite');
const h=require('./helpers/imap-walking-env.cjs'),{ownerCheckSql}=require('./helpers/imap-admin-env.cjs');
const read=n=>fs.readFileSync(path.join(__dirname,'../supabase/migrations',n),'utf8');
test('chat report review respects newsroom/owner roles, audits decisions, and broadcasts removal once',async t=>{
 const db=await PGlite.create();t.after(()=>db.close());const notif=read('20261130000035_game_notifications.sql');
 for(const sql of [h.environmentSql(),h.migrationSql(),h.encounterPlatformSql(),h.realtimeMigrationSql(),h.encounterMigrationSql(),read('20261202000005_imap_catalog.sql'),read('20261201000013_imap_phase5_category_unlock.sql'),read('20261202000050_imap_presence.sql'),notif.slice(0,notif.indexOf('CREATE FUNCTION public.get_game_notifications'))+'COMMIT;',read('20261202000051_imap_social_encounters.sql'),`CREATE FUNCTION public.is_newsroom_moderator_for_authenticated_user() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='${h.IDS.UC}'::uuid $$;`,read('20261202000052_imap_buildings_chat.sql'),ownerCheckSql(),read('20261202000030_imap_billboards.sql'),read('20261202000040_imap_admin_core.sql'),read('20261202000059_imap_chat_moderation.sql'),read('20261203000014_conflict_errcode_pt409.sql')])await db.exec(sql);
 const rpc=async(user,fn,args=[])=>{await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[user||'']);await db.exec('SET ROLE authenticated');try{return(await db.query(`SELECT public.${fn}(${args.map((_,i)=>'$'+(i+1)).join(',')}) AS v`,args)).rows[0].v}finally{await db.exec('RESET ROLE')}};
 const code=c=>e=>e.code===c;
 for(const user of [h.IDS.UA,h.IDS.UB,h.IDS.UC]){const join=await rpc(user,'imap_presence_join');const entry=await rpc(user,'imap_enter_building',[join.session_id,'townhall']);assert.equal(entry.can_moderate,user!==h.IDS.UB);}
 const m1=await rpc(h.IDS.UA,'imap_building_chat_send',['townhall','Reported owner message',randomUUID()]);const m2=await rpc(h.IDS.UB,'imap_building_chat_send',['townhall','Reported player message',randomUUID()]);
 const r1=await rpc(h.IDS.UB,'imap_building_chat_report',[m1.id,'Please review this message']);const r2=await rpc(h.IDS.UA,'imap_building_chat_report',[m2.id,'Please review this other message']);
 await assert.rejects(rpc(h.IDS.UB,'imap_building_chat_reports',['townhall',null,25]),code('42501'));
 await assert.rejects(rpc(null,'imap_building_chat_reports',[]),code('28000'));
 assert.equal((await rpc(h.IDS.UC,'imap_building_chat_reports',['townhall',null,1])).items.length,1);
 const request=randomUUID();const args=[r1.report_id,'remove','Confirmed moderation decision',request];
 await assert.rejects(rpc(h.IDS.UB,'imap_building_chat_report_resolve',args),code('42501'));
 const removed=await rpc(h.IDS.UC,'imap_building_chat_report_resolve',args);assert.equal(removed.message_removed,true);
 assert.equal((await rpc(h.IDS.UC,'imap_building_chat_report_resolve',args)).replayed,true);
 await rpc(h.IDS.UA,'imap_building_chat_report_resolve',[r2.report_id,'dismiss','Dismissed after review',randomUUID()]);
 assert.equal((await rpc(h.IDS.UA,'imap_building_chat_reports',[])).items.length,0);
 assert.equal((await db.query("SELECT count(*)::int AS n FROM realtime.sent WHERE event='removed'")).rows[0].n,1);
 const audit=(await db.query("SELECT actor_citizen_id,before,after FROM public.imap_admin_audit WHERE action='chat.report.resolve' ORDER BY id")).rows;assert.equal(audit.length,2);assert.equal(audit[0].actor_citizen_id,h.IDS.C);assert.equal(JSON.stringify(audit).includes('Reported owner message'),false,'audit does not duplicate message content');
 assert.equal((await db.query('SELECT deleted_at IS NULL AS kept FROM public.imap_building_chat_messages WHERE id=$1',[m2.id])).rows[0].kept,true);
 await assert.rejects(rpc(h.IDS.UA,'imap_building_chat_report_resolve',[r2.report_id,'remove','Already handled report',randomUUID()]),code('PT409'));
});
