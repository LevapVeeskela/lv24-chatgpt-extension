import * as vscode from 'vscode';
import { diagnostics, type RunSnapshot } from './diagnostics-state';
import { probeConnections } from './connection-probe';
import { workspaceIdentity } from './workspace-memory';
import type { DesktopCatalogStore } from './desktop-catalog';
import { baselineModels,modelSuffix } from '../ui/catalog';
import { budgetFor } from './desktop-context';
import { contextChoices,labelTokens,validContext } from './context-window-registry';
import type { TaskJournal } from './task-journal';
import type { ConversationSyncService } from './conversation-sync';

class Row extends vscode.TreeItem {
 constructor(label:string, readonly children:Row[]=[], description?:string, icon?:string, command?:string){
  super(label,children.length?vscode.TreeItemCollapsibleState.Expanded:vscode.TreeItemCollapsibleState.None);
  this.description=description;
  if(icon)this.iconPath=new vscode.ThemeIcon(icon);
  if(command)this.command={command,title:label};
 }
}
const statusIcon=(s:string)=>s==='completed'||s==='available'?'check':s==='failed'||s==='unavailable'?'error':s==='cancelled'?'circle-slash':s==='running'||s==='started'?'sync~spin':'circle-outline';
const cfg=()=>vscode.workspace.getConfiguration('lv24');
function runRow(r:RunSnapshot):Row{
 const children:Row[]=[];
 if(r.stage)children.push(new Row('Stage',[],r.stage,'debug-step-over'));
 for(const n of r.nodes)children.push(new Row(n.id,[
   new Row('Dependencies',[],n.dependsOn.join(', ')||'None')
 ],n.role+' · '+n.state,statusIcon(n.state)));
 if(r.context){
  const c=r.context;
  const ceiling=c.inputCeiling??Math.floor(c.limit*c.threshold)-c.reserve;
  children.push(new Row('Estimated Desktop context',[
   new Row('Budget',[],String(c.limit)),new Row('Input rotation ceiling',[],String(ceiling)),
   new Row('Response reserve',[],String(c.reserve)),new Row('Reasoning',[],c.reasoning??'Current'),new Row('History entries omitted/excerpted',[],String(c.omitted)),
   new Row('Decision',[],c.reason)
  ],c.used+' / '+c.limit+' est. tokens · '+c.mode,'dashboard'));
 }
 const elapsed=Math.max(0,Math.floor(((r.endedAt??Date.now())-r.startedAt)/1000));
 return new Row(r.model,children,r.transport+' · '+r.status+' · '+elapsed+'s',statusIcon(r.status));
}
export class ManagementView implements vscode.TreeDataProvider<Row>,vscode.Disposable {
 private readonly emitter=new vscode.EventEmitter<Row|undefined|void>();
 readonly onDidChangeTreeData=this.emitter.event;
 private readonly unsubscribe:()=>void;
 private readonly unsubscribeSync?:vscode.Disposable;
 private readonly timer:ReturnType<typeof setInterval>;
 private readonly listeners:vscode.Disposable[];
 private probe?:AbortController;
 private disposed=false;
 constructor(private readonly journal:TaskJournal,private readonly sync?:ConversationSyncService){
  this.unsubscribe=diagnostics.subscribe(()=>this.refresh());
  this.unsubscribeSync=sync?.onDidChange(()=>this.refresh());
  this.listeners=[vscode.workspace.onDidChangeConfiguration(e=>{if(e.affectsConfiguration('lv24'))this.refresh();}),
   vscode.workspace.onDidChangeWorkspaceFolders(()=>this.refresh()),
   vscode.workspace.onDidGrantWorkspaceTrust(()=>this.refresh())];
  this.timer=setInterval(()=>{if(diagnostics.snapshot().runs.some(r=>r.status==='running'||r.status==='queued'))this.refresh();},2000);
 }
 refresh(){if(!this.disposed)this.emitter.fire();}
 getTreeItem(row:Row){return row;}
 getChildren(row?:Row):Row[]{
  if(row)return row.children;
  const {runs,connection:c}=diagnostics.snapshot(),config=cfg();
  const trusted=vscode.workspace.isTrusted;
  const records=trusted?this.journal.records(workspaceIdentity()):[];
  const unresolved=trusted?this.journal.recoverable(workspaceIdentity()):[];
  const codexSync=this.sync?.sourceStatus('codex');
  const desktopSync=this.sync?.sourceStatus('desktop');
  const webSync=this.sync?.sourceStatus('web');
  const syncRows=[
   ...(codexSync?.identity
    ?[new Row('Codex session',[],codexSync.identity.replace(/^codex:/,'')+(codexSync.pending?' · '+codexSync.pending+' pending':''),'comment-discussion','lv24.desktop.syncConversation')]
    :[]),
   ...(desktopSync?[new Row('Desktop sync',[],desktopSync.status+(desktopSync.detail?' · '+desktopSync.detail:''),statusIcon(desktopSync.status),'lv24.desktop.syncConversation')]:[]),
   ...(webSync?[new Row('ChatGPT Web sync',[],webSync.status+(webSync.detail?' · '+webSync.detail:''),statusIcon(webSync.status),'lv24.desktop.syncConversation')]:[]),
   ...(codexSync?[new Row('Codex sync',[],codexSync.status+(codexSync.detail?' · '+codexSync.detail:''),statusIcon(codexSync.status),'lv24.desktop.syncConversation')]:[])
  ];
  const connections=[
   new Row('Run connection checks',[],this.probe?'Checking…':undefined,'refresh','lv24.management.probe'),
   new Row('Desktop CDP',[],c?.desktop??'Not checked',statusIcon(c?.desktop??'')),
   new Row('Codex App Server handshake',[],c?.codex??'Not checked',statusIcon(c?.codex??'')),
   new Row('Remote Desktop Commander',[],c?.desktopMcp?'Discovered':'Not confirmed','plug'),
   new Row('GitHub connector',[],c?.githubMcp?'Discovered':'Not confirmed','github'),
   new Row('Repository route',[],c?.repository??'Not checked','repo'),
   new Row('Last check',[],c?new Date(c.checkedAt).toLocaleTimeString():'Never','clock'),
   ...(c?[new Row(c.detail,[],undefined,'info')]:[])
  ];
  return [
   new Row('Synchronize conversations',syncRows,this.sync?.summary??'Automatic idle sync is unavailable','sync','lv24.desktop.syncConversation'),
   new Row('Connections',connections,undefined,'plug'),
   new Row('Settings',[
    new Row('Transport',[],config.get<string>('codex.transport','cli'),'gear','lv24.management.transport'),
    ...['planner','worker','reviewer','writer'].map(role=>new Row(role[0].toUpperCase()+role.slice(1),[],config.get<string>('orchestration.'+role+'Model','gpt-6.2-sol'),'symbol-method','lv24.management.models')),
    new Row('Concurrency',[],String(config.get<number>('orchestration.concurrency',2)),'list-ordered','lv24.management.concurrency'),
    new Row('Chat reasoning',[],config.get<string>('desktop.chatReasoningLevel','inherit'),'gear','lv24.management.reasoning'),
    new Row('Work reasoning',[],config.get<string>('desktop.workReasoningLevel','inherit'),'gear','lv24.management.reasoning'),
    new Row('Refresh model catalogs',[],undefined,'refresh','lv24-codex-chatgpt.refreshModels'),
    new Row('Model context budget',[],undefined,'dashboard','lv24.management.contextBudget'),
    new Row('Context rotation threshold',[],Math.round(config.get<number>('desktop.rotationThreshold',0.75)*100)+'%','dashboard','lv24.management.rotation'),
    new Row('All extension settings',[],undefined,'settings-gear','lv24.management.settings')
   ],undefined,'settings-gear'),
   new Row('Requests',runs.length?runs.map(runRow):[new Row('No requests recorded')],runs.filter(r=>r.status==='running'||r.status==='queued').length+' active','list-tree'),
   new Row('Recovery',[
    new Row('Task journal',[],records.length+' records','history','lv24.memory.history'),
    new Row('Unresolved tasks',[],String(unresolved.length),unresolved.length?'warning':'check','lv24.memory.recovery'),
    new Row('Edit checkpoint',[],undefined,'note','lv24.memory.editCheckpoint'),
    new Row('Clear workspace memory',[],undefined,'trash','lv24.memory.clear')
   ],trusted?undefined:'Workspace untrusted','history')
  ];
 }
 async checkConnections(){
  if(this.probe||this.disposed)return;
  const folders=vscode.workspace.workspaceFolders??[];
  if(!vscode.workspace.isTrusted||folders.length!==1||folders[0].uri.scheme!=='file'){
    void vscode.window.showWarningMessage('Open one trusted local workspace for connection checks.');return;
  }
  const controller=new AbortController();this.probe=controller;this.refresh();
  try{
   await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'LV24: Checking connections (no generation)',cancellable:true},async(_progress,token)=>{
    const sub=token.onCancellationRequested(()=>controller.abort());
    try{
     if(token.isCancellationRequested)controller.abort();
     const config=cfg();
     const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(60000)]);
     const result=await probeConnections(folders[0].uri.fsPath,config.get<string>('orchestration.workerModel','gpt-6.2-sol'),
       config.get<string>('repository.githubRepository',''),config.get<string>('repository.desktopDeviceId',''),signal);
     if(!this.disposed&&!signal.aborted)diagnostics.connections(result);
    }finally{sub.dispose();}
   });
  }catch{if(!controller.signal.aborted&&!this.disposed)void vscode.window.showWarningMessage('LV24 connection check timed out or failed. Last successful snapshot retained.');}
  finally{this.probe=undefined;this.refresh();}
 }
 dispose(){this.disposed=true;this.probe?.abort();clearInterval(this.timer);this.unsubscribe();this.unsubscribeSync?.dispose();this.listeners.forEach(x=>x.dispose());this.emitter.dispose();}
}
export function registerManagement(context:vscode.ExtensionContext,journal:TaskJournal,catalog?:DesktopCatalogStore,sync?:ConversationSyncService){
 const view=new ManagementView(journal,sync);
 const register=(id:string,run:()=>unknown)=>context.subscriptions.push(vscode.commands.registerCommand('lv24.management.'+id,run));
 context.subscriptions.push(view,vscode.window.registerTreeDataProvider('lv24.management',view));
 const select=async(key:string,values:string[],title:string)=>{
  const choice=await vscode.window.showQuickPick(values,{title});
  if(choice!==undefined)await cfg().update(key,choice,vscode.ConfigurationTarget.Global);
 };
 register('probe',()=>view.checkConnections());
 register('refresh',()=>view.refresh());
 register('transport',()=>select('codex.transport',['cli','app-server'],'Codex transport'));
 register('reasoning',async()=>{
  const mode=await vscode.window.showQuickPick(['chat','work','legacy'],{title:'Select Desktop reasoning setting'});
  if(!mode)return;
  await select(mode==='legacy'?'desktop.reasoningLevel':'desktop.'+mode+'ReasoningLevel',mode==='legacy'?['current','0','1','2','3']:['inherit','current','0','1','2',...(mode==='work'?['3']:[])],'Reasoning: '+mode);
 });
 register('concurrency',async()=>{
  const value=await vscode.window.showQuickPick(['1','2','3','4'],{title:'Maximum parallel analysts'});
  if(value!==undefined)await cfg().update('orchestration.concurrency',Number(value),vscode.ConfigurationTarget.Global);
 });
 register('contextBudget',async()=>{
  const mode=await vscode.window.showQuickPick(['chat','work'] as const,{title:'Select Desktop mode'});
  if(mode!=='chat'&&mode!=='work')return;
  const label=await vscode.window.showQuickPick((catalog?.view(mode).models??baselineModels(mode)).filter(m=>!m.disabled).map(m=>m.label),{title:'Select model context budget'});
  if(!label)return;
  const key=mode+':'+modelSuffix(label);
  const overrides=cfg().get<Record<string,unknown>>('desktop.contextBudgets',{})??{};
  const budget=budgetFor(modelSuffix(label),mode,overrides);
  const values=contextChoices(budget.limit).map(n=>({label:labelTokens(n)+' estimated tokens',description:n===budget.limit?'Current':undefined,value:n}));
  const choice=await vscode.window.showQuickPick([...values,{label:'Custom budget…',description:'2,048–1,000,000 estimated tokens',value:0},{label:'Reset override',description:'Use default budget',value:-1}],{title:'Context budget — not a verified upstream model limit'});
  if(!choice)return;
  if(choice.value===-1){const next={...overrides};delete next[key];await cfg().update('desktop.contextBudgets',next,vscode.ConfigurationTarget.Global);return;}
  let n=choice.value;
  if(!n){const raw=await vscode.window.showInputBox({title:'Estimated total context tokens',value:String(budget.limit),validateInput:v=>validContext(Number(v))?undefined:'Enter an integer from 2048 to 1000000.'});if(raw===undefined)return;n=Number(raw);}
  if(validContext(n))await cfg().update('desktop.contextBudgets',{...overrides,[key]:n},vscode.ConfigurationTarget.Global);
 });
 register('rotation',async()=>{
  const value=await vscode.window.showQuickPick(['50','60','70','75','80','90'],{title:'Estimated context rotation threshold (%)'});
  if(value!==undefined)await cfg().update('desktop.rotationThreshold',Number(value)/100,vscode.ConfigurationTarget.Global);
 });
 register('models',async()=>{
  const role=await vscode.window.showQuickPick(['planner','worker','reviewer','writer'],{title:'Select orchestration role'});
  if(!role)return;
  const key='orchestration.'+role+'Model';
  const value=await vscode.window.showInputBox({title:'Codex model slug for '+role,value:cfg().get<string>(key,'gpt-6.2-sol'),validateInput:v=>/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(v)?undefined:'Enter a valid model slug.'});
  if(value!==undefined)await cfg().update(key,value,vscode.ConfigurationTarget.Global);
 });
 register('settings',()=>vscode.commands.executeCommand('workbench.action.openSettings','@ext:lv24.lv24-codex-chatgpt'));
}
