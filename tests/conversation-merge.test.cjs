const test=require('node:test');
const assert=require('node:assert/strict');
const {mergeConversationTranscript}=require('../out/core/conversation-merge');
const m=(role,text)=>({role,text});

test('inserts external turns before the current Copilot request',()=>{
 const base=[m('user','Start'),m('assistant','Copilot answer'),m('user','Continue')];
 const external=[m('user','Asked directly in Desktop'),m('assistant','Desktop answer')];
 assert.deepEqual(mergeConversationTranscript(base,external),[
  m('user','Start'),m('assistant','Copilot answer'),
  ...external,m('user','Continue')
 ]);
});
test('deduplicates messages already present in Copilot history by role and exact normalized text',()=>{
 const base=[m('user','Already asked'),m('assistant','Already answered'),m('user','Next')];
 const external=[m('user','Already asked'),m('assistant','New external answer')];
 assert.deepEqual(mergeConversationTranscript(base,external),[
  m('user','Already asked'),m('assistant','Already answered'),
  m('assistant','New external answer'),m('user','Next')
 ]);
});
test('preserves repeated identical messages in the base and adds an external message only once',()=>{
 const base=[m('user','Repeat'),m('assistant','Same'),m('user','Repeat'),m('user','Next')];
 const merged=mergeConversationTranscript(base,[m('user','Repeat'),m('assistant','Same'),m('assistant','New')]);
 assert.equal(merged.filter(x=>x.text==='Repeat').length,2);
 assert.equal(merged.filter(x=>x.text==='New').length,1);
});
test('handles an empty transcript and trims system-only prompt wrappers',()=>{
 assert.deepEqual(mergeConversationTranscript([], [m('user','  Hello  ')]),[m('user','Hello')]);
 assert.deepEqual(mergeConversationTranscript([m('user','Next')],[]),[m('user','Next')]);
});
