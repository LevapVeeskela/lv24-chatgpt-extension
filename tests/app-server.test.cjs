const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const Module = require('node:module');
const original = Module._load;
let peer, scenario;
function spawn() {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  const sent = [];
  let buffer = '', killed = false;
  const p = peer = {
    sent, child,
    send: value => child.stdout.write(JSON.stringify(value) + '\n'),
    reply: (request, result) => p.send({id:request.id,result}),
    notify: (method, params) => p.send({method,params}),
    scope: {threadId:'thread-1',turnId:'turn-1'},
  };
  child.kill = () => {
    if (!killed) { killed = true; setImmediate(() => child.emit('close', 0)); }
    return true;
  };
  child.stdin.setEncoding('utf8');
  child.stdin.on('data', chunk => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const request = JSON.parse(buffer.slice(0,i)); buffer = buffer.slice(i+1);
      sent.push(request);
      queueMicrotask(() => {
        if (killed) return;
        if (request.method === 'initialize') p.reply(request,{platformOs:'windows'});
        else if (request.method === 'thread/start') {
          const result={thread:{id:'thread-1'},model:request.params.model,cwd:request.params.cwd,
            sandbox:{type:request.params.sandbox==='read-only'?'readOnly':'workspaceWrite',networkAccess:false},approvalPolicy:request.params.approvalPolicy};
          scenario?.(p,request,result) !== true && p.reply(request,result);
        } else scenario?.(p,request);
      });
    }
  });
  return child;
}
Module._load = function(id,...args) {
  return id === 'node:child_process' ? {...original.call(this,id,...args),spawn} : original.call(this,id,...args);
};
const {runAppServer} = require('../out/codex/app-server');
const {StdioRpc} = require('../out/codex/rpc');
Module._load = original;
const tick = () => new Promise(resolve=>setImmediate(resolve));
const opts = (extra={})=>({binary:process.execPath,cwd:process.cwd(),model:'test-model',prompt:'hello',
  signal:new AbortController().signal,onText:()=>{},timeoutMs:2000,...extra});
