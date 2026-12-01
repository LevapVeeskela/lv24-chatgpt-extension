/// <reference lib="dom" />
export type ManualAction='mode-choice'|'dialog';
/** Serialized into the renderer. Observe visible controls only, never click.
 * Do not classify model-generated text as an authorization request. */
export function inspectManualAction(includeLatestTurn=true):ManualAction|undefined {
 const visible=(e:Element)=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
 const dialogs=Array.from(document.querySelectorAll('[role=dialog],[role=alertdialog]')).filter(visible);
 const turns=Array.from(document.querySelectorAll('[data-turn-key]')).filter(visible);
 const latest=turns.at(-1);
 const roots:Element[]=[...dialogs,...(includeLatestTurn&&latest?[latest]:[])];
 for(const root of roots){
  const buttons=Array.from(root.querySelectorAll('button,[role=button]')).filter(visible);
  if(buttons.some(b=>{
   if(b.hasAttribute('disabled')||b.getAttribute('aria-disabled')==='true')return false;
   const label=(b.getAttribute('aria-label')||b.textContent||'').trim().replace(/\s+/g,' ');
   return /^(?:Stay in Chat(?:GPT)?(?: mode)?|Keep (?:using )?Chat(?:GPT)?(?: mode)?|Continue in Chat(?:GPT)?(?: mode)?|Остаться в (?:режиме )?(?:чата|чат[еа]?|ChatGPT)(?: режиме)?|Продолжить в (?:режиме )?(?:чата|чат[еа]?|ChatGPT)|Оставаться в (?:режиме )?(?:чата|чат[еа]?|ChatGPT)|留在聊天模式|继续使用聊天模式)$/i.test(label);
  }))return 'mode-choice';
 }
 return dialogs.length?'dialog':undefined;
}
export function manualActionMessage(kind:ManualAction):string {
 return kind==='mode-choice'
  ? 'ChatGPT requires a mode choice. Confirm your preferred mode in the existing ChatGPT conversation. LV24 will wait for the same response; do not resend the request.'
  : 'ChatGPT has an open dialog. Review it in the existing ChatGPT window. LV24 will wait for the same response; no confirmation is performed automatically.';
}
