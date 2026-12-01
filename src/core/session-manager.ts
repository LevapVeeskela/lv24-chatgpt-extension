export interface SessionScope {
  readonly workspace: string;
  readonly transport: string;
  readonly model: string;
  /** Only an explicit stable host identity is permitted; never hash user prompts. */
  readonly conversationId?: string;
}
export interface SessionLease {
  readonly previousThreadId?: string;
  commit(threadId: string): void;
  invalidate(): void;
}
interface Entry { threadId?: string; epoch: number; touched: number }

export class SessionManager {
  private readonly sessions = new Map<string, Entry>();
  private epoch = 0;
  constructor(private readonly capacity = 128, private readonly ttlMs = 30 * 60_000,
              private readonly now: () => number = Date.now) {
    if (!Number.isSafeInteger(capacity) || capacity < 1 || !Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RangeError('Invalid session registry limits.');
    }
  }
  begin(scope: SessionScope): SessionLease {
    if (!scope.workspace || !scope.transport || !scope.model || !scope.conversationId) {
      return { commit: () => {}, invalidate: () => {} };
    }
    const key = JSON.stringify([scope.workspace, scope.transport, scope.model, scope.conversationId]);
    this.prune();
    const previous = this.sessions.get(key);
    const epoch = ++this.epoch;
    this.sessions.delete(key);
    this.sessions.set(key, { epoch, touched: this.now() });
    while (this.sessions.size > this.capacity) this.sessions.delete(this.sessions.keys().next().value!);
    let finished = false;
    return {
      previousThreadId: previous?.threadId,
      commit: threadId => {
        if (finished) return;
        if (!threadId.trim()) throw new Error('Invalid thread identifier.');
        finished = true;
        if (this.sessions.get(key)?.epoch !== epoch) return;
        this.sessions.delete(key);
        this.sessions.set(key, { threadId, epoch, touched: this.now() });
      },
      invalidate: () => {
        if (finished) return;
        finished = true;
        if (this.sessions.get(key)?.epoch === epoch) this.sessions.delete(key);
      }
    };
  }
  clear(): void { this.sessions.clear(); }
  private prune(): void {
    const now = this.now();
    for (const [key, entry] of this.sessions) if (now - entry.touched >= this.ttlMs) this.sessions.delete(key);
  }
}
