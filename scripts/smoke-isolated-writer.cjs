// Opt-in live smoke: writes one harmless marker in a new temporary folder.
const {runAppServer}=require('../out/codex/app-server');
const {workerConfig,verifyWorker}=require('../out/core/worker-isolation');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const [binary,model='gpt-6.2-sol']=process.argv.slice(2);
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'lv24-writer-'));
 try{
  await runAppServer({binary,cwd,model,readOnly:false,signal:AbortSignal.timeout(90000),timeoutMs:85000,
   isolatedWorker:{mode:'writer',config:workerConfig(true),verify:verifyWorker},
   prompt:'Create exactly one file named marker.txt in this temporary current working directory containing exactly LV24_WRITER_OK (a trailing newline is fine). Do not access other files or paths, network, connectors, or Git. Reply with a short confirmation.',
   onText:()=>{}});
  assert.deepEqual(fs.readdirSync(cwd),['marker.txt']);
  assert.equal(fs.readFileSync(path.join(cwd,'marker.txt'),'utf8').trim(),'LV24_WRITER_OK');
  console.log(JSON.stringify({ok:true,model,verifiedFile:true}));
 }finally{fs.rmSync(cwd,{recursive:true,force:true});}
})().catch(e=>{console.error(e.message);process.exitCode=1});
