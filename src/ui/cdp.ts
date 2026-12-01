interface SocketMessage {
  readonly data: string;
}

interface SocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open', listener: () => void): void;
  addEventListener(type: 'message', listener: (event: SocketMessage) => void): void;
  addEventListener(type: 'error', listener: (event: unknown) => void): void;
  addEventListener(type: 'close', listener: () => void): void;
}

type WebSocketConstructor = new (url: string) => SocketLike;

interface CdpTarget {
  readonly type: string;
  readonly url: string;
  readonly webSocketDebuggerUrl: string;
}

interface PendingCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

export class CdpClient {
  private constructor(private readonly socket: SocketLike) {}

  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();

  static async connect(port = 9222): Promise<CdpClient> {
    let response: Response;
    try {
      response = await fetch(`http://127.0.0.1:${port}/json`);
    } catch {
      throw new Error(
        'ChatGPT app bridge is not running. Run "ChatGPT (UI bridge): Restart ChatGPT app with UI bridge".'
      );
    }
    if (!response.ok) {
      throw new Error(`ChatGPT app debugging endpoint returned HTTP ${response.status}.`);
    }
    const targets = (await response.json()) as CdpTarget[];
    const page =
      targets.find(target => target.type === 'page' && target.url === 'app://-/index.html') ??
      targets.find(target => target.type === 'page');

    if (!page?.webSocketDebuggerUrl) {
      throw new Error('ChatGPT app page target not found.');
    }

    const Constructor = (globalThis as unknown as { WebSocket?: WebSocketConstructor }).WebSocket;
    if (!Constructor) {
      throw new Error('This VS Code runtime has no WebSocket client.');
    }

    const socket = new Constructor(page.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve());
      socket.addEventListener('error', () => reject(new Error('Failed to connect to ChatGPT app.')));
    });

    const client = new CdpClient(socket);
    socket.addEventListener('message', event => client.handleMessage(event.data));
    socket.addEventListener('close', () => client.failAll('ChatGPT app connection closed.'));
    return client;
  }

  private handleMessage(data: string): void {
    let message: { id?: number; result?: unknown; error?: { message?: string } };
    try {
      message = JSON.parse(data) as typeof message;
    } catch {
      return;
    }
    if (typeof message.id !== 'number') {
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) {
      return;
    }
    this.pending.delete(message.id);
    if (message.error) {
      pending.reject(new Error(message.error.message ?? 'CDP call failed.'));
    } else {
      pending.resolve(message.result);
    }
  }

  private failAll(reason: string): void {
    for (const pending of this.pending.values()) {
      pending.reject(new Error(reason));
    }
    this.pending.clear();
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<T>(expression: string): Promise<T> {
    const result = (await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    })) as { result?: { value?: T }; exceptionDetails?: { text?: string } };

    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text ?? 'ChatGPT page evaluation failed.');
    }
    return result.result?.value as T;
  }

  close(): void {
    this.socket.close();
  }
}
