import { execFile, spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { errorMessage, log } from '../log';
import {
  isRemoteCommanderNodeCommandLine,
  isRemoteCommanderLauncherCommandLine,
  isNodeVersionSupported
} from './remote-commander';

const execFileAsync = promisify(execFile);
const START_LOCK_TTL_MS = 120_000;
const STARTUP_WAIT_MS = 15_000;

interface RemoteCommanderSnapshot {
  readonly remoteProcessCount: number;
  readonly launcherCount: number;
  readonly nodeStatus: 'READY' | 'NODE_MISSING' | 'NODE_TOO_OLD' | 'NPX_MISSING';
  readonly nodeVersion: string;
}

export type RemoteCommanderStartupResult =
  | { readonly status: 'running' | 'started'; readonly processCount: number }
  | { readonly status: 'starting'; readonly processCount: number }
  | { readonly status: 'node-missing' | 'node-too-old' | 'npx-missing' | 'launcher-missing' | 'unsupported' | 'failed'; readonly detail?: string };

async function inspectRemoteCommander(): Promise<RemoteCommanderSnapshot> {
  const command = [
    "$env:PATH = @($env:PATH, [Environment]::GetEnvironmentVariable('Path','Machine'), [Environment]::GetEnvironmentVariable('Path','User')) -join ';'",
    "$node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue",
    "$nodeStatus = 'READY'",
    "$nodeVersion = ''",
    "if (-not $node) { $nodeStatus = 'NODE_MISSING' } else { $nodeVersion = (& node.exe -p 'process.versions.node' 2>$null); if ([string]::IsNullOrWhiteSpace($nodeVersion)) { $nodeStatus = 'NODE_MISSING' } elseif (-not (Get-Command npx.cmd -CommandType Application -ErrorAction SilentlyContinue)) { $nodeStatus = 'NPX_MISSING' } }",
    "$commands = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('node.exe','powershell.exe','cmd.exe') } | ForEach-Object { $_.CommandLine } | Where-Object { $_ })",
    "$result = [ordered]@{ nodeStatus = $nodeStatus; nodeVersion = $nodeVersion; commandLines = $commands }",
    "ConvertTo-Json -InputObject $result -Compress -Depth 4"
  ].join('; ');
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    timeout: 10_000,
    maxBuffer: 1_048_576,
    windowsHide: true
  });
  const result = JSON.parse(stdout.trim()) as {
    nodeStatus?: string;
    nodeVersion?: string;
    commandLines?: string | string[] | null;
  };
  const commandLines = Array.isArray(result.commandLines)
    ? result.commandLines
    : typeof result.commandLines === 'string' ? [result.commandLines] : [];
  return {
    remoteProcessCount: commandLines.filter(isRemoteCommanderNodeCommandLine).length,
    launcherCount: commandLines.filter(isRemoteCommanderLauncherCommandLine).length,
    nodeStatus: result.nodeStatus === 'NODE_MISSING' || result.nodeStatus === 'NPX_MISSING'
      ? result.nodeStatus : !isNodeVersionSupported(typeof result.nodeVersion === 'string' ? result.nodeVersion : '') ? 'NODE_TOO_OLD' : 'READY',
    nodeVersion: typeof result.nodeVersion === 'string' ? result.nodeVersion.trim() : ''
  };
}

function acquireStartLock(lockPath: string): boolean {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  try {
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, startedAt: Date.now() }), { flag: 'wx' });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    try {
      if (Date.now() - fs.statSync(lockPath).mtimeMs > START_LOCK_TTL_MS) {
        fs.unlinkSync(lockPath);
        return acquireStartLock(lockPath);
      }
    } catch {
      return acquireStartLock(lockPath);
    }
    return false;
  }
}

function releaseStartLock(lockPath: string): void {
  try { fs.unlinkSync(lockPath); } catch { /* another activation may have cleaned it */ }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Starts the official Remote Desktop Commander launcher only when no remote
 * agent or launcher is already present. The child is detached from VS Code.
 */
export async function ensureRemoteCommander(
  launcherPath: string,
  storageDirectory: string
): Promise<RemoteCommanderStartupResult> {
  if (process.platform !== 'win32') return { status: 'unsupported' };
  if (!fs.existsSync(launcherPath)) return { status: 'launcher-missing', detail: launcherPath };

  let snapshot: RemoteCommanderSnapshot;
  try {
    snapshot = await inspectRemoteCommander();
  } catch (error) {
    return { status: 'failed', detail: 'Could not inspect Windows processes: ' + errorMessage(error) };
  }
  if (snapshot.remoteProcessCount > 0) {
    return { status: 'running', processCount: snapshot.remoteProcessCount };
  }
  if (snapshot.launcherCount > 0) return { status: 'starting', processCount: 0 };
  if (snapshot.nodeStatus !== 'READY') {
    const status = snapshot.nodeStatus === 'NODE_MISSING' ? 'node-missing'
      : snapshot.nodeStatus === 'NODE_TOO_OLD' ? 'node-too-old' : 'npx-missing';
    return { status, detail: snapshot.nodeVersion || undefined };
  }

  const lockPath = path.join(storageDirectory, 'desktop-commander-remote.start.lock');
  let keepLock = false;
  try {
    if (!acquireStartLock(lockPath)) return { status: 'starting', processCount: 0 };

    snapshot = await inspectRemoteCommander();
    if (snapshot.remoteProcessCount > 0) return { status: 'running', processCount: snapshot.remoteProcessCount };
    if (snapshot.launcherCount > 0) {
      keepLock = true;
      return { status: 'starting', processCount: 0 };
    }
    if (snapshot.nodeStatus !== 'READY') {
      const status = snapshot.nodeStatus === 'NODE_MISSING' ? 'node-missing'
        : snapshot.nodeStatus === 'NODE_TOO_OLD' ? 'node-too-old' : 'npx-missing';
      return { status, detail: snapshot.nodeVersion || undefined };
    }

    fs.mkdirSync(storageDirectory, { recursive: true });
    const logPath = path.join(storageDirectory, 'DesktopCommander-Remote.log');
    const logFd = fs.openSync(logPath, 'a');
    let child: ChildProcess;
    try {
      child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'call "' + launcherPath + '"'], {
        detached: true,
        windowsHide: true,
        stdio: ['ignore', logFd, logFd]
      });
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
      child.on('error', error => log('Remote Desktop Commander launcher error: ' + errorMessage(error)));
      child.on('exit', code => {
        if (code !== 0) log('Remote Desktop Commander launcher exited with code ' + String(code) + '. See ' + logPath);
      });
      child.unref();
    } finally {
      fs.closeSync(logFd);
    }

    keepLock = true;
    const deadline = Date.now() + STARTUP_WAIT_MS;
    while (Date.now() < deadline) {
      await sleep(500);
      snapshot = await inspectRemoteCommander();
      if (snapshot.remoteProcessCount > 0) {
        keepLock = false;
        return { status: 'started', processCount: snapshot.remoteProcessCount };
      }
      if (snapshot.launcherCount > 0) continue;
      if (child.exitCode !== null) {
        keepLock = false;
        return { status: 'failed', detail: 'Launcher exited before a Remote Desktop Commander process appeared. See ' + logPath };
      }
    }
    return { status: 'starting', processCount: 0 };
  } catch (error) {
    keepLock = false;
    return { status: 'failed', detail: errorMessage(error) };
  } finally {
    if (!keepLock) releaseStartLock(lockPath);
  }
}
