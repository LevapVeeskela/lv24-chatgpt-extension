// Read-only app-server capability probe. No turns, tool approvals or auth reads.
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const path = require('node:path');

const binary = process.argv[2];
if (!binary || !path.isAbsolute(binary)) {
  console.error('Usage: node scripts/probe-app-server.cjs <absolute Codex executable>');
  process.exitCode = 2;
} else {
  const child = spawn(binary, ['app-server', '--listen', 'stdio://'], {
    shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
  });
  let result;
  let failure;
  let initialized = false;
  let phase = 'initialize';
  const timeout = setTimeout(() => stop('Probe timed out in ' + phase), 25000);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  function send(value) { child.stdin.write(JSON.stringify(value) + '\n'); }
  function stop(message) {
    if (message) failure ??= message;
    child.stdin.end();
    child.kill();
  }
  child.stderr.resume(); // Do not print potentially sensitive diagnostic output.
  child.stdin.on('error', () => stop('App-server stdin failed.'));
  child.on('error', () => { failure ??= 'App-server launch failed.'; });
  lines.on('line', line => {
    let event;
    try { event = JSON.parse(line); } catch { return; }
    if (!event || typeof event !== 'object') return;
    if (event.id === 1 && !initialized) {
      if (event.error || !event.result || typeof event.result.platformOs !== 'string') {
        stop('Initialize rejected or malformed.'); return;
      }
      initialized = true;
      result = { initialized: true, platformOs: event.result.platformOs };
      send({ method: 'initialized' });
      phase = 'model/list';
      send({ id: 2, method: 'model/list', params: { includeHidden: false, limit: 100 } });
    } else if (event.id === 2 && initialized) {
      if (event.error || !Array.isArray(event.result?.data)) {
        stop('Model list rejected or malformed.'); return;
      }
      result.modelCount = event.result.data.length;
      result.hasMore = Boolean(event.result.nextCursor);
      phase = 'done';
      stop();
    } else if (typeof event.method === 'string' && event.id !== undefined) {
      stop('Unexpected server request; probe never grants approvals.');
    }
  });
  child.on('close', () => {
    clearTimeout(timeout); lines.close();
    if (failure || phase !== 'done') {
      console.error(JSON.stringify({ ok: false, initialized, error: failure ?? 'Server exited early.' }));
      process.exitCode = 1;
    } else console.log(JSON.stringify({ ok: true, ...result }));
  });
  send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'lv24-chatgpt-extension-probe', version: '0.3.0' } } });
}
