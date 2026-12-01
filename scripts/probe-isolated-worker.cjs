const {StdioRpc}=require('../out/codex/rpc');
(async()=>{const rpc=new StdioRpc(process.argv[2],process.cwd());try{
await rpc.request('initialize',{clientInfo:{name:'lv24-worker-probe',version:'0.8.0'}});rpc.notify('initialized');
const s=await rpc.request('thread/start',{model:'gpt-6.2-sol',cwd:process.cwd(),ephemeral:true,sandbox:'read-only',approvalPolicy:'never',config:{'features.browser_use':false,'features.browser_use_external':false,'features.computer_use':false,'features.in_app_browser':false,'features.shell_tool':false,'features.unified_exec':false,'features.skill_mcp_dependency_install':false,'features.apps':false,'features.plugins':false,'features.hooks':false,'features.multi_agent':false,'features.memories':false,'features.goals':false,'web_search':'disabled','mcp_servers.desktop-commander.enabled':false,'mcp_servers.node_repl.enabled':false}});
const r=await rpc.request('mcpServerStatus/list',{threadId:s.thread.id,detail:'toolsAndAuthOnly',limit:100},15000);
console.log(JSON.stringify({sandbox:s.sandbox.type,approval:s.approvalPolicy,servers:r.data.map(x=>({name:x.name,tools:Object.keys(x.tools||{}).length,status:x.runtimeStatus,hasError:!!x.toolsError})),next:!!r.nextCursor}));
}finally{await rpc.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
