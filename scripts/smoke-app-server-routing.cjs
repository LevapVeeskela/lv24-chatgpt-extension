// Opt-in generation smoke. Only read-only repository preflight, no requested agent tools.
const {runAppServer}=require('../out/codex/app-server');
const {readRepository}=require('../out/core/repository-state');
const {routeRepository,routeInstruction}=require('../out/core/repository-router');
const path=require('node:path');
(async()=>{
 const [binary,model='gpt-6.2-sol']=process.argv.slice(2);
 if(!binary||!path.isAbsolute(binary))throw Error('Pass absolute executable path.');
 const signal=AbortSignal.timeout(90000);
 let out='',route;
 const repo=await readRepository(process.cwd(),'',signal);
 await runAppServer({binary,cwd:process.cwd(),model,readOnly:true,signal,timeoutMs:85000,
  prompt:'Reply exactly LV24_ROUTE_OK. Do not use tools.',
  onText:t=>out+=t,
  preparePrompt:async(rpc,threadId,guard,signal)=>{
   route=await routeRepository(rpc,threadId,repo,signal,guard);
   if(route.kind!=='desktop')throw Error('Desktop repository could not be verified.');
   return routeInstruction(route)+'\n\nReply exactly LV24_ROUTE_OK. Do not use tools.';
  }
 });
 if(out.trim()!=='LV24_ROUTE_OK')throw Error('Unexpected response.');
 console.log(JSON.stringify({ok:true,route:route.kind,model}));
})().catch(e=>{console.error(e.message);process.exitCode=1});
