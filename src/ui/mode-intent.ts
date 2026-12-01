import type { DesktopMode } from './catalog';

/** Advisory intent from the selected VS Code provider, not an authorization
 * token or a way to suppress required service confirmations. */
export function modeIntent(mode:DesktopMode):string {
 const name=mode==='chat'?'ChatGPT (Chat)':'ChatGPT Work';
 return [
  'VS Code routing preference: the user selected '+name+' for this request.',
  'Continue the requested task in this selected mode using its available, authorized tools.',
  'Do not ask the user to choose the mode again or recommend changing modes merely because the task involves code, files, or a repository.',
  'If a required capability is genuinely unavailable, explain the limitation and ask only for the necessary user decision.',
  'This preference is not approval of tool calls, permissions, writes, account actions, or any required service confirmation.'
 ].join('\n');
}
