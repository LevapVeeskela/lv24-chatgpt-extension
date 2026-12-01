import { StdioRpc,object } from '../codex/rpc';
import { findCodexBinary } from '../codex/cli';
import { readRepository } from './repository-state';
import { routeRepository } from './repository-router';
import { FailoverManager } from './failover-manager';
import { isBridgeReady } from '../ui/app';
import type { ConnectionSnapshot } from './diagnostics-state';
/** Explicit diagnostic only: no turn/start, no write tools, no raw payloads. */
export async function probeConnections(cwd:string,model:string,mapping:string,device:string,signal:AbortSignal):Promise<ConnectionSnapshot>{
 const result:ConnectionSnapshot={checkedAt:Date.now(),desktop:'unknown',codex:'unknown',repository:'unknown',desktopMcp:false,githubMcp:false,detail:'Not checked'};
 try{result.desktop=await isBridgeReady()?'available':'unavailable';}catch{result.desktop='unavailable';}
 signal.throwIfAborted();
 let rpc:StdioRpc|undefined;
 const abort=()=>{void rpc?.close().catch(()=>{});};
 try{
  rpc=new StdioRpc(findCodexBinary(),cwd);
  signal.addEventListener('abort',abort,{once:true});signal.throwIfAborted();
  await rpc.request('initialize',{clientInfo:{name:'lv24-diagnostics',version:'0.9.0'}},10000);
  rpc.notify('initialized');result.codex='available';
  const start=object(await rpc.request('thread/start',{model,cwd,ephemeral:true,sandbox:'read-only',approvalPolicy:'never'},15000));
  const threadId=object(start.thread).id;
  if(typeof threadId!=='string'||object(start.sandbox).type!=='readOnly'||start.approvalPolicy!=='never')throw Error('Probe sandbox not confirmed.');
  const repo=await readRepository(cwd,mapping,signal);
  const route=await routeRepository(rpc,threadId,repo,signal,new FailoverManager(),device||undefined);
  result.repository=route.kind;result.desktopMcp=route.desktopDiscovered;result.githubMcp=route.githubDiscovered;result.detail=route.reason;
 }catch(error){if(signal.aborted)throw error;if(result.codex==='unknown')result.codex='unavailable';result.detail='App Server or repository preflight could not be verified.';}
 finally{signal.removeEventListener('abort',abort);await rpc?.close();}
 signal.throwIfAborted();result.checkedAt=Date.now();return result;
}
