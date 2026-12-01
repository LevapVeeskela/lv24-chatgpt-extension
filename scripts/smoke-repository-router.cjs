// Explicit read-only probe in a real App Server thread. No repository writes or model turn.
const {StdioRpc}=require('../out/codex/rpc');
const {readRepository}=require('../out/core/repository-state');
const {routeRepository}=require('../out/core/repository-router');
const {FailoverManager}=require('../out/core/failover-manager');
const path=require('node:path');
(async()=>{
 const [binary,model='gpt-6.2-sol',repo='',mode='auto']=process.argv.slice(2);
 if(!binary||!path.isAbsolute(binary))throw Error('Pass absolute Codex executable path.');
 const signal=AbortSignal.timeout(60000);
 const local=await readRepository(process.cwd(),repo,signal);
 if(!local)throw Error('No verified local repository.');
 const rpc=new StdioRpc(binary,process.cwd());
 try{
  await rpc.request('initialize',{clientInfo:{name:'lv24-router-smoke',version:'0.6.0'}});
  rpc.notify('initialized');
  const start=await rpc.request('thread/start',{model,cwd:process.cwd(),ephemeral:true,sandbox:'read-only',approvalPolicy:'on-request'});
  const result=await routeRepository(rpc,start.thread.id,local,signal,new FailoverManager(),undefined,mode!=='github-only');
  console.log(JSON.stringify({kind:result.kind,reason:result.reason,githubDiscovered:result.githubDiscovered,desktopDiscovered:result.desktopDiscovered,hasMapping:!!result.repository}));
  if(result.kind==='unverified'||mode==='github-only'&&result.kind!=='github')process.exitCode=1;
 }finally{await rpc.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1});
