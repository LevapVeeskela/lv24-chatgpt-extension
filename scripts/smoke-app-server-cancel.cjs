// Opt-in live cancellation smoke. No tool use or workspace modifications.
const { runAppServer } = require('../out/codex/app-server');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
async function main() {
  const [binary, model] = process.argv.slice(2);
  if (!binary || !path.isAbsolute(binary) || !model) throw Error('Usage: node scripts/smoke-app-server-cancel.cjs <absolute executable> <model>');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'lv24-cancel-'));
  const c = new AbortController();
  const deadline = setTimeout(() => c.abort(), 60_000);
  let chunks = 0, confirmed = false;
  try {
    try {
      await runAppServer({binary,cwd,model,readOnly:true,signal:c.signal,timeoutMs:75_000,
        prompt:'Write the numbers 1 through 1000 separated by spaces. Do not use tools or inspect files.',
        onText:()=>{chunks++;c.abort();},
        onEvent:event=>{if(event==='interrupt-confirmed')confirmed=true;}});
      throw Error('Expected cancellation.');
    } catch (error) {
      if (error.message !== 'Cancelled.' || chunks !== 1 || !confirmed) throw error;
    }
    console.log(JSON.stringify({ok:true,model,chunks,serverInterruptConfirmed:confirmed}));
  } finally {clearTimeout(deadline);fs.rmSync(cwd,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
