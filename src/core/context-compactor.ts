import { buildPrompt, type TranscriptMessage } from '../ui/prompt';
import { estimateTokens } from './token-budget';

export function compactContext(messages: readonly TranscriptMessage[], max: number, policy: string): {prompt:string;omitted:number} {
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
  // Keep adjacent user/assistant exchanges together when possible.
  const groups:TranscriptMessage[][]=[];
  for(const entry of history){
    if(entry.role==='user'||!groups.length)groups.push([entry]);
    else groups.at(-1)!.push(entry);
  }
  for(let i=groups.length-1;i>=0;i--){
    const candidate=[...groups[i],...selected];
    if(estimateTokens(make(candidate,history.length-candidate.length))>max)break;
    selected.unshift(...groups[i]);
  }
  // A very large last exchange must not erase a small recent assistant result.
  if(!selected.length&&history.length){
    const tail=history.at(-1)!;
    if(estimateTokens(make([tail],history.length-1))<=max)selected.push(tail);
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
      excerpts.set(entry,{role:entry.role,text:'[Partial earlier entry; middle omitted] '+Array.from(entry.text).slice(0,head).join('')+' … '+Array.from(entry.text).slice(-tail).join('')});
      if(estimateTokens(make(withExcerpts(),omitted))<=max)break;
      excerpts.delete(entry);
    }
  }
  const prompt=make(withExcerpts(),omitted);
  if(estimateTokens(prompt)>max)throw Error('Current request leaves no room for the context handoff marker.');
  return {prompt,omitted};
}
