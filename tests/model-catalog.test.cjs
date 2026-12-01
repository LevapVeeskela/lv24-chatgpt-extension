const test=require('node:test');
const assert=require('node:assert/strict');
const {parseDesktopMode,normalizePickerModels,modelSuffix,validateCatalog}=require('../out/ui/catalog');
const {DesktopCatalogStore}=require('../out/core/desktop-catalog');
const {parseAppServerModels}=require('../out/codex/app-server-catalog');
const {runChatGptUiPrompt}=require('../out/ui/app');
const {CdpClient}=require('../out/ui/cdp');
const {budgetFor}=require('../out/core/desktop-context');
const make=(mode,labels)=>({mode,models:labels.map(label=>({label,notice:'',disabled:false})),reasoningMax:mode==='chat'?2:3,checkedAt:Date.now()});
const storage=()=>{const map=new Map();return {get:k=>map.get(k),update:async(k,v)=>{map.set(k,structuredClone(v));}};};
test('mode detector requires explicit recognized mode, not an unknown fallback',()=>{
 for(const s of ['ChatGPT','Switch mode, current mode: ChatGPT','Переключить режим, текущий режим: ChatGPT'])assert.equal(parseDesktopMode(s),'chat');
 for(const s of ['Work','ChatGPT Work','Switch mode, current mode: Work'])assert.equal(parseDesktopMode(s),'work');
 for(const s of ['Codex','', 'Something else','Unknown Work mode'])assert.equal(parseDesktopMode(s),undefined);
});
test('picker preserves model names and deprecation notices and rejects ambiguity',()=>{
 const result=normalizePickerModels([{text:'GPT-6.2',disabled:false},{text:'GPT-5.6 Sol\nRetires December 23',disabled:true}]);
 assert.deepEqual(result,[{label:'GPT-6.2',notice:'',disabled:false},{label:'GPT-5.6 Sol',notice:'Retires December 23',disabled:true}]);
 assert.throws(()=>normalizePickerModels([{text:'A',disabled:false},{text:'A',disabled:true}]),/Ambiguous/);
 assert.throws(()=>normalizePickerModels([]),/Empty/);
 assert.equal(modelSuffix('GPT-6.2 Sol'),'gpt-6.2-sol');
 assert.equal(validateCatalog(make('chat',['GPT-6.2','gpt-6.2']),'chat'),undefined);
});
test('mode-specific snapshots remain separate, persist, and only actual discoveries populate them',async()=>{
 const s=storage();let actual=make('chat',['GPT-6.2','GPT-6']);
 const catalog=new DesktopCatalogStore(s,async()=>actual);
 assert.equal(catalog.get('work'),undefined);
 await catalog.refresh(true);assert.equal(catalog.isActive('chat'),true);
 actual=make('work',['GPT-6.2 Astra','GPT-6.2 Sol']);
 await catalog.refresh(true);assert.equal(catalog.isActive('work'),true);assert.equal(catalog.isActive('chat'),false);
 assert.deepEqual(catalog.get('chat').models.map(m=>m.label),['GPT-6.2','GPT-6']);
 const restored=new DesktopCatalogStore(s,async()=>{throw Error('busy')});
 assert.deepEqual(restored.get('work').models.map(m=>m.label),['GPT-6.2 Astra','GPT-6.2 Sol']);
 assert.equal(restored.isActive('work'),false);
});
test('failed refresh retains last detected catalog, clears active confirmation and does not invent models',async()=>{
 const s=storage();let fail=false,attempts=0;
 const c=new DesktopCatalogStore(s,async()=>{attempts++;if(fail)throw Error('busy');return make('chat',['GPT-6.2']);});
 await Promise.all([c.refresh(true),c.refresh(true)]);assert.equal(attempts,1);
 fail=true;await c.refresh(true);assert.equal(c.isActive('chat'),false);assert.equal(c.get('chat').models.length,1);assert.equal(c.get('work'),undefined);
});
test('Codex App Server catalog uses model slug and excludes hidden or invalid entries',()=>{
 const models=parseAppServerModels([{id:'opaque',model:'gpt-6.2-sol',displayName:'GPT-6.2-Sol',hidden:false},{model:'hidden',displayName:'Hidden',hidden:true},{model:'bad\nslug',displayName:'bad',hidden:false}]);
 assert.deepEqual(models,[{slug:'gpt-6.2-sol',display_name:'GPT-6.2-Sol'}]);
 assert.throws(()=>parseAppServerModels({}),/Invalid/);
});
test('new Desktop routes reject a mismatched or unknown mode before changing any UI',async()=>{
 const connect=CdpClient.connect;let closed=0,commands=0;
 try{
  for(const label of ['ChatGPT','Codex']){
   CdpClient.connect=async()=>({evaluate:async()=>label,send:async()=>{commands++;throw Error('Unexpected UI write');},close:()=>closed++});
   await assert.rejects(runChatGptUiPrompt('do not send','GPT-6.2 Sol',new AbortController().signal,true,{expectedMode:'work'}),/mode/);
  }
  assert.equal(commands,0);assert.equal(closed,2);
 }finally{CdpClient.connect=connect;}
});
test('Work budget keys preserve legacy aliases and allow exact mode overrides',()=>{
 assert.equal(budgetFor('gpt-6.2-sol','work',{'work:gpt-6.2':24000}).limit,24000);
 assert.equal(budgetFor('gpt-6.2-sol','work',{'work:gpt-6.2':24000,'work:gpt-6.2-sol':32000}).limit,32000);
});
test('four manifest vendors, old extension identity and new canonical repository',()=>{
 const m=require('../package.json');
 assert.deepEqual(m.contributes.languageModelChatProviders.map(p=>p.displayName),['ChatGPT','ChatGPT Work','Codex','LV24 Orchestrator']);
 assert.equal(m.name,'lv24-codex-chatgpt');assert.equal(m.publisher,'lv24');
 assert.equal(m.repository.url,'https://github.com/LevapVeeskela/lv24-agents.git');
 assert.equal(m.contributes.configuration.properties['lv24.desktop.chatReasoningLevel'].enum.includes('3'),false);
 assert.equal(m.contributes.configuration.properties['lv24.desktop.workReasoningLevel'].enum.includes('3'),true);
});
