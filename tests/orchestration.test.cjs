const test=require('node:test');
const assert=require('node:assert/strict');
const {parsePlan,executePlan}=require('../out/core/orchestration');
const {workerConfig,verifyWorker}=require('../out/core/worker-isolation');
const signal=()=>new AbortController().signal;
const step=(id,dependsOn=[],role='analysis')=>({id,task:'Task '+id,dependsOn,role});
const plan=[step('a'),step('b'),step('c',['a','b'],'review')];
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const tick=()=>new Promise(r=>setImmediate(r));
test('validates graph and rejects cycles, unknown deps, duplicates, writes and malformed plans',()=>{
 assert.deepEqual(parsePlan(JSON.stringify({tasks:plan})),plan);
 for(const tasks of [[step('a',['b']),step('b',['a'])],[step('a',['missing'])],[step('a'),step('a')],[step('a',[],'writer')],[step('a',['a'])],[],Array.from({length:5},(_,i)=>step('a'+i))]){
  assert.throws(()=>parsePlan(JSON.stringify({tasks})));
 }
 assert.throws(()=>parsePlan('not JSON'),/invalid JSON/);
});
test('independent tasks execute concurrently; dependent review waits for both',async()=>{
 const a=deferred(),b=deferred(),events=[];
 const promise=executePlan(plan,2,signal(),async(t,deps)=>{
  events.push(t.id);if(t.id==='a')await a.promise;if(t.id==='b')await b.promise;
  if(t.id==='c')assert.deepEqual(deps,[{id:'a',text:'a result'},{id:'b',text:'b result'}]);
  return t.id+' result';
 });
 await tick();assert.deepEqual(events,['a','b']);b.resolve();await tick();assert.deepEqual(events,['a','b']);
 a.resolve();assert.deepEqual((await promise).map(x=>x.id),['a','b','c']);
});
test('concurrency one serializes workers and results are returned in plan order',async()=>{
 const events=[];await executePlan(plan,1,signal(),async t=>{events.push(t.id);return 'ok';});
 assert.deepEqual(events,['a','b','c']);
});
test('failure cancels siblings and waits for cleanup; dependent never runs',async()=>{
 const gate=deferred();let siblingSignal,seen=[];
 const promise=executePlan(plan,2,signal(),async(t,deps,s)=>{
  seen.push(t.id);if(t.id==='a'){await tick();throw Error('worker failed');}
  siblingSignal=s;await gate.promise;return 'late';
 });
 let settled=false;const rejected=assert.rejects(promise,/worker failed/).then(()=>settled=true);
 await tick();await tick();assert.equal(siblingSignal.aborted,true);assert.equal(settled,false);
 gate.resolve();await rejected;assert.deepEqual(seen,['a','b']);
});
test('external cancellation stops scheduling and waits for active cleanup',async()=>{
 const c=new AbortController(),gate=deferred();let ran=[];
 const promise=executePlan(plan,1,c.signal,async(t)=>{ran.push(t.id);await gate.promise;return 'ok';});
 const rejected=assert.rejects(promise);await tick();c.abort();gate.resolve();await rejected;assert.deepEqual(ran,['a']);
});
test('invalid graph never dispatches work',async()=>{
 let called=false;
 await assert.rejects(executePlan([step('a',['x'])],2,signal(),async()=>{called=true;return 'ok';}));
 assert.equal(called,false);
});
test('invalid concurrency and empty/oversized output are rejected',async()=>{
 await assert.rejects(executePlan(plan,0,signal(),async()=> 'ok'),/concurrency/);
 for(const output of ['', 'x'.repeat(24001)])await assert.rejects(executePlan([step('a')],1,signal(),async()=>output),/output/);
});
test('worker isolation requires a complete disabled inventory',async()=>{
 const rpc=data=>({request:async(method,params)=>{assert.equal(method,'mcpServerStatus/list');assert.equal(params.threadId,'t');return data;}});
 await verifyWorker(rpc({data:[{runtimeStatus:'disabled',tools:{}}],nextCursor:null}),'t',signal());
 for(const bad of [{data:[],nextCursor:'more'},{data:[{runtimeStatus:'connected',tools:{}}]},{data:[{runtimeStatus:'disabled',tools:{write:{}}}]},{data:[{runtimeStatus:'disabled',toolsError:'error',tools:{}}]},{data:[{runtimeStatus:'disabled'}]}])await assert.rejects(verifyWorker(rpc(bad),'t',signal()),/isolation|incomplete/);
});
test('worker configuration disables connectors, repl, hooks, external actions and shell by default',()=>{
 const cfg=workerConfig();
 for(const key of ['features.apps','features.plugins','features.hooks','features.computer_use','features.multi_agent','mcp_servers.node_repl.enabled','features.shell_tool','features.unified_exec'])assert.equal(cfg[key],false);
 assert.equal(cfg.web_search,'disabled');
 assert.equal(workerConfig(true)['features.shell_tool'],undefined);
 assert.equal(workerConfig(true)['features.apps'],false);
});
