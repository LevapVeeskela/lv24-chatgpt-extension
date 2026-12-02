import { execFile, execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { CdpClient, getChatGptTarget } from './cdp';
import { normalizePickerModels, type DesktopMode, type DesktopCatalog } from './catalog';
import { inspectManualAction,type ManualAction } from './manual-action';
import { DesktopRequestStateError } from './request-state';
import { DesktopModeManager, inferPickerMode, parseScreenMode, type ModeOptions, type PickerEvidence } from './mode-manager';
import { inspectResponse, ResponseTracker, type ResponseSnapshot } from './response';
import { inspectConversation, type ConversationSnapshot } from './conversation';

const execFileAsync = promisify(execFile);
const DEBUG_PORT = 9222;
let bridgeBusy = false;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function runPowerShell(command: string): string | undefined {
  try {
    const output = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { encoding: 'utf8', windowsHide: true, timeout: 10_000 }
    ).trim();
    return output || undefined;
  } catch {
    return undefined;
  }
}

export function findChatGptExe(): string | undefined {
  const root = 'C:\\Program Files\\WindowsApps';
  try {
    const directories = fs
      .readdirSync(root)
      .filter(name => name.startsWith('OpenAI.Codex_'))
      .sort()
      .reverse();

    for (const directory of directories) {
      const candidate = path.join(root, directory, 'app', 'ChatGPT.exe');
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  } catch {
    // Access to WindowsApps can be restricted; PowerShell is the fallback.
  }

  const installLocation = runPowerShell(
    '(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation'
  );
  if (installLocation) {
    const candidate = path.join(installLocation, 'app', 'ChatGPT.exe');
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  const runningPath = runPowerShell(
    '(Get-Process ChatGPT -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1).Path'
  );
  if (runningPath && fs.existsSync(runningPath)) {
    return runningPath;
  }

  return undefined;
}

export async function isBridgeReady(): Promise<boolean> {
  try {
    await getChatGptTarget(DEBUG_PORT);
    return true;
  } catch {
    return false;
  }
}

export function isChatGptRunning(): boolean {
  return Boolean(runPowerShell('(Get-Process ChatGPT -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Id)'));
}

export async function waitForBridge(timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isBridgeReady()) {
      return;
    }
    await sleep(500);
  }
  throw new Error('ChatGPT app did not expose its debugging endpoint.');
}

export async function restartChatGptApp(): Promise<void> {
  if (bridgeBusy) throw new Error('Cannot restart while a ChatGPT UI request is in progress.');
  bridgeBusy = true;
  try {
    if (await isBridgeReady()) return;
    const exe = findChatGptExe();
    if (!exe) throw new Error('ChatGPT.exe was not found. Install or start the ChatGPT desktop app first.');
    await execFileAsync('taskkill', ['/IM', 'ChatGPT.exe', '/F']).catch(() => undefined);
    await sleep(3_000);
    const child = spawn(exe, [`--remote-debugging-port=${DEBUG_PORT}`], {
      detached: true, stdio: 'ignore', windowsHide: true
    });
    child.unref();
    await waitForBridge();
  } finally {
    bridgeBusy = false;
  }
}


interface Point {
  readonly x: number;
  readonly y: number;
}

async function clickPoint(client: CdpClient, point: Point): Promise<void> {
  await client.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: point.x,
    y: point.y,
    button: 'left',
    clickCount: 1
  });
  await client.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: point.x,
    y: point.y,
    button: 'left',
    clickCount: 1
  });
}

async function pressEscape(client: CdpClient): Promise<void> {
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
}

