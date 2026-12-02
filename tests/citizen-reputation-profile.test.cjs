const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const app = fs.readFileSync(require.resolve('../app.js'), 'utf8');
const profileCode = app.slice(app.indexOf('function reputationBadge'), app.indexOf('function getSafeAvatarUrl'));
const renderStart = app.indexOf('function renderSocialApp()');
const renderEnd = app.indexOf('  const currentUserHandle =', renderStart);
// Exercise the shipped active-profile branch, including interactions and recent posts.
const renderProfile = app.slice(renderStart, renderEnd) + '}';
function harness(classify) {
  const body = {};
  const identity = value => value;
  const client = {
    auth: { getSession: async () => ({data:{session:{user:{id:'viewer'}}}}) },
    rpc: async (name,{p_citizen_id:id}) => {
      if (name === 'get_citizen_reputation_class') return classify(id);
      if (name === 'get_public_avatar_style') return {data:{avatar_background:'royal'}};
      assert.equal(name,'get_citizen_social_profile');
      return {data:[{public_name:id,handle:'@resident',profession:'Reporter',education:'Diploma',
        posts:[{id:'post',author:id,content:'A public discussion',likes:2,comments:1}]}]};
    },
  };
  const env = {authState:{ready:true},socialState:{chat:{},profileView:{},profileMessageBusyByCitizen:{}},
    associatesState:{},profileState:{citizen:{id:'viewer'}},getAuthClient:()=>client,
    ensureAppWindow:()=>({querySelector:()=>body}),cleanupSocialChatRealtime(){},resetProfileRelationshipPickerState(){},
    loadProfileRelationshipStatus:async()=>'friend',bindSocialFollowButtons(){},escapeHtml:identity,
    normalizeSocialPostRecord:identity,formatSocialHandle:identity,getSafeAvatarUrl:identity,getAvatarBackgroundKey:identity,
    getAvatarStyle:()=>'',getDisplayProfession:identity,formatSocialTimestamp:()=>'',console};
  vm.runInNewContext(profileCode + renderProfile,env);
  return {env,body};
}
test('public profile adds just the classification and retains MoneyTree return, recent posts and social actions',async()=>{
  const {env,body} = harness(async()=>({data:'Honorable'}));
  await env.loadSocialProfileView('Citizen B',{});
  for (const text of ['Honorable','Citizen B','Reporter','Diploma','Recent posts','A public discussion','Back to MoneyTree','Friend','Message'])
    assert.ok(body.innerHTML.includes(text),text);
  assert.doesNotMatch(body.innerHTML,/rule_points|score_before|source_id|reputation-owner-form|progressbar/i);
  for (const value of [null,50,{score:95},'<img src=x>']) assert.equal(env.reputationBadge(value),'');
});
test('an unavailable reputation lookup preserves the profile and does not assign a default badge',async()=>{
  for (const response of [async()=>({error:{message:'missing'}}),async()=>{throw Error('offline');}]) {
    const {env,body}=harness(response);
    await env.loadSocialProfileView('Citizen B');
    assert.match(body.innerHTML,/A public discussion/);
    assert.doesNotMatch(body.innerHTML,/profile-reputation|Profile unavailable/);
  }
});
test('late data from a previous citizen cannot replace the current profile or badge',async()=>{
  let finish,started;
  const ready = new Promise(resolve=>{started=resolve;});
  const {env,body}=harness(id=>id==='Slow' ? new Promise(resolve=>{finish=resolve;started();}) : {data:'Respected'});
  const first=env.loadSocialProfileView('Slow');
  await ready;
  await env.loadSocialProfileView('Fast');
  finish({data:'Notorious'});
  await first;
  assert.match(body.innerHTML,/Respected/);
  assert.doesNotMatch(body.innerHTML,/Notorious|Slow/);
});

test('owner tools load on demand, save the selected rule and inspect only the selected citizen', async () => {
  function element() {
    const listeners = new Map();
    return {dataset:{},addEventListener:(name,fn)=>listeners.set(name,fn),
      fire:name=>listeners.get(name)({preventDefault(){}})};
  }
  const save = {disabled:true}, rule = Object.assign(element(),{value:'news_article_published'});
  const rules = element(), form = element(), status = {};
  rules.querySelector = () => form;
  form.querySelector = name => name === 'button' ? save : status;
  form.elements = {rule,points:{value:''},reason:{value:'owner proposal'}};
  const audit = element(), older = element(), result = {};
  audit.elements = {reason:{value:'investigate settlement'}};
  audit.reportValidity = () => true;
  audit.querySelector = name => name === 'output' ? result : older;
  const host = {querySelector:name=>name==='[data-reputation-rules]' ? rules : audit};
  const calls = [];
  let finishAudit;
  const done = new Promise(resolve=>{finishAudit=resolve;});
  const env = {getAuthClient:()=>({rpc:async(name,args)=>{
    calls.push([name,args]);
    if (name === 'owner_get_reputation_rules') return {data:[
      {event_type:'news_article_published',points:null},{event_type:'public_answer_approved',points:1}]};
    if (name === 'owner_inspect_citizen_reputation') {
      return {data:{classification:'Neutral',score:50,events:[]}};
    }
    return {};
  }})};
  Object.defineProperty(result,'textContent',{set(value) { if (value.includes('No adjustments')) finishAudit(value); }});
  const start = app.indexOf('function bindCitizenReputationTools(');
  vm.runInNewContext(app.slice(start,app.indexOf('function isModeratorDevOverrideEnabled',start)),env);
  env.bindCitizenReputationTools(host,'selected-citizen');
  assert.equal(calls.length,0);
  rules.open = true;
  await rules.fire('toggle');
  assert.equal(save.disabled,false);
  rule.value = 'public_answer_approved';
  rule.fire('change');
  assert.equal(form.elements.points.value,1);
  form.elements.points.value = '';
  await form.fire('submit');
  assert.equal(calls[1][0],'owner_set_reputation_rule');
  assert.deepEqual({...calls[1][1]},{p_type:'public_answer_approved',p_points:null,p_reason:'owner proposal'});
  audit.fire('submit');
  assert.match(await done,/Neutral · 50\/100/);
  assert.deepEqual({...calls[2][1]},{p_citizen_id:'selected-citizen',p_reason:'investigate settlement',p_before:null});
});
