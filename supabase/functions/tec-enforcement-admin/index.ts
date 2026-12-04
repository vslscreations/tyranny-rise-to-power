import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const allowedOrigins = new Set([
  'http://localhost:3000', 'http://localhost:4173', 'http://localhost:5173',
  'http://localhost:8000', 'http://127.0.0.1:5500', 'https://vslscreations.github.io',
]);

function response(status: number, body: unknown, origin: string | null) {
  const headers: Record<string,string> = { 'Content-Type':'application/json', 'Vary':'Origin' };
  if (origin && allowedOrigins.has(origin)) headers['Access-Control-Allow-Origin']=origin;
  return new Response(JSON.stringify(body), { status, headers });
}

function testProjectAllowed(url: string) {
  if (Deno.env.get('TEC_ENFORCEMENT_ENVIRONMENT') !== 'TEST') return false;
  try {
    const host = new URL(url).hostname;
    if (host === 'localhost' || host === '127.0.0.1') return true;
    const expected = Deno.env.get('TEC_ENFORCEMENT_TEST_PROJECT_REF');
    return Boolean(expected && host === `${expected}.supabase.co`);
  } catch { return false; }
}

Deno.serve(async (req) => {
  const origin=req.headers.get('Origin');
  if (req.method==='OPTIONS') return allowedOrigins.has(origin||'')
    ? new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin||'', 'Access-Control-Allow-Methods':'POST, OPTIONS', 'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info', 'Vary':'Origin'}})
    : response(403,{},origin);
  if (req.method!=='POST') return response(405,{error:'Method not allowed.'},origin);
  const supabaseUrl=Deno.env.get('SUPABASE_URL')||'';
  if (!testProjectAllowed(supabaseUrl)) return response(404,{error:'TEST-only enforcement execution is disabled.'},origin);
  if (!origin || !allowedOrigins.has(origin)) return response(403,{error:'Origin not allowed.'},origin);
  const bearer=req.headers.get('Authorization');
  if (!bearer?.toLowerCase().startsWith('bearer ')) return response(401,{error:'Sign in as the project owner.'},origin);
  const publishableKey=Deno.env.get('SUPABASE_PUBLISHABLE_KEY')||Deno.env.get('SUPABASE_ANON_KEY')||'';
  const secretKey=Deno.env.get('SUPABASE_SECRET_KEY')||Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
  if (!publishableKey||!secretKey) return response(503,{error:'TEST Auth Admin credentials are unavailable.'},origin);
  const userClient=createClient(supabaseUrl,publishableKey,{global:{headers:{Authorization:bearer}},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const {data:{user},error:userError}=await userClient.auth.getUser();
  if (userError||!user) return response(401,{error:'Sign in as the project owner.'},origin);
  const payload=await req.json().catch(()=>null);
  const proposalId=typeof payload?.proposal_id==='string'?payload.proposal_id:'';
  const version=Number(payload?.version);
  if (!proposalId||!Number.isInteger(version)||version<1) return response(400,{error:'Proposal id and version are required.'},origin);

  const adminClient=createClient(supabaseUrl,secretKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  let attemptId:string|null=null;
  try {
    const {data:begin,error:beginError}=await adminClient.rpc('tec_action_session_revoke_begin_server',{
      p_proposal:proposalId,p_version:version,p_actor_auth_user_id:user.id,
    });
    if (beginError) return response(403,{error:beginError.message},origin);
    if (begin?.status==='executed') return response(200,begin,origin);
    if (!['started','in_progress'].includes(begin?.status)||!begin?.auth_user_id||!begin?.attempt_id)
      return response(409,{error:'Session revocation was not authorized.'},origin);
    attemptId=begin.attempt_id;
    // Auth Admin signOut requires the subject's own JWT; revoke server-side by user id instead.
    const {data:revoked,error:revokeError}=await adminClient.rpc('tec_action_session_revoke_sessions_server',{
      p_proposal:proposalId,p_version:version,p_attempt:attemptId,p_actor_auth_user_id:user.id,
    });
    const result={status:revokeError?'failed':'revoked',scope:'global_refresh_sessions',sessions_revoked:revoked?.sessions_revoked??null,
      limitation:'Already-issued access tokens may remain valid until expiry; the application API gate remains authoritative for suspended citizens.'};
    const {data:finish,error:finishError}=await adminClient.rpc('tec_action_session_revoke_finish_server',{
      p_proposal:proposalId,p_version:version,p_attempt:attemptId,p_success:!revokeError,
      p_result:revokeError?{code:revokeError.status||null,message:revokeError.message}:result,p_actor_auth_user_id:user.id,
    });
    if (finishError) return response(503,{error:'Auth Admin completed, but the execution receipt could not be recorded. Retry the same proposal to reconcile it.',attempt_id:attemptId},origin);
    return response(revokeError?502:200,finish,origin);
  } catch (error) {
    if (attemptId) await adminClient.rpc('tec_action_session_revoke_finish_server',{
      p_proposal:proposalId,p_version:version,p_attempt:attemptId,p_success:false,
      p_result:{message:error instanceof Error?error.message:'Auth Admin request failed.'},p_actor_auth_user_id:user.id,
    }).catch(()=>undefined);
    return response(502,{error:'TEST Auth Admin session revocation failed.',attempt_id:attemptId},origin);
  }
});
