import { createHash } from 'node:crypto';
import { cleanUserPrompt, isTitleRequest, buildPrompt, type TranscriptMessage } from '../ui/prompt';

export interface ContextBudget { limit: number; reserve: number; threshold: number }
export interface DesktopIdentity { turnKeys: readonly string[]; text: string; identity: string }
export interface ContextPlan { prompt: string; reuse: boolean; inputTokens: number; omitted: number; reason: string }
interface Session { scope: string; prefix: string; identity: string; used: number }
export function estimateTokens(text: string): number {
  // Conservative approximation, not the model tokenizer: UTF-8 bytes / 2.
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 2) + 16;
}
export function budgetFor(model: string, mode: string, overrides: Record<string,unknown> = {}, threshold = 0.75): ContextBudget {
  const family = model.includes('5.6') ? 24_000 : model.includes('6.2') ? 48_000 : 32_000;
  const key = mode + ':' + model;
  const value = overrides[key] ?? overrides[model];
  const limit = typeof value === 'number' && Number.isInteger(value) && value >= 2048 && value <= 1_000_000 ? value : family;
  return {limit,reserve:Math.min(8192,Math.floor(limit/4)),threshold:Number.isFinite(threshold) ? Math.max(0.5,Math.min(0.9,threshold)) : 0.75};
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function normalized(messages: readonly TranscriptMessage[]): TranscriptMessage[] {
  return messages.filter(m=>!isTitleRequest(m.text)).map(m=>({role:m.role,text:cleanUserPrompt(m.text)})).filter(m=>m.text);
}
function fingerprint(state: DesktopIdentity): string | undefined {
  if (!state.turnKeys.length || state.turnKeys.some(k=>!k) || new Set(state.turnKeys).size!==state.turnKeys.length || !state.text) return;
  return hash([state.identity,state.turnKeys,state.text]);
}
function compact(messages: readonly TranscriptMessage[], max: number, policy: string): {prompt:string;omitted:number} {
  const current = messages.at(-1);
  if (!current || current.role!=='user') throw Error('Desktop context requires a final user message.');
  const prefix = policy ? policy+'\n\n' : '';
  const full = prefix+buildPrompt(messages);
  if (estimateTokens(full)<=max) return {prompt:full,omitted:0};
  if (estimateTokens(prefix+current.text)>max) throw Error('Current user request exceeds the configured Desktop context budget; split the input or adjust the budget.');
  // Keep the newest contiguous history. Preserve the first task when it fits.
  // Never truncate the current request or silently claim a complete transcript.
  const history=messages.slice(0,-1);
  const marker=(omitted:number)=>'Earlier conversation entries omitted or excerpted for context budgeting: '+omitted+'. Do not assume missing details or repeat prior actions; verify repository state when needed.';
  const selected:TranscriptMessage[]=[];
  const make=(entries:TranscriptMessage[],omitted:number)=>prefix+marker(omitted)+'\n\n'+buildPrompt([...entries,current]);
  for(let i=history.length-1;i>=0;i--){
    const candidate=[history[i],...selected];
    if(estimateTokens(make(candidate,history.length-candidate.length))>max)break;
    selected.unshift(history[i]);
  }
  if(history.length>selected.length && selected[0]!==history[0]){
    const candidate=[history[0],...selected];
    if(estimateTokens(make(candidate,history.length-candidate.length))<=max)selected.unshift(history[0]);
  }
  const omitted=history.length-selected.length;
  const missing=history.filter(entry=>!selected.includes(entry));
  const excerpts=new Map<TranscriptMessage,TranscriptMessage>();
  const withExcerpts=()=>history.filter(entry=>selected.includes(entry)||excerpts.has(entry)).map(entry=>excerpts.get(entry)??entry);
  // Earlier entries may contain crucial project decisions. Retain literal excerpts
  // of the first task and most recent omitted entries when space permits.
  const candidates=[...new Set([missing[0],...missing.slice(-6).reverse()].filter(Boolean))];
  for(const entry of candidates){
    for(const size of [480,240,120,60]){
      if(entry.text.length<=size)continue;
      const head=Math.ceil(size*0.75),tail=size-head;
      excerpts.set(entry,{role:entry.role,text:'[Partial earlier entry; middle omitted] '+entry.text.slice(0,head)+' … '+entry.text.slice(-tail)});
      if(estimateTokens(make(withExcerpts(),omitted))<=max)break;
      excerpts.delete(entry);
    }
  }
  const prompt=make(withExcerpts(),omitted);
  if(estimateTokens(prompt)>max)throw Error('Current request leaves no room for the context handoff marker.');
  return {prompt,omitted};
}

/** Only the currently visible, verified chat can be reused. No sidebar lookup or
 * first-message identity guessing. Identical host histories are indistinguishable
 * without a stable host conversation ID; isolated mode is available. */
export class DesktopContextManager {
  private session?: Session;
  plan(scope: string, messages: readonly TranscriptMessage[], state: DesktopIdentity, budget: ContextBudget, policy: string, allowReuse: boolean): ContextPlan {
    const transcript=normalized(messages);
    const latest=transcript.at(-1);
    if(!latest || latest.role!=='user')throw Error('No current user message.');
    const ceiling=Math.floor(budget.limit*budget.threshold)-budget.reserve;
    const delta=(policy ? policy+'\n\n' : '')+latest.text;
    const inputTokens=estimateTokens(delta);
    const fp=fingerprint(state);
    const prior=this.session;
    const matching=allowReuse && prior && fp && prior.scope===scope && prior.identity===fp &&
      prior.prefix===hash(transcript.slice(0,-1));
    if(matching && prior.used+inputTokens<=ceiling)return {prompt:delta,reuse:true,inputTokens,omitted:0,reason:'verified-prefix'};
    const packed=compact(transcript,ceiling,policy);
    return {prompt:packed.prompt,reuse:false,inputTokens:estimateTokens(packed.prompt),omitted:packed.omitted,
      reason:matching?'context-budget':'new-or-unverified-session'};
  }
  commit(scope:string,messages:readonly TranscriptMessage[],state:DesktopIdentity,plan:ContextPlan,answer:string):void{
    const fp=fingerprint(state);
    const used=(plan.reuse?this.session?.used??0:0)+plan.inputTokens+estimateTokens(answer);
    this.session=fp?{scope,identity:fp,prefix:hash([...normalized(messages),{role:'assistant',text:cleanUserPrompt(answer)}]),used}:undefined;
  }
  invalidate():void{this.session=undefined;}
}