const complete = (p,status='completed',items=[])=>p.notify('turn/completed',{threadId:'thread-1',turn:{id:'turn-1',status,items}});
const started = (p,r)=>{p.reply(r,{turn:{id:'turn-1',status:'inProgress'}});p.notify('turn/started',{threadId:'thread-1',turn:{id:'turn-1'}});};
test('streams deltas and missing suffix once, ignores unrelated thread, logs tool lifecycle',async()=>{
  const texts=[],events=[];
  scenario=(p,r)=>{
    if(r.method!=='turn/start')return;
    started(p,r);
    p.notify('item/agentMessage/delta',{...p.scope,threadId:'foreign',itemId:'i',delta:'WRONG'});
    p.notify('item/agentMessage/delta',{...p.scope,itemId:'i',delta:'hello'});
    const item={type:'agentMessage',id:'i',text:'hello world'};
    p.notify('item/completed',{...p.scope,item});
    p.notify('item/completed',{...p.scope,item:{type:'commandExecution',id:'tool'}});
    complete(p,'completed',[item]);
  };
  assert.deepEqual(await runAppServer(opts({onText:t=>texts.push(t),onEvent:e=>events.push(e)})),{threadId:'thread-1'});
  assert.equal(texts.join(''),'hello world');assert.deepEqual(events,['commandExecution:completed']);
  assert.equal(peer.sent.filter(r=>r.method==='turn/start').length,1);
});
test('completion before start response succeeds without duplicate output',async()=>{
  scenario=(p,r)=>{if(r.method==='turn/start'){complete(p,'completed',[{id:'i',type:'agentMessage',text:'ok'}]);p.reply(r,{turn:{id:'turn-1',status:'completed'}});}};
  const out=[];await runAppServer(opts({onText:x=>out.push(x)}));assert.deepEqual(out,['ok']);
});
test('fails closed on unsafe sandbox before turn submission',async()=>{
  scenario=(p,r,result)=>{if(r.method==='thread/start'){result.sandbox.type='dangerFullAccess';p.reply(r,result);return true;}};
  await assert.rejects(runAppServer(opts()),/sandbox/);
  assert.ok(!peer.sent.some(r=>r.method==='turn/start'));
});
test('fails closed on mismatched workspace and model',async()=>{
  for(const field of ['cwd','model']){
    scenario=(p,r,result)=>{if(r.method==='thread/start'){result[field]='mismatch';p.reply(r,result);return true;}};
    await assert.rejects(runAppServer(opts()),/did not confirm/);
    assert.ok(!peer.sent.some(r=>r.method==='turn/start'));
  }
});
test('failed turns are not retried',async()=>{
  scenario=(p,r)=>{if(r.method==='turn/start'){started(p,r);complete(p,'failed');}};
  await assert.rejects(runAppServer(opts()),/turn failed/);
  assert.equal(peer.sent.filter(r=>r.method==='turn/start').length,1);
});
test('cancellation interrupts matching turn and suppresses further text',async()=>{
  const c=new AbortController(),out=[],events=[];
  scenario=(p,r)=>{
    if(r.method==='turn/start'){started(p,r);p.notify('item/agentMessage/delta',{...p.scope,itemId:'i',delta:'first'});c.abort();}
    if(r.method==='turn/interrupt'){assert.deepEqual(r.params,p.scope);p.notify('item/agentMessage/delta',{...p.scope,itemId:'i',delta:'late'});p.reply(r,{});complete(p,'interrupted');}
  };
  await assert.rejects(runAppServer(opts({signal:c.signal,onText:x=>out.push(x),onEvent:x=>events.push(x)})),/Cancelled/);
  assert.deepEqual(out,['first']);assert.deepEqual(events,['interrupt-confirmed']);assert.equal(peer.sent.filter(r=>r.method==='turn/interrupt').length,1);
});
test('approval defaults to decline and never retries',async()=>{
  scenario=(p,r)=>{
    if(r.method==='turn/start'){started(p,r);p.send({id:'approval',method:'item/commandExecution/requestApproval',params:{...p.scope,command:'echo ok',cwd:process.cwd()}});}
    if(r.id==='approval'){assert.equal(r.result.decision,'decline');complete(p);}
  };
  await runAppServer(opts());
});
test('one-time command approval requires explicit callback; file grants declined',async()=>{
  let count=0;
  scenario=(p,r)=>{
    if(r.method==='turn/start'){started(p,r);p.send({id:'cmd',method:'item/commandExecution/requestApproval',params:{...p.scope,command:'echo ok',cwd:process.cwd()}});}
    if(r.id==='cmd'){assert.equal(r.result.decision,'accept');p.send({id:'file',method:'item/fileChange/requestApproval',params:p.scope});}
    if(r.id==='file'){assert.equal(r.result.decision,'decline');complete(p);}
  };
  await runAppServer(opts({approveCommand:async()=>{count++;return true;}}));assert.equal(count,1);
});
test('read-only refuses command approval even if callback exists',async()=>{
  scenario=(p,r)=>{
    if(r.method==='turn/start'){started(p,r);p.send({id:'cmd',method:'item/commandExecution/requestApproval',params:{...p.scope,command:'echo ok',cwd:process.cwd()}});}
    if(r.id==='cmd'){assert.equal(r.result.decision,'decline');complete(p);}
  };
  await runAppServer(opts({readOnly:true,approveCommand:async()=>{throw Error('must not ask');}}));
});
test('unsupported interactive request fails closed',async()=>{
  scenario=(p,r)=>{if(r.method==='turn/start'){started(p,r);p.send({id:'permission',method:'item/permissions/requestApproval',params:p.scope});}};
  await assert.rejects(runAppServer(opts()),/unsupported interactive/);
});
test('RPC timeout rejects and close cleans up child',async()=>{
  scenario=()=>{};
  const rpc=new StdioRpc(process.execPath,process.cwd());
  await assert.rejects(rpc.request('never',{},15),/timed out/);await rpc.close();
  await assert.rejects(rpc.request('never',{}),/closed/);
});
test('RPC rejects pending requests when process closes unexpectedly',async()=>{
  scenario=()=>{};
  const rpc=new StdioRpc(process.execPath,process.cwd());
  const pending=rpc.request('never',{});
  const observed=assert.rejects(pending,/exited/);peer.child.kill();await observed;await rpc.close();
});

