// No generation or mode switching. Open and close the idle Desktop model picker.
const {inspectDesktopCatalog}=require('../out/ui/app');
const {loadAppServerModels}=require('../out/codex/app-server-catalog');
(async()=>{
 const binary=process.argv[2];
 let failed=false;
 try{const c=await inspectDesktopCatalog();console.log(JSON.stringify({desktop:c.mode,reasoningMax:c.reasoningMax,models:c.models}));}catch(e){console.error('Desktop: '+e.message);failed=true;}
 if(binary)try{const models=await loadAppServerModels(binary,process.cwd());console.log(JSON.stringify({codex:models.map(m=>m.slug)}));}catch(e){console.error('Codex: '+e.message);failed=true;}
 if(failed)process.exitCode=1;
})().catch(e=>{console.error(e.message);process.exitCode=1});
