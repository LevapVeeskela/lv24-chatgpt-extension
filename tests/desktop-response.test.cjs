const test = require('node:test');
const assert = require('node:assert/strict');
const {ResponseTracker, stableMarkdownBoundary}=require('../out/ui/response');
const state=(text,other={})=>({count:1,text,streaming:true,composerReady:false,completedAction:false,identity:'chat-1',userCount:1,...other});
function end(tracker,text,extra={}) {
  let result;
  for(let i=0;i<5;i++)result=tracker.accept(state(text,{streaming:false,composerReady:true,...extra}));
  return result;
}
test('stream stable block once and append final suffix exactly',()=>{
  const out=[], t=new ResponseTracker(0,0,x=>out.push(x));
  t.accept(state('First paragraph.\n\nSecond'));
  t.accept(state('First paragraph.\n\nSecond paragraph.'));
  assert.deepEqual(out,['First paragraph.\n\n']);
  assert.equal(end(t,'First paragraph.\n\nSecond paragraph.'),'First paragraph.\n\nSecond paragraph.');
  assert.equal(out.join(''),'First paragraph.\n\nSecond paragraph.');
});
test('unclosed code fence is not emitted',()=>{
  const fence=String.fromCharCode(96).repeat(3);
  assert.equal(stableMarkdownBoundary('Intro\n\n'+fence+'js\nfoo\n\nbar'),7);
});
test('rewriting emitted prefix fails closed',()=>{
  const t=new ResponseTracker(0,0,()=>{});
  t.accept(state('First\n\nSecond'));
  t.accept(state('First\n\nSecond paragraph'));
  assert.throws(()=>t.accept(state('Changed\n\nSecond paragraph')),/rewrote/);
});
test('does not finish while generation is active',()=>{
  const t=new ResponseTracker(0,0,()=>{});
  for(let i=0;i<10;i++)assert.equal(t.accept(state('text')),undefined);
});
test('does not finish just because text is stable without completion evidence',()=>{
  const t=new ResponseTracker(0,0,()=>{});
  assert.equal(end(t,'text'),undefined);
});
test('fast response can finish from scoped completion action',()=>{
  const t=new ResponseTracker(0,0,()=>{});
  assert.equal(end(t,'text',{completedAction:true}),'text');
});
test('final-only mode does not emit deltas',()=>{
  const out=[],t=new ResponseTracker(0,0,x=>out.push(x),false);
  t.accept(state('First\n\nSecond'));
  t.accept(state('First\n\nSecond paragraph'));
  assert.equal(end(t,'First\n\nSecond paragraph'),'First\n\nSecond paragraph');
  assert.deepEqual(out,[]);
});
test('foreign conversation identity or extra response is rejected',()=>{
  const t=new ResponseTracker(0,0,()=>{});
  t.accept(state('text'));
  assert.throws(()=>t.accept(state('text',{identity:'other'})),/conversation changed/);
  assert.throws(()=>t.accept(state('text',{count:2})),/conversation changed/);
});
test('unexpected additional user message is rejected',()=>{
  const t=new ResponseTracker(0,0,()=>{});
  assert.throws(()=>t.accept(state('text',{userCount:2})),/conversation changed/);
});
test('ignores snapshots without new response',()=>{
  const t=new ResponseTracker(0,0,()=>{throw Error('unexpected emit')});
  assert.equal(t.accept(state('',{count:0,userCount:0})),undefined);
});
