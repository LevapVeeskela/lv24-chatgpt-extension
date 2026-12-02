const test=require('node:test');
const assert=require('node:assert/strict');
const {selectChatGptWebTarget}=require('../out/ui/cdp');
const target=(url,port=9223)=>({type:'page',url,webSocketDebuggerUrl:'ws://127.0.0.1:'+port+'/devtools/page/abc'});
test('selects one exact local ChatGPT Web page on the configured CDP port',()=>{
 assert.equal(selectChatGptWebTarget([target('https://chatgpt.com/c/abc')],9223),'ws://127.0.0.1:9223/devtools/page/abc');
 assert.equal(selectChatGptWebTarget([target('https://chat.openai.com/')],9223),'ws://127.0.0.1:9223/devtools/page/abc');
});
test('rejects ambiguous ChatGPT tabs and non-ChatGPT pages',()=>{
 assert.throws(()=>selectChatGptWebTarget([target('https://chatgpt.com/'),target('https://chatgpt.com/c/abc')],9223),/Exactly one/);
 assert.throws(()=>selectChatGptWebTarget([target('https://example.com/')],9223),/Exactly one/);
});
test('rejects non-loopback or mismatched debugging endpoints',()=>{
 assert.throws(()=>selectChatGptWebTarget([{...target('https://chatgpt.com/'),webSocketDebuggerUrl:'ws://192.168.1.5:9223/devtools/page/a'}],9223),/Unexpected/);
 assert.throws(()=>selectChatGptWebTarget([target('https://chatgpt.com/',9224)],9223),/Unexpected/);
});
