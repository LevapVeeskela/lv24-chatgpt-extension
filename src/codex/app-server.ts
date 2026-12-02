import * as path from 'node:path';
import { StdioRpc, object, type RpcObject } from './rpc';
import { FailoverManager } from '../core/failover-manager';
import type { RpcReader } from '../core/mcp-capabilities';

export interface AppServerOptions {
  binary: string;
  cwd: string;
  model: string;
  prompt: string;
  signal: AbortSignal;
  onText(text: string): void;
  onEvent?(kind: string): void;
  readOnly?: boolean;
  /** Per-thread read-only isolation overrides; never changes user config. */
  isolatedWorker?: { mode?: 'analysis'|'writer'; config: RpcObject; verify(rpc:RpcReader,threadId:string,signal:AbortSignal):Promise<void> };
  timeoutMs?: number;
  preparePrompt?(rpc: RpcReader, threadId: string, guard: FailoverManager, signal: AbortSignal): Promise<string>;
  approveCommand?(request: {command: string; cwd: string; reason: string}, signal: AbortSignal): Promise<boolean>;
}

export function turnFailure(turn: RpcObject): Error {
  const error = object(turn.error);
  const info = error.codexErrorInfo;
  const codes = new Set(['contextWindowExceeded','sessionBudgetExceeded','usageLimitExceeded',
    'rateLimitExceeded','flexUnavailable','serverOverloaded','modelNotFound','policyCapacityUnavailable',
    'cyberPolicy','bioPolicy','misalignmentPolicyViolation','tooManyDenials','internalServerError',
    'unauthorized','badRequest','threadRollbackFailed','sandboxError','inferenceHookDenied','other']);
  let detail = typeof info === 'string' && codes.has(info) ? info : '';
  for (const key of ['httpConnectionFailed','responseStreamConnectionFailed','responseStreamDisconnected','responseTooManyFailedAttempts']) {
    if (key in object(info)) {
      const status = object(object(info)[key]).httpStatusCode;
      detail = key + (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599 ? ' HTTP ' + status : '');
      break;
    }
  }
  return Error('App Server turn failed' + (detail ? ': ' + detail : '') + '.');
}

