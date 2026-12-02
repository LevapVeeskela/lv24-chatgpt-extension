import { cleanUserPrompt, type TranscriptMessage } from '../ui/prompt';

export type { TranscriptMessage };
export interface ExternalTranscriptMessage { readonly role:'user'|'assistant'; readonly text:string; }

/** Insert externally observed turns before the current Copilot request, without duplicating exact history. */
export function mergeConversationTranscript(base:readonly TranscriptMessage[],pending:readonly ExternalTranscriptMessage[]):TranscriptMessage[]{
  if(!pending.length)return [...base];
  const keyOf=(message:Pick<TranscriptMessage,'role'|'text'>)=>message.role+'\u0000'+cleanUserPrompt(message.text);
  const known=new Set(base.map(keyOf));
  const additions:TranscriptMessage[]=[];
  for(const message of pending){
    const text=cleanUserPrompt(message.text);
    if(!text)continue;
    const candidate:TranscriptMessage={role:message.role,text};
    const key=keyOf(candidate);
    if(known.has(key))continue;
    known.add(key);
    additions.push(candidate);
  }
  if(!additions.length)return [...base];
  const latest=base.at(-1);
  return latest?[...base.slice(0,-1),...additions,latest]:[...base,...additions];
}