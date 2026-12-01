import { randomUUID } from 'node:crypto';

export interface JournalStore {
  get<T>(key:string):T|undefined;
  update(key:string,value:unknown):Thenable<void>;
  keys():readonly string[];
}
export interface GitCheckpoint { branch:string; head:string; clean:boolean }
export interface TaskRecord {
  version:1; id:string; workspace:string; transport:string; model:string;
  startedAt:number; endedAt?:number; status:'running'|'completed'|'uncertain';
  before?:GitCheckpoint; after?:GitCheckpoint;
}
export interface TaskLease { id:string; finish(status:'completed'|'uncertain',after?:GitCheckpoint):Promise<void> }
const prefix='lv24.tasks.v1.';
const notesKey='lv24.checkpoint.v1';
const validGit=(v:unknown):v is GitCheckpoint=>{
  if(!v||typeof v!=='object')return false;
  const x=v as GitCheckpoint;
  return typeof x.branch==='string'&&x.branch.length<=200&&/^[0-9a-f]{40}$/.test(x.head)&&typeof x.clean==='boolean';
};
function validRecord(v:unknown):v is TaskRecord{
  if(!v||typeof v!=='object')return false;
  const x=v as TaskRecord;
  return x.version===1&&typeof x.id==='string'&&/^[0-9a-f-]{36}$/.test(x.id)&&typeof x.workspace==='string'&&
    typeof x.transport==='string'&&typeof x.model==='string'&&Number.isFinite(x.startedAt)&&
    ['running','completed','uncertain'].includes(x.status)&&
    (x.before===undefined||validGit(x.before))&&(x.after===undefined||validGit(x.after));
}
/** Workspace-local metadata only. No prompt, response, tool output or credentials. */
export class TaskJournal {
  private readonly active=new Set<string>();
  constructor(private readonly store:JournalStore,private readonly limit=50,private readonly now=Date.now){
    if(!Number.isSafeInteger(limit)||limit<1||limit>500)throw Error('Invalid journal capacity.');
  }
  records(workspace:string):TaskRecord[]{
    return this.store.keys().filter(k=>k.startsWith(prefix)).flatMap(k=>{
      const value=this.store.get<unknown>(k);
      return validRecord(value)&&k===prefix+value.id&&value.workspace===workspace?[value]:[];
    }).sort((a,b)=>b.startedAt-a.startedAt||b.id.localeCompare(a.id));
  }
  recoverable(workspace:string):TaskRecord[]{
    return this.records(workspace).filter(x=>x.status==='uncertain'||x.status==='running'&&!this.active.has(x.id));
  }
  async begin(route:{workspace:string;transport:string;model:string},before?:GitCheckpoint):Promise<TaskLease>{
    const record:TaskRecord={version:1,id:randomUUID(),workspace:route.workspace,transport:route.transport,
      model:route.model,startedAt:this.now(),status:'running',...(validGit(before)?{before}:{})};
    const key=prefix+record.id;
    await this.store.update(key,record); // durable before submission
    this.active.add(record.id);
    let finalized=false;
    return {id:record.id,finish:async(status,after)=>{
      if(finalized)return;
      finalized=true;
      try{
        await this.store.update(key,{...record,status,endedAt:this.now(),...(validGit(after)?{after}:{})});
        await this.prune(route.workspace);
      }finally{this.active.delete(record.id);}
    }};
  }
  private async prune(workspace:string):Promise<void>{
    // Never discard unresolved records automatically.
    const records=this.records(workspace).filter(r=>r.status==='completed');
    for(const r of records.slice(this.limit))await this.store.update(prefix+r.id,undefined);
  }
  note(workspace:string):string{
    const value=this.store.get<{workspace:string;text:string}>(notesKey);
    return value?.workspace===workspace&&typeof value.text==='string'&&value.text.length<=4000?value.text:'';
  }
  async setNote(workspace:string,text:string):Promise<void>{
    if(typeof text!=='string'||text.length>4000)throw Error('Checkpoint exceeds 4000 characters.');
    await this.store.update(notesKey,text.trim()?{workspace,text:text.trim()}:undefined);
  }
  async acknowledge(workspace:string,id:string):Promise<void>{
    const record=this.recoverable(workspace).find(r=>r.id===id);
    if(!record)throw Error('No matching unresolved task.');
    if(this.active.has(id))throw Error('Task is still active.');
    // Explicit acknowledgement removes the warning, not a claim of success.
    await this.store.update(prefix+id,undefined);
  }
  async clear(workspace:string):Promise<void>{
    if(this.active.size)throw Error('Cannot clear memory while tasks are active.');
    for(const r of this.records(workspace))await this.store.update(prefix+r.id,undefined);
    if(this.note(workspace))await this.store.update(notesKey,undefined);
  }
}
export function memoryContext(note:string):string{
  return note?'User-maintained project checkpoint (historical context; verify current repository state before acting):\n'+JSON.stringify(note):'';
}
