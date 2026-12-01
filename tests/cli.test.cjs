const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {PassThrough} = require('node:stream');
const Module = require('node:module');
const original = Module._load;
let child;
function fakeSpawn() {
  child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdin.resume();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => { child.killed = true; return true; };
  return child;
}
Module._load = function(id, ...args) {
  if (id === 'node:child_process') return {...original.call(this,id,...args),spawn:fakeSpawn};
  if (id === 'vscode') return {window:{createOutputChannel:()=>({appendLine(){}})}};
  return original.call(this,id,...args);
};
const {runCodex} = require('../out/codex/cli');
Module._load = original;
const options = (signal,onText=()=>{})=>({binary:process.execPath,model:'test-model',prompt:'test',cwd:process.cwd(),signal,onText});
test('CLI requires completed turn and preserves final JSONL frame without newline',async()=>{
  const out=[];const promise=runCodex(options(new AbortController().signal,t=>out.push(t)));
  child.stdout.write(JSON.stringify({type:'thread.started',thread_id:'abc'})+'\n');
  child.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'hello'}})+'\n');
  child.stdout.write(JSON.stringify({type:'turn.completed'}));
  await new Promise(r=>setImmediate(r));
  child.emit('close',0);
  assert.deepEqual(await promise,{threadId:'abc'});assert.deepEqual(out,['hello']);
});
test('CLI cancellation waits for child close',async()=>{
  const controller=new AbortController();let settled=false;
  const promise=runCodex(options(controller.signal));
  const observed=assert.rejects(promise,/Cancelled/).then(()=>settled=true);
  controller.abort();await Promise.resolve();
  assert.equal(child.killed,true);assert.equal(settled,false);
  child.emit('close',1);await observed;assert.equal(settled,true);
});
test('CLI rejects successful exit without turn completion',async()=>{
  const promise=runCodex(options(new AbortController().signal));
  const observed=assert.rejects(promise,/without a completed turn/);
  child.emit('close',0);await observed;
});
test('CLI failure stops child and waits for cleanup',async()=>{
  const promise=runCodex(options(new AbortController().signal));
  let settled=false;const observed=assert.rejects(promise,/bad turn/).then(()=>settled=true);
  child.stdout.write(JSON.stringify({type:'turn.failed',message:'bad turn'})+'\n');
  await new Promise(r=>setImmediate(r));assert.equal(child.killed,true);assert.equal(settled,false);
  child.emit('close',1);await observed;
});
test('CLI rejects invalid model before spawn',async()=>{
  await assert.rejects(runCodex({...options(new AbortController().signal),model:'--bad'}),/Invalid Codex model/);
});
