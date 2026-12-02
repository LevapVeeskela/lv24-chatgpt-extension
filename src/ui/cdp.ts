import { DesktopRequestStateError } from './request-state';

interface SocketMessage { readonly data: string }
interface SocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open', listener: () => void): void;
  addEventListener(type: 'message', listener: (event: SocketMessage) => void): void;
  addEventListener(type: 'error', listener: (event: unknown) => void): void;
  addEventListener(type: 'close', listener: () => void): void;
}
type WebSocketConstructor = new (url: string) => SocketLike;
interface PendingCall {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

const TIMEOUT = 10_000;

/** Never fall back to an arbitrary debugging page or remote WebSocket. */
export function selectChatGptTarget(targets: unknown, port: number): string {
  if (!Array.isArray(targets)) throw new Error('Invalid debugging target list.');
  const pages = targets.filter(t => t && t.type === 'page' && t.url === 'app://-/index.html');
  if (pages.length !== 1 || typeof pages[0].webSocketDebuggerUrl !== 'string') {
    throw new Error('Exactly one ChatGPT app page target is required.');
  }
  const url = new URL(pages[0].webSocketDebuggerUrl);
  if (url.protocol !== 'ws:' || !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.port !== String(port) || url.username || url.password ||
      !url.pathname.startsWith('/devtools/page/')) {
    throw new Error('Unexpected debugging WebSocket address.');
  }
  return url.href;
}

export async function getChatGptTarget(port: number): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${port}/json`, {
    signal: AbortSignal.timeout(TIMEOUT), redirect: 'error'
  });
  if (!response.ok) throw new Error(`Debugging endpoint returned HTTP ${response.status}.`);
  return selectChatGptTarget(await response.json(), port);
}

/** Optional, explicitly configured Chrome CDP endpoint for ChatGPT Web. */
export function selectChatGptWebTarget(targets: unknown, port: number): string {
  if (!Array.isArray(targets)) throw new Error('Invalid browser debugging target list.');
  const pages = targets.filter(t => {
    if (!t || t.type !== 'page' || typeof t.url !== 'string') return false;
    try {
      const url = new URL(t.url);
      return url.protocol === 'https:' && ['chatgpt.com','chat.openai.com'].includes(url.hostname);
    } catch { return false; }
  });
  if (pages.length !== 1 || typeof pages[0].webSocketDebuggerUrl !== 'string') {
    throw new Error('Exactly one ChatGPT Web tab must be open in the configured browser profile.');
  }
  const url = new URL(pages[0].webSocketDebuggerUrl);
  if (!['ws:','wss:'].includes(url.protocol) || !['127.0.0.1','localhost'].includes(url.hostname) ||
      url.port !== String(port) || url.username || url.password ||
      !url.pathname.startsWith('/devtools/page/')) {
    throw new Error('Unexpected ChatGPT Web debugging WebSocket address.');
  }
  return url.href;
}
export async function getChatGptWebTarget(port: number): Promise<string> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid ChatGPT Web debugging port.');
  const response = await fetch(`http://127.0.0.1:${port}/json`, {
    signal: AbortSignal.timeout(TIMEOUT), redirect: 'error'
  });
  if (!response.ok) throw new Error(`Browser debugging endpoint returned HTTP ${response.status}.`);
  return selectChatGptWebTarget(await response.json(), port);
}

export class CdpClient {
  private constructor(private readonly socket: SocketLike) {}
  private nextId = 1;
  private closed = false;
  private readonly pending = new Map<number, PendingCall>();

  static async connect(port = 9222): Promise<CdpClient> {
    return CdpClient.connectTarget(getChatGptTarget(port));
  }
  static async connectWeb(port: number): Promise<CdpClient> {
    return CdpClient.connectTarget(getChatGptWebTarget(port));
  }
  private static async connectTarget(target: Promise<string>): Promise<CdpClient> {
    let client: CdpClient | undefined;
    try {
      const url = await target;
      const Constructor = (globalThis as unknown as { WebSocket?: WebSocketConstructor }).WebSocket;
      if (!Constructor) throw new Error('This VS Code runtime has no WebSocket client.');
      const socket = new Constructor(url);
      client = new CdpClient(socket);
      socket.addEventListener('message', event => client?.handleMessage(event.data));
      socket.addEventListener('close', () => client?.failAll('ChatGPT app connection closed.'));
      socket.addEventListener('error', () => client?.failAll('ChatGPT app connection failed.'));
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('CDP connection timed out.')), TIMEOUT);
        const finish = (error?: Error) => {
          clearTimeout(timer);
          if (error) reject(error); else resolve();
        };
        socket.addEventListener('open', () => finish());
        socket.addEventListener('error', () => finish(new Error('Failed to connect to ChatGPT app.')));
        socket.addEventListener('close', () => finish(new Error('CDP connection closed before opening.')));
      });
      if (client.closed) throw new Error('CDP connection closed.');
      return client;
    } catch (error) {
      client?.close();
      if (error instanceof DesktopRequestStateError) throw error;
      throw new DesktopRequestStateError('bridge-unavailable', error);
    }
  }

  private handleMessage(data: string): void {
    let message: { id?: number; result?: unknown; error?: { message?: string } };
    try { message = JSON.parse(data) as typeof message; } catch { return; }
    if (!message || typeof message.id !== 'number') return;
    const call = this.pending.get(message.id);
    if (!call) return;
    this.pending.delete(message.id);
    clearTimeout(call.timer);
    if (message.error) call.reject(new Error(message.error.message ?? 'CDP call failed.'));
    else call.resolve(message.result);
  }

  private failAll(reason: string): void {
    this.closed = true;
    for (const call of this.pending.values()) {
      clearTimeout(call.timer);
      call.reject(new Error(reason));
    }
    this.pending.clear();
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error('CDP connection is closed.'));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out: ${method}`));
      }, TIMEOUT);
      this.pending.set(id, { resolve, reject, timer });
      try { this.socket.send(JSON.stringify({ id, method, params })); }
      catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  async evaluate<T>(expression: string): Promise<T> {
    const result = (await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true
    })) as { result?: { value?: T }; exceptionDetails?: { text?: string } };
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text ?? 'Page evaluation failed.');
    return result.result?.value as T;
  }

  close(): void {
    this.failAll('CDP connection closed.');
    try { this.socket.close(); } catch { /* already closed */ }
  }
}
