/// <reference lib="dom" />

export interface ConversationMessage {
  readonly id: string;
  readonly turnKey: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
}
export interface ConversationSnapshot {
  readonly identity: string;
  readonly turnKeys: readonly string[];
  readonly messages: readonly ConversationMessage[];
  readonly streaming: boolean;
  readonly idle: boolean;
  readonly capturedAt: number;
}

/** Serialized into ChatGPT Desktop or ChatGPT Web; only reads the visible conversation. */
export function inspectConversation(): ConversationSnapshot {
  const visible = (el: Element) => !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const label = (el: Element) => (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
  const buttons = Array.from(document.querySelectorAll('button')).filter(visible);
  const stop = buttons.some(b => /^(Stop|Stop generating|Stop response|Interrupt|Остановить|Остановить генерацию|Остановить ответ|Прервать)$/i.test(label(b)));
  const turns = Array.from(document.querySelectorAll('[data-turn-key]')).filter(visible);
  const turnKeys = turns.map(t => t.getAttribute('data-turn-key') || '');
  const menus = Array.from(document.querySelectorAll('[role="menu"],[role="dialog"],[role="alertdialog"],[role="progressbar"],[aria-busy="true"]')).some(visible);
  const composer = Array.from(document.querySelectorAll('.ProseMirror[contenteditable="true"],textarea,input[type="text"]')).filter(visible);
  const draft = composer.some(e => ((e as HTMLElement).innerText || (e as HTMLInputElement).value || '').trim().length > 0);
  const streaming = stop || turns.some(t => {
    const state = t.getAttribute('data-talvt-turn-state') || t.querySelector('[data-talvt-turn-state]')?.getAttribute('data-talvt-turn-state');
    return state === 'in_progress' || !!t.querySelector('[data-d-streaming-reveal]');
  });
  const idle = !streaming && !menus && !draft;

  const readText = (node: Element): string => {
    const clone = node.cloneNode(true) as HTMLElement;
    for (const child of Array.from(clone.querySelectorAll('button,svg,script,style,noscript,[aria-hidden="true"]'))) child.remove();
    return (clone.innerText || clone.textContent || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  };

  const messages: ConversationMessage[] = [];
  for (let index = 0; index < turns.length; index++) {
    const turn = turns[index];
    const turnKey = turnKeys[index];
    if (!turnKey) continue;
    const state = turn.getAttribute('data-talvt-turn-state') || turn.querySelector('[data-talvt-turn-state]')?.getAttribute('data-talvt-turn-state');
    if (state === 'in_progress' || (streaming && index === turns.length - 1)) continue;

    const units = Array.from(turn.querySelectorAll('[data-content-search-unit-key]')).filter(visible);
    const roles: Array<'user' | 'assistant'> = ['user', 'assistant'];
    if (units.length) {
      for (const role of roles) {
        const selected = units.filter(unit => (unit.getAttribute('data-content-search-unit-key') || '').endsWith(':' + role));
        const text = selected.map(readText).filter(Boolean).join('\n\n').slice(0, 100_000);
        if (text) messages.push({ id: turnKey + ':' + role, turnKey, role, text });
      }
      continue;
    }

    const legacy = Array.from(turn.querySelectorAll('[data-message-author-role]')).filter(visible);
    for (const role of roles) {
      const selected = legacy.filter(node => node.getAttribute('data-message-author-role') === role);
      const text = selected.map(readText).filter(Boolean).join('\n\n').slice(0, 100_000);
      if (text) messages.push({ id: turnKey + ':' + role, turnKey, role, text });
    }
  }

  return {
    identity: location.href,
    turnKeys,
    messages: messages.slice(-240),
    streaming,
    idle,
    capturedAt: Date.now()
  };
}
