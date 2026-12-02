import * as vscode from 'vscode';
import { log } from '../log';
import { cleanUserPrompt, type TranscriptMessage } from '../ui/prompt';
import { readChatGptWebConversationIfIdle, readDesktopConversationIfIdle } from '../ui/app';
import type { ConversationMessage, ConversationSnapshot } from '../ui/conversation';
import { readCodexConversation } from './codex-session-reader';
import { mergeConversationTranscript } from './conversation-merge';

export type ConversationSource = 'desktop' | 'web' | 'codex';
export interface PendingConversationMessage extends ConversationMessage {
  readonly source: ConversationSource;
  readonly seenAt: number;
  readonly order: number;
}
interface SourceCursor {
  identity: string;
  cursor: string;
  knownKeys: string[];
  lastSyncAt: number;
}
interface StoredState {
  version: 1;
  sources: Partial<Record<ConversationSource, SourceCursor>>;
  pending: PendingConversationMessage[];
}
export interface SyncResult {
  readonly status: 'synced' | 'busy' | 'unavailable' | 'empty';
  readonly imported: number;
  readonly pending: number;
  readonly detail?: string;
}
const STORAGE_KEY = 'lv24.conversationSync.v1';
const MAX_TURNS = 80;
const MAX_PENDING = 240;
const MAX_PENDING_CHARS = 200_000;
const emptyState = (): StoredState => ({version:1,sources:{},pending:[]});

export class ConversationSyncService implements vscode.Disposable {
  private state: StoredState;
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private disposed = false;
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;

  constructor(private readonly storage: vscode.Memento) {
    const stored=storage.get<StoredState>(STORAGE_KEY);
    this.state=stored?.version===1&&stored.sources&&Array.isArray(stored.pending)?stored:emptyState();
  }

  start(): void {
    if(this.disposed||this.timer)return;
    void this.poll();
    this.schedule();
  }
  restart(): void {
    if(this.timer)clearInterval(this.timer);
    this.timer=undefined;
    this.start();
  }
  private schedule(): void {
    const seconds=vscode.workspace.getConfiguration('lv24.desktop').get<number>('syncIntervalSeconds',15);
    this.timer=setInterval(()=>void this.poll(),Math.max(5,Math.min(120,seconds))*1000);
  }

  get pendingCount(): number { return this.state.pending.length; }
  sourceStatus(source: ConversationSource): { identity: string; cursor: string; lastSyncAt: number; pending: number } {
    const entry=this.state.sources[source];
    return {
      identity:entry?.identity??'',
      cursor:entry?.cursor??'',
      lastSyncAt:entry?.lastSyncAt??0,
      pending:this.state.pending.filter(message=>message.source===source).length
    };
  }
  get summary(): string {
    const count=this.pendingCount;
    const codex=this.sourceStatus('codex');
    const last=Math.max(0,...Object.values(this.state.sources).map(value=>value?.lastSyncAt??0));
    const codexTag=codex.identity?' · codex '+codex.identity.replace(/^codex:/,'').slice(0,8)+(codex.pending?' ('+codex.pending+' pending)':''):'';
    return (count?count+' external messages waiting':'No external messages waiting')+codexTag+
      (last?' · synced '+new Date(last).toLocaleTimeString():' · waiting for first sync');
  }
  pendingMessages(): PendingConversationMessage[] {
    return [...this.state.pending].sort((a,b)=>a.seenAt-b.seenAt||a.order-b.order);
  }
  pendingIds(): string[] { return this.state.pending.map(message=>message.id); }

  mergeTranscript(base: readonly TranscriptMessage[], pending=this.pendingMessages()): TranscriptMessage[] {
    return mergeConversationTranscript(base,pending);
  }

  async syncNow(): Promise<SyncResult> {
    if(this.running)return {status:'busy',imported:0,pending:this.pendingCount,detail:'A synchronization pass is already running.'};
    this.running=true;
    let imported=0,available=0,busy=0;
    const busySources:ConversationSource[]=[];
    try{
      const desktop=await this.capture('desktop',true);
      imported+=desktop.imported;available+=desktop.status==='synced'||desktop.status==='empty'?1:0;busy+=desktop.status==='busy'?1:0;
      if(desktop.status==='busy')busySources.push('desktop');
      const port=vscode.workspace.getConfiguration('lv24.desktop').get<number>('webDebugPort',0);
      if(Number.isInteger(port)&&port>0&&port<=65535){
        const web=await this.capture('web',true,port);
        imported+=web.imported;available+=web.status==='synced'||web.status==='empty'?1:0;busy+=web.status==='busy'?1:0;
        if(web.status==='busy')busySources.push('web');
      }
      const codex=await this.capture('codex',true);
      imported+=codex.imported;available+=codex.status==='synced'||codex.status==='empty'?1:0;busy+=codex.status==='busy'?1:0;
      if(codex.status==='busy')busySources.push('codex');
      if(imported||available){
        const busyNote=busySources.length?' ('+busySources.join(', ')+' still active; wait for turn completion to import active turns)':'';
        return {status:'synced',imported,pending:this.pendingCount,detail:(imported?'Imported visible conversation messages.':'Conversation snapshots are up to date.')+busyNote};
      }
      if(busy)return {status:'busy',imported:0,pending:this.pendingCount,detail:'A source is still generating or the Desktop bridge is busy ('+busySources.join(', ')+').'};
      return {status:'unavailable',imported:0,pending:this.pendingCount,detail:'No readable ChatGPT Desktop, ChatGPT Web, or Codex conversation was found.'};
    }finally{
      this.running=false;
    }
  }

