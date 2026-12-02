import * as vscode from 'vscode';
import { cleanUserPrompt } from '../ui/prompt';
import { inspectConversation, type ConversationMessage, type ConversationSnapshot } from '../ui/conversation';
import { readDesktopConversationIfIdle, readChatGptWebConversationIfIdle } from '../ui/app';
import { readCodexConversation } from './codex-session-reader';
import { mergeConversationTranscript, type TranscriptMessage } from './conversation-merge';
import { log } from '../log';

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
export type SourceSyncState = 'synced' | 'busy' | 'unavailable' | 'empty';
export interface SourceDiagnostic {
  readonly source: ConversationSource;
  readonly status: SourceSyncState;
  readonly identity: string;
  readonly cursor: string;
  readonly lastSyncAt: number;
  readonly pending: number;
  readonly detail?: string;
}
export interface SyncResult {
  readonly status: SourceSyncState;
  readonly imported: number;
  readonly pending: number;
  readonly detail?: string;
  readonly sources?: Record<ConversationSource, SourceDiagnostic>;
}
const STORAGE_KEY = 'lv24.conversationSync.v1';
const MAX_TURNS = 80;
const MAX_PENDING = 240;
const MAX_PENDING_CHARS = 200_000;
const emptyState = (): StoredState => ({version:1,sources:{},pending:[]});

export class ConversationSyncService implements vscode.Disposable {
  private state: StoredState;
  private lastDiagnostics: Partial<Record<ConversationSource, SourceDiagnostic>> = {};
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
    if(!vscode.workspace.getConfiguration('lv24.desktop').get<boolean>('syncEnabled',true))return;
    this.schedule();
    void this.poll();
  }
  reconfigure(): void {
    if(this.timer)clearInterval(this.timer);
    this.timer=undefined;
    this.start();
  }
  private schedule(): void {
    const seconds=vscode.workspace.getConfiguration('lv24.desktop').get<number>('syncIntervalSeconds',15);
    this.timer=setInterval(()=>void this.poll(),Math.max(5,Math.min(120,seconds))*1000);
  }

  get pendingCount(): number { return this.state.pending.length; }
  sourceStatus(source: ConversationSource): SourceDiagnostic {
    const entry=this.state.sources[source];
    return {
      source,
      status:this.lastDiagnostics[source]?.status??'unavailable',
      identity:entry?.identity??'',
      cursor:entry?.cursor??'',
      lastSyncAt:entry?.lastSyncAt??0,
      pending:this.state.pending.filter(message=>message.source===source).length,
      detail:this.lastDiagnostics[source]?.detail
    };
  }
  allSourceStatuses(): Record<ConversationSource, SourceDiagnostic> {
    return {
      desktop:this.sourceStatus('desktop'),
      web:this.sourceStatus('web'),
      codex:this.sourceStatus('codex')
    };
  }
  get summary(): string {
    const count=this.pendingCount;
    const codex=this.sourceStatus('codex');
    const last=Math.max(0,...Object.values(this.state.sources).map(value=>value?.lastSyncAt??0),...Object.values(this.lastDiagnostics).map(value=>value?.lastSyncAt??0));
    const codexTag=codex.identity?' · codex '+codex.identity.replace(/^codex:/,'').slice(0,8)+(codex.pending?' ('+codex.pending+' pending)':''):'';
    const statuses=['desktop','web','codex']
      .map(s=>`${s}:${this.sourceStatus(s as ConversationSource).status}`)
      .join(', ');
    return (count?count+' external messages waiting':'No external messages waiting')+codexTag+
      ' · '+statuses+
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
    if(this.running)return {status:'busy',imported:0,pending:this.pendingCount,detail:'A synchronization pass is already running.',sources:this.allSourceStatuses()};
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
      }else{
        this.recordDiagnostic('web','unavailable','','disabled (webDebugPort=0)');
      }
      const codex=await this.capture('codex',true);
      imported+=codex.imported;available+=codex.status==='synced'||codex.status==='empty'?1:0;busy+=codex.status==='busy'?1:0;
      if(codex.status==='busy')busySources.push('codex');
      const sources=this.allSourceStatuses();
      const summaryParts=(['desktop','web','codex'] as ConversationSource[]).map(s=>`${s}: ${sources[s].status}${sources[s].detail?` (${sources[s].detail})`:''}`);
      if(imported||available){
        const busyNote=busySources.length?' ('+busySources.join(', ')+' still active; wait for turn completion to import active turns)':'';
        return {status:'synced',imported,pending:this.pendingCount,detail:(imported?'Imported visible conversation messages.':'Conversation snapshots are up to date.')+busyNote+' ['+summaryParts.join('; ')+']',sources};
      }
      if(busy)return {status:'busy',imported:0,pending:this.pendingCount,detail:'A source is still generating or the Desktop bridge is busy ('+busySources.join(', ')+'). ['+summaryParts.join('; ')+']',sources};
      return {status:'unavailable',imported:0,pending:this.pendingCount,detail:'No readable ChatGPT Desktop, ChatGPT Web, or Codex conversation was found. ['+summaryParts.join('; ')+']',sources};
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
      else this.recordDiagnostic('web','unavailable','','disabled (webDebugPort=0)');
      await this.capture('codex',false);
    }finally{this.running=false;}
  }

  private recordDiagnostic(source:ConversationSource,status:SourceSyncState,identity:string,detail?:string):void{
    const prev=this.state.sources[source];
    this.lastDiagnostics[source]={
      source,
      status,
      identity:identity||prev?.identity||'',
      cursor:prev?.cursor||'',
      lastSyncAt:Date.now(),
      pending:this.state.pending.filter(m=>m.source===source).length,
      detail
    };
  }

  private async capture(source:ConversationSource,manual:boolean,webPort=0):Promise<{status:SourceSyncState;imported:number}>{
    let snapshot:ConversationSnapshot|undefined;
    const workspaceDirs=(vscode.workspace.workspaceFolders??[])
      .filter(folder=>folder.uri.scheme==='file')
      .map(folder=>folder.uri.fsPath);
    try{
      if(source==='desktop')snapshot=await readDesktopConversationIfIdle();
      else if(source==='web')snapshot=await readChatGptWebConversationIfIdle(webPort);
      else snapshot=readCodexConversation({workspaceDirs});
    }catch(error){
      const message=error instanceof Error?error.message:String(error);
      if(manual)log('Manual '+source+' conversation sync unavailable: '+message);
      this.recordDiagnostic(source,'unavailable','',message);
      return {status:'unavailable',imported:0};
    }
    if(!snapshot){
      const status:SourceSyncState=source==='codex'?'unavailable':'busy';
      const detail=source==='codex'?'no matching user-facing session in ~/.codex/sessions':'bridge busy or not reachable';
      this.recordDiagnostic(source,status,'',detail);
      return {status,imported:0};
    }
    if(!snapshot.idle||snapshot.streaming){
      const detail=snapshot.streaming?'streaming or active turn':'composer draft or open dialog';
      this.recordDiagnostic(source,'busy',snapshot.identity,detail);
      return {status:'busy',imported:0};
    }
    if(!snapshot.turnKeys.length||!snapshot.messages.length){
      this.recordDiagnostic(source,'empty',snapshot.identity,'no completed turns');
      return {status:'empty',imported:0};
    }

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
    this.recordDiagnostic(source,'synced',snapshot.identity,imported?`imported ${imported}`:'up to date');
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