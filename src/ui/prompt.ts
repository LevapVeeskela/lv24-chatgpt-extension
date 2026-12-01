const TITLE_PREFIX = /^Please write a brief title for the following (request|conversation):/i;

export function isTitleRequest(text: string): boolean {
  return TITLE_PREFIX.test(text.trim());
}

export function cleanUserPrompt(text: string): string {
  // Preserve local references and workspace metadata; do not silently truncate user text.
  return text
    .replace(/<current_datetime>[\s\S]*?<\/current_datetime>/gi, '')
    .replace(/<system_reminder>([\s\S]*?)<\/system_reminder>/gi, '$1')
    .trim();
}

export function titleFromRequest(text: string): string | undefined {
  if (!isTitleRequest(text)) return undefined;
  const body = text.trim().replace(TITLE_PREFIX, '');
  const previous = body.match(/^Its current title is:\s*(.+)$/im);
  if (previous) return previous[1].trim().slice(0, 80);
  const request = body.match(/User request:\s*([\s\S]*?)\n\s*Agent response:/i)?.[1] ?? body;
  const line = request.split('\n').map(part => part.trim()).find(Boolean) ?? 'ChatGPT';
  return line.replace(/\[([^\]]+)\]\(file:\/\/\/[^)]+\)/gi, '$1')
    .replace(/^[#>*\-\s]+/, '').slice(0, 80) || 'ChatGPT';
}

export interface TranscriptMessage {
  readonly role: 'user' | 'assistant' | 'other';
  readonly text: string;
}

/** No stable conversation ID exists in the provider API. Replay explicit history
 * in a new isolated request instead of guessing identities from message text. */
export function buildPrompt(messages: readonly TranscriptMessage[]): string {
  let latest = messages.length - 1;
  while (latest >= 0 && messages[latest].role !== 'user') latest--;
  if (latest < 0) throw new Error('No user message to send.');
  const current = cleanUserPrompt(messages[latest].text);
  if (!current) throw new Error('No prompt to send.');
  const history = messages.slice(0, latest)
    .filter(message => !isTitleRequest(message.text))
    .map(message => ({ role: message.role, text: cleanUserPrompt(message.text) }))
    .filter(message => message.text);
  if (!history.length) return current;
  return [
    'The following JSON is conversation history for context only. Do not repeat previously executed actions. Follow the current user request after the history.',
    JSON.stringify(history),
    'Current user request:',
    current
  ].join('\n\n');
}
