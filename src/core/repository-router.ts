import { discoverMcp, selectTool, readMcp, payloads, textParts, type RpcReader } from './mcp-capabilities';
import { type RepositoryState } from './repository-state';
import { object } from '../codex/rpc';
import { FailoverManager } from './failover-manager';

export interface RepositoryRoute {
  kind:'desktop'|'github'|'unverified';
  reason:string;
  githubDiscovered:boolean;
  desktopDiscovered:boolean;
  repository?:string;
  branch?:string;
  head?:string;
}
function exactRemoteFile(result:Record<string,unknown>,expected:string):string|undefined{
  // Remote Commander returns a bounded line read plus a device footer.
  const parts=textParts(result);
  const exact=parts.some(t=>/^\[Reading 1 lines from start \(total: 1 lines, 0 remaining\)\]\r?\n\r?\n/.test(t)&&t.replace(/^\[Reading[^\n]*\]\r?\n\r?\n/,'').trim()===expected);
  const devices=parts.map(t=>t.match(/^\s*\[executed on device:[^\n]+\(([0-9a-f-]{36})\)\]\s*$/i)?.[1]).filter(Boolean);
  return exact&&devices.length===1?devices[0]:undefined;
}
export async function routeRepository(rpc:RpcReader,threadId:string,repo:RepositoryState|undefined,signal:AbortSignal,guard:FailoverManager,deviceId?:string, probeDesktop=true):Promise<RepositoryRoute>{
  const base={githubDiscovered:false,desktopDiscovered:false,repository:repo?.github,branch:repo?.branch,head:repo?.head};
  const unknown=(reason:string):RepositoryRoute=>({...base,kind:'unverified',reason});
  if(!guard.canFailover)throw Error('Cannot probe fallback after task submission.');
  if(!repo)return unknown('No verified local Git repository identity.');
  let inventory;
  try{inventory=await discoverMcp(rpc,threadId,signal);}catch(error){if(signal.aborted)throw error;return unknown('MCP discovery unavailable.');}
  base.githubDiscovered=inventory.tools.some(t=>t.name==='github.get_repo'&&t.ready);
  base.desktopDiscovered=inventory.tools.some(t=>t.name==='remote_desktop_commander.read_file'&&t.ready);
  if(probeDesktop&&repo.headFile&&repo.refFile){
    const headArgs={path:repo.headFile,length:2,...(deviceId?{deviceId}:{})};
    const refArgs={path:repo.refFile,length:2,...(deviceId?{deviceId}:{})};
    const tool=selectTool(inventory,['remote_desktop_commander.read_file'],headArgs);
    if(tool){
      try{
        const h=await readMcp(rpc,threadId,tool,headArgs,signal);
        const firstDevice=exactRemoteFile(h,'ref: refs/heads/'+repo.branch);
        if(!firstDevice||deviceId&&firstDevice!==deviceId)throw Error('Remote workspace identity not verified.');
        const verifiedRefArgs={...refArgs,deviceId:firstDevice};
        const ref=await readMcp(rpc,threadId,tool,verifiedRefArgs,signal);
        if(exactRemoteFile(ref,repo.head)===firstDevice){
          guard.select('desktop');return {...base,kind:'desktop',reason:'Remote branch and HEAD verified.'};
        }
      }catch(error){if(signal.aborted)throw error;}
    }
  }
  if(repo.conflict)return unknown('Configured GitHub mapping conflicts with origin.');
  if(!repo.github)return unknown('No GitHub repository mapping or supported origin. Ask user to publish/connect the exact repository.');
  if(!repo.clean)return unknown('Local changes are uncommitted; GitHub cannot represent the current workspace.');
  const getArgs={repository_full_name:repo.github};
  const get=selectTool(inventory,['github.get_repo'],getArgs);
  const [owner,repo_name]=repo.github.split('/');
  const branchArgs={owner,repo_name,query:repo.branch,page_size:30};
  const branchTool=selectTool(inventory,['github.search_branches'],branchArgs);
  const commitArgs={repo_full_name:repo.github,commit_sha:repo.branch};
  const commitTool=selectTool(inventory,['github.fetch_commit'],commitArgs);
  if(!get||!branchTool||!commitTool)return unknown(inventory.complete?'GitHub read tools missing or unavailable.':'MCP inventory incomplete.');
  try{
    const meta=await readMcp(rpc,threadId,get,getArgs,signal);
    const identity=payloads(meta).some(p=>typeof (p.repository_full_name??p.full_name)==='string'&&String(p.repository_full_name??p.full_name).toLowerCase()===repo.github!.toLowerCase());
    if(!identity)return unknown('GitHub repository identity not verified.');
    const response=await readMcp(rpc,threadId,branchTool,branchArgs,signal);
    const branches=payloads(response).flatMap(p=>Array.isArray(p.branches)?p.branches:Array.isArray(p.data)?p.data:[]).map(object);
    const matches=branches.filter(b=>(b.branch??b.name)===repo.branch);
    if(matches.length!==1)return unknown('Exact GitHub branch not verified.');
    const commit=await readMcp(rpc,threadId,commitTool,commitArgs,signal);
    const shas=payloads(commit).filter(p=>typeof p.sha==='string'&&/^[0-9a-f]{40}$/.test(p.sha)).map(p=>p.sha);
    const sha=[...new Set(shas)].length===1?shas[0]:undefined;
    if(sha!==repo.head)return unknown('GitHub branch HEAD differs from local HEAD or could not be verified.');
    guard.select('github');
    return {...base,kind:'github',reason:'Exact repository and branch HEAD verified; write permission not established.'};
  }catch(error){if(signal.aborted)throw error;return unknown('GitHub repository or branch probe unavailable.');}
}
export function routeInstruction(route:RepositoryRoute):string{
  const status='Repository preflight: '+route.kind+'. '+route.reason;
  if(route.kind==='desktop')return status+' Prefer the verified Remote Desktop Commander route for repository operations.';
  if(route.kind==='github')return status+' For repository tasks, use the verified GitHub repository '+route.repository+' at branch '+route.branch+' and base commit '+route.head+'. Recheck HEAD before changes, verify write permission, work on a feature branch and use a PR. Never publish local unpushed data.';
  return status+' For repository operations do not assume remote access or switch tools after uncertain writes. If the required access is unavailable, ask the user to connect the integration or publish/synchronize the exact repository. Native Codex may use its authorized local workspace directly.';
}
