import { execFile, execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { CdpClient, getChatGptTarget } from './cdp';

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

interface AssistantState {
  readonly count: number;
  readonly text: string;
  readonly streaming: boolean;
  readonly ready: boolean;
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

async function setReasoningHigh(client: CdpClient): Promise<void> {
  const slider = await client.evaluate<{ point: Point; value: string } | null>(`(() => {
    const root = document.querySelector('[data-model-picker-power-slider]');
    if (!root) return null;
    const track = root.querySelector('[data-orientation="horizontal"]') || root;
    const rect = track.getBoundingClientRect();
    const thumb = root.querySelector('[role="slider"]');
    return {
      point: { x: rect.right - 10, y: rect.top + rect.height / 2 },
      value: thumb ? (thumb.getAttribute('aria-valuenow') || '') : ''
    };
  })()`);

  if (!slider) {
    throw new Error('ChatGPT reasoning slider was not found.');
  }

  if (slider.value === '2') {
    return;
  }

  await clickPoint(client, slider.point);
  await sleep(400);

  const value = await client.evaluate<string>(`(() => {
    const root = document.querySelector('[data-model-picker-power-slider]');
    const thumb = root ? root.querySelector('[role="slider"]') : null;
    return thumb ? (thumb.getAttribute('aria-valuenow') || '') : '';
  })()`);

  if (value !== '2') {
    throw new Error(`Could not set ChatGPT reasoning effort to High (value=${value || 'unknown'}).`);
  }
}

async function selectModel(client: CdpClient, label: string): Promise<void> {
  const clicked = await client.evaluate<boolean>(`(() => {
    const menu = Array.from(document.querySelectorAll('[role="menu"]')).find(candidate =>
      /GPT-6\\.2|GPT-6|GPT-5\\.6 Sol/i.test(candidate.innerText || '')
    );
    if (!menu) return false;
    const options = Array.from(menu.querySelectorAll('[role="menuitemradio"]'));
    const option = options.find(candidate => {
      const title = (candidate.innerText || '').trim().split('\\n')[0].trim();
      return title === ${JSON.stringify(label)} || (candidate.getAttribute('aria-label') || '').trim() === ${JSON.stringify(label)};
    });
    if (!option) return false;
    option.scrollIntoView({ block: 'nearest' });
    option.click();
    return true;
  })()`);

  if (!clicked) {
    throw new Error(`ChatGPT model "${label}" was not found in the model picker.`);
  }

  await sleep(800);
}

export async function ensureModelAndEffort(client: CdpClient, label: string): Promise<void> {
  await openModelPicker(client);
  await setReasoningHigh(client);
  await selectModel(client, label);
}

async function waitForAnswer(client: CdpClient, startCount: number, signal: AbortSignal): Promise<string> {
  const deadline = Date.now() + 5 * 60_000;
  let lastText = '';
  let stablePolls = 0;

  while (Date.now() < deadline) {
    if (signal.aborted) {
      throw new Error('Cancelled.');
    }

    let state: AssistantState;
    try {
      state = await client.evaluate<AssistantState>(`(() => {
        const bodies = Array.from(document.querySelectorAll('[data-response-body]'));
        const last = bodies[bodies.length - 1];
        const stop = Array.from(document.querySelectorAll('button')).some(button => {
          const label = (button.getAttribute('aria-label') || '') + ' ' + (button.innerText || '');
          return /останов|stop/i.test(label);
        });
        return {
          count: bodies.length,
          text: last ? (() => {
            const render = node => {
              if (node.nodeType === 3) return node.textContent || '';
              if (node.nodeType !== 1) return '';
              const tag = node.tagName.toLowerCase();
              if (['button', 'svg', 'script', 'style'].includes(tag)) return '';
              const children = () => Array.from(node.childNodes).map(render).join('');
              if (tag === 'pre') {
                const code = node.querySelector('code');
                const text = (code || node).innerText || '';
                const fence = String.fromCharCode(96).repeat(Math.max(3, ...Array.from(text.matchAll(/\\x60+/g), m => m[0].length + 1)));
                return '\\n\\n' + fence + '\\n' + text + '\\n' + fence + '\\n\\n';
              }
              if (tag === 'table') {
                const rows = Array.from(node.querySelectorAll('tr')).map(row => Array.from(row.querySelectorAll('th,td')).map(cell => render(cell).trim().replace(/\\|/g, '\\\\|').replace(/\\s*\\n\\s*/g, ' ')));
                if (!rows.length) return '';
                const line = row => '| ' + row.join(' | ') + ' |';
                return '\\n\\n' + [line(rows[0]), line(rows[0].map(() => '---')), ...rows.slice(1).map(line)].join('\\n') + '\\n\\n';
              }
              const value = children();
              if (tag === 'br') return '\\n';
              if (tag === 'strong' || tag === 'b') return '**' + value + '**';
              if (tag === 'em' || tag === 'i') return '*' + value + '*';
              if (/^h[1-6]$/.test(tag)) return '\\n\\n' + '#'.repeat(Number(tag[1])) + ' ' + value + '\\n\\n';
              if (tag === 'li') return '\\n- ' + value.trim();
              if (['p', 'ul', 'ol', 'blockquote'].includes(tag)) return '\\n\\n' + value.trim() + '\\n\\n';
              return value;
            };
            return render(last).trim();
          })() : '',
          streaming: stop,
          ready: /Ответ готов|Response ready/i.test(document.body.innerText || '')
        };
      })()`);
    } catch (error) {
      throw error;
    }

    if (state.count > startCount && state.text.length > 0) {
      if (state.text === lastText) {
        stablePolls += 1;
      } else {
        lastText = state.text;
        stablePolls = 0;
      }

      if (!state.streaming && stablePolls >= 4) {
        return state.text.trim();
      }
    }

    await sleep(1_000);
  }

  throw new Error('ChatGPT answer did not complete before the timeout.');
}

export async function runChatGptUiPrompt(
  prompt: string,
  modelLabel: string,
  signal: AbortSignal,
  startNewChat = true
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

    if (startNewChat) {
      const clicked = await client.evaluate<boolean>(`(() => {
        const buttons = Array.from(document.querySelectorAll('button'));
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

    await ensureModelAndEffort(client, modelLabel);

    const startCount = await client.evaluate<number>(
      `document.querySelectorAll('[data-response-body]').length`
    );

    if (startNewChat && startCount !== 0) throw new Error('Could not verify an empty new chat.');
    if (signal.aborted) throw new Error('Cancelled.');
    const focused = await client.evaluate<boolean>(`(() => {
      const element =
        document.querySelector('[contenteditable="true"][aria-label="Спросить ChatGPT"]') ||
        document.querySelector('.ProseMirror') ||
        document.querySelector('[contenteditable="true"]');
      if (!element || (element.innerText || '').trim()) return false;
      element.focus();
      const range = document.createRange();
      range.selectNodeContents(element);
      range.collapse(false);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return true;
    })()`);

    if (!focused) {
      throw new Error('ChatGPT composer was not found.');
    }

    if (signal.aborted) throw new Error('Cancelled.');
    await client.send('Input.insertText', { text: prompt });
    await sleep(400);
    if (signal.aborted) throw new Error('Cancelled.');
    submitted = true;
    await client.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13
    });
    await client.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13
    });

    return await waitForAnswer(client, startCount, signal);
  } finally {
    if (signal.aborted && submitted && client) {
      await client.evaluate<boolean>(`(() => {
        const button = Array.from(document.querySelectorAll('button')).find(b => /^(Stop generating|Остановить генерацию)$/i.test((b.getAttribute('aria-label') || '').trim()));
        if (!button) return false;
        button.click();
        return true;
      })()`).catch(() => false);
    }
    client?.close();
    bridgeBusy = false;
  }
}
