import { object, type RpcObject } from '../codex/rpc';
export interface RpcReader { request(method:string,params:RpcObject,timeoutMs?:number):Promise<unknown> }
export interface McpTool { server:string; name:string; environmentId?:string; ready:boolean; required:readonly string[]; properties:readonly string[] }
export interface Inventory { tools:readonly McpTool[]; complete:boolean }
const inactive=new Set(['disabled','failed','cancelled','authenticationRequired']);
export async function discoverMcp(rpc:RpcReader,threadId:string,signal:AbortSignal):Promise<Inventory>{
  const tools:McpTool[]=[]; const cursors=new Set<string>(); let cursor:string|undefined;
  for(let page=0;page<5;page++){
    signal.throwIfAborted();
    const result=object(await rpc.request('mcpServerStatus/list',{threadId,detail:'toolsAndAuthOnly',limit:100,...(cursor?{cursor}:{})},12_000));
    if(!Array.isArray(result.data))throw Error('Invalid MCP inventory.');
    for(const raw of result.data){
      const s=object(raw);
      if(typeof s.name!=='string'||!s.name)continue;
      const ready=s.authStatus!=='notLoggedIn'&&!inactive.has(String(s.runtimeStatus))&&!s.toolsError;
      for(const value of Object.values(object(s.tools))){
        const t=object(value), schema=object(t.inputSchema);
        if(typeof t.name!=='string')continue;
        tools.push({server:s.name,name:t.name,environmentId:typeof s.environmentId==='string'?s.environmentId:undefined,
          ready,required:Array.isArray(schema.required)?schema.required.filter((x):x is string=>typeof x==='string'):[],
          properties:Object.keys(object(schema.properties))});
      }
    }
    if(result.nextCursor==null)return {tools,complete:true};
    if(typeof result.nextCursor!=='string'||!result.nextCursor||cursors.has(result.nextCursor))break;
    cursor=result.nextCursor;cursors.add(cursor);
  }
  return {tools,complete:false};
}
export function selectTool(inventory:Inventory, names:readonly string[], args:RpcObject):McpTool|undefined{
  for(const name of names){
    const matches=inventory.tools.filter(t=>t.ready&&t.name===name&&t.required.every(k=>Object.hasOwn(args,k))&&Object.keys(args).every(k=>t.properties.includes(k)));
    if(matches.length===1)return matches[0];
    if(matches.length>1)return undefined; // ambiguous registration: never guess
  }
  return undefined;
}
/** Only allowlisted read operations are called by this client, not arbitrary tools. */
const readNames=new Set(['remote_desktop_commander.read_file','github.get_repo','github.search_branches','github.fetch_commit']);
export async function readMcp(rpc:RpcReader,threadId:string,tool:McpTool,args:RpcObject,signal:AbortSignal):Promise<RpcObject>{
  signal.throwIfAborted();
  if(!tool.ready||!readNames.has(tool.name)||!tool.required.every(k=>Object.hasOwn(args,k))||!Object.keys(args).every(k=>tool.properties.includes(k)))throw Error('Unsupported MCP read probe.');
  const result=object(await rpc.request('mcpServer/tool/call',{threadId,server:tool.server,tool:tool.name,arguments:args,...(tool.environmentId?{environmentId:tool.environmentId}:{})},10_000));
  signal.throwIfAborted();
  if(result.isError!==false||!Array.isArray(result.content))throw Error('MCP probe was not confirmed.');
  return result;
}
export function textParts(result:RpcObject):string[]{
  return Array.isArray(result.content)?result.content.map(object).filter(x=>x.type==='text'&&typeof x.text==='string').map(x=>x.text as string):[];
}
export function payloads(result:RpcObject):RpcObject[]{
  const values:RpcObject[]=[];
  function add(value:unknown,depth=0){
    if(depth>3)return;
    const item=object(value);if(!Object.keys(item).length)return;
    values.push(item);
    for(const key of ['result','data','repository','repo','commit'])if(item[key]&&!Array.isArray(item[key]))add(item[key],depth+1);
  }
  add(result.structuredContent);
  for(const text of textParts(result)){try{add(JSON.parse(text));}catch{/* human-readable output is not evidence */}}
  return values;
}
