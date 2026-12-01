import { object, type RpcObject } from '../codex/rpc';
import type { RpcReader } from './mcp-capabilities';
/** Known integrations are disabled per thread. Unknown enabled servers fail closed. */
export function workerConfig(allowShell=false):RpcObject{
  const names=['apps','plugins','hooks','multi_agent','multi_agent_v2','memories','goals',
    'browser_use','browser_use_external','computer_use','in_app_browser',
    ...(!allowShell?['shell_tool','unified_exec']:[]),'skill_mcp_dependency_install'];
  return {...Object.fromEntries(names.map(n=>['features.'+n,false])),
    web_search:'disabled','mcp_servers.desktop-commander.enabled':false,'mcp_servers.node_repl.enabled':false};
}
export async function verifyWorker(rpc:RpcReader,threadId:string,signal:AbortSignal):Promise<void>{
  signal.throwIfAborted();
  const result=object(await rpc.request('mcpServerStatus/list',{threadId,detail:'toolsAndAuthOnly',limit:100},15000));
  if(!Array.isArray(result.data)||result.nextCursor!=null)throw Error('Worker MCP inventory incomplete.');
  for(const entry of result.data){
    const s=object(entry);
    if(s.runtimeStatus!=='disabled'||s.toolsError||!s.tools||typeof s.tools!=='object'||Array.isArray(s.tools)||Object.keys(object(s.tools)).length!==0)throw Error('Worker isolation failed: an MCP server is not confirmed disabled.');
  }
  signal.throwIfAborted();
}
