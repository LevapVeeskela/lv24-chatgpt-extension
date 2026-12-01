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
    let aborted = false;

    const finish = (error?: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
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

    const onAbort = (): void => {
      aborted = true;
      child.kill();
    };

    if (options.signal.aborted) {
      onAbort();
      finish(new Error('Cancelled.'));
      return;
    }
    options.signal.addEventListener('abort', onAbort, { once: true });

    const handleLine = (line: string): void => {
      const trimmed = line.trim();
      if (!trimmed) {
        return;
      }

      let event: Record<string, unknown>;
      try {
        event = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof event.type === 'string' ? event.type : '';
      if (type === 'thread.started' && typeof event.thread_id === 'string') {
        threadId = event.thread_id;
        return;
      }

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
        finish(new Error(`codex: ${message}`));
      }
    };

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString('utf8');
      let newline = stdoutBuffer.indexOf('\n');
      while (newline !== -1) {
        const line = stdoutBuffer.slice(0, newline);
        stdoutBuffer = stdoutBuffer.slice(newline + 1);
        handleLine(line);
        if (settled) {
          return;
        }
        newline = stdoutBuffer.indexOf('\n');
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', error => {
      finish(new Error(`Failed to start Codex: ${redact(error.message)}`));
    });

    child.on('close', code => {
      if (aborted) {
        finish(new Error('Cancelled.'));
        return;
      }
      if (code !== 0 && !settled) {
        const detail = stderr.trim() || `codex exited with code ${code}`;
        finish(new Error(`Codex failed: ${redact(detail).slice(0, 800)}`));
        return;
      }
      finish();
    });

    child.stdin.write(options.prompt);
    child.stdin.end();
  });
}
