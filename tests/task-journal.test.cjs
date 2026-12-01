const test=require('node:test');
const assert=require('node:assert/strict');
const {TaskJournal,memoryContext}=require('../out/core/task-journal');
const makeStore=()=>{const map=new Map();return {map,keys:()=>[...map.keys()],get:k=>map.get(k),update:async(k,v)=>v===undefined?map.delete(k):map.set(k,structuredClone(v))};};
const route={workspace:'repo-a',transport:'desktop',model:'test'};
const git={branch:'main',head:'a'.repeat(40),clean:true};
test('persists before submission and keeps an interrupted task recoverable after reload',async()=>{
 const store=makeStore();const first=new TaskJournal(store);
 const lease=await first.begin(route,git);
 assert.equal(first.recoverable(route.workspace).length,0);
 const second=new TaskJournal(store);
 const recovered=second.recoverable(route.workspace);
 assert.equal(recovered.length,1);assert.equal(recovered[0].id,lease.id);assert.deepEqual(recovered[0].before,git);
 assert.equal(recovered[0].status,'running');
});
test('completion records actual metadata without prompt or response',async()=>{
 const store=makeStore();const journal=new TaskJournal(store);
 const lease=await journal.begin({...route,prompt:'secret prompt'},git);
 await lease.finish('completed',{...git,clean:false});
 await lease.finish('uncertain');
 const r=journal.records(route.workspace)[0];
 assert.equal(r.status,'completed');assert.equal(r.after.clean,false);
 assert.ok(!JSON.stringify([...store.map]).includes('secret prompt'));
 assert.equal(journal.recoverable(route.workspace).length,0);
});
test('uncertain task remains unresolved until explicit acknowledgement',async()=>{
 const store=makeStore();const j=new TaskJournal(store);
 const lease=await j.begin(route);await lease.finish('uncertain');
 const restored=new TaskJournal(store);assert.equal(restored.recoverable('repo-a')[0].id,lease.id);
 await assert.rejects(restored.acknowledge('repo-b',lease.id));
 await restored.acknowledge('repo-a',lease.id);
 assert.equal(restored.records('repo-a').length,0);
});
test('retention prunes completed entries only',async()=>{
 const store=makeStore();let now=1;const j=new TaskJournal(store,2,()=>now++);
 const failed=await j.begin(route);await failed.finish('uncertain');
 for(let i=0;i<4;i++){const lease=await j.begin(route);await lease.finish('completed');}
 assert.equal(j.records('repo-a').length,3);assert.equal(j.recoverable('repo-a')[0].id,failed.id);
});
test('checkpoint survives restart and is scoped, bounded and removable',async()=>{
 const store=makeStore();const j=new TaskJournal(store);
 await j.setNote('repo-a','verified decision');
 const restored=new TaskJournal(store);
 assert.equal(restored.note('repo-a'),'verified decision');assert.equal(restored.note('repo-b'),'');
 assert.match(memoryContext(restored.note('repo-a')),/verify current repository state/);
 await assert.rejects(restored.setNote('repo-a','x'.repeat(4001)));
 await restored.clear('repo-b');assert.equal(restored.note('repo-a'),'verified decision');
 await restored.clear('repo-a');assert.equal(restored.note('repo-a'),'');
});
test('active tasks cannot be acknowledged or cleared by same instance',async()=>{
 const j=new TaskJournal(makeStore());const lease=await j.begin(route);
 await assert.rejects(j.clear('repo-a'),/active/);
 await assert.rejects(j.acknowledge('repo-a',lease.id));
 await lease.finish('completed');await j.clear('repo-a');
 assert.equal(j.records('repo-a').length,0);
});
test('storage failure prevents task from being considered started',async()=>{
 const j=new TaskJournal({keys:()=>[],get:()=>undefined,update:async()=>{throw Error('disk failure');}});
 await assert.rejects(j.begin(route),/disk failure/);
});
test('corrupt storage entries ignored',()=>{
 const store=makeStore();store.map.set('lv24.tasks.v1.fake',{version:1,status:'running',workspace:'repo-a'});
 assert.deepEqual(new TaskJournal(store).records('repo-a'),[]);
});
