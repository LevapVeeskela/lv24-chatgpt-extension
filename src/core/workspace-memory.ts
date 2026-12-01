import * as vscode from 'vscode';
import { TaskJournal } from './task-journal';
import { readRepository } from './repository-state';
import type { GitCheckpoint } from './task-journal';

export function workspaceIdentity():string{
  return vscode.workspace.workspaceFile?.toString()??
    vscode.workspace.workspaceFolders?.map(f=>f.uri.toString()).join('|')??'no-folder';
}
export async function gitCheckpoint(signal:AbortSignal):Promise<GitCheckpoint|undefined>{
  const folders=vscode.workspace.workspaceFolders??[];
  if(folders.length!==1||folders[0].uri.scheme!=='file')return;
  const r=await readRepository(folders[0].uri.fsPath,'',signal);
  return r?{branch:r.branch,head:r.head,clean:r.clean}:undefined;
}
export function registerMemoryCommands(context:vscode.ExtensionContext,journal:TaskJournal):void{
  const guard=()=>{
    if(!vscode.workspace.isTrusted||!(vscode.workspace.workspaceFolders?.length))throw Error('Open a trusted workspace.');
    return workspaceIdentity();
  };
  const register=(id:string,run:()=>Promise<void>)=>context.subscriptions.push(vscode.commands.registerCommand(id,async()=>{
    try{await run();}catch{void vscode.window.showErrorMessage('LV24 workspace memory operation failed. Check workspace trust and active tasks.');}
  }));
  register('lv24.memory.editCheckpoint',async()=>{
    const workspace=guard();
    const text=await vscode.window.showInputBox({title:'Project checkpoint (local workspace storage)',prompt:'Enter verified decisions, changed files, tests and next steps. Do not include secrets.',value:journal.note(workspace),validateInput:v=>v.length>4000?'Maximum 4000 characters.':undefined});
    if(text!==undefined)await journal.setNote(workspace,text);
  });
  register('lv24.memory.history',async()=>{
    const workspace=guard();
    const records=journal.records(workspace);
    if(!records.length){void vscode.window.showInformationMessage('No LV24 task history.');return;}
    await vscode.window.showQuickPick(records.map(r=>({label:r.status+' · '+r.model,
      description:r.transport+' · '+new Date(r.startedAt).toLocaleString(),
      detail:'Before: '+(r.before ? r.before.branch+' '+r.before.head.slice(0,12)+(r.before.clean?' clean':' dirty'):'unknown')+
        ' / after: '+(r.after ? r.after.branch+' '+r.after.head.slice(0,12)+(r.after.clean?' clean':' dirty'):'unknown')})),{title:'LV24 task history — transport outcomes, not proof of task correctness'});
  });
  register('lv24.memory.recovery',async()=>{
    const workspace=guard();
    const records=journal.recoverable(workspace);
    if(!records.length){void vscode.window.showInformationMessage('No unresolved LV24 tasks.');return;}
    const selected=await vscode.window.showQuickPick(records.map(r=>({label:r.model+' · '+r.status,description:r.transport+' · '+new Date(r.startedAt).toLocaleString(),detail:'Before: '+(r.before?.head??'unknown')+' / after: '+(r.after?.head??'unknown'),id:r.id})),{title:'Unresolved tasks — reconcile repository before continuing'});
    if(!selected)return;
    const answer=await vscode.window.showWarningMessage('Confirm only after manually reconciling the repository and tool state. This removes the recovery warning; it does not replay or mark the task successful.',{modal:true},'Acknowledge');
    if(answer==='Acknowledge')await journal.acknowledge(workspace,selected.id);
  });
  register('lv24.memory.clear',async()=>{
    const workspace=guard();
    const answer=await vscode.window.showWarningMessage('Clear LV24 task metadata and checkpoint for this workspace? This does not delete chats or repository files.',{modal:true},'Clear memory');
    if(answer==='Clear memory')await journal.clear(workspace);
  });
}
