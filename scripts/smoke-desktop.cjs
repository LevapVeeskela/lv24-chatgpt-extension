// Explicit live smoke: creates a fresh desktop chat, uses one generation.
const {runChatGptUiPrompt}=require('../out/ui/app');
(async()=>{
  const model=process.argv[2]||'GPT-6.2 Sol';
  const chunks=[];
  const answer=await runChatGptUiPrompt('Reply with exactly LV24_DESKTOP_SMOKE_OK. Do not use tools.',model,AbortSignal.timeout(90000),true,{reasoningLevel:2,timeoutMs:80000,onText:t=>chunks.push(t)});
  if(answer.trim()!=='LV24_DESKTOP_SMOKE_OK'||chunks.join('')!==answer)throw Error('Unexpected response or stream mismatch.');
  console.log(JSON.stringify({ok:true,model,chunks:chunks.length}));
})().catch(e=>{console.error(e.message);process.exitCode=1});
