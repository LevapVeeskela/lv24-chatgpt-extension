/// <reference lib="dom" />
/** This function is serialized into the renderer; keep it self-contained. */
export function inspectResponse(): ResponseSnapshot {
  const visible = (el: Element) => !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const buttons = Array.from(document.querySelectorAll('button')).filter(visible);
  const label = (el: Element) => (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
  const stop = buttons.some(b => /^(Stop|Stop generating|Stop response|Остановить|Остановить генерацию|Остановить ответ)$/i.test(label(b)));
  const turns = Array.from(document.querySelectorAll('[data-turn-key]')).filter(visible);
  const lastTurn = turns.at(-1);
  const assistantUnits = Array.from(document.querySelectorAll('[data-content-search-unit-key]')).filter(el =>
    visible(el) && (el.getAttribute('data-content-search-unit-key') || '').endsWith(':assistant'));
  // Current ChatGPT Desktop streams through data-dil-response before data-response-body is committed.
  const dilBodies = Array.from(document.querySelectorAll('[data-dil-response]')).filter(visible);
  const legacyBodies = Array.from(document.querySelectorAll('[data-response-body]')).filter(visible);
  const preferredBodies = dilBodies.length ? dilBodies : legacyBodies;
  const outerBodies = preferredBodies.filter(b => !preferredBodies.some(other => other !== b && other.contains(b)));
  // Count response-bearing turns, not individual blocks (tool messages can split a response).
  const groups = turns.length
    ? turns.map(t => outerBodies.filter(b => t.contains(b))).filter(g => g.length)
    : assistantUnits.length
      ? assistantUnits.map(unit => outerBodies.filter(b => unit.contains(b))).filter(g => g.length)
      : outerBodies.map(b => [b]);
  const activeTurn = lastTurn ?? assistantUnits.at(-1);
  const bodies = activeTurn ? outerBodies.filter(b => activeTurn.contains(b)) : outerBodies.slice(-1);
  const body = bodies.at(-1);
  const composer = Array.from(document.querySelectorAll('.ProseMirror[contenteditable="true"]')).filter(visible);
  const send = buttons.some(b => /^(Send|Send message|Отправить|Отправить сообщение|Start voice conversation|Начать голосовой разговор|Start voice mode)$/i.test(label(b)));
  const render = (node: Node, depth = 0): string => {
    if (depth > 80) return '';
    if (node.nodeType === 3) return node.textContent || '';
    if (!(node instanceof HTMLElement)) return '';
    const tag = node.tagName.toLowerCase();
    if (['button','svg','script','style','noscript'].includes(tag) || node.getAttribute('aria-hidden') === 'true') return '';
    const inner = () => Array.from(node.childNodes).map(n => render(n, depth + 1)).join('');
    if (tag === 'pre') {
      const code = node.querySelector('code');
      const raw = (code || node).textContent || '';
      const ticks = String.fromCharCode(96);
      const fence = ticks.repeat(Math.max(3, ...Array.from(raw.matchAll(/\x60+/g), m => m[0].length+1)));
      const language = (code?.className || '').match(/(?:^|\s)language-([a-zA-Z0-9_+#.-]+)(?:\s|$)/)?.[1] || '';
      return '\n\n'+fence+language+'\n'+raw.replace(/\n$/, '')+'\n'+fence+'\n\n';
    }
    if (tag === 'table') {
      const rows = Array.from(node.querySelectorAll('tr')).map(row => Array.from(row.cells).map(cell =>
        render(cell,depth+1).trim().replace(/\|/g,'\\|').replace(/\s*\n\s*/g,' ')));
      if (!rows.length || !rows[0].length) return '';
      const width = Math.max(...rows.map(row=>row.length));
      const line = (row: string[]) => '| '+Array.from({length:width},(_,i)=>row[i]||'').join(' | ')+' |';
      return '\n\n'+[line(rows[0]),line(Array(width).fill('---')),...rows.slice(1).map(line)].join('\n')+'\n\n';
    }
    if (tag === 'br') return '\n';
    if (tag === 'hr') return '\n\n---\n\n';
    if (tag === 'img') return node.getAttribute('alt') || '';
    if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(node.children).filter(x=>x.tagName==='LI');
      const start = tag === 'ol' ? Number(node.getAttribute('start') || 1) : 1;
      return '\n\n'+items.map((item,i)=> {
        const text = Array.from(item.childNodes).map(n=>render(n,depth+1)).join('').trim();
        const marker = tag === 'ol' ? (start+i)+'. ' : '- ';
        return marker+text.replace(/\n/g,'\n'+' '.repeat(marker.length));
      }).join('\n')+'\n\n';
    }
    const value=inner();
    if (tag === 'a') {
      const href=node.getAttribute('href') || '';
      if (/^https?:\/\//i.test(href) && !/[\s<>\x00-\x1f]/.test(href)) return '['+value.replace(/[\[\]]/g,'\\$&')+'](<'+href+'>)';
      return value;
    }
    if (tag === 'code') {
      const tick = String.fromCharCode(96).repeat(Math.max(1,...Array.from(value.matchAll(/\x60+/g),m=>m[0].length+1)));
      return tick+' '+value+' '+tick;
    }
    if (tag === 'strong' || tag === 'b') return value ? '**'+value+'**' : '';
    if (tag === 'em' || tag === 'i') return value ? '*'+value+'*' : '';
    if (tag === 'del' || tag === 's') return value ? '~~'+value+'~~' : '';
    if (/^h[1-6]$/.test(tag)) return '\n\n'+'#'.repeat(Number(tag[1]))+' '+value.trim()+'\n\n';
    if (tag === 'blockquote') return '\n\n'+value.trim().split('\n').map(line=>'> '+line).join('\n')+'\n\n';
    if (tag === 'p') return '\n\n'+value.trim()+'\n\n';
    return value;
  };
  // Read the live DIL tree while it streams; the final response-body wrapper may appear later.
  const text = bodies.map(b=>render(b).trim()).filter(Boolean).join('\n\n');
  const completedAction = buttons.some(b => {
    if (!/^(Copy|Copy response|Копировать|Копировать ответ)$/i.test(label(b)) || !body) return false;
    const buttonTurn = b.closest('[data-turn-key]');
    if (buttonTurn && activeTurn) return buttonTurn === activeTurn;
    const unit = b.closest('[data-content-search-unit-key]');
    if (unit) return (unit.getAttribute('data-content-search-unit-key') || '').endsWith(':assistant') && unit.contains(body);
    const legacy = b.closest('[data-message-author-role="assistant"], [data-message-id], [data-response-body]');
    return !!legacy && legacy.contains(body);
  });
  const turnKeys = turns.length
    ? turns.map(t=>t.getAttribute('data-turn-key') || '')
    : assistantUnits.length
      ? assistantUnits.map(unit=>unit.getAttribute('data-content-search-unit-key') || '')
      : outerBodies.map(b=>b.getAttribute('data-response-body') || b.getAttribute('data-dil-message-id') || '');
  const userUnits = Array.from(document.querySelectorAll('[data-content-search-unit-key]')).filter(el =>
    visible(el) && (el.getAttribute('data-content-search-unit-key') || '').endsWith(':user'));
  const turnState = activeTurn?.matches('[data-talvt-turn-state]') ? activeTurn : activeTurn?.querySelector('[data-talvt-turn-state]');
  const status = turnState?.getAttribute('data-talvt-turn-state');
  const complete = status === 'complete' && !!body && !!activeTurn?.contains(body);
  const pending = status === 'in_progress';
  const streaming = stop || pending || bodies.some(b=>b.hasAttribute('data-d-streaming-reveal'));
  return {
    count:groups.length, text, streaming, composerReady:composer.length===1 && send,
    completedAction:completedAction || complete, turnComplete:complete,
    identity:location.href, turnKeys,
    userCount:turns.length || userUnits.length || document.querySelectorAll('[data-message-author-role="user"]').length
  };
}
export interface ResponseSnapshot {
  count: number;
  text: string;
  streaming: boolean;
  composerReady: boolean;
  completedAction: boolean;
  turnComplete?:boolean;
  identity: string;
  userCount: number;
  turnKeys: string[];
}

/** Append-only Markdown streaming: only stable block boundaries are emitted
 * while the renderer is mutable. Final suffix is emitted exactly once. */
export class ResponseTracker {
  private last = '';
  private emitted = '';
  private stable = 0;
  private sawStreaming = false;
  private responseIdentity?: string;
  private responseTurnKey?:string;
  constructor(private readonly startCount: number, private readonly baselineUsers: number,
              private readonly emit: (text: string) => void, private readonly streaming = true, private readonly baselineKeys: readonly string[] = [], private readonly requireTurnKey=false) {}
  validate(state:ResponseSnapshot):void {
    const keys=state.turnKeys??[];
    if(keys.some(k=>!k)||new Set(keys).size!==keys.length)throw Error('ChatGPT conversation changed during the request.');
    let newKey:string|undefined;
    if(this.requireTurnKey){
      const anchor=this.baselineKeys[this.baselineKeys.length-1];
      if(anchor){
        const anchorIndex=keys.indexOf(anchor);
        if(anchorIndex<0)throw Error('ChatGPT conversation changed during the request.');
        const afterAnchor=keys.slice(anchorIndex+1);
        if(afterAnchor.length>1)throw Error('ChatGPT conversation changed during the request.');
        newKey=afterAnchor[0];
      }else{
        if(keys.length>1)throw Error('ChatGPT conversation changed during the request.');
        newKey=keys[0];
      }
    }else{
      if(this.baselineKeys.length&&!this.baselineKeys.every((key,i)=>keys[i]===key))throw Error('ChatGPT conversation changed during the request.');
      if(state.count<this.startCount||state.count>this.startCount+1||state.userCount>this.baselineUsers+1||
          keys.length>this.baselineKeys.length+1)throw Error('ChatGPT conversation changed during the request.');
      newKey=keys.length===this.baselineKeys.length+1?keys.at(-1):undefined;
    }
    if(this.responseTurnKey&&newKey!==this.responseTurnKey)throw Error('ChatGPT conversation changed during the request.');
    if(newKey){this.responseTurnKey=newKey;this.responseIdentity??=state.identity;}
    if(this.responseIdentity&&this.responseIdentity!==state.identity)throw Error('ChatGPT conversation changed during the request.');
  }
  accept(state: ResponseSnapshot): string | undefined {
    this.validate(state);
    if (state.streaming) this.sawStreaming = true;
    if ((this.requireTurnKey ? !this.responseTurnKey : state.count <= this.startCount) || !state.text) return;
    if (this.responseIdentity && this.responseIdentity !== state.identity) throw Error('ChatGPT conversation changed during the request.');
    this.responseIdentity = state.identity;
    const same = state.text === this.last;
    this.stable = same ? this.stable+1 : 0;
    if (!state.text.startsWith(this.emitted)) throw Error('ChatGPT rewrote already streamed text; refusing to append a conflicting answer.');
    if (this.streaming && state.streaming && this.last && state.text.startsWith(this.last)) {
      // Keep the current mutable block in reserve, including unfinished fenced code.
      const boundary = stableMarkdownBoundary(this.last);
      if (boundary > this.emitted.length) {
        const next = this.last.slice(0,boundary);
        this.emit(next.slice(this.emitted.length));
        this.emitted = next;
      }
    }
    this.last = state.text;
    if (!state.streaming && (state.turnComplete || state.composerReady && (this.sawStreaming || state.completedAction)) && this.stable >= 3) {
      if (this.streaming && state.text.length > this.emitted.length) this.emit(state.text.slice(this.emitted.length));
      this.emitted = state.text;
      return state.text;
    }
    return undefined;
  }
}
export function stableMarkdownBoundary(text: string): number {
  let fence = 0, offset = 0, boundary = 0;
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*(\x60{3,}|~{3,})/);
    if (match) {
      if (!fence) fence = match[1].length;
      else if (match[1].length >= fence) fence = 0;
    }
    offset += line.length + 1;
    if (!fence && line === '' && offset <= text.length) boundary = offset;
  }
  return boundary;
}