async function openModelPicker(client: CdpClient, onOpen?:()=>void): Promise<void> {
  const point = await client.evaluate<Point | null>("(() => {const b=Array.from(document.querySelectorAll(\'button\')).filter(b=>b.getClientRects().length&&/выбрать модель chatgpt|select chatgpt model/i.test(b.getAttribute(\'aria-label\')||\'\'));if(b.length!==1)return null;const r=b[0].getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
  if (!point) throw Error("ChatGPT model picker was not uniquely found.");
  onOpen?.();
  await clickPoint(client,point);
  const deadline=Date.now()+5000;
  while(Date.now()<deadline){
    const ready=await client.evaluate<boolean>("Array.from(document.querySelectorAll(\'[role=menu]\')).filter(m=>m.getClientRects().length&&m.querySelector(\'[data-model-picker-power-slider]\')&&m.querySelector(\'[role=menuitemradio]\')).length===1");
    if(ready)return;
    await sleep(200);
  }
  throw Error("ChatGPT model picker did not open.");
}

async function explicitMode(client:CdpClient){
 const label=await client.evaluate<string>("(() => {const b=Array.from(document.querySelectorAll('button')).filter(b=>b.getClientRects().length&&/переключить режим|switch mode|current mode/i.test(b.getAttribute('aria-label')||''));return b.length===1?b[0].getAttribute('aria-label')||'':'';})()");
 return parseScreenMode(label);
}

// Only inspect visible UI state; never read authentication or internal app stores.
async function navigationSafe(client:CdpClient,ownDraft?:string):Promise<boolean>{
 const state=await snapshot(client);
 if(state.streaming)return false;
 return client.evaluate<boolean>(`(() => {
  const visible=e=>e.getClientRects().length>0;
  const active=Array.from(document.querySelectorAll('[role=menu],[role=dialog],[role=alertdialog],[role=progressbar],[aria-busy=true]')).some(visible);
  if(active)return false;
  const buttons=Array.from(document.querySelectorAll('button')).filter(visible);
  if(buttons.some(b=>/^(?:Stop|Stop generating|Stop response|Interrupt|Cancel task|Cancel generation|Approve|Approve once|Allow once|Остановить|Остановить генерацию|Остановить ответ|Прервать|Отменить задачу|Одобрить|Разрешить один раз)$/i.test((b.getAttribute('aria-label')||b.innerText||'').trim())&&!b.disabled&&b.getAttribute('aria-disabled')!=='true'))return false;
  if(buttons.some(b=>/remove attachment|remove file|удалить вложение|удалить файл/i.test(b.getAttribute('aria-label')||'')))return false;
  const edits=Array.from(document.querySelectorAll('[contenteditable=true],textarea,input[type=text],input[type=search]')).filter(visible);
  const expected=${JSON.stringify(ownDraft?.replace(/\r\n/g,'\n').trim()??'')};
  let owned=0;
  for(const e of edits){
   const text=e.matches('.ProseMirror')&&Array.from(e.children).every(x=>x.tagName==='P')?Array.from(e.children).map(x=>x.textContent||'').join('\\n'):(e.value??e.innerText??'');
   if(!text.trim())continue;
   if(e.matches('.ProseMirror')&&expected&&text.replace(/\\r\\n/g,'\\n').trim()===expected){owned++;continue;}
   return false;
  }
  if(expected&&owned!==1)return false;
  return true;
 })()`);
}
async function readPicker(client:CdpClient):Promise<PickerEvidence>{
 const data=await client.evaluate<{rows:unknown;max:number}>("(() => {const m=Array.from(document.querySelectorAll('[role=menu]')).filter(e=>e.getClientRects().length&&e.querySelector('[data-model-picker-power-slider]'));if(m.length!==1)throw Error('Ambiguous picker');return {rows:Array.from(m[0].querySelectorAll('[role=menuitemradio]')).filter(e=>e.getClientRects().length).map(e=>({text:e.innerText,disabled:e.getAttribute('aria-disabled')==='true'||e.hasAttribute('disabled')})),max:Number(m[0].querySelector('[role=slider]')?.getAttribute('aria-valuemax'))};})()");
 if(![2,3].includes(data.max))throw Error('Unsupported reasoning slider.');
 return {models:normalizePickerModels(data.rows),reasoningMax:data.max};
}
async function inspectPicker(client:CdpClient,ownDraft?:string):Promise<PickerEvidence>{
 if(!await navigationSafe(client,ownDraft))throw Error('Desktop is busy or has a draft.');
 // Only dismiss a menu opened by this operation; do not dismiss user dialogs.
 let opened=false;
 try{await openModelPicker(client,()=>{opened=true;});return await readPicker(client);}
 finally{if(opened)await pressEscape(client).catch(()=>{});}
}
function modeManager(client:CdpClient,options:ModeOptions):DesktopModeManager{
 return new DesktopModeManager({
  explicitMode:()=>explicitMode(client),inspectPicker:draft=>inspectPicker(client,draft),safeToNavigate:()=>navigationSafe(client),
  async returnToChat(){
   const point=await client.evaluate<Point|null>("(() => {const b=Array.from(document.querySelectorAll('button')).filter(b=>b.getClientRects().length&&!b.disabled&&b.getAttribute('aria-disabled')!=='true'&&/^(Назад в ChatGPT|Back to ChatGPT)$/i.test((b.getAttribute('aria-label')||'').trim()));if(b.length!==1)return null;const r=b[0].getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
   if(!point||!await navigationSafe(client))return false;
   await clickPoint(client,point);return true;
  },
  async chooseMode(mode){
   if(!await navigationSafe(client))return false;
   const point=await client.evaluate<Point|null>("(() => {const b=Array.from(document.querySelectorAll('button')).filter(b=>b.getClientRects().length&&!b.disabled&&b.getAttribute('aria-disabled')!=='true'&&/переключить режим|switch mode|current mode/i.test(b.getAttribute('aria-label')||''));if(b.length!==1)return null;const r=b[0].getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
   if(!point)return false;
   await clickPoint(client,point);let selected=false;
   try{
    await sleep(350);
    const target=mode==='chat'?['ChatGPT']:['Work','ChatGPT Work'];
    const choice=await client.evaluate<Point|null>(`(() => {
     const menus=Array.from(document.querySelectorAll('[role=menu]')).filter(m=>m.getClientRects().length);
     if(menus.length!==1||menus[0].querySelector('[data-model-picker-power-slider]'))return null;
     const choices=Array.from(menus[0].querySelectorAll('[role=menuitem],[role=menuitemradio]')).filter(e=>e.getClientRects().length&&!e.hasAttribute('disabled')&&e.getAttribute('aria-disabled')!=='true'&&${JSON.stringify(target)}.includes((e.innerText||'').trim().split('\\n')[0].trim()));
     if(choices.length!==1)return null;
     const r=choices[0].getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`);
    if(!choice)return false;
    await clickPoint(client,choice);selected=true;return true;
   }finally{if(!selected)await pressEscape(client).catch(()=>{});}
  },
  async waitForMode(mode,signal){
   const deadline=Date.now()+8000;
   let stable=0;
   while(Date.now()<deadline){
    signal.throwIfAborted();
    const ready=await client.evaluate<boolean>("Array.from(document.querySelectorAll('button')).filter(b=>b.getClientRects().length&&/выбрать модель chatgpt|select chatgpt model/i.test(b.getAttribute('aria-label')||'')).length===1");
    if(await explicitMode(client)===mode&&ready&&(await snapshot(client)).composerReady){if(++stable>=3)return true;}else stable=0;
    await sleep(400);
   }
   if(options.autoDetectMode!==false){try{return inferPickerMode(await inspectPicker(client))===mode;}catch{}}
   return false;
  }
 },options);
}
export async function inspectDesktopCatalog():Promise<DesktopCatalog>{
 if(bridgeBusy)throw Error('Desktop bridge busy.');
 bridgeBusy=true;let client:CdpClient|undefined;
 try{
  client=await CdpClient.connect(DEBUG_PORT);
  const before=await explicitMode(client);
  if(before==='codex')throw Error('Desktop is in Codex mode.');
  const data=await inspectPicker(client);
  const after=await explicitMode(client);
  const inferred=inferPickerMode(data);
  const mode=after??inferred;
  if(!mode||mode==='codex'||before&&before!==mode||inferred&&inferred!==mode)throw Error('Desktop mode could not be verified.');
  if((mode==='chat'&&data.reasoningMax!==2)||(mode==='work'&&data.reasoningMax!==3))throw Error('Reasoning range conflicts with mode.');
  return {mode,models:[...data.models],reasoningMax:data.reasoningMax,checkedAt:Date.now()};
 }finally{client?.close();bridgeBusy=false;}
}
export type ReasoningLevel = 'current' | 0 | 1 | 2 | 3;
async function setReasoning(client: CdpClient, level: ReasoningLevel): Promise<void> {
  if (level === 'current') return;
  const slider = await client.evaluate<{ points: Point[]; value: number; min: number; max: number } | null>(`(() => {
    const root = document.querySelector('[data-model-picker-power-slider]');
    const thumb = root?.querySelector('[role="slider"]');
    if (!root || !thumb) return null;
    const points = Array.from(root.querySelectorAll('[class*="TickRail"] > span')).map(el => {
      const rect = el.getBoundingClientRect();
      return { x:rect.x+rect.width/2,y:rect.y+rect.height/2 };
    });
    return {points, value:Number(thumb.getAttribute('aria-valuenow')), min:Number(thumb.getAttribute('aria-valuemin')), max:Number(thumb.getAttribute('aria-valuemax'))};
  })()`);
  if (!slider || slider.min !== 0 || ![2,3].includes(slider.max) || slider.points.length !== slider.max+1 || level > slider.max) {
    throw Error('ChatGPT reasoning slider has an unsupported layout.');
  }
  if (slider.value !== level) {
    await clickPoint(client, slider.points[level]);
    await sleep(400);
  }
  const actual = await client.evaluate<number>(`Number(document.querySelector('[data-model-picker-power-slider] [role="slider"]')?.getAttribute('aria-valuenow'))`);
  if (actual !== level) throw Error('ChatGPT reasoning slider did not confirm level ' + level + '.');
}

async function selectModel(client: CdpClient, label: string): Promise<void> {
  const clicked = await client.evaluate<boolean>(`(() => {
    const menu = Array.from(document.querySelectorAll('[role="menu"]')).find(candidate =>
      !!candidate.getClientRects().length && !!candidate.querySelector('[data-model-picker-power-slider]'));
    const options = Array.from((menu || document).querySelectorAll('[role="menuitemradio"]')).filter(el => !!el.getClientRects().length);
    const matches = options.filter(candidate => {
      const title = (candidate.innerText || '').trim().split('\\n')[0].trim();
      return title === ${JSON.stringify(label)} || (candidate.getAttribute('aria-label') || '').trim() === ${JSON.stringify(label)};
    });
    if (matches.length !== 1) return false;
    const option = matches[0];
    if (option.getAttribute('aria-disabled')==='true'||option.hasAttribute('disabled')) return false;
    option.scrollIntoView({block:'nearest'});
    option.click();
    return true;
  })()`);
  if (!clicked) throw Error('ChatGPT model "' + label + '" was not uniquely found in the picker.');
  await sleep(500);
}

export async function ensureModelAndEffort(client: CdpClient, label: string, level: ReasoningLevel = 2, mode?:DesktopMode): Promise<void> {
  let opened=false;
  if(!await navigationSafe(client))throw Error('Desktop is busy before model selection.');
  try {
    await openModelPicker(client,()=>{opened=true;});
    if(mode&&(await readPicker(client)).reasoningMax!==(mode==='chat'?2:3))throw Error('Model picker mode conflicts with requested mode.');
    await selectModel(client,label);
    await pressEscape(client);opened=false;
    await sleep(200);
    if(!await navigationSafe(client))throw Error('Desktop became busy during model selection.');
    await openModelPicker(client,()=>{opened=true;});
    if(mode&&(await readPicker(client)).reasoningMax!==(mode==='chat'?2:3))throw Error('Model picker mode changed.');
    await setReasoning(client,level);
    const confirmed = await client.evaluate<boolean>(`Array.from(document.querySelectorAll('[role="menuitemradio"][aria-checked="true"]')).some(el =>
      !!el.getClientRects().length && (el.innerText || '').trim().split('\\n')[0].trim() === ${JSON.stringify(label)})`);
    if (!confirmed) throw Error('ChatGPT model selection could not be verified.');
  } finally {
    if(opened)await pressEscape(client);
  }
}

/** Explicit navigation diagnostic; does not submit a prompt. */
export async function prepareDesktopMode(mode:DesktopMode,options:ModeOptions,signal:AbortSignal):Promise<DesktopMode>{
 if(bridgeBusy)throw Error('Desktop bridge busy.');
 bridgeBusy=true;let client:CdpClient|undefined;
 try{client=await CdpClient.connect(DEBUG_PORT);return await modeManager(client,options).ensure(mode,signal);}
 finally{client?.close();bridgeBusy=false;}
}

export interface DesktopRequestOptions extends ModeOptions {
  readonly expectedMode?: DesktopMode;
  readonly reasoningLevel?: ReasoningLevel;
  readonly timeoutMs?: number;
  readonly stream?: boolean;
  readonly onText?: (text: string) => void;
  readonly onUserAction?: (kind:ManualAction) => void;
  readonly onStalled?:(state:ResponseSnapshot)=>void;
  readonly plan?: (mode: string, state: ResponseSnapshot) => {prompt:string;reuse:boolean};
  readonly onComplete?: (mode: string, state: ResponseSnapshot, answer: string) => void;
}
async function snapshot(client: CdpClient): Promise<ResponseSnapshot> {
  return client.evaluate<ResponseSnapshot>('(' + inspectResponse.toString() + ')()');
}

/** Read-only conversation capture; never navigates, types or sends. */
async function readConversation(connect:()=>Promise<CdpClient>):Promise<ConversationSnapshot|undefined>{
  if(bridgeBusy)return undefined;
  bridgeBusy=true;
  let client:CdpClient|undefined;
  try{
    client=await connect();
    return await client.evaluate<ConversationSnapshot>('('+inspectConversation.toString()+')()');
  }finally{
    client?.close();
    bridgeBusy=false;
  }
}
export function readDesktopConversationIfIdle():Promise<ConversationSnapshot|undefined>{
  return readConversation(()=>CdpClient.connect(DEBUG_PORT));
}
export function readChatGptWebConversationIfIdle(port:number):Promise<ConversationSnapshot|undefined>{
  return readConversation(()=>CdpClient.connectWeb(port));
}

async function waitForAnswer(client: CdpClient, baseline: ResponseSnapshot, signal: AbortSignal,
    options: DesktopRequestOptions): Promise<string> {
  const deadline = Date.now() + (options.timeoutMs ?? 900_000);
  const tracker = new ResponseTracker(baseline.count, baseline.userCount, options.onText ?? (()=>{}), !!options.onText && options.stream !== false, baseline.turnKeys,true);
  const notified=new Set<ManualAction>();
  let waiting:ManualAction|undefined;
  let lastProgress=Date.now(),lastText='',stalled=false;
  while (Date.now() < deadline) {
    if (signal.aborted) throw Error('Cancelled.');
    const state=await snapshot(client);
    tracker.validate(state);
    const action=await client.evaluate<ManualAction|undefined>('('+inspectManualAction.toString()+')('+String(state.turnKeys.length===baseline.turnKeys.length+1)+')');
    if(action==='mode-choice'||action==='dialog'){
      waiting=action;
      if(!notified.has(action)){notified.add(action);options.onUserAction?.(action);}
      // Do not confirm, resend or switch modes while the service requires a decision.
      lastProgress=Date.now();await sleep(750);continue;
    }
    waiting=undefined;
    if(state.text!==lastText){lastText=state.text;lastProgress=Date.now();}
    if(!stalled&&Date.now()-lastProgress>=45000){stalled=true;options.onStalled?.(state);}
    const result = tracker.accept(state);
    if (result !== undefined) {
      if (options.onText && options.stream === false) options.onText(result);
      return result;
    }
    await sleep(750);
  }
  if(waiting)throw Error('ChatGPT is waiting for manual confirmation. Review the existing conversation; no request was replayed.');
  throw Error('ChatGPT Desktop did not deliver a verified completed response before the timeout. If the web chat has an answer, check synchronization in the existing conversation. No request was replayed.');
}

export async function runChatGptUiPrompt(
  prompt: string,
  modelLabel: string,
  signal: AbortSignal,
  startNewChat = true,
  options: DesktopRequestOptions = {}
): Promise<string> {
  if (signal.aborted) throw new Error('Cancelled.');
  if (bridgeBusy) throw new DesktopRequestStateError('busy');
  bridgeBusy = true;
  let client: CdpClient | undefined;
  let submitted = false;
  try {
    client = await CdpClient.connect(DEBUG_PORT);
    if ((await snapshot(client)).streaming) throw new DesktopRequestStateError('busy');
    const manager=modeManager(client,options);
    const modeKey=await manager.ensure(options.expectedMode,signal);

    if (!startNewChat && !options.plan) throw Error('Desktop requests require verified conversation reuse.');
    const menuOpen=await client.evaluate<boolean>("Array.from(document.querySelectorAll('[role=menu],[role=dialog],[role=alertdialog]')).some(e=>e.getClientRects().length>0)");
    if(menuOpen)throw Error('Close open ChatGPT menus or dialogs before sending.');
    const before = await snapshot(client);
    if (before.streaming) throw new DesktopRequestStateError('busy');
    const draft = await client.evaluate<boolean>(`Array.from(document.querySelectorAll('.ProseMirror[contenteditable="true"]')).some(el => !!el.getClientRects().length && !!(el.innerText || '').trim())`);
    if (draft) throw Error('ChatGPT has an unsent draft; refusing to replace it.');
    const plan = options.plan?.(modeKey,before);
    if (plan) { prompt = plan.prompt; startNewChat = !plan.reuse; }
    if (startNewChat) {
      const clicked = await client.evaluate<boolean>(`(() => {
        const buttons = Array.from(document.querySelectorAll('button')).filter(b=>!!b.getClientRects().length);
        const button = buttons.find(candidate =>
          /^(Новый чат|New chat)$/i.test((candidate.getAttribute('aria-label') || '').trim()) ||
          (/^(Новый чат|New chat)$/i.test((candidate.innerText || '').trim()) && !candidate.closest('[role="menu"]')));
        if (!button) return false;
        button.click();
        return true;
      })()`);
      if (!clicked) throw new Error('New chat button not found; refusing to reuse an unknown conversation.');
      await sleep(900);
    }

    const actualLabel = options.expectedMode || modeKey==='work' ? modelLabel :
      modelLabel === 'GPT-6.2 Sol' ? 'GPT-6.2' : modelLabel === 'GPT-6 Sol' ? 'GPT-6' : modelLabel;
    await manager.confirm(modeKey);
    await ensureModelAndEffort(client, actualLabel, options.reasoningLevel,modeKey);
    await manager.confirm(modeKey);
    const baseline = await snapshot(client);
    if (baseline.streaming) throw new DesktopRequestStateError('busy');
    if (!baseline.composerReady ||
        (startNewChat && (baseline.count !== 0 || baseline.userCount !== 0)) ||
        (!startNewChat && (baseline.count!==before.count || baseline.userCount!==before.userCount ||
          baseline.identity!==before.identity || baseline.text!==before.text ||
          JSON.stringify(baseline.turnKeys)!==JSON.stringify(before.turnKeys)))) throw Error('Could not verify the expected idle ChatGPT conversation.');
    if (signal.aborted) throw new Error('Cancelled.');
    const focused = await client.evaluate<boolean>(`(() => {
      const candidates = Array.from(document.querySelectorAll('.ProseMirror[contenteditable="true"]')).filter(el=>!!el.getClientRects().length);
      const element = candidates.length === 1 ? candidates[0] : null;
      if (!element || (element.innerText || '').trim()) return false;
      element.focus();
      const range = document.createRange();
      range.selectNodeContents(element);
      range.collapse(false);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return document.activeElement === element;
    })()`);

    if (!focused) {
      throw new Error('ChatGPT composer was not found.');
    }

    if (signal.aborted) throw new Error('Cancelled.');
    await client.send('Input.insertText', { text: prompt });
    await sleep(400);
    if (signal.aborted) throw new Error('Cancelled.');
    const verified = await client.evaluate<boolean>(`(() => {
      const composer = document.activeElement;
      return !!composer && composer.matches('.ProseMirror[contenteditable="true"]') &&
        Array.from(composer.children).every(el=>el.tagName==='P') &&
        Array.from(composer.children).map(el=>el.textContent || '').join('\\n').replace(/\\r\\n/g,'\\n').trim() === ${JSON.stringify(prompt.replace(/\r\n/g,'\n').trim())};
    })()`);
    if (!verified) throw Error('ChatGPT composer content did not match the requested prompt; not submitted.');
    await manager.confirm(modeKey,prompt);
    const stillVerified=await client.evaluate<boolean>(`(() => {const editors=Array.from(document.querySelectorAll('.ProseMirror[contenteditable=true]')).filter(e=>e.getClientRects().length);if(editors.length!==1)return false;const e=editors[0];return Array.from(e.children).every(x=>x.tagName==='P')&&Array.from(e.children).map(x=>x.textContent||'').join('\\n').replace(/\\r\\n/g,'\\n').trim()===${JSON.stringify(prompt.replace(/\r\n/g,'\n').trim())};})()`);
    if(!stillVerified)throw Error('Composer changed during mode verification; not submitted.');
    const sendPoint = await client.evaluate<Point | null>(`(() => {
      const buttons = Array.from(document.querySelectorAll('button')).filter(b=>!!b.getClientRects().length &&
        /^(Send|Send message|Отправить|Отправить сообщение)$/i.test((b.getAttribute('aria-label') || '').trim()) && !b.disabled && b.getAttribute('aria-disabled') !== 'true');
      if (buttons.length!==1) return null;
      const r=buttons[0].getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`);
    if (!sendPoint) throw Error('ChatGPT send button is unavailable or disabled. Check that ChatGPT Work is ready and a project is selected if required. The prompt was not submitted.');
    if (signal.aborted) throw Error('Cancelled.');

    submitted = true;
    await clickPoint(client,sendPoint);
    const answer = await waitForAnswer(client, baseline, signal, options);
    submitted = false;
    if (options.onComplete) {
      const final = await snapshot(client).catch(()=>undefined);
      if (final && final.text===answer && final.count===baseline.count+1 && final.turnKeys.length===baseline.turnKeys.length+1 &&
          baseline.turnKeys.every((key,i)=>final.turnKeys[i]===key) && !final.streaming) options.onComplete(modeKey,final,answer);
    }
    return answer;
  } catch(error) {
    // Sending is not transactional. Even a failed click can have reached the app.
    if (submitted && !signal.aborted) throw new DesktopRequestStateError('submission-uncertain',error);
    throw error;
  } finally {
    if (submitted && client && signal.aborted) {
      // Stop only a conversation with the exact submitted user message. If the
      // renderer does not expose that identity, cancel locally instead.
      await client.evaluate<boolean>(`(() => {
        const users = Array.from(document.querySelectorAll('[data-message-author-role="user"]')).filter(el=>!!el.getClientRects().length);
        if (users.length!==1 || (users[0].innerText||'').replace(/\\r\\n/g,'\\n').trim() !== ${JSON.stringify(prompt.replace(/\r\n/g,'\n').trim())}) return false;
        const buttons = Array.from(document.querySelectorAll('button')).filter(b => !!b.getClientRects().length && /^(Stop|Stop generating|Stop response|Остановить|Остановить генерацию|Остановить ответ)$/i.test((b.getAttribute('aria-label') || '').trim()));
        if (buttons.length!==1) return false;
        buttons[0].click();
        return true;
      })()`).catch(() => false);
    }
    client?.close();
    bridgeBusy = false;
  }
}
