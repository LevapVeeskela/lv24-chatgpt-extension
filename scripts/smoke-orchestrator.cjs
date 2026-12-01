// Opt-in live smoke: multiple read-only Codex generations, no requested tools/writes.
const {orchestrate}=require('../out/core/orchestrator');
const assert=require('node:assert/strict');
(async()=>{
 const [binary,model='gpt-6.2-sol']=process.argv.slice(2);
 const events=[];let result='';
 await orchestrate({binary,cwd:process.cwd(),planner:model,worker:model,reviewer:model,concurrency:2,signal:AbortSignal.timeout(180000),
 prompt:'Analyze these two independent design questions: FIFO queue cancellation and retrying failed writes. Explain both risks and how to prevent them. Do not inspect files or use tools. Plan exactly two independent analytical tasks if possible.',
 emit:t=>result+=t,event:e=>{events.push(e);console.log(JSON.stringify({event:e}));}});
 assert.ok(result.trim().length>50);assert.ok(events.some(e=>e.endsWith(': completed')));assert.ok(events.includes('Synthesizing'));
 console.log(JSON.stringify({ok:true,model,outputLength:result.length,completedWorkers:events.filter(e=>e.endsWith(': completed')).length}));
})().catch(e=>{console.error(e.message);process.exitCode=1});
