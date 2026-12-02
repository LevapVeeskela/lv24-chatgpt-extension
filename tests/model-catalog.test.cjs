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
 assert.equal(m.repository.url,'https://github.com/LevapVeeskela/lv24-chatgpt-extension.git');
 assert.equal(m.contributes.configuration.properties['lv24.desktop.chatReasoningLevel'].enum.includes('3'),false);
 assert.equal(m.contributes.configuration.properties['lv24.desktop.workReasoningLevel'].enum.includes('3'),true);
});


test('cold-start model menus remain populated when Desktop discovery is unavailable',async()=>{
 const store=storage();const catalog=new DesktopCatalogStore(store,async()=>{throw Error('Desktop mode unavailable');});
 assert.deepEqual(catalog.view('chat').models.map(m=>m.label),['GPT-6.2','GPT-6.2 Sol','GPT-6.2 Astra','GPT-6','GPT-5.6 Sol']);
 assert.equal(catalog.view('work').models.length,10);
 assert.equal(catalog.view('chat').source,'baseline');
 await catalog.refresh(true);
 assert.equal(catalog.view('chat').source,'baseline');
 assert.equal(catalog.get('chat'),undefined);
 assert.equal(store.get('lv24.desktop.catalog.chat'),undefined);
});
test('live catalog replaces baseline instead of merging removed or disabled models',async()=>{
 const store=storage();let available=true;
 const c=new DesktopCatalogStore(store,async()=>{
  if(!available)throw Error('offline');
  return {...make('chat',['GPT-6.2','GPT-5.6 Sol']),models:[{label:'GPT-6.2',notice:'',disabled:false},{label:'GPT-5.6 Sol',notice:'Retired',disabled:true}]};
 });
 await c.refresh(true);
 assert.equal(c.view('chat').source,'verified');
 assert.deepEqual(c.view('chat').models.filter(m=>!m.disabled).map(m=>m.label),['GPT-6.2']);
 assert.equal(c.view('work').source,'baseline');
 available=false;await c.refresh(true);
 assert.equal(c.view('chat').source,'cached');
 assert.deepEqual(c.view('chat').models.filter(m=>!m.disabled).map(m=>m.label),['GPT-6.2']);
 const restarted=new DesktopCatalogStore(store,async()=>{throw Error('offline')});
 assert.equal(restarted.view('chat').source,'cached');
 assert.deepEqual(restarted.view('chat').models.filter(m=>!m.disabled).map(m=>m.label),['GPT-6.2']);
});
test('provider returns separated models immediately even with pending discovery',async()=>{
 const Module=require('node:module'),original=Module._load;
 const vscode={EventEmitter:class{event=()=>{};fire(){}dispose(){}},workspace:{isTrusted:true,getConfiguration:()=>({get:(_key,fallback)=>fallback})}};
 Module._load=function(id,...args){
  if(id==='vscode')return vscode;
  if(id==='../core/gateway')return {};
  if(id==='../core/desktop-route')return {desktopRoute:(model,label,mode,selection)=>({model,label,mode,selection})};
  return original.call(this,id,...args);
 };
 let Provider;
 try{Provider=require('../out/ui/provider').ChatGptUiProvider;}finally{Module._load=original;}
 let resolve;const catalog=new DesktopCatalogStore(storage(),()=>new Promise(r=>resolve=r));
 let routed;
 const gateway={respond:async(_m,_t,_p,route)=>{routed=route();}};
 const chat=new Provider(gateway,catalog,'chat'),work=new Provider(gateway,catalog,'work');
 const token={isCancellationRequested:false};
 try{
  const models=await chat.provideLanguageModelChatInformation({},token);
  const workModels=await work.provideLanguageModelChatInformation({},token);
  assert.deepEqual(models.map(m=>m.name),['GPT-6.2','GPT-6.2 Sol','GPT-6.2 Astra','GPT-6','GPT-5.6 Sol']);
  assert.equal(workModels.length,10);
  assert.ok(models.every(m=>m.detail.includes('not verified')));
  assert.ok(models.every(m=>m.id.startsWith('chatgpt-web-')));
  assert.ok(workModels.every(m=>m.id.startsWith('chatgpt-work-')));
  assert.ok(models.every(m=>m.capabilities?.toolCalling===0),'Chat models must explicitly advertise a zero-tool limit to the host.');
  assert.ok(workModels.every(m=>m.capabilities?.toolCalling===0),'Work models must explicitly advertise a zero-tool limit to the host.');
  await chat.provideLanguageModelChatResponse(models[0],[],{},undefined,token);
  assert.deepEqual(routed,{model:'chatgpt-web-gpt-6.2',label:'GPT-6.2',mode:'chat',selection:{}});
  const schema=models[0].configurationSchema.properties;
  assert.equal(schema.contextSize.group,'tokens');
  await chat.provideLanguageModelChatResponse(models[0],[],{modelConfiguration:{contextSize:512000-8192,reasoningEffort:'1'}},undefined,token);
  assert.deepEqual(routed.selection,{context:512000,reserve:8192,reasoning:'1'});
  resolve(make('chat',['GPT-6.2']));
  await catalog.refresh();
  assert.equal((await chat.provideLanguageModelChatInformation({},token)).length,1);
  await assert.rejects(chat.provideLanguageModelChatResponse(models[1],[],{},undefined,token),/no longer/);
 }finally{chat.dispose();work.dispose();}
});
