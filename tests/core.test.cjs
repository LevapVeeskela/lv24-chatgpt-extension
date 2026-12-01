const test = require('node:test');
const assert = require('node:assert/strict');
const { RequestCoordinator } = require('../out/core/request-coordinator');
const { SessionManager } = require('../out/core/session-manager');
const signal = () => new AbortController().signal;
const deferred = () => { let resolve; const promise = new Promise(r => resolve = r); return {promise,resolve}; };
const scope = {workspace:'repo-a',transport:'codex',model:'m',conversationId:'id-a'};
test('FIFO per resource; independent resources can run concurrently', async () => {
  const q = new RequestCoordinator(); const gate=deferred(); const events=[];
  const a=q.run('ui',signal(),async()=>{events.push('a'); await gate.promise;});
  const b=q.run('ui',signal(),async()=>{events.push('b');});
  await q.run('codex',signal(),async()=>{events.push('c');});
  assert.deepEqual(events,['a','c']); gate.resolve(); await Promise.all([a,b]);
  assert.deepEqual(events,['a','c','b']);
});
test('cancel queued operation without executing it', async()=>{
  const q=new RequestCoordinator();const gate=deferred();const c=new AbortController();
  const a=q.run('ui',signal(),()=>gate.promise); let ran=false;
  const b=q.run('ui',c.signal,async()=>{ran=true;});const rejection=assert.rejects(b);
  c.abort();await rejection;gate.resolve();await a;assert.equal(ran,false);
});
test('running cancellation retains lease until work settles',async()=>{
  const q=new RequestCoordinator();const gate=deferred();const c=new AbortController();let ran=false;
  const a=q.run('ui',c.signal,()=>gate.promise);const rejection=assert.rejects(a);
  const b=q.run('ui',signal(),async()=>{ran=true;});c.abort();await Promise.resolve();assert.equal(ran,false);
  gate.resolve();await rejection;await b;assert.equal(ran,true);
});
test('queue limits and disposal',async()=>{
  const q=new RequestCoordinator(1);const gate=deferred();const a=q.run('ui',signal(),()=>gate.promise);
  const b=q.run('ui',signal(),async()=>{});const rejection=assert.rejects(b,/disposed/);
  await assert.rejects(q.run('ui',signal(),async()=>{}),/full/);q.dispose();await rejection;
  await assert.rejects(q.run('new',signal(),async()=>{}),/disposed/);gate.resolve();await a;
});
test('failure does not poison queue',async()=>{
  const q=new RequestCoordinator();await assert.rejects(q.run('ui',signal(),async()=>{throw Error('fail');}));
  assert.equal(await q.run('ui',signal(),async()=>42),42);
});
test('no stable host identity means no reuse',()=>{
  const s=new SessionManager();const anonymous={...scope,conversationId:undefined};s.begin(anonymous).commit('t');
  assert.equal(s.begin(anonymous).previousThreadId,undefined);
});
test('successful session reused only for exact scope',()=>{
  const s=new SessionManager();s.begin(scope).commit('t');
  for(const altered of [{workspace:'repo-b'},{model:'n'},{transport:'ui'},{conversationId:'id-b'}]){
    assert.equal(s.begin({...scope,...altered}).previousThreadId,undefined);
  }
  assert.equal(s.begin(scope).previousThreadId,'t');
});
test('failed or unfinished turn invalidates reuse',()=>{
  const s=new SessionManager();s.begin(scope).commit('t');const lease=s.begin(scope);
  assert.equal(lease.previousThreadId,'t');lease.invalidate();assert.equal(s.begin(scope).previousThreadId,undefined);
});
test('late completion cannot overwrite newer session',()=>{
  const s=new SessionManager();const old=s.begin(scope);s.begin(scope).commit('new');old.commit('old');
  assert.equal(s.begin(scope).previousThreadId,'new');
});
test('capacity, expiry and clear',()=>{
  let now=0;const s=new SessionManager(1,10,()=>now);s.begin(scope).commit('t');
  s.begin({...scope,conversationId:'other'}).commit('other');assert.equal(s.begin(scope).previousThreadId,undefined);
  s.begin(scope).commit('x');now=10;assert.equal(s.begin(scope).previousThreadId,undefined);
  s.begin(scope).commit('x');s.clear();assert.equal(s.begin(scope).previousThreadId,undefined);
});
