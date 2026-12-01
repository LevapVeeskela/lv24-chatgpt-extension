import { parseDesktopMode, type DesktopMode, type PickerModel } from './catalog';

export type ScreenMode=DesktopMode|'codex';
export interface PickerEvidence { models:readonly PickerModel[]; reasoningMax:number }
export interface ModeAdapter {
  explicitMode():Promise<ScreenMode|undefined>;
  inspectPicker(ownDraft?:string):Promise<PickerEvidence>;
  safeToNavigate():Promise<boolean>;
  returnToChat():Promise<boolean>;
  chooseMode(mode:DesktopMode):Promise<boolean>;
  waitForMode(mode:DesktopMode,signal:AbortSignal):Promise<boolean>;
}
export interface ModeOptions { autoDetectMode?:boolean; autoSwitchMode?:boolean; autoNavigateHome?:boolean }
export function parseScreenMode(label:string):ScreenMode|undefined{
  if(typeof label!=='string')return undefined;
  return parseDesktopMode(label)??(label.trim().split(/[:：]/).at(-1)?.trim().toLowerCase()==='codex'?'codex':undefined);
}
/** Fallback only for a recognizable, noncontradictory live model picker.
 * Slider range alone is not treated as a mode identifier. */
export function inferPickerMode(evidence:PickerEvidence):DesktopMode|undefined{
  const labels=evidence.models.map(m=>m.label);
  const chat=labels.some(l=>l==='GPT-6.2'||l==='GPT-6');
  const work=labels.some(l=>/^GPT-(?:6(?:\.2|\.1)?|5\.6) (?:Astra|Luna|Terra|Sol)$/.test(l)&&l!=='GPT-5.6 Sol');
  if(chat&&!work&&evidence.reasoningMax===2)return 'chat';
  if(work&&!chat&&evidence.reasoningMax===3)return 'work';
  return undefined;
}
export class DesktopModeManager {
  constructor(private readonly adapter:ModeAdapter,private readonly options:ModeOptions={}){}
  async detect(ownDraft?:string):Promise<ScreenMode|undefined>{
    const explicit=await this.adapter.explicitMode();
    if(explicit||this.options.autoDetectMode===false)return explicit;
    try{return inferPickerMode(await this.adapter.inspectPicker(ownDraft));}catch{return undefined;}
  }
  async ensure(expected:DesktopMode|undefined,signal:AbortSignal):Promise<DesktopMode>{
    signal.throwIfAborted();
    let mode=await this.detect();
    signal.throwIfAborted();
    if((mode==='chat'||mode==='work')&&(!expected||expected===mode))return mode;
    if(!expected||!this.options.autoSwitchMode)throw Error('Desktop mode is unknown or mismatched. Select the requested ChatGPT or Work mode before sending.');
    if(!await this.adapter.safeToNavigate())throw Error('Desktop mode change blocked: active operation, draft, dialog or unverified idle state.');
    signal.throwIfAborted();
    // A known mode menu is authoritative; try it before return navigation.
    if(mode&&await this.adapter.chooseMode(expected)){
      if(!await this.adapter.waitForMode(expected,signal))throw Error('Desktop mode switch could not be verified.');
      signal.throwIfAborted();return expected;
    }
    // A return control can expose a top-level menu without changing the mode.
    // Do not assume that clicking it has selected ChatGPT.
    if((mode===undefined||mode==='codex')&&this.options.autoNavigateHome){
      signal.throwIfAborted();
      if(!await this.adapter.safeToNavigate())throw Error('Desktop became busy before return navigation.');
      if(await this.adapter.returnToChat()){
        if(await this.adapter.waitForMode(expected,signal)){signal.throwIfAborted();return expected;}
        mode=await this.detect();
        signal.throwIfAborted();
        if(mode&&await this.adapter.safeToNavigate()&&await this.adapter.chooseMode(expected)&&await this.adapter.waitForMode(expected,signal))return expected;
        throw Error('Desktop mode could not be verified after return navigation.');
      }
    }
    throw Error('Requested Desktop mode is not available in the current mode menu. Return manually if necessary.');
  }
  async confirm(expected:DesktopMode,ownDraft?:string):Promise<void>{
    if(await this.detect(ownDraft)!==expected)throw Error('Desktop mode changed or could not be verified. No request was submitted.');
  }
}
