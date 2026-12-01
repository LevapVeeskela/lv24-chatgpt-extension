// Read-only diagnostic; no chat text or user/project identifiers are printed.
const {CdpClient}=require('../out/ui/cdp');
(async()=>{const c=await CdpClient.connect();try{
 const result=await c.evaluate(`(() => {
   const visible=el=>!!el.getClientRects().length;
   const buttons=[...document.querySelectorAll('button')].filter(visible);
   const composers=[...document.querySelectorAll('.ProseMirror[contenteditable="true"]')].filter(visible);
   const sends=buttons.filter(b=>/^(Send|Send message|Отправить|Отправить сообщение)$/i.test(b.getAttribute('aria-label')||''));
   return {composerCount:composers.length,hasDraft:composers.some(el=>!!el.innerText.trim()),
     pickerAvailable:buttons.some(b=>/^(Выбрать модель ChatGPT|Select ChatGPT model)$/i.test(b.getAttribute('aria-label')||'')),
     sendCount:sends.length,sendEnabled:sends.some(b=>!b.disabled && b.getAttribute('aria-disabled')!=='true'),
     newChatAvailable:buttons.some(b=>/^(Новый чат|New chat)$/i.test(b.getAttribute('aria-label')||'')),
     responseCount:document.querySelectorAll('[data-response-body]').length};
 })()`);console.log(JSON.stringify(result));
}finally{c.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
