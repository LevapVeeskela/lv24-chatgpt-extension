import { execFile, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { log, redact } from '../log';
import type { CodexCatalogModel } from './models';

const execFileAsync = promisify(execFile);

export function findCodexBinary(): string {
  const extensionRoot = path.join(os.homedir(), '.vscode', 'extensions');
  if (fs.existsSync(extensionRoot)) {
    const candidates = fs
      .readdirSync(extensionRoot)
      .filter(name => name.startsWith('openai.chatgpt-'))
      .sort()
      .reverse();

    for (const name of candidates) {
      const base = path.join(extensionRoot, name, 'bin');
      const binaries = [
        path.join(base, 'windows-x86_64', 'codex.exe'),
        path.join(base, 'windows-arm64', 'codex.exe'),
        path.join(base, 'linux-x64', 'codex'),
        path.join(base, 'linux-arm64', 'codex'),
        path.join(base, 'darwin-x64', 'codex'),
        path.join(base, 'darwin-arm64', 'codex')
      ];
      for (const binary of binaries) {
        if (fs.existsSync(binary)) {
          return binary;
        }
      }
    }
  }
  return 'codex';
}

function useShell(binary: string): boolean {
  return !path.isAbsolute(binary);
}

export async function loadCodexModels(binary: string): Promise<CodexCatalogModel[]> {
  const { stdout } = await execFileAsync(binary, ['debug', 'models'], {
    maxBuffer: 64 * 1024 * 1024,
    timeout: 30_000,
    windowsHide: true,
    shell: useShell(binary)
  });

  const parsed = JSON.parse(stdout) as { models?: CodexCatalogModel[] };
  const models = (parsed.models ?? []).filter(
    model => model.supported_in_api !== false && model.visibility !== 'hide'
  );

  if (models.length === 0) {
    throw new Error('Codex returned an empty model catalog.');
  }
  return models;
}

export interface RunCodexOptions {
  readonly binary: string;
  readonly model: string;
  readonly prompt: string;
  readonly cwd: string;
  readonly threadId?: string;
  readonly signal: AbortSignal;
  readonly onText: (text: string) => void;
}

export interface RunCodexResult {
  readonly threadId?: string;
}

export async function runCodex(options: RunCodexOptions): Promise<RunCodexResult> {
  if (options.signal.aborted) throw new Error('Cancelled.');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(options.model)) {
    throw new Error('Invalid Codex model identifier.');
  }
  if (options.threadId && !/^[a-zA-Z0-9-]{1,128}$/.test(options.threadId)) {
    throw new Error('Invalid Codex thread identifier.');
  }
  const resume = Boolean(options.threadId);
  const args = resume
    ? ['exec', 'resume', options.threadId as string, '--json', '--skip-git-repo-check', '-m', options.model, '-']
    : ['exec', '--json', '--skip-git-repo-check', '-s', 'workspace-write', '-m', options.model, '-'];

  return new Promise<RunCodexResult>((resolve, reject) => {
    const child = spawn(options.binary, args, {
      cwd: options.cwd,
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: useShell(options.binary)
    });

    let stdoutBuffer = '';
    let stderr = '';
    let threadId = options.threadId;
    let settled = false;
    let failure: Error | undefined;
    let completedTurn = false;
    const stop = (error: Error): void => {
      if (failure || settled) return;
      failure = error;
      // Hold the workspace queue until the child closes, not just until kill is requested.
      child.kill();
    };
    const deadline = setTimeout(() => stop(new Error('Codex request timed out.')), 15 * 60_000);

    const finish = (error?: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(deadline);
      abortListener.dispose();
      if (error) {
        reject(error);
      } else {
        resolve({ threadId });
      }
    };

    const abortListener = {
      dispose: (): void => {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = (): void => stop(new Error('Cancelled.'));
    options.signal.addEventListener('abort', onAbort, { once: true });

    const handleLine = (line: string): void => {
      const trimmed = line.trim();
      if (!trimmed) {
        return;
      }

      if (settled || failure) return;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }

      if (!event || typeof event !== 'object') return;
      const type = typeof event.type === 'string' ? event.type : '';
      if (type === 'thread.started' && typeof event.thread_id === 'string') {
        threadId = event.thread_id;
        return;
      }

      if (type === 'turn.completed') { completedTurn = true; return; }
      if (type === 'item.completed') {
        const item = event.item as Record<string, unknown> | undefined;
        if (item?.type === 'agent_message' && typeof item.text === 'string' && item.text.length > 0) {
          options.onText(item.text);
        } else if (item?.type === 'error' && typeof item.message === 'string') {
          log(`codex: ${item.message}`);
        }
        return;
      }

      if (type === 'turn.failed' || type === 'error') {
        const message = typeof event.message === 'string' ? event.message : JSON.stringify(event);
        stop(new Error(`codex: ${redact(message).slice(0, 800)}`));
      }
    };

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (settled || failure) return;
      stdoutBuffer += chunk;
      if (stdoutBuffer.length > 8 * 1024 * 1024) {
        stop(new Error('Codex JSONL output exceeded the buffer limit.'));
        return;
      }
      let newline = stdoutBuffer.indexOf('\n');
      while (newline !== -1) {
        const line = stdoutBuffer.slice(0, newline);
        stdoutBuffer = stdoutBuffer.slice(newline + 1);
        handleLine(line);
        if (settled || failure) {
          return;
        }
        newline = stdoutBuffer.indexOf('\n');
      }
    });

    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-16_384);
    });

    child.on('error', error => {
      failure ??= new Error(`Codex process error: ${redact(error.message)}`);
    });

    child.on('close', code => {
      if (!settled && !failure && stdoutBuffer.trim()) handleLine(stdoutBuffer);
      if (failure) { finish(failure); return; }
      if (code !== 0 && !settled) {
        const detail = stderr.trim() || `codex exited with code ${code}`;
        finish(new Error(`Codex failed: ${redact(detail).slice(0, 800)}`));
        return;
      }
      if (!completedTurn) { finish(new Error('Codex exited without a completed turn.')); return; }
      finish();
    });

    child.stdin.on('error', error => {
      stop(new Error(`Codex input failed: ${redact(error.message)}`));
    });
    if (options.signal.aborted) onAbort();
    if (!failure) child.stdin.end(options.prompt);
  });
}
