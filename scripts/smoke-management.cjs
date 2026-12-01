// Run with Node from the repo root. No generation, no writes to repo.
const Module=require('node:module'),original=Module._load;
Module._load=function(id,...args){if(id==='vscode')return {window:{createOutputChannel:()=>({appendLine(){}})}};return original.call(this,id,...args);};
const {probeConnections}=require('../out/core/connection-probe');
Module._load=original;
(async()=>{
 const result=await probeConnections(process.cwd(),process.argv[2]||'gpt-6.2-sol','','',AbortSignal.timeout(60000));
 console.log(JSON.stringify(result));if(result.codex!=='available'||result.repository==='unknown'||result.repository==='unverified')process.exitCode=1;
})().catch(e=>{console.error(e.message);process.exitCode=1});