  private async poll(): Promise<void> {
    if(this.disposed||this.running||!vscode.workspace.getConfiguration('lv24.desktop').get<boolean>('syncEnabled',true))return;
    this.running=true;
    try{
      await this.capture('desktop',false);
      const port=vscode.workspace.getConfiguration('lv24.desktop').get<number>('webDebugPort',0);
      if(Number.isInteger(port)&&port>0&&port<=65535)await this.capture('web',false,port);
      await this.capture('codex',false);
    }finally{this.running=false;}
  }

  private async capture(source:ConversationSource,manual:boolean,webPort=0):Promise<{status:'synced'|'busy'|'unavailable'|'empty';imported:number}>{
    let snapshot:ConversationSnapshot|undefined;
    try{
      if(source==='desktop')snapshot=await readDesktopConversationIfIdle();
      else if(source==='web')snapshot=await readChatGptWebConversationIfIdle(webPort);
      else snapshot=readCodexConversation();
    }catch(error){
      const message=error instanceof Error?error.message:String(error);
      if(manual)log('Manual '+source+' conversation sync unavailable: '+message);
      return {status:'unavailable',imported:0};
    }
    if(!snapshot)return {status:source==='codex'?'unavailable':'busy',imported:0};
    if(!snapshot.idle||snapshot.streaming)return {status:'busy',imported:0};
    if(!snapshot.turnKeys.length||!snapshot.messages.length)return {status:'empty',imported:0};

    const previous=this.state.sources[source];
    const keys=[...snapshot.turnKeys];
    let importKeys:string[]=[];
    let reset=!!previous&&previous.identity!==snapshot.identity;
    let anchorIndex=previous?keys.indexOf(previous.cursor):-1;
    if(previous&&anchorIndex<0&&!reset){
      for(let i=keys.length-1;i>=0;i--){
        if(previous.knownKeys.includes(keys[i])){anchorIndex=i;break;}
      }
      if(anchorIndex<0)reset=true;
    }
    if(manual){
      importKeys=keys.slice(-MAX_TURNS);
    }else if(!previous||reset){
      importKeys=keys.slice(-40);
    }else if(anchorIndex>=0){
      importKeys=keys.slice(anchorIndex+1);
    }
    if(reset)this.state.pending=this.state.pending.filter(message=>message.source!==source);
    const selected=new Set(importKeys);
    const seenAt=Date.now();
    let imported=0;
    if(importKeys.length){
      const additions=snapshot.messages.filter(message=>selected.has(message.turnKey));
      const existing=new Set(this.state.pending.map(message=>message.id));
      for(let order=0;order<additions.length;order++){
        const message=additions[order];
        const text=cleanUserPrompt(message.text);
        const id=source+':'+message.id;
        if(!text||existing.has(id))continue;
        this.state.pending.push({...message,id,source,seenAt,order,text});
        existing.add(id);
        imported++;
      }
    }
    this.state.sources[source]={
      identity:snapshot.identity,
      cursor:keys.at(-1)||'',
      knownKeys:keys.slice(-MAX_TURNS),
      lastSyncAt:seenAt
    };
    this.trimPending();
    await this.persist();
    if(imported||manual)this.emitter.fire();
    return {status:'synced',imported};
  }

  private trimPending():void{
    while(this.state.pending.length>MAX_PENDING)this.state.pending.shift();
    let chars=this.state.pending.reduce((sum,message)=>sum+message.text.length,0);
    while(chars>MAX_PENDING_CHARS&&this.state.pending.length){
      const removed=this.state.pending.shift()!;
      chars-=removed.text.length;
    }
  }
  acknowledge(ids:readonly string[]):void{
    if(!ids.length)return;
    const set=new Set(ids);
    const before=this.state.pending.length;
    this.state.pending=this.state.pending.filter(message=>!set.has(message.id));
    if(this.state.pending.length!==before){void this.persist();this.emitter.fire();}
  }
  markOwnTurn(source:ConversationSource,identity:string,turnKeys:readonly string[]):void{
    const cursor=turnKeys.at(-1);
    if(!cursor)return;
    const previous=this.state.sources[source];
    const pendingBefore=this.state.pending.length;
    this.state.sources[source]={
      identity,
      cursor,
      knownKeys:[...turnKeys].slice(-MAX_TURNS),
      lastSyncAt:Date.now()
    };
    this.state.pending=this.state.pending.filter(message=>message.source!==source||message.turnKey!==cursor);
    if(!previous||previous.cursor!==cursor||previous.identity!==identity||pendingBefore!==this.state.pending.length){void this.persist();this.emitter.fire();}
  }

  private async persist():Promise<void>{
    await this.storage.update(STORAGE_KEY,this.state);
  }
  dispose():void{
    this.disposed=true;
    if(this.timer)clearInterval(this.timer);
    this.emitter.dispose();
  }
}
