const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const original = Module._load;
class TextPart { constructor(value) { this.value = value; } }
const vscode = {
  LanguageModelTextPart: TextPart,
  LanguageModelChatMessageRole: { User: 1, Assistant: 2 },
  workspace: { isTrusted: true },
  window: { createOutputChannel: () => ({ appendLine() {} }) }
};
Module._load = function(id, ...args) { return id === 'vscode' ? vscode : original.call(this,id,...args); };
const {AgentGateway} = require('../out/core/gateway');
const {desktopModels} = require('../out/core/models');
Module._load = original;
const messages = text => [{role:1,content:[new TextPart(text)]}];
const deferred = () => {let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function token() {
  const c = new AbortController();
  return {cancel:()=>c.abort(), get isCancellationRequested(){return c.signal.aborted;},
    onCancellationRequested(cb) { c.signal.addEventListener('abort',cb);return {dispose:()=>c.signal.removeEventListener('abort',cb)}; }};
}
const route = (run,resource='desktop')=>({workspace:'repo',transport:resource,model:'m',resource,run});
const progress = (out=[])=>({report:part=>out.push(part.value)});
test('gateway handles title without route invocation',async()=>{
  const g=new AgentGateway();const out=[];
  await g.respond(messages('Please write a brief title for the following request:\ninspect repo'),token(),progress(out),()=>{throw Error('unexpected route');});
  assert.deepEqual(out,['inspect repo']);g.dispose();
});
test('gateway preserves history and never guesses thread identity',async()=>{
  const g=new AgentGateway(); const out=[]; let seen;
  const history=[...messages('inspect'),{role:2,content:[new TextPart('found bug')]},...messages('fix')];
  await g.respond(history,token(),progress(out),()=>route(async req=>{seen=req;req.emit('ok');return 'thread';}));
  assert.match(seen.prompt,/found bug/);assert.equal(seen.previousThreadId,undefined);
  await g.respond(history,token(),progress(out),()=>route(async req=>{assert.equal(req.previousThreadId,undefined);}));
  assert.deepEqual(out,['ok']);g.dispose();
});
test('shared gateway serializes aliases and cancels queued requests',async()=>{
  const g=new AgentGateway();const gate=deferred();const events=[];const c=token();
  const a=g.respond(messages('a'),token(),progress(),()=>route(async()=>{events.push('a');await gate.promise;}));
  const b=g.respond(messages('b'),c,progress(),()=>route(async()=>{events.push('b');}));
  c.cancel();await b;assert.deepEqual(events,['a']);
  const d=g.respond(messages('d'),token(),progress(),()=>route(async()=>{events.push('d');}));
  gate.resolve();await Promise.all([a,d]);assert.deepEqual(events,['a','d']);g.dispose();
});
test('gateway blocks untrusted workspaces before routing',async()=>{
  const g=new AgentGateway();vscode.workspace.isTrusted=false;
  try { await assert.rejects(g.respond(messages('a'),token(),progress(),()=>{throw Error('unexpected route');}),/Trust the workspace/); }
  finally {vscode.workspace.isTrusted=true;g.dispose();}
});
test('gateway rejects unsupported data parts rather than silently dropping them',async()=>{
  const g=new AgentGateway();
  await assert.rejects(g.respond([{role:1,content:[new TextPart('a'),{mimeType:'image/png'}]}],token(),progress(),()=>route(async()=>{})),/supports text only/);
  g.dispose();
});
test('desktop aliases retain old IDs and share labels',()=>{
  const normal=desktopModels(), legacy=desktopModels(true);
  assert.deepEqual(normal.map(m=>m.label),legacy.map(m=>m.label));
  assert.equal(normal.length,10);
  for (const suffix of ['gpt-6.2','gpt-6','gpt-5.6-sol']) {
    assert.ok(normal.some(m=>m.id==='chatgpt-web-'+suffix));
    assert.ok(legacy.some(m=>m.id==='ui-'+suffix));
  }
  assert.equal(normal.find(m=>m.id==='chatgpt-web-gpt-6.2').label,'GPT-6.2 Sol');
  assert.equal(normal.find(m=>m.id==='chatgpt-web-gpt-6').label,'GPT-6 Sol');
});
test('gateway dispose aborts running work and suppresses late output',async()=>{
  const g=new AgentGateway();const gate=deferred();const out=[];let req;
  const a=g.respond(messages('a'),token(),progress(out),()=>route(async r=>{req=r;await gate.promise;r.emit('late');}));
  g.dispose();assert.equal(req.signal.aborted,true);gate.resolve();await a;assert.deepEqual(out,[]);
});


test('gateway journals before execution and marks uncertain failures without saving prompt',async()=>{
  const {TaskJournal}=require('../out/core/task-journal');
  const map=new Map();
  const store={keys:()=>[...map.keys()],get:k=>map.get(k),update:async(k,v)=>v===undefined?map.delete(k):map.set(k,v)};
  const journal=new TaskJournal(store);
  const old=vscode.workspace;
  vscode.workspace={isTrusted:true,workspaceFolders:[{uri:{scheme:'test',toString:()=> 'repo'}}],getConfiguration:()=>({get:(key,fallback)=>fallback})};
  const g=new AgentGateway(journal);
  try{
    await g.respond(messages('private prompt'),token(),progress(),()=>route(async req=>{
      assert.equal(journal.records('repo')[0].status,'running');
      assert.equal(req.memoryContext,'');
    }));
    await assert.rejects(g.respond(messages('private prompt'),token(),progress(),()=>route(async()=>{throw Error('failed');})),/failed/);
    assert.equal(journal.records('repo').filter(r=>r.status==='completed').length,1);
    assert.equal(journal.recoverable('repo').length,1);
    assert.ok(!JSON.stringify([...map]).includes('private prompt'));
  }finally{g.dispose();vscode.workspace=old;}
});


test('desktop busy, unavailable bridge and uncertain delivery return explicit notices instead of retriable model failures',async()=>{
 const {DesktopRequestStateError}=require('../out/ui/request-state');
 const {diagnostics}=require('../out/core/diagnostics-state');
 const g=new AgentGateway();
 try{
  for(const kind of ['busy','submission-uncertain','bridge-unavailable']){
   let calls=0,id;const out=[];
   await g.respond(messages('a'),token(),progress(out),()=>route(async req=>{
    calls++;id=req.diagnosticId;
    if(kind==='submission-uncertain')req.emit('Partial response');
    throw new DesktopRequestStateError(kind);
   }));
   assert.equal(calls,1);
   assert.match(out.at(-1),/request not completed/);
   assert.match(out.at(-1),kind==='busy'?/did not submit/:kind==='bridge-unavailable'?/127\.0\.0\.1:9222|Restart ChatGPT app with UI bridge/:/may still be running/);
   assert.equal(diagnostics.snapshot().runs.find(r=>r.id===id).status,'failed');
  }
  await assert.rejects(g.respond(messages('a'),token(),progress(),()=>route(async()=>{throw new DesktopRequestStateError('busy')},'codex')),/active response/);
 }finally{g.dispose();}
});
