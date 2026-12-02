const test=require('node:test');
const assert=require('node:assert/strict');
const {ResponseTracker}=require('../out/ui/response');
const {modeIntent}=require('../out/ui/mode-intent');
const {inspectManualAction}=require('../out/ui/manual-action');
const {compactContext}=require('../out/core/context-compactor');
const {estimateTokens}=require('../out/core/token-budget');

const state=(overrides={})=>({count:1,text:'Finished answer',streaming:false,composerReady:false,completedAction:true,turnComplete:true,identity:'same-chat',userCount:1,turnKeys:['new-turn'],...overrides});
test('explicitly completed new turn is delivered even while composer is unavailable',()=>{
 const out=[],t=new ResponseTracker(0,0,v=>out.push(v),true,[],true);
 t.validate(state({count:0,text:'',streaming:true,turnComplete:false,completedAction:false}));
 let answer;for(let i=0;i<5;i++)answer=t.accept(state());
 assert.equal(answer,'Finished answer');assert.equal(out.join(''),'Finished answer');
});
test('stale renderer cannot be mistaken for completed web response',()=>{
 const t=new ResponseTracker(0,0,()=>{throw Error('unexpected text')},true,[],true);
 for(let i=0;i<8;i++)assert.equal(t.accept(state({count:0,text:'',streaming:true,turnComplete:false,completedAction:false})),undefined);
});
test('after binding the new turn, reject swapped turn or chat even before text arrives',()=>{
 const t=new ResponseTracker(0,0,()=>{},true,[],true);
 t.validate(state({count:0,text:'',streaming:true}));
 assert.throws(()=>t.validate(state({turnKeys:['another-turn']})),/conversation changed/);
 assert.throws(()=>t.validate(state({identity:'another-chat'})),/conversation changed/);
 assert.equal(new ResponseTracker(0,0,()=>{},true,[],true).accept(state({turnKeys:[]})),undefined);
});
test('tolerates older turns materialized before the baseline anchor while preserving the submitted turn',()=>{
 const out=[],t=new ResponseTracker(1,1,value=>out.push(value),true,['baseline-turn'],true);
 const snapshot=state({count:2,userCount:3,turnKeys:['older-turn','baseline-turn','new-turn']});
 let answer;
 for(let i=0;i<5;i++)answer=t.accept(snapshot);
 assert.equal(answer,'Finished answer');
 assert.deepEqual(out,['Finished answer']);
});
test('rejects multiple new turns after the baseline anchor',()=>{
 const t=new ResponseTracker(1,1,()=>{},true,['baseline-turn'],true);
 assert.throws(()=>t.validate(state({count:3,userCount:4,turnKeys:['older-turn','baseline-turn','new-turn','unexpected-turn']})),/conversation changed/);
});
test('rejects a conversation that no longer contains the baseline anchor',()=>{
 const t=new ResponseTracker(1,1,()=>{},true,['baseline-turn'],true);
 assert.throws(()=>t.validate(state({turnKeys:['other-chat-turn','new-turn']})),/conversation changed/);
});
test('does not mistake newly materialized historical responses for the submitted turn',()=>{
 const t=new ResponseTracker(1,1,()=>{},true,['baseline-turn'],true);
 assert.equal(t.accept(state({count:2,userCount:2,turnKeys:['older-turn','baseline-turn'],text:'Old response'})),undefined);
});
test('mode intent is advisory and does not authorize tool actions',()=>{
 assert.match(modeIntent('chat'),/ChatGPT \(Chat\)/);
 assert.match(modeIntent('work'),/ChatGPT Work/);
 assert.match(modeIntent('chat'),/not approval/);
});
test('manual confirmation recognizes only visible enabled controls, and excludes historical turn',()=>{
 const savedDoc=global.document,savedStyle=global.getComputedStyle;
 const button=(label,enabled=true,visible=true)=>({getClientRects:()=>visible?[{}]:[],getAttribute:key=>key==='aria-label'?label:null,hasAttribute:key=>key==='disabled'&&!enabled,textContent:label});
 const root=buttons=>({getClientRects:()=>[{}],querySelectorAll:()=>buttons});
 let dialogs=[],turns=[];
 global.getComputedStyle=()=>({visibility:'visible'});
 global.document={querySelectorAll:q=>q.includes('dialog')?dialogs:turns};
 try{
  turns=[root([button('Stay in Chat')])];
  assert.equal(inspectManualAction(false),undefined);
  assert.equal(inspectManualAction(true),'mode-choice');
  turns=[root([button('Stay in Chat',false),button('Stay in Chat',true,false)])];
  assert.equal(inspectManualAction(true),undefined);
  dialogs=[root([button('Other confirmation')])];
  assert.equal(inspectManualAction(false),'dialog');
  dialogs=[root([button('Остаться в режиме чата')])];
  assert.equal(inspectManualAction(false),'mode-choice');
 }finally{global.document=savedDoc;global.getComputedStyle=savedStyle;}
});
test('large multilingual current user request stays intact during history compaction',()=>{
 const current=Array.from({length:500},(_,i)=>'Task '+i+': проверить код и сохранить результат; 保留原始内容.').join('\n')+'\nFINAL_SENTINEL';
 const history='Previous unrelated output and details. '.repeat(5000);
 const messages=[{role:'user',text:'Earlier task'},{role:'assistant',text:history},{role:'user',text:current}];
 const budget=estimateTokens(current)+500;
 const packed=compactContext(messages,budget,modeIntent('chat'));
 assert.ok(packed.omitted>0);
 assert.ok(packed.prompt.endsWith(current));
 assert.throws(()=>compactContext(messages,100,modeIntent('chat')),/exceeds/);
});


test('already active Desktop response blocks new request before any UI action',async()=>{
 const {runChatGptUiPrompt}=require('../out/ui/app');
 const {CdpClient}=require('../out/ui/cdp');
 const {DesktopRequestStateError}=require('../out/ui/request-state');
 const original=CdpClient.connect;let writes=0,closed=0;
 CdpClient.connect=async()=>({evaluate:async()=>state({streaming:true}),send:async()=>{writes++;throw Error('Unexpected write');},close:()=>closed++});
 try{
  await assert.rejects(runChatGptUiPrompt('do not resend','GPT-6.2',new AbortController().signal,true,{expectedMode:'chat'}),e=>e instanceof DesktopRequestStateError&&e.kind==='busy');
  assert.equal(writes,0);assert.equal(closed,1);
 }finally{CdpClient.connect=original;}
});
