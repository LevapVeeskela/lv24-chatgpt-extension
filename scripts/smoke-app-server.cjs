// Opt-in live smoke: one short generation with a read-only ephemeral thread.
const { runAppServer } = require('../out/codex/app-server');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
async function main() {
  const [binary, model] = process.argv.slice(2);
  if (!binary || !path.isAbsolute(binary) || !model) throw Error('Usage: node scripts/smoke-app-server.cjs <absolute executable> <model>');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'lv24-smoke-'));
  const signal = AbortSignal.timeout(60_000);
  let output = '', chunks = 0;
  try {
    await runAppServer({binary,cwd,model,readOnly:true,signal,timeoutMs:60_000,
      prompt:'Respond with exactly LV24_SMOKE_OK. Do not use tools or inspect any files.',
      onText:text=>{output+=text;chunks++;}});
    if (output.trim() !== 'LV24_SMOKE_OK') throw Error('Unexpected smoke response.');
    console.log(JSON.stringify({ok:true,model,chunks,readOnly:true}));
  } finally {
    fs.rmSync(cwd,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
