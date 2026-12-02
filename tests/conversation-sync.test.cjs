const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const origLoad = Module._load;
const vscodeStub = {
  EventEmitter: class {
    constructor() { this.listeners = []; }
    get event() { return (fn) => { this.listeners.push(fn); return { dispose() {} }; }; }
    fire() { for (const fn of this.listeners) fn(); }
    dispose() { this.listeners = []; }
  },
  workspace: {
    getConfiguration() {
      return {
        get(key, fallback) {
          if (key === 'syncEnabled') return true;
          if (key === 'syncIntervalSeconds') return 15;
          if (key === 'webDebugPort') return 0;
          return fallback;
        }
      };
    }
  }
};
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscodeStub;
  return origLoad.apply(this, arguments);
};

const { ConversationSyncService } = require('../out/core/conversation-sync');
const { mergeConversationTranscript } = require('../out/core/conversation-merge');
const conversationUi = require('../out/ui/conversation');
const desktopApp = require('../out/ui/app');
const codexReader = require('../out/core/codex-session-reader');

function makeStorage() {
  const map = new Map();
  return {
    get(k) { return map.get(k); },
    async update(k, v) { map.set(k, v); }
  };
}

test('syncNow captures external turns across sources, merges into transcript, and acknowledges after turn', async () => {
  const storage = makeStorage();
  const origDesktop = desktopApp.readDesktopConversationIfIdle;
  const origWeb = desktopApp.readChatGptWebConversationIfIdle;
  const origCodex = codexReader.readCodexConversation;
  const origInspect = conversationUi.inspectConversation;

  desktopApp.readDesktopConversationIfIdle = async () => ({
    identity: 'app://-/index.html#c1',
    turnKeys: ['t1', 't2'],
    messages: [
      { id: 't1:user', turnKey: 't1', role: 'user', text: 'Desktop prompt' },
      { id: 't1:assistant', turnKey: 't1', role: 'assistant', text: 'Desktop reply' }
    ],
    streaming: false,
    idle: true,
    capturedAt: Date.now()
  });
  desktopApp.readChatGptWebConversationIfIdle = async () => undefined;
  codexReader.readCodexConversation = () => ({
    identity: 'codex:sess-1234',
    turnKeys: ['c1'],
    messages: [
      { id: 'c1:user', turnKey: 'c1', role: 'user', text: 'Codex task' },
      { id: 'c1:assistant', turnKey: 'c1', role: 'assistant', text: 'Codex done' }
    ],
    streaming: false,
    idle: true,
    capturedAt: Date.now()
  });

  try {
    const svc = new ConversationSyncService(storage);
    const res = await svc.syncNow();
    assert.equal(res.status, 'synced');
    assert.equal(res.imported, 4);
    assert.equal(res.pending, 4);
    assert.ok(res.sources.desktop);
    assert.ok(res.sources.codex);

    const merged = svc.mergeTranscript([{ role: 'user', text: 'Current Copilot question' }]);
    assert.equal(merged.length, 5);
    assert.equal(merged.at(-1).text, 'Current Copilot question');

    svc.acknowledge(svc.pendingIds());
    assert.equal(svc.pendingCount, 0);
    svc.dispose();
  } finally {
    desktopApp.readDesktopConversationIfIdle = origDesktop;
    desktopApp.readChatGptWebConversationIfIdle = origWeb;
    codexReader.readCodexConversation = origCodex;
    conversationUi.inspectConversation = origInspect;
  }
});

test('resets stale pending messages from a source when conversation identity changes', async () => {
  const storage = makeStorage();
  const origDesktop = desktopApp.readDesktopConversationIfIdle;
  const origWeb = desktopApp.readChatGptWebConversationIfIdle;
  const origCodex = codexReader.readCodexConversation;
  desktopApp.readChatGptWebConversationIfIdle = async () => undefined;
  codexReader.readCodexConversation = () => undefined;

  let currentIdentity = 'app://-/index.html#thread-a';
  let currentMessages = [
    { id: 'a1:user', turnKey: 'a1', role: 'user', text: 'Old thread question' },
    { id: 'a1:assistant', turnKey: 'a1', role: 'assistant', text: 'Old thread answer' }
  ];
  desktopApp.readDesktopConversationIfIdle = async () => ({
    identity: currentIdentity,
    turnKeys: currentMessages.map(m => m.turnKey),
    messages: currentMessages,
    streaming: false,
    idle: true,
    capturedAt: Date.now()
  });

  try {
    const svc = new ConversationSyncService(storage);
    await svc.syncNow();
    assert.equal(svc.pendingCount, 2);

    currentIdentity = 'app://-/index.html#thread-b';
    currentMessages = [
      { id: 'b1:user', turnKey: 'b1', role: 'user', text: 'New thread question' }
    ];
    const second = await svc.syncNow();
    assert.equal(second.status, 'synced');
    assert.equal(svc.pendingCount, 1);
    assert.equal(svc.pendingMessages()[0].text, 'New thread question');
    svc.dispose();
  } finally {
    desktopApp.readDesktopConversationIfIdle = origDesktop;
    desktopApp.readChatGptWebConversationIfIdle = origWeb;
    codexReader.readCodexConversation = origCodex;
  }
});

test('mergeConversationTranscript keeps distinct external messages without mutating input', () => {
  const base = [{ role: 'user', text: 'Hello' }, { role: 'assistant', text: 'Hi' }];
  const pending = [{ role: 'user', text: 'External question' }, { role: 'assistant', text: 'External answer' }];
  const out = mergeConversationTranscript(base, pending);
  assert.deepEqual(out, [
    { role: 'user', text: 'Hello' },
    { role: 'user', text: 'External question' },
    { role: 'assistant', text: 'External answer' },
    { role: 'assistant', text: 'Hi' }
  ]);
  assert.equal(base.length, 2);
});
