const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { inspectResponse } = require('../out/ui/response');

class MockHTMLElement {
  constructor(tag, attributes = {}, children = []) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.attributes = { ...attributes };
    this.childNodes = children;
    this.children = children.filter(child => child.nodeType === 1);
    this.parentElement = null;
    this.disabled = !!attributes.disabled;
    this.className = attributes.class || '';
    for (const child of children) child.parentElement = this;
  }
  get textContent() { return this.childNodes.map(child => child.textContent || '').join(''); }
  get innerText() { return this.textContent; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
  getClientRects() { return [{}]; }
  matches(selector) {
    return selector.split(',').some(part => {
      const value = part.trim();
      if (value === 'button') return this.tagName === 'BUTTON';
      if (value === '[data-turn-key]') return this.hasAttribute('data-turn-key');
      if (value === '[data-response-body]') return this.hasAttribute('data-response-body');
      if (value === '[data-dil-response]') return this.hasAttribute('data-dil-response');
      if (value === '[data-talvt-turn-state]') return this.hasAttribute('data-talvt-turn-state');
      if (value === '[data-content-search-unit-key]') return this.hasAttribute('data-content-search-unit-key');
      if (value === '[data-message-author-role="assistant"]') return this.getAttribute('data-message-author-role') === 'assistant';
      if (value === '[data-message-author-role="user"]') return this.getAttribute('data-message-author-role') === 'user';
      if (value === '[data-message-id]') return this.hasAttribute('data-message-id');
      if (value === '.ProseMirror[contenteditable="true"]') return this.className.split(/\s+/).includes('ProseMirror') && this.getAttribute('contenteditable') === 'true';
      return false;
    });
  }
  contains(target) {
    return target === this || this.children.some(child => child.contains(target));
  }
  querySelectorAll(selector) {
    const result = [];
    const visit = node => {
      for (const child of node.children) {
        if (child.matches(selector)) result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  closest(selector) {
    let node = this;
    while (node) {
      if (node.matches(selector)) return node;
      node = node.parentElement;
    }
    return null;
  }
}
class MockText {
  constructor(text) { this.nodeType = 3; this.textContent = text; this.parentElement = null; }
}

function makeSnapshot({ status = 'in_progress', streaming = true, responseText = 'Live response', includeCopy = false, oldBody = false } = {}) {
  const response = new MockHTMLElement('div', oldBody
    ? { 'data-response-body': 'message-2' }
    : { 'data-dil-response': '', ...(streaming ? { 'data-d-streaming-reveal': '' } : {}) }, [
      new MockHTMLElement('p', {}, [new MockText(responseText)])
    ]);
  const assistant = new MockHTMLElement('div', { 'data-content-search-unit-key': 'conversation:1:assistant' }, [response, ...(includeCopy ? [new MockHTMLElement('button', { 'aria-label': 'Копировать' })] : [])]);
  const state = new MockHTMLElement('div', { 'data-talvt-turn-state': status });
  const turn = new MockHTMLElement('div', { 'data-turn-key': 'turn-1' }, [state, assistant]);
  const stop = streaming ? new MockHTMLElement('button', { 'aria-label': 'Остановить' }) : null;
  const send = new MockHTMLElement('button', { 'aria-label': 'Отправить' });
  const composer = new MockHTMLElement('div', { class: 'ProseMirror', contenteditable: 'true' });
  const root = new MockHTMLElement('main', {}, [turn, ...(stop ? [stop] : []), send, composer]);
  const document = {
    querySelectorAll(selector) { return root.querySelectorAll(selector); }
  };
  const sandbox = {
    document,
    location: { href: 'app://-/index.html' },
    HTMLElement: MockHTMLElement,
    getComputedStyle: () => ({ visibility: 'visible' })
  };
  return vm.runInNewContext('(' + inspectResponse.toString() + ')()', sandbox);
}

test('captures the current ChatGPT DIL response while it is still streaming', () => {
  const snapshot = makeSnapshot();
  assert.equal(snapshot.count, 1);
  assert.equal(snapshot.text, 'Live response');
  assert.equal(snapshot.streaming, true);
  assert.deepEqual(Array.from(snapshot.turnKeys), ['turn-1']);
  assert.equal(snapshot.turnComplete, false);
});

test('uses the current DIL response as completion evidence after the turn finishes', () => {
  const snapshot = makeSnapshot({ status: 'complete', streaming: false, includeCopy: true });
  assert.equal(snapshot.count, 1);
  assert.equal(snapshot.text, 'Live response');
  assert.equal(snapshot.streaming, false);
  assert.equal(snapshot.turnComplete, true);
  assert.equal(snapshot.completedAction, true);
});

test('retains compatibility with the legacy response-body renderer', () => {
  const snapshot = makeSnapshot({ status: 'complete', streaming: false, oldBody: true, includeCopy: true });
  assert.equal(snapshot.count, 1);
  assert.equal(snapshot.text, 'Live response');
  assert.equal(snapshot.turnComplete, true);
});