export async function runAppServer(options: AppServerOptions): Promise<{threadId: string}> {
  if (options.signal.aborted) throw Error('Cancelled.');
  if (options.isolatedWorker && (options.isolatedWorker.mode === 'writer' ? options.readOnly !== false : options.readOnly !== true)) throw Error('Restricted execution sandbox does not match mode.');
  const rpc = new StdioRpc(options.binary, options.cwd);
  let threadId = '';
  let turnId = '';
  let submitted = false;
  const failover = new FailoverManager();
  let finished = false;
  let interruptSent = false;
  let serverInterrupted = false;
  const streamed = new Map<string, string>();
  const completed = new Set<string>();
  let settle!: (result: {status: string; error?: Error}) => void;
  const completion = new Promise<{status: string; error?: Error}>(resolve => settle = resolve);
  const finish = (status: string, error?: Error) => {
    if (!finished) { finished = true; settle({status, error}); }
  };
  let cancelTimer: ReturnType<typeof setTimeout> | undefined;
  const interrupt = () => {
    if (!threadId || !turnId || interruptSent || finished) return;
    interruptSent = true;
    void rpc.request('turn/interrupt', {threadId, turnId}, 5000).catch(() => finish('interrupted', Error('Interrupt failed.')));
  };
  const cancel = () => {
    if (finished) return;
    if (!submitted) { finish('interrupted'); return; }
    interrupt();
    cancelTimer ??= setTimeout(() => finish('interrupted'), 8000);
  };
  const deadline = setTimeout(() => finish('failed', Error('App Server turn timed out.')), options.timeoutMs ?? 15 * 60_000);
  options.signal.addEventListener('abort', cancel, {once:true});
  rpc.onFailure = error => finish('failed', error);

  // No automatic privilege escalation. The App Server owns tool execution;
  // unsupported interactive requests fail closed instead of granting access.
  rpc.onRequest = async (method, params) => {
    if (options.isolatedWorker) { finish('failed',Error('Isolated worker requested interactive access.')); throw Error('Worker request denied.'); }
    if (!submitted || !threadId || !turnId || params.threadId !== threadId || params.turnId !== turnId) throw Error('Unexpected request scope.');
    if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') {
      // Only a fully described ordinary command can receive a one-time approval.
      // File/permission/network/session grants and ambiguous requests are never auto-approved.
      if (!finished && !options.signal.aborted && method === 'item/commandExecution/requestApproval' &&
          !options.readOnly && options.approveCommand && (params.kind === undefined || params.kind === 'command') &&
          !params.networkApprovalContext && !params.environmentId &&
          typeof params.command === 'string' && params.command.length > 0 && params.command.length <= 4000 &&
          typeof params.cwd === 'string' && params.cwd.length <= 1000 &&
          !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(params.command + params.cwd)) {
        const approved = await options.approveCommand({
          command: params.command, cwd: params.cwd,
          reason: typeof params.reason === 'string' ? params.reason : ''
        }, options.signal);
        if (approved && !finished && !options.signal.aborted) {
          options.onEvent?.('approval-accepted-once');
          return {decision:'accept'};
        }
      }
      options.onEvent?.('approval-declined');
      return {decision:'decline'};
    }
    options.onEvent?.('unsupported-interaction');
    finish('failed', Error('App Server requested an unsupported interactive operation.'));
    throw Error('Unsupported interaction.');
  };

  const emit = (text: string) => { if (!finished && !options.signal.aborted && text) options.onText(text); };
  const match = (p: RpcObject) => p.threadId === threadId && !!threadId &&
    (!turnId || p.turnId === turnId);
  rpc.onNotification = (method, p) => {
    if (finished || !submitted || p.threadId !== threadId) return;
    if (method === 'turn/started') {
      const id = object(p.turn).id;
      if (typeof id === 'string' && (!turnId || turnId === id)) {
        turnId = id;
        if (options.signal.aborted) interrupt();
      }
      return;
    }
    if (method === 'turn/completed') {
      const turn = object(p.turn);
      if (typeof turn.id !== 'string' || (turnId && turn.id !== turnId)) return;
      turnId = turn.id;
      if (Array.isArray(turn.items)) for (const item of turn.items) emitItem(object(item));
      if (turn.status === 'interrupted') serverInterrupted = true;
      finish(typeof turn.status === 'string' ? turn.status : 'failed', turn.status === 'failed' ? turnFailure(turn) : undefined);
      return;
    }
    if (!match(p) || typeof p.turnId !== 'string') return;
    turnId ||= p.turnId;
    if (method === 'item/agentMessage/delta' && typeof p.itemId === 'string' && typeof p.delta === 'string') {
      if (!completed.has(p.itemId)) {
        streamed.set(p.itemId, (streamed.get(p.itemId) ?? '') + p.delta);
        emit(p.delta);
      }
    } else if (method === 'item/completed') {
      const item = object(p.item);
      emitItem(item);
      if (['commandExecution','fileChange','mcpToolCall','dynamicToolCall'].includes(String(item.type))) {
        options.onEvent?.(String(item.type) + ':completed');
      }
    }
    if (options.signal.aborted) interrupt();
  };
  function emitItem(item: RpcObject) {
    if (item.type !== 'agentMessage' || typeof item.id !== 'string' || completed.has(item.id)) return;
    completed.add(item.id);
    if (typeof item.text === 'string') {
      const prefix = streamed.get(item.id) ?? '';
      if (item.text.startsWith(prefix)) emit(item.text.slice(prefix.length));
      else options.onEvent?.('agent-text-mismatch');
    }
    streamed.delete(item.id);
  }
  const request = async (method: string, params: RpcObject) => {
    const result = await Promise.race([
      rpc.request(method, params),
      completion.then(state => { throw state.error ?? Error('App Server stopped: ' + state.status); })
    ]);
    return object(result);
  };
  try {
    await request('initialize', {clientInfo:{name:'lv24-chatgpt-extension',version:'0.10.0'}});
    rpc.notify('initialized');
    if (options.signal.aborted) throw Error('Cancelled.');
    const start = await request('thread/start', {
      model:options.model, cwd:options.cwd, ephemeral:true,
      sandbox:options.readOnly ? 'read-only' : 'workspace-write',
      approvalPolicy:options.isolatedWorker?'never':'on-request',
      ...(options.isolatedWorker?{config:options.isolatedWorker.config}:{})
    });
    if (typeof object(start.thread).id !== 'string') throw Error('Invalid thread/start result.');
    threadId = object(start.thread).id as string;
    const expectedSandbox = options.readOnly ? 'readOnly' : 'workspaceWrite';
    const sandbox = object(start.sandbox);
    if (sandbox.type !== expectedSandbox || sandbox.networkAccess === true || start.approvalPolicy !== (options.isolatedWorker?'never':'on-request')) {
      throw Error('App Server did not confirm requested sandbox and approval policy.');
    }
    const normalize = (value: string) => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
    if (typeof start.cwd !== 'string' || normalize(start.cwd) !== normalize(options.cwd)) throw Error('App Server did not confirm requested workspace.');
    if (start.model !== options.model) throw Error('App Server did not confirm requested model.');
    if (options.signal.aborted) throw Error('Cancelled.');
    if (finished) throw Error('App Server stopped before submission.');
    if (options.isolatedWorker) await Promise.race([
      options.isolatedWorker.verify(rpc,threadId,options.signal),
      completion.then(state=>{throw state.error??Error('Worker stopped during isolation check.');})
    ]);
    const prompt = options.preparePrompt ? await Promise.race([
      options.preparePrompt(rpc,threadId,failover,options.signal),
      completion.then(state=>{throw state.error??Error('App Server stopped during preflight.');})
    ]) : options.prompt;
    if (options.signal.aborted) throw Error('Cancelled.');
    if (finished) throw Error('App Server stopped before submission.');
    failover.submit();
    submitted = true;
    // Completion can arrive before the response to turn/start. Observe both.
    const startTurn = rpc.request('turn/start', {
      threadId, input:[{type:'text',text:prompt,text_elements:[]}]
    }).then(result => {
      const turn = object(object(result).turn);
      if (typeof turn.id !== 'string' || (turnId && turnId !== turn.id)) throw Error('Invalid turn/start result.');
      turnId = turn.id;
      if (options.signal.aborted) interrupt();
      if (turn.status === 'completed' || turn.status === 'failed' || turn.status === 'interrupted') {
        if (Array.isArray(turn.items)) for (const item of turn.items) emitItem(object(item));
        if (turn.status === 'interrupted') serverInterrupted = true;
        finish(turn.status, turn.status === 'failed' ? turnFailure(turn) : undefined);
      }
    }).catch(error => finish('failed', error instanceof Error ? error : Error('Turn start failed.')));
    void startTurn;
    const outcome = await completion;
    if (options.signal.aborted || outcome.status === 'interrupted') {
      options.onEvent?.(serverInterrupted ? 'interrupt-confirmed' : 'interrupt-unconfirmed');
      throw Error('Cancelled.');
    }
    if (outcome.status !== 'completed') throw outcome.error ?? Error('App Server turn failed.');
    failover.finish();
    return {threadId};
  } finally {
    if (submitted) failover.uncertain();
    clearTimeout(deadline);
    if (cancelTimer) clearTimeout(cancelTimer);
    options.signal.removeEventListener('abort', cancel);
    await rpc.close();
  }
}
