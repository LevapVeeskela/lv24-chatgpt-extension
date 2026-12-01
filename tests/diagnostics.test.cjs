const test=require('node:test');
const assert=require('node:assert/strict');
const {DiagnosticsState}=require('../out/core/diagnostics-state');
test('concurrent requests retain distinct identity and terminal states',()=>{
 let t=0;const d=new DiagnosticsState(30,()=>++t);const a=d.begin('desktop','model'),b=d.begin('desktop','model');
 assert.notEqual(a,b);d.status(a,'running');d.status(b,'cancelled');d.status(a,'completed');d.status(b,'running');
 const s=d.snapshot().runs;assert.deepEqual(s.map(x=>x.status),['cancelled','completed']);assert.ok(s.every(x=>x.endedAt>=x.startedAt));
});
test('graph exposes dependencies, statuses, not task instructions',()=>{
 const d=new DiagnosticsState();const id=d.begin('orchestrator','virtual');
 d.graph(id,[{id:'a',role:'analysis',dependsOn:[],task:'private text'},{id:'b',role:'review',dependsOn:['a']}]);
 d.node(id,'a','started');d.node(id,'a','completed');d.node(id,'a','failed');d.node(id,'unknown','started');
 const s=d.snapshot();assert.equal(s.runs[0].nodes[0].state,'completed');assert.deepEqual(s.runs[0].nodes[1].dependsOn,['a']);
 assert.ok(!JSON.stringify(s).includes('private text'));d.status(id,'completed');d.stage(id,'late');assert.equal(d.snapshot().runs[0].stage,undefined);
});
test('retention never evicts active runs and snapshots are independent',()=>{
 const d=new DiagnosticsState(2);const active=d.begin('desktop','x');
 for(let i=0;i<4;i++){const id=d.begin('codex','x');d.status(id,'completed');}
 const s=d.snapshot();assert.equal(s.runs.length,3);assert.ok(s.runs.some(x=>x.id===active));
 s.runs[0].status='failed';assert.equal(d.snapshot().runs[0].status,'completed');
});
test('observer failures never break request lifecycle; unsubscribe works',()=>{
 const d=new DiagnosticsState();let n=0;d.subscribe(()=>{throw Error('observer');});const off=d.subscribe(()=>n++);
 const id=d.begin('desktop','x');off();d.status(id,'completed');assert.equal(n,1);
});
test('context and connection snapshots copy metadata',()=>{
 const d=new DiagnosticsState();const id=d.begin('desktop','x');
 const c={mode:'chat',model:'x',used:100,limit:200,threshold:0.75,reserve:20,omitted:0,reuse:false,reason:'new'};
 d.context(id,c);c.used=999;assert.equal(d.snapshot().runs[0].context.used,100);
 const r={checkedAt:1,desktop:'available',codex:'available',repository:'desktop',desktopMcp:true,githubMcp:true,detail:'verified'};
 d.connections(r);r.detail='changed';assert.equal(d.snapshot().connection.detail,'verified');
});