test('turn errors expose only allowlisted codes and HTTP statuses',()=>{
  const {turnFailure}=require('../out/codex/app-server');
  assert.match(turnFailure({error:{message:'secret',codexErrorInfo:'usageLimitExceeded'}}).message,/usageLimitExceeded/);
  assert.match(turnFailure({error:{codexErrorInfo:{responseStreamConnectionFailed:{httpStatusCode:403}}}}).message,/HTTP 403/);
  assert.doesNotMatch(turnFailure({error:{message:'secret',codexErrorInfo:'secret'}}).message,/secret/);
});

test('local cancellation is not reported as confirmed when server completes normally',async()=>{
  const c=new AbortController(),events=[];
  scenario=(p,r)=>{
    if(r.method==='turn/start'){
      started(p,r);
      p.notify('item/agentMessage/delta',{...p.scope,itemId:'i',delta:'first'});
      c.abort();
      complete(p,'completed');
    }
  };
  await assert.rejects(runAppServer(opts({signal:c.signal,onEvent:x=>events.push(x)})),/Cancelled/);
  assert.deepEqual(events,['interrupt-unconfirmed']);
});


test('preflight runs in the actual thread before one task submission',async()=>{
 let guard;
 scenario=(p,r)=>{
   if(r.method==='mcpServerStatus/list'){assert.equal(r.params.threadId,'thread-1');p.reply(r,{data:[],nextCursor:null});}
   if(r.method==='turn/start'){assert.equal(r.params.input[0].text,'verified prompt');assert.equal(guard.canFailover,false);started(p,r);complete(p);}
 };
 await runAppServer(opts({preparePrompt:async(rpc,threadId,g)=>{guard=g;assert.equal(g.canFailover,true);
   await rpc.request('mcpServerStatus/list',{threadId});g.select('desktop');return 'verified prompt';}}));
 assert.deepEqual(peer.sent.filter(r=>r.method==='turn/start').length,1);
 assert.ok(peer.sent.findIndex(r=>r.method==='mcpServerStatus/list')<peer.sent.findIndex(r=>r.method==='turn/start'));
});
test('preflight failure or cancellation cannot submit a turn',async()=>{
 for(const cancel of [false,true]){
   const c=new AbortController();
   scenario=()=>{};
   await assert.rejects(runAppServer(opts({signal:c.signal,preparePrompt:async()=>{if(cancel)c.abort();throw Error('probe stopped');}})));
   assert.ok(!peer.sent.some(r=>r.method==='turn/start'));
 }
});

test('isolated worker confirms never policy and checks inventory before starting',async()=>{
 let verified=false;
 scenario=(p,r)=>{
   if(r.method==='thread/start'){assert.equal(r.params.approvalPolicy,'never');assert.equal(r.params.sandbox,'read-only');assert.equal(r.params.config['features.apps'],false);}
   if(r.method==='turn/start'){assert.equal(verified,true);started(p,r);complete(p);}
 };
 await runAppServer(opts({readOnly:true,isolatedWorker:{config:{'features.apps':false},verify:async(rpc,threadId)=>{assert.equal(threadId,'thread-1');verified=true;}}}));
 assert.equal(peer.sent.filter(r=>r.method==='turn/start').length,1);
});
test('failed worker isolation prevents submission',async()=>{
 scenario=()=>{};
 await assert.rejects(runAppServer(opts({readOnly:true,isolatedWorker:{config:{},verify:async()=>{throw Error('MCP active');}}})),/MCP active/);
 assert.ok(!peer.sent.some(r=>r.method==='turn/start'));
});
test('restricted writer uses workspace-write and never policy',async()=>{
 scenario=(p,r)=>{
   if(r.method==='thread/start'){assert.equal(r.params.sandbox,'workspace-write');assert.equal(r.params.approvalPolicy,'never');}
   if(r.method==='turn/start'){started(p,r);complete(p);}
 };
 await runAppServer(opts({readOnly:false,isolatedWorker:{mode:'writer',config:{},verify:async()=>{}}}));
});
test('worker refuses interactive requests regardless of provided approval callback',async()=>{
 scenario=(p,r)=>{if(r.method==='turn/start'){started(p,r);p.send({id:'ask',method:'item/commandExecution/requestApproval',params:p.scope});}};
 await assert.rejects(runAppServer(opts({readOnly:true,isolatedWorker:{config:{},verify:async()=>{}},approveCommand:async()=>{throw Error('must not be called');}})),/interactive access/);
});
