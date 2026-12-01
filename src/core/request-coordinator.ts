interface Job {
  start(): Promise<void>;
  reject(reason: unknown): void;
}
interface Lane { running: boolean; waiting: Job[] }

/** FIFO resource lanes. A cancelled running request retains its lease until cleanup. */
export class RequestCoordinator {
  private readonly lanes = new Map<string, Lane>();
  private disposed = false;
  constructor(private readonly maxWaitingPerLane = 8) {
    if (!Number.isSafeInteger(maxWaitingPerLane) || maxWaitingPerLane < 0) throw new RangeError('Invalid queue capacity.');
  }
  run<T>(resource: string, signal: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (!resource) return Promise.reject(new Error('Resource identity is required.'));
    if (this.disposed) return Promise.reject(new Error('Coordinator is disposed.'));
    if (signal.aborted) return Promise.reject(signal.reason ?? new Error('Cancelled.'));
    let lane = this.lanes.get(resource);
    if (!lane) {
      lane = { running: false, waiting: [] };
      this.lanes.set(resource, lane);
    }
    const current = lane;
    if (current.running && current.waiting.length >= this.maxWaitingPerLane) {
      return Promise.reject(new Error('Request queue is full.'));
    }
    return new Promise<T>((resolve, reject) => {
      let state: 'waiting' | 'running' | 'finished' = 'waiting';
      const detach = () => signal.removeEventListener('abort', abort);
      const abort = () => {
        if (state !== 'waiting') return;
        const index = current.waiting.indexOf(job);
        if (index >= 0) current.waiting.splice(index, 1);
        job.reject(signal.reason ?? new Error('Cancelled.'));
      };
      const job: Job = {
        reject: reason => {
          if (state !== 'waiting') return;
          state = 'finished'; detach(); reject(reason);
        },
        start: async () => {
          if (signal.aborted) { job.reject(signal.reason ?? new Error('Cancelled.')); return; }
          state = 'running'; detach();
          try {
            const result = await work(signal);
            if (signal.aborted) throw signal.reason ?? new Error('Cancelled.');
            resolve(result);
          } catch (error) { reject(error); }
          finally { state = 'finished'; }
        }
      };
      current.waiting.push(job);
      signal.addEventListener('abort', abort, { once: true });
      this.drain(resource, current);
    });
  }
  private drain(resource: string, lane: Lane): void {
    if (lane.running) return;
    const job = lane.waiting.shift();
    if (!job) { this.lanes.delete(resource); return; }
    lane.running = true;
    void job.start().finally(() => { lane.running = false; this.drain(resource, lane); });
  }
  dispose(): void {
    this.disposed = true;
    for (const [resource, lane] of this.lanes) {
      for (const job of lane.waiting.splice(0)) job.reject(new Error('Coordinator is disposed.'));
      if (!lane.running) this.lanes.delete(resource);
    }
  }
}
