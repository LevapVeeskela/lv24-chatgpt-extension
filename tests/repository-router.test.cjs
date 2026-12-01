const test=require('node:test');
const assert=require('node:assert/strict');
const {discoverMcp,selectTool,readMcp}=require('../out/core/mcp-capabilities');
const {parseGithubRemote,validRepo,validBranch}=require('../out/core/repository-state');
const {routeRepository,routeInstruction}=require('../out/core/repository-router');
const {FailoverManager}=require('../out/core/failover-manager');
const signal=()=>new AbortController().signal;
const sha='a'.repeat(40), device='0f9bbe2c-cd62-4e8e-848d-0c40272dbba0';
const repo={root:'C:\\repo',branch:'main',head:sha,clean:true,github:'owner/repo',conflict:false,headFile:'C:\\repo\\.git\\HEAD',refFile:'C:\\repo\\.git\\refs\\heads\\main'};
const spec=(name,required,optional=[])=>({name,inputSchema:{required,properties:Object.fromEntries([...required,...optional].map(k=>[k,{}]))}});
const remote=spec('remote_desktop_commander.read_file',['path'],['length','deviceId']);
const get=spec('github.get_repo',[],['repository_full_name']);
const branches=spec('github.search_branches',['owner','repo_name','query'],['page_size']);
const commit=spec('github.fetch_commit',['repo_full_name','commit_sha']);
const server=(tools,extra={})=>({name:'codex_apps',authStatus:'bearerToken',runtimeStatus:'connected',tools:Object.fromEntries(tools.map(t=>[t.name,t])),...extra});
const ok=value=>({isError:false,content:[{type:'text',text:JSON.stringify(value)}]});
const file=(value,id=device)=>({isError:false,content:[{type:'text',text:'[Reading 1 lines from start (total: 1 lines, 0 remaining)]\n\n'+value},{type:'text',text:'\n[executed on device: PC ('+id+')]'}]});
function fixture({tools=[remote,get,branches,commit],read,git=ok({result:{repository_full_name:'owner/repo'}}),branch=ok({result:{branches:[{branch:'main'}]}}),commitResult=ok({result:{commit:{sha}}}),extra={}}={}){
 const calls=[];
 const rpc={async request(method,params){
  calls.push({method,params});
  if(method==='mcpServerStatus/list')return {data:[server(tools,extra)],nextCursor:null};
  if(method!=='mcpServer/tool/call')throw Error('unexpected method');
  if(params.tool===remote.name)return read?read(params.arguments):file(params.arguments.path.endsWith('HEAD')?'ref: refs/heads/main':sha);
  if(params.tool===get.name)return git;
  if(params.tool===branches.name)return branch;
  if(params.tool===commit.name)return commitResult;
  throw Error('unexpected tool');
 }};
 return {rpc,calls};
}
const route=(f,state=repo,guard=new FailoverManager(),id)=>routeRepository(f.rpc,'thread',state,signal(),guard,id);
test('remote branch and commit verified on the same device, GitHub not called',async()=>{
 const f=fixture(),guard=new FailoverManager();
 const result=await route(f,repo,guard);
 assert.equal(result.kind,'desktop');assert.equal(guard.route,'desktop');
 assert.equal(f.calls.length,3);
 assert.equal(f.calls[2].params.arguments.deviceId,device);
 assert.ok(!f.calls.some(c=>c.params.tool===get.name));
});
test('remote read failure switches to exact GitHub repo and branch',async()=>{
 const f=fixture({read:()=>{throw Error('offline')}});
 const result=await route(f);
 assert.equal(result.kind,'github');assert.match(routeInstruction(result),/base commit/);
 assert.deepEqual(f.calls.slice(-3).map(c=>c.params.tool),[get.name,branches.name,commit.name]);
});
test('remote pending is not success and different device is rejected',async()=>{
 for(const read of [()=>ok({status:'pending'}),args=>args.path.endsWith('HEAD')?file('ref: refs/heads/main'):file(sha,'1f9bbe2c-cd62-4e8e-848d-0c40272dbba0')]){
  const f=fixture({read});assert.equal((await route(f)).kind,'github');
 }
});
test('GitHub fallback refuses dirty, unmapped or conflicting workspace',async()=>{
 for(const state of [{...repo,clean:false},{...repo,github:undefined},{...repo,conflict:true}]){
  const f=fixture({tools:[get,branches,commit]});
  assert.equal((await route(f,state)).kind,'unverified');
  assert.equal(f.calls.length,1);
 }
});
test('wrong repo, wrong branch, stale commit, missing evidence all fail closed',async()=>{
 for(const f of [fixture({tools:[get,branches,commit],git:ok({full_name:'owner/other'})}),fixture({tools:[get,branches,commit],branch:ok({branches:[{name:'main-old',sha}]})}),fixture({tools:[get,branches,commit],commitResult:ok({result:{commit:{sha:'b'.repeat(40)}}})}),fixture({tools:[get,branches,commit],git:{isError:false,content:[{type:'text',text:'owner/repo'}]}})]){
  assert.equal((await route(f)).kind,'unverified');
 }
});
test('missing or unauthenticated tools are not treated as connected',async()=>{
 for(const f of [fixture({tools:[]}),fixture({extra:{authStatus:'notLoggedIn'}}),fixture({extra:{runtimeStatus:'disabled'}})]){
  assert.equal((await route(f)).kind,'unverified');assert.equal(f.calls.length,1);
 }
});
test('MCP paginates, honors schema, refuses ambiguous servers and disallowed tools',async()=>{
 const pages=[];
 const rpc={async request(method,params){pages.push(params);return pages.length===1?{data:[server([remote])],nextCursor:'p2'}:{data:[server([get,branches])],nextCursor:null};}};
 const inv=await discoverMcp(rpc,'t',signal());
 assert.equal(inv.complete,true);assert.equal(pages[1].cursor,'p2');
 assert.equal(selectTool(inv,[remote.name],{path:'x'}).name,remote.name);
 assert.equal(selectTool(inv,[remote.name],{path:'x',unknown:1}),undefined);
 assert.equal(selectTool({tools:[...inv.tools,...inv.tools],complete:true},[remote.name],{path:'x'}),undefined);
 await assert.rejects(readMcp(rpc,'t',{server:'codex_apps',name:'github.update_file',ready:true,required:[],properties:[]},{},signal()),/Unsupported/);
});
test('discovery stops repeated cursors and records incomplete inventory',async()=>{
 const rpc={async request(){return {data:[],nextCursor:'same'};}};
 assert.equal((await discoverMcp(rpc,'t',signal())).complete,false);
});
test('no fallback after submission or uncertain completion',async()=>{
 const guard=new FailoverManager();guard.select('desktop');guard.submit();guard.uncertain();
 assert.equal(guard.canFailover,false);
 assert.throws(()=>guard.select('github'),/Reconcile/);
 await assert.rejects(route(fixture(),repo,guard),/after task submission/);
});
test('repository mapping accepts GitHub origin only and validates branch syntax',()=>{
 for(const value of ['https://github.com/owner/repo.git','git@github.com:owner/repo.git','ssh://git@github.com/owner/repo'])assert.equal(parseGithubRemote(value),'owner/repo');
 for(const value of ['https://user:token@github.com/owner/repo','https://other.example/owner/repo','https://github.com/owner/repo?x=1'])assert.equal(parseGithubRemote(value),undefined);
 assert.equal(validRepo('owner/..'),undefined);assert.equal(validBranch('refs/heads/feature/foo'),true);
 assert.equal(validBranch('main\nbad'),false);
});
test('cancelled preflight propagates cancellation',async()=>{
 const c=new AbortController();c.abort();
 await assert.rejects(routeRepository(fixture().rpc,'t',repo,c.signal,new FailoverManager()));
});
