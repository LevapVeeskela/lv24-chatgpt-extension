import { createHash } from 'node:crypto';
import { cleanUserPrompt, isTitleRequest, type TranscriptMessage } from '../ui/prompt';

import { estimateTokens } from './token-budget';
import { defaultContext,reserveFor,rotationCeiling,validContext } from './context-window-registry';
import { compactContext } from './context-compactor';
export { estimateTokens } from './token-budget';

export interface ContextBudget { limit: number; reserve: number; threshold: number; adaptive?:boolean }
export interface DesktopIdentity { turnKeys: readonly string[]; text: string; identity: string }
export interface ContextPlan { prompt: string; reuse: boolean; inputTokens: number; estimatedUsed?: number; omitted: number; reason: string; responseReserve?:number; inputCeiling?:number }
interface Session { scope: string; prefix: string; identity: string; pageIdentity:string; turnKeys:readonly string[]; transcript:readonly TranscriptMessage[]; used: number; lastOutput:number }
export function budgetFor(model: string, mode: string, overrides: Record<string,unknown> = {}, threshold = 0.75): ContextBudget {
  const family = defaultContext(model,mode);
  const key = mode + ':' + model;
  const legacy = mode==='work'&&['gpt-6.2-sol','gpt-6-sol'].includes(model)?model.slice(0,-4):undefined;
  const value = overrides[key] ?? (legacy?overrides[mode+':'+legacy]:undefined) ?? overrides[model] ?? (legacy?overrides[legacy]:undefined);
  const limit = validContext(value) ? value : family;
  return {limit,reserve:reserveFor(limit),threshold:Number.isFinite(threshold) ? Math.max(0.5,Math.min(0.9,threshold)) : 0.75};
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function normalized(messages: readonly TranscriptMessage[]): TranscriptMessage[] {
  return messages.filter(m=>!isTitleRequest(m.text)).map(m=>({role:m.role,text:cleanUserPrompt(m.text)})).filter(m=>m.text);
}
function fingerprint(state: DesktopIdentity): string | undefined {
  if (!state.turnKeys.length || state.turnKeys.some(k=>!k) || new Set(state.turnKeys).size!==state.turnKeys.length || !state.text) return;
  return hash([state.identity,state.turnKeys,state.text]);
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

    const delta=(policy ? policy+'\n\n' : '')+latest.text;
    const inputTokens=estimateTokens(delta);
    const fp=fingerprint(state);
    const prior=this.session;
    const matching=allowReuse && prior && fp && prior.scope===scope && prior.identity===fp &&
      prior.prefix===hash(transcript.slice(0,-1));
    const observed=matching&&budget.adaptive?Math.ceil(prior.lastOutput*1.25):0;
    const responseReserve=Math.max(budget.reserve,Math.min(Math.floor(budget.limit/3),observed));
    const ceiling=rotationCeiling(budget.limit,budget.threshold,responseReserve);
    if(matching && prior.used+inputTokens<=ceiling)return {prompt:delta,reuse:true,inputTokens,estimatedUsed:prior.used+inputTokens,omitted:0,reason:'verified-prefix',responseReserve,inputCeiling:ceiling};
    // A large current request may consume the rotation margin on a fresh chat,
    // but never the response reserve. No silent truncation of the current request.
    const freshCeiling=Math.min(budget.limit-responseReserve,Math.max(ceiling,inputTokens+128));
    const packed=compactContext(transcript,freshCeiling,policy);
    return {prompt:packed.prompt,reuse:false,inputTokens:estimateTokens(packed.prompt),estimatedUsed:estimateTokens(packed.prompt),omitted:packed.omitted,
      reason:matching?'context-budget':'new-or-unverified-session',responseReserve,inputCeiling:freshCeiling};
  }
  /** Adopt newly observed messages appended to the same verified Desktop thread. */
  adoptExternal(scope:string,state:DesktopIdentity,external:readonly {turnKey:string;role:'user'|'assistant';text:string}[]):boolean{
    const prior=this.session;
    if(!prior||prior.scope!==scope||prior.pageIdentity!==state.identity||!prior.turnKeys.length)return false;
    const anchor=prior.turnKeys.at(-1);
    const anchorIndex=anchor?state.turnKeys.indexOf(anchor):-1;
    if(anchorIndex<0)return false;
    const appendedKeys=state.turnKeys.slice(anchorIndex+1);
    if(!appendedKeys.length)return false;
    const allowed=new Set(appendedKeys);
    const additions=external.filter(message=>allowed.has(message.turnKey)).map(message=>({role:message.role,text:cleanUserPrompt(message.text)})).filter(message=>message.text);
    if(!additions.length||appendedKeys.some(key=>!external.some(message=>message.turnKey===key)))return false;
    const transcript=[...prior.transcript,...additions];
    const fp=fingerprint(state);
    if(!fp)return false;
    this.session={...prior,identity:fp,pageIdentity:state.identity,turnKeys:[...state.turnKeys],transcript,
      prefix:hash(transcript),used:prior.used+estimateTokens(additions.map(message=>message.text).join('\n\n'))};
    return true;
  }
  commit(scope:string,messages:readonly TranscriptMessage[],state:DesktopIdentity,plan:ContextPlan,answer:string):void{
    const fp=fingerprint(state);
    const lastOutput=estimateTokens(answer);
    const transcript=[...normalized(messages),{role:'assistant' as const,text:cleanUserPrompt(answer)}];
    const used=(plan.reuse?this.session?.used??0:0)+plan.inputTokens+lastOutput;
    this.session=fp?{scope,identity:fp,pageIdentity:state.identity,turnKeys:[...state.turnKeys],transcript,
      prefix:hash(transcript),used,lastOutput}:undefined;
  }
  invalidate():void{this.session=undefined;}
}
