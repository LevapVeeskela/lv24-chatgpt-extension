const test=require('node:test');
const assert=require('node:assert/strict');
const {desktopConfiguration,resolveDesktopSelection,reasoningChoices}=require('../out/core/model-configuration');
const {DesktopModeManager,inferPickerMode,parseScreenMode}=require('../out/ui/mode-manager');
const {DesktopContextManager,estimateTokens}=require('../out/core/desktop-context');
const {contextPresets}=require('../out/core/context-window-registry');
const signal=()=>new AbortController().signal;
const picker=(labels,max)=>({models:labels.map(label=>({label,notice:'',disabled:false})),reasoningMax:max});
test('native context and reasoning selectors expose all experimental presets',()=>{
 const m=desktopConfiguration('chat',48000),p=m.configurationSchema.properties;
 assert.equal(m.maxContextWindowTokens,512000);assert.equal(m.maxInputTokens+m.maxOutputTokens,512000);
 assert.equal(p.contextSize.group,'tokens');assert.equal(p.contextSize.default+m.maxOutputTokens,48000);
 assert.deepEqual(p.contextSize.enum.map(x=>x+m.maxOutputTokens),[...contextPresets]);
 assert.deepEqual(p.reasoningEffort.enum,reasoningChoices('chat'));assert.ok(!p.reasoningEffort.enum.includes('3'));
 assert.ok(desktopConfiguration('work',48000).configurationSchema.properties.reasoningEffort.enum.includes('3'));
});
test('selected native context and reasoning are validated and decoded, not only displayed',()=>{
 const options={modelConfiguration:{contextSize:512000-8192,reasoningEffort:'2'},modelOptions:{contextSize:48000-8192,reasoningEffort:'0'}};
 assert.deepEqual(resolveDesktopSelection(options,'chat',48000),{context:512000,reserve:8192,reasoning:'2'});
 assert.deepEqual(resolveDesktopSelection({modelOptions:{contextSize:128000-8192,reasoningEffort:'3'}},'work',48000),{context:128000,reserve:8192,reasoning:'3'});
 assert.deepEqual(resolveDesktopSelection({},'chat',48000),{});
 assert.throws(()=>resolveDesktopSelection({modelConfiguration:{contextSize:999999999}},'chat',48000),/Invalid/);
 assert.throws(()=>resolveDesktopSelection({modelConfiguration:{reasoningEffort:'3'}},'chat',48000),/Unsupported/);
});
test('fallback mode inference requires known distinctive models and matching slider range',()=>{
 assert.equal(parseScreenMode('Switch mode, current mode: Codex'),'codex');
 assert.equal(inferPickerMode(picker(['GPT-6.2','GPT-6','GPT-5.6 Sol'],2)),'chat');
 assert.equal(inferPickerMode(picker(['GPT-6.2 Astra','GPT-6 Sol','GPT-5.6 Sol'],3)),'work');
 for(const p of [picker(['GPT-5.6 Sol'],2),picker(['GPT-6.2','GPT-6 Sol'],3),picker(['GPT-6.2'],3),picker(['Unknown'],2)])assert.equal(inferPickerMode(p),undefined);
});
function adapter(initial,opts={}){
 let current=initial;const calls=[];
 return {calls,explicitMode:async()=>current,inspectPicker:async()=>{calls.push('inspect');if(opts.picker)return opts.picker;throw Error('no picker');},safeToNavigate:async()=>{calls.push('idle');return opts.idle!==false;},
  returnToChat:async()=>{calls.push('return');current='chat';return true;},
  chooseMode:async mode=>{calls.push('switch:'+mode);if(opts.unavailable||opts.noSwitcher&&current==='codex')return false;current=mode;return true;},
  waitForMode:async mode=>{calls.push('verify:'+mode);return !opts.unconfirmed&&current===mode;}};
}
test('same mode or verified model picker needs no navigation',async()=>{
 const a=adapter('chat'),m=new DesktopModeManager(a,{autoSwitchMode:true});
 assert.equal(await m.ensure('chat',signal()),'chat');assert.deepEqual(a.calls,[]);
 const b=adapter(undefined,{picker:picker(['GPT-6.2','GPT-6'],2)});
 assert.equal(await new DesktopModeManager(b).ensure('chat',signal()),'chat');assert.deepEqual(b.calls,['inspect']);
});
test('safe mode transition and opt-in return verify target before use',async()=>{
 const a=adapter('chat'),m=new DesktopModeManager(a,{autoSwitchMode:true});
 assert.equal(await m.ensure('work',signal()),'work');assert.deepEqual(a.calls,['idle','switch:work','verify:work']);
 const b=adapter('codex',{noSwitcher:true}),n=new DesktopModeManager(b,{autoSwitchMode:true,autoNavigateHome:true});
 assert.equal(await n.ensure('chat',signal()),'chat');assert.deepEqual(b.calls,['idle','switch:chat','idle','return','verify:chat']);
});
test('busy UI, missing mode, unconfirmed transition and opt-out refuse to navigate or submit',async()=>{
 for(const [a,options] of [
  [adapter('chat',{idle:false}),{autoSwitchMode:true}],
  [adapter('chat',{unavailable:true}),{autoSwitchMode:true}],
  [adapter('chat',{unconfirmed:true}),{autoSwitchMode:true}],
  [adapter('chat'),{autoSwitchMode:false}],
  [adapter(undefined),{autoSwitchMode:true,autoNavigateHome:false}]
 ])await assert.rejects(new DesktopModeManager(a,options).ensure('work',signal()),/mode|Mode/);
 const busy=adapter('codex',{idle:false});await assert.rejects(new DesktopModeManager(busy,{autoSwitchMode:true,autoNavigateHome:true}).ensure('chat',signal()));
 assert.ok(!busy.calls.includes('return'));
});
test('cancellation before navigation leaves UI untouched',async()=>{
 const c=new AbortController();c.abort();const a=adapter('chat');
 await assert.rejects(new DesktopModeManager(a,{autoSwitchMode:true}).ensure('work',c.signal));assert.deepEqual(a.calls,[]);
});
test('adaptive reserve uses a verified previous response, not fictional usage',()=>{
 const manager=new DesktopContextManager(),m=(text,role='user')=>({text,role});
 const first=[m('Analyze')],answer='result item '.repeat(400),state={identity:'chat',turnKeys:['one'],text:answer};
 const budget={limit:4000,threshold:.75,reserve:300,adaptive:true};
 const plan=manager.plan('scope',first,{identity:'chat',turnKeys:[],text:''},budget,'',true);
 manager.commit('scope',first,state,plan,answer);
 const next=manager.plan('scope',[...first,m(answer,'assistant'),m('Continue')],state,budget,'',true);
 assert.ok(next.responseReserve>300);assert.ok(next.responseReserve<=Math.floor(4000/3));assert.ok(next.inputCeiling<=3700);
});
test('normal multilingual text uses tokenizer estimate rather than byte count',()=>{
 const t='Привет, как дела? 你好，世界！ Example TypeScript code. '.repeat(100);
 assert.ok(estimateTokens(t)<Math.ceil(Buffer.byteLength(t,'utf8')/2));
 assert.ok(estimateTokens('x'.repeat(10000))>1000);
});
