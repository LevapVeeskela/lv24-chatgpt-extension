import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as path from 'node:path';

export type RpcObject = Record<string, unknown>;
export const object = (value: unknown): RpcObject =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as RpcObject : {};
type Id = number | string;
interface Pending { resolve(value: unknown): void; reject(reason: Error): void; timer: ReturnType<typeof setTimeout> }

export class StdioRpc {
  private next = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly child: ChildProcessWithoutNullStreams;
  private buffer = '';
  private stopped = false;
  private exited = false;
  private readonly closed: Promise<void>;
  onNotification: (method: string, params: RpcObject) => void = () => {};
  onRequest: (method: string, params: RpcObject) => Promise<unknown> = async () => { throw Error('Unsupported server request.'); };
  onFailure: (error: Error) => void = () => {};

  constructor(binary: string, cwd: string) {
    if (!path.isAbsolute(binary)) throw Error('App Server requires an absolute Codex executable path.');
    this.child = spawn(binary, ['app-server', '--listen', 'stdio://'], {
      cwd, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
    });
    this.closed = new Promise(resolve => this.child.once('close', () => {
      this.exited = true;
      this.fail(Error('App Server exited.'));
      resolve();
    }));
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => this.consume(chunk));
    this.child.stderr.resume(); // Never log arbitrary server output.
    this.child.on('error', () => this.fail(Error('App Server process error.')));
    this.child.stdin.on('error', () => this.fail(Error('App Server input closed.')));
  }

  private write(message: RpcObject): void {
    if (this.stopped || this.exited) throw Error('App Server connection closed.');
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  request(method: string, params: RpcObject, timeoutMs = 30_000): Promise<unknown> {
    if (this.stopped) return Promise.reject(Error('App Server connection closed.'));
    return new Promise((resolve, reject) => {
      const id = this.next++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error('App Server request timed out: ' + method));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.write({ id, method, params }); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }

  notify(method: string, params?: RpcObject): void { this.write({ method, ...(params ? { params } : {}) }); }

  private consume(chunk: string): void {
    if (this.stopped) return;
    this.buffer += chunk;
    let newline: number;
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      if (newline > 8 * 1024 * 1024) { this.fail(Error('App Server frame too large.')); return; }
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      try { this.receive(object(JSON.parse(line))); }
      catch { this.fail(Error('Invalid App Server message.')); return; }
      if (this.stopped) return;
    }
    if (this.buffer.length > 8 * 1024 * 1024) this.fail(Error('App Server frame too large.'));
  }

  private receive(message: RpcObject): void {
    const id = message.id;
    if (typeof message.method === 'string') {
      const method = message.method;
      const params = object(message.params);
      if (typeof id === 'number' || typeof id === 'string') {
        void this.answer(id, method, params);
      } else this.onNotification(method, params);
      return;
    }
    if (typeof id !== 'number') return;
    const pending = this.pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(id);
    if (message.error) pending.reject(Error('App Server rejected request: ' + String(object(message.error).code ?? 'unknown')));
    else pending.resolve(message.result);
  }

  private async answer(id: Id, method: string, params: RpcObject): Promise<void> {
    try {
      const result = await this.onRequest(method, params);
      if (!this.stopped) this.write({ id, result });
    } catch {
      if (!this.stopped) {
        try { this.write({ id, error: { code: -32601, message: 'Unsupported or denied server request' } }); }
        catch { this.fail(Error('App Server response failed.')); }
      }
    }
  }

  private fail(error: Error): void {
    if (this.stopped) return;
    this.stopped = true;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear();
    this.onFailure(error);
    if (!this.exited) this.child.kill();
  }

  async close(): Promise<void> {
    this.fail(Error('App Server connection closed.'));
    // Keep the workspace lease until process exit.
    await this.closed;
  }
}
