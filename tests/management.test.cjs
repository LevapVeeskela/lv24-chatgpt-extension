const test=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module'),original=Module._load;
const commands=new Map(),settings=new Map(),subscriptions=[];
let answer;
const disposable=()=>({dispose(){}});
class EventEmitter{event=()=>disposable();fire(){}dispose(){}}
const vscode={TreeItem:class{constructor(label,collapsibleState){this.label=label;this.collapsibleState=collapsibleState;}},
 TreeItemCollapsibleState:{Expanded:2,None:0},ThemeIcon:class{constructor(id){this.id=id;}},EventEmitter,
 ConfigurationTarget:{Global:1},
 workspace:{isTrusted:true,workspaceFolders:[],getConfiguration:()=>({get:(k,d)=>settings.get(k)??d,update:async(k,v,target)=>{assert.equal(target,1);settings.set(k,v);}}),
  onDidChangeConfiguration:disposable,onDidChangeWorkspaceFolders:disposable,onDidGrantWorkspaceTrust:disposable},
 window:{registerTreeDataProvider:(id,provider)=>{assert.equal(id,'lv24.management');return disposable();},showQuickPick:async()=>answer,showInputBox:async()=>answer},
 commands:{registerCommand:(id,fn)=>{commands.set(id,fn);return disposable();},executeCommand:async()=>{}}
};
Module._load=function(id,...args){if(id==='vscode')return vscode;return original.call(this,id,...args);};
const {ManagementView,registerManagement}=require('../out/core/management-view');
Module._load=original;
const {diagnostics}=require('../out/core/diagnostics-state');
const journal={records:()=>[],recoverable:()=>[]};
test('native management tree shows runs, dependencies, context and recovery',()=>{
 const view=new ManagementView(journal);
 try{
  const id=diagnostics.begin('orchestrator','virtual');
  diagnostics.graph(id,[{id:'first',role:'analysis',dependsOn:[]},{id:'review',role:'review',dependsOn:['first']}]);
  diagnostics.node(id,'first','completed');
  diagnostics.context(id,{mode:'chat',model:'virtual',used:1000,limit:4000,reserve:500,threshold:0.75,omitted:1,reuse:true,reason:'verified-prefix'});
  const tree=view.getChildren();
  assert.deepEqual(tree.map(r=>r.label),['Synchronize conversations','Connections','Settings','Requests','Recovery']);
  const run=tree[3].children[0];assert.equal(run.label,'virtual');assert.equal(run.children.find(r=>r.label==='review').children[0].description,'first');
  assert.equal(run.children.find(r=>r.label==='Estimated Desktop context').description,'1000 / 4000 est. tokens · chat');
  diagnostics.status(id,'completed');
 }finally{view.dispose();}
});
test('registered settings command only updates selected key and cancellation leaves it unchanged',async()=>{
 registerManagement({subscriptions},journal);
 try{
  answer='3';await commands.get('lv24.management.concurrency')();assert.equal(settings.get('orchestration.concurrency'),3);
  answer=undefined;await commands.get('lv24.management.concurrency')();assert.equal(settings.get('orchestration.concurrency'),3);
  answer='app-server';await commands.get('lv24.management.transport')();assert.equal(settings.get('codex.transport'),'app-server');
  assert.ok(commands.has('lv24.management.probe'));assert.ok(commands.has('lv24.management.settings'));
 }finally{subscriptions.forEach(x=>x.dispose());}
});
