import { execFile, execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { CdpClient, getChatGptTarget } from './cdp';
import { inspectResponse, ResponseTracker, type ResponseSnapshot } from './response';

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

async function openModelPicker(client: CdpClient): Promise<void> {
  await pressEscape(client);
  await sleep(200);

  const point = await client.evaluate<Point | null>(`(() => {
    const buttons = Array.from(document.querySelectorAll('button')).filter(button =>
      /выбрать модель chatgpt|select chatgpt model/i.test(button.getAttribute('aria-label') || '')
    );
    const button = buttons[buttons.length - 1];
    if (!button) return null;
    button.scrollIntoView({ block: 'center' });
    const rect = button.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  })()`);

  if (!point) {
    throw new Error('ChatGPT model picker button was not found.');
  }

  await clickPoint(client, point);

  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const ready = await client.evaluate<boolean>(`Array.from(document.querySelectorAll('[role="menu"]')).some(menu =>
      /GPT-6\\.2|GPT-6|GPT-5\\.6 Sol/i.test(menu.innerText || '')
    )`);
    if (ready) {
      return;
    }
    await sleep(200);
  }
  throw new Error('ChatGPT model picker did not open.');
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
    option.scrollIntoView({block:'nearest'});
    option.click();
    return true;
  })()`);
  if (!clicked) throw Error('ChatGPT model "' + label + '" was not uniquely found in the picker.');
  await sleep(500);
}

export async function ensureModelAndEffort(client: CdpClient, label: string, level: ReasoningLevel = 2): Promise<void> {
  await openModelPicker(client);
  try {
    await selectModel(client,label);
    await openModelPicker(client);
    await setReasoning(client,level);
    const confirmed = await client.evaluate<boolean>(`Array.from(document.querySelectorAll('[role="menuitemradio"][aria-checked="true"]')).some(el =>
      !!el.getClientRects().length && (el.innerText || '').trim().split('\\n')[0].trim() === ${JSON.stringify(label)})`);
    if (!confirmed) throw Error('ChatGPT model selection could not be verified.');
  } finally {
    await pressEscape(client);
  }
}

export interface DesktopRequestOptions {
  readonly reasoningLevel?: ReasoningLevel;
  readonly timeoutMs?: number;
  readonly stream?: boolean;
  readonly onText?: (text: string) => void;
  readonly plan?: (mode: string, state: ResponseSnapshot) => {prompt:string;reuse:boolean};
  readonly onComplete?: (mode: string, state: ResponseSnapshot, answer: string) => void;
}
async function snapshot(client: CdpClient): Promise<ResponseSnapshot> {
  return client.evaluate<ResponseSnapshot>('(' + inspectResponse.toString() + ')()');
}

async function waitForAnswer(client: CdpClient, baseline: ResponseSnapshot, signal: AbortSignal,
    options: DesktopRequestOptions): Promise<string> {
  const deadline = Date.now() + (options.timeoutMs ?? 300_000);
  const tracker = new ResponseTracker(baseline.count, baseline.userCount, options.onText ?? (()=>{}), !!options.onText && options.stream !== false, baseline.turnKeys);
  while (Date.now() < deadline) {
    if (signal.aborted) throw Error('Cancelled.');
    const result = tracker.accept(await snapshot(client));
    if (result !== undefined) {
      if (options.onText && options.stream === false) options.onText(result);
      return result;
    }
    await sleep(750);
  }
  throw Error('ChatGPT answer did not complete before the timeout.');
}

export async function runChatGptUiPrompt(
  prompt: string,
  modelLabel: string,
  signal: AbortSignal,
  startNewChat = true,
  options: DesktopRequestOptions = {}
): Promise<string> {
  if (signal.aborted) throw new Error('Cancelled.');
  if (bridgeBusy) throw new Error('Another ChatGPT UI request is in progress.');
  bridgeBusy = true;
  let client: CdpClient | undefined;
  let submitted = false;
  try {
    client = await CdpClient.connect(DEBUG_PORT);
    const mode = await client.evaluate<string>(`(() => {
      const button = Array.from(document.querySelectorAll('button')).find(candidate =>
        /переключить режим|switch mode|current mode/i.test(candidate.getAttribute('aria-label') || '')
      );
      return button ? (button.getAttribute('aria-label') || '') : '';
    })()`);

    if (/codex/i.test(mode)) {
      throw new Error('ChatGPT app is in Codex mode. Switch it to ChatGPT mode and try again.');
    }

    if (!startNewChat && !options.plan) throw Error('Desktop requests require verified conversation reuse.');
    const before = await snapshot(client);
    if (before.streaming) throw Error('ChatGPT is already generating a response.');
    const draft = await client.evaluate<boolean>(`Array.from(document.querySelectorAll('.ProseMirror[contenteditable="true"]')).some(el => !!el.getClientRects().length && !!(el.innerText || '').trim())`);
    if (draft) throw Error('ChatGPT has an unsent draft; refusing to replace it.');
    const modeKey = /work/i.test(mode) ? 'work' : 'chat';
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

    const actualLabel = /work/i.test(mode) ? modelLabel :
      modelLabel === 'GPT-6.2 Sol' ? 'GPT-6.2' : modelLabel === 'GPT-6 Sol' ? 'GPT-6' : modelLabel;
    await ensureModelAndEffort(client, actualLabel, options.reasoningLevel);
    const baseline = await snapshot(client);
    if (baseline.streaming || !baseline.composerReady ||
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
