import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ConversationMessage, ConversationSnapshot } from '../ui/conversation';

const MAX_SESSION_BYTES = 24 * 1024 * 1024;
const ACTIVE_TURN_FRESH_MS = 30_000;
let cachedKey = '';
let cachedMtime = 0;
let cachedSnapshot: ConversationSnapshot | undefined;
const statFreshness = (mtimeMs: number) => Date.now() - mtimeMs <= ACTIVE_TURN_FRESH_MS;

interface SessionMeta {
  id?: string;
  cwd?: string;
  originator?: string;
  thread_source?: string;
  source?: unknown;
}
function walk(directory: string, depth: number, output: string[]): void {
  if (depth < 0) return;
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(directory, {withFileTypes:true}); } catch { return; }
  for (const entry of entries) {
    const full = path.join(directory,entry.name);
    if (entry.isDirectory()) walk(full,depth-1,output);
    else if (entry.isFile() && /^rollout-.*\.jsonl$/i.test(entry.name)) output.push(full);
  }
}
function readTail(file: string, size: number): string {
  const fd=fs.openSync(file,'r');
  try {
    const length=Math.min(size,MAX_SESSION_BYTES);
    const buffer=Buffer.alloc(length);
    fs.readSync(fd,buffer,0,length,Math.max(0,size-length));
    return buffer.toString('utf8');
  } finally { fs.closeSync(fd); }
}
function metaFor(file: string): SessionMeta | undefined {
  try {
    const fd=fs.openSync(file,'r');
    try {
      const buffer=Buffer.alloc(1024*1024);
      const count=fs.readSync(fd,buffer,0,buffer.length,0);
      const first=buffer.toString('utf8',0,count).split(/\r?\n/,1)[0];
      const record=JSON.parse(first) as {type?:string;payload?:SessionMeta};
      return record.type==='session_meta'?record.payload:undefined;
    } finally { fs.closeSync(fd); }
  } catch { return undefined; }
}
function normalizeDir(value?: string): string {
  if (!value || typeof value !== 'string') return '';
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}
function matchesWorkspace(metaCwd: string | undefined, workspaceDirs: readonly string[]): boolean {
  if (!workspaceDirs.length) return true;
  const sessionDir = normalizeDir(metaCwd);
  if (!sessionDir) return false;
  return workspaceDirs.some(dir => {
    const norm = normalizeDir(dir);
    return norm && (sessionDir === norm || sessionDir.startsWith(norm + path.sep) || norm.startsWith(sessionDir + path.sep));
  });
}
function parseSessionMessages(file: string, size: number): {
  messages: ConversationMessage[];
  streaming: boolean;
} {
  const raw=readTail(file,size);
  const records=raw.split(/\r?\n/).filter(Boolean);
  const messages:ConversationMessage[]=[];
  let latestTurn='';
  let latestUserIndex=-1,latestCompleteIndex=-1;
  const completed=new Set<string>();
  for(let index=0;index<records.length;index++){
    const line=records[index];
    try{
      const record=JSON.parse(line) as {type?:string;payload?:Record<string,unknown>};
      const payload=record.payload??{};
      if(typeof payload.turn_id==='string')latestTurn=payload.turn_id;
      if(record.type==='event_msg'&&payload.type==='task_complete'){
        latestCompleteIndex=index;
        if(typeof payload.turn_id==='string')completed.add(payload.turn_id);
      }
      if(record.type==='response_item'&&payload.type==='message'&&payload.role==='user')latestUserIndex=index;
      if(record.type!=='response_item'||payload.type!=='message')continue;
      const role=payload.role;
      if(role!=='user'&&role!=='assistant')continue;
      if(role==='assistant'&&typeof payload.phase==='string'&&!['final_answer','final'].includes(payload.phase))continue;
      const content=Array.isArray(payload.content)?payload.content:[];
      const text=content.filter((part):part is {type:string;text:string} =>
        !!part&&typeof part==='object'&&typeof (part as {text?:unknown}).text==='string'&&
        ['input_text','output_text'].includes(String((part as {type?:unknown}).type)))
        .map(part=>part.text).join('\n\n').trim();
      const id=typeof payload.id==='string'?payload.id:'';
      if(!id||!text)continue;
      messages.push({id,turnKey:id,role,text:text.slice(0,100_000)});
    }catch{/* partial JSONL line is ignored */}
  }
  const lastRecord=records.at(-1);
  let lastType='';
  try{
    const parsed=JSON.parse(lastRecord||'{}') as {type?:string;payload?:{type?:string}};
    lastType=String(parsed.payload?.type||parsed.type||'');
  }catch{}
  const hasOpenTurn=latestUserIndex>latestCompleteIndex||(!!latestTurn&&!completed.has(latestTurn)&&lastType!=='task_complete');
  const statMtime = fs.statSync(file).mtimeMs;
  return { messages: messages.slice(-240), streaming: hasOpenTurn && statFreshness(statMtime) };
}

export interface ReadCodexOptions {
  readonly workspaceDirs?: readonly string[];
}

/** Read-only import of the latest matching user-facing Codex TUI/Desktop session.
 * Prefers sessions matching the current workspace cwd and having completed messages.
 * Excludes codex exec subprocesses and subagent worktrees to avoid feedback loops. */
export function readCodexConversation(options: ReadCodexOptions = {}): ConversationSnapshot | undefined {
  const workspaceDirs=(options.workspaceDirs??[]).map(normalizeDir).filter(Boolean);
  const root=path.join(os.homedir(),'.codex','sessions');
  const files:string[]=[];
  walk(root,4,files);
  const candidates=files.map(file=>{
    try {
      const stat=fs.statSync(file);
      return {file,mtime:stat.mtimeMs,size:stat.size,meta:metaFor(file)};
    } catch { return undefined; }
  }).filter((item):item is {file:string;mtime:number;size:number;meta:SessionMeta} =>
    !!item?.meta && item.meta.thread_source==='user' &&
    typeof item.meta.id==='string' &&
    typeof item.meta.originator==='string' &&
    /^(codex-tui|codex-desktop|codex-app)$/i.test(item.meta.originator) &&
    !(item.meta.source && typeof item.meta.source==='object'));
  const scoped=workspaceDirs.length?candidates.filter(item=>matchesWorkspace(item.meta.cwd,workspaceDirs)):candidates;
  const pool=scoped.length?scoped:candidates;
  pool.sort((a,b)=>b.mtime-a.mtime);
  let selected=pool[0];
  if(!selected)return undefined;
  for(const candidate of pool){
    const parsed=parseSessionMessages(candidate.file,candidate.size);
    if(parsed.messages.length>0){
      selected=candidate;
      break;
    }
  }
  const cacheKey=selected.file+'|'+workspaceDirs.join(';');
  if(cacheKey===cachedKey&&selected.mtime===cachedMtime)return cachedSnapshot;
  const parsed=parseSessionMessages(selected.file,selected.size);
  const snapshot:ConversationSnapshot={
    identity:'codex:'+selected.meta.id,
    turnKeys:parsed.messages.map(message=>message.id),
    messages:parsed.messages,
    streaming:parsed.streaming,
    idle:!parsed.streaming,
    capturedAt:selected.mtime
  };
  cachedKey=cacheKey;
  cachedMtime=selected.mtime;
  cachedSnapshot=snapshot;
  return snapshot;
}