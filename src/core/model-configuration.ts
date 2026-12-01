import type * as vscode from 'vscode';
import { contextChoices, labelTokens, reserveFor, validContext } from './context-window-registry';
import type { DesktopMode } from '../ui/catalog';
export type ReasoningChoice='inherit'|'current'|'0'|'1'|'2'|'3';
export interface DesktopSelection { context?:number; reserve?:number; reasoning?:ReasoningChoice }
/** Structural subset of VS Code's chatProvider proposal. Older hosts ignore metadata. */
type Choice = {type:'string'|'number';title:string;enum:readonly (number|string)[];enumItemLabels:string[];enumDescriptions?:string[];default:number|string;group:string};
export interface ModelInfo extends vscode.LanguageModelChatInformation {
 readonly maxContextWindowTokens?:number;
 readonly configurationSchema?:{properties:Record<string,Choice>};
}
export function reasoningChoices(mode:DesktopMode):ReasoningChoice[]{return ['inherit','current','0','1','2',...(mode==='work'?['3' as const]:[])];}
export function reasoningLabel(value:ReasoningChoice,mode:DesktopMode):string{
 if(value==='inherit')return 'Use LV24 setting';
 if(value==='current')return 'Keep Desktop selection';
 return ({'0':'Instant / position 0','1':'Medium / position 1','2':'High / position 2','3':'Extra High / position 3'} as const)[value]+(mode==='work'?' (Work)':'');
}
export function desktopConfiguration(mode:DesktopMode,base:number){
 const values=contextChoices(base);
 const levels=reasoningChoices(mode);
 // The native contextSize option is the input allowance; LV24 adds its own
 // response reserve. A separate preset key would not drive the native tokens UI.
 const reserve=reserveFor(base);
 const input=(total:number)=>total-reserve;
 return {
  maxContextWindowTokens:Math.max(...values),
  maxInputTokens:Math.max(...values.map(input)),
  maxOutputTokens:reserveFor(base),
  configurationSchema:{properties:{
   contextSize:{type:'number' as const,title:'Context Size (LV24 estimate)',enum:values.map(input),
    enumItemLabels:values.map(v=>labelTokens(v)+' total'),enumDescriptions:values.map(v=>labelTokens(input(v))+' estimated input; not a verified model limit'),
    default:input(base),group:'tokens'},
   reasoningEffort:{type:'string' as const,title:'Thinking Effort',enum:levels,enumItemLabels:levels.map(v=>reasoningLabel(v,mode)),default:'inherit',group:'navigation'}
  }}
 };
}
export function resolveDesktopSelection(options:unknown,mode:DesktopMode,base:number):DesktopSelection{
 const o=options&&typeof options==='object'?options as Record<string,unknown>:{};
 const config=o.modelConfiguration&&typeof o.modelConfiguration==='object'?o.modelConfiguration as Record<string,unknown>:{};
 const legacy=o.modelOptions&&typeof o.modelOptions==='object'?o.modelOptions as Record<string,unknown>:{};
 const input=config.contextSize??legacy.contextSize;
 const reasoning=config.reasoningEffort??legacy.reasoningEffort;
 const selection:DesktopSelection={};
 if(input!==undefined){
  const reserve=reserveFor(base);
  const total=contextChoices(base).find(v=>v-reserve===input);
  if(total===undefined||!validContext(total))throw Error('Invalid LV24 context preset. Select a valid context size.');
  selection.context=total;selection.reserve=reserve;
 }
 if(reasoning!==undefined){
  if(typeof reasoning!=='string'||!reasoningChoices(mode).includes(reasoning as ReasoningChoice))throw Error('Unsupported reasoning level for this Desktop mode.');
  selection.reasoning=reasoning as ReasoningChoice;
 }
 return selection;
}
