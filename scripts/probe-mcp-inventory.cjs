// Read-only discovery and bounded repository access probe. Never prints tool results.
const {StdioRpc}=require('../out/codex/rpc');
const path=require('node:path');
(async()=>{
 const [binary,model='gpt-6.2-sol',repo]=process.argv.slice(2);
 if(!binary||!path.isAbsolute(binary))throw Error('Pass absolute Codex binary path.');
 const rpc=new StdioRpc(binary,process.cwd());
 try{
  await rpc.request('initialize',{clientInfo:{name:'lv24-inventory-probe',version:'0.6.0'}});
  rpc.notify('initialized');
  const start=await rpc.request('thread/start',{model,cwd:process.cwd(),ephemeral:true,sandbox:'read-only',approvalPolicy:'on-request'});
  const result=await rpc.request('mcpServerStatus/list',{threadId:start.thread.id,detail:'toolsAndAuthOnly',limit:100},45000);
  console.log(JSON.stringify({hasMore:!!result.nextCursor,servers:result.data.map(s=>({name:s.name,auth:s.authStatus,runtime:s.runtimeStatus,hasError:!!s.toolsError,toolCount:Object.keys(s.tools||{}).length,github:Object.values(s.tools||{}).some(t=>t.name==='github.get_repo'),remoteDesktop:Object.values(s.tools||{}).some(t=>t.name==='remote_desktop_commander.read_file')}))}));
  for(const s of result.data){
   const names=Object.values(s.tools||{}).map(t=>t.name);
   const tool=names.includes('remote_desktop_commander.read_file')?'remote_desktop_commander.read_file':s.name==='desktop-commander'&&names.includes('read_file')?'read_file':null;
   if(!tool)continue;
   try{
    const r=await rpc.request('mcpServer/tool/call',{threadId:start.thread.id,server:s.name,tool,arguments:{path:path.join(process.cwd(),'package.json'),length:5},...(s.environmentId?{environmentId:s.environmentId}:{})},15000);
    const content=r.content?.filter(x=>x.type==='text').map(x=>x.text).join('')||'';
    console.log(JSON.stringify({server:s.name,tool,isError:r.isError??null,structuredKeys:Object.keys(r.structuredContent||{}),contentCount:r.content?.length,hasExpectedName:content.includes('lv24-codex-chatgpt'),hasPendingMarker:/pending|still running|call_id/.test(content),contentLength:content.length}));
   }catch{console.log(JSON.stringify({server:s.name,tool,failed:true}));}
  }
  if(repo&&/^[\w.-]+\/[\w.-]+$/.test(repo)){
   const s=result.data.find(s=>Object.values(s.tools||{}).some(t=>t.name==='github.get_repo'));
   if(s){
    const r=await rpc.request('mcpServer/tool/call',{threadId:start.thread.id,server:s.name,tool:'github.get_repo',arguments:{repository_full_name:repo}},15000);
    console.log(JSON.stringify({githubProbe:true,isError:r.isError??null,structuredKeys:Object.keys(r.structuredContent||{}),contentCount:r.content?.length}));
   }
  }
 }finally{await rpc.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1});
