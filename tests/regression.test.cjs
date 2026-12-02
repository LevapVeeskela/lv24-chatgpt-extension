const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanUserPrompt, isTitleRequest, titleFromRequest, buildPrompt } = require('../out/ui/prompt');
const { selectChatGptTarget, CdpClient } = require('../out/ui/cdp');
const { DesktopRequestStateError } = require('../out/ui/request-state');

test('preserves local file links and tagged workspace metadata', () => {
  const input = '[main](file:///c%3A/0project/lv24-chatgpt-extension/main) inspect\n<system_reminder><workspace_info>src/extension.ts</workspace_info></system_reminder>\n<tagged_files>main</tagged_files>';
  const result = cleanUserPrompt(input);
  assert.match(result, /file:\/\/\/c%3A\/0project/);
  assert.match(result, /src\/extension.ts/);
  assert.match(result, /<tagged_files>main/);
});

test('does not truncate legitimate user text after metadata-like phrase', () => {
  const input = 'Explain Initial workspace structure and then review code.';
  assert.equal(cleanUserPrompt(input), input);
});

test('removes timestamp but preserves surrounding request', () => {
  assert.equal(cleanUserPrompt('one<current_datetime>now</current_datetime> two'), 'one two');
});

test('title requests are distinguished from ordinary tasks', () => {
  assert.ok(isTitleRequest('Please write a brief title for the following conversation:'));
  assert.ok(!isTitleRequest('Review the project and write a title.'));
});

test('title refinement preserves existing title', () => {
  const title = titleFromRequest('Please write a brief title for the following conversation:\nUser request: audit\nAgent response: wrong\nIts current title is: Audit project\nReply with that same title');
  assert.equal(title, 'Audit project');
});

test('initial title uses file link label without raw URI', () => {
  assert.equal(titleFromRequest('Please write a brief title for the following request:\n[main](file:///c%3A/project/main) inspect'), 'main inspect');
});

test('first request is sent without added transcript', () => {
  assert.equal(buildPrompt([{role:'user',text:'inspect'}]), 'inspect');
});

test('continuation contains prior user and assistant plus current request', () => {
  const result = buildPrompt([{role:'user',text:'inspect repo'}, {role:'assistant',text:'found 3 bugs'}, {role:'user',text:'fix them'}]);
  assert.match(result, /found 3 bugs/);
  assert.match(result, /Do not repeat previously executed actions/);
  assert.ok(result.endsWith('fix them'));
});

test('title metadata does not enter conversation history', () => {
  const result = buildPrompt([{role:'user',text:'Please write a brief title for the following request: test'}, {role:'user',text:'actual task'}]);
  assert.equal(result, 'actual task');
});

test('missing user request fails explicitly', () => {
  assert.throws(() => buildPrompt([{role:'assistant',text:'hello'}]), /No user message/);
});

const page = (url='ws://127.0.0.1:9222/devtools/page/abc') => ({type:'page',url:'app://-/index.html',webSocketDebuggerUrl:url});

test('selects expected local app page', () => {
  assert.equal(selectChatGptTarget([page()],9222), 'ws://127.0.0.1:9222/devtools/page/abc');
});

test('rejects arbitrary page rather than falling back', () => {
  assert.throws(() => selectChatGptTarget([{...page(),url:'https://example.org'}],9222));
});

test('rejects ambiguous targets', () => {
  assert.throws(() => selectChatGptTarget([page(),page()],9222));
});

test('rejects non-loopback, wrong port and unexpected endpoint', () => {
  for (const url of ['ws://example.org:9222/devtools/page/abc','ws://127.0.0.1:9223/devtools/page/abc','ws://127.0.0.1:9222/other','ws://user:pass@127.0.0.1:9222/devtools/page/abc','http://127.0.0.1:9222/devtools/page/abc']) {
    assert.throws(() => selectChatGptTarget([page(url)],9222));
  }
});

test('missing CDP endpoint becomes an actionable non-retriable Desktop bridge state', async () => {
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => { throw new TypeError('fetch failed'); };
    await assert.rejects(CdpClient.connect(9222), error =>
      error instanceof DesktopRequestStateError &&
      error.kind === 'bridge-unavailable' &&
      /127\.0\.0\.1:9222/.test(error.message) &&
      /Restart ChatGPT app with UI bridge/.test(error.message)
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('CDP rejects pending commands when closed and prevents new calls', async () => {
  const originalFetch = global.fetch;
  const originalWebSocket = global.WebSocket;
  class FakeSocket {
    constructor() {
      this.listeners = {};
      queueMicrotask(() => this.emit('open'));
    }
    addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
    emit(type, event) { for (const listener of this.listeners[type] ?? []) listener(event); }
    send() {}
    close() { this.emit('close'); }
  }
  try {
    global.fetch = async () => ({ok:true,json:async()=>[page()]});
    global.WebSocket = FakeSocket;
    const client = await CdpClient.connect(9222);
    const pending = client.send('Runtime.evaluate');
    const rejected = assert.rejects(pending,/closed/);
    client.close();
    await rejected;
    await assert.rejects(client.send('Runtime.evaluate'),/closed/);
  } finally {
    global.fetch = originalFetch;
    global.WebSocket = originalWebSocket;
  }
});
