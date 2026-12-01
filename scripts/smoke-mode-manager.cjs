// Opt-in navigation only. No generation, no new task, no repository changes.
const {CdpClient}=require('../out/ui/cdp');
const {prepareDesktopMode,inspectDesktopCatalog}=require('../out/ui/app');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const click=async(c,p)=>{for(const type of ['mousePressed','mouseReleased'])await c.send('Input.dispatchMouseEvent',{...p,type,button:'left',clickCount:1});};
const escape=async c=>{for(const type of ['keyDown','keyUp'])await c.send('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});};
(async()=>{
 const options={autoDetectMode:true,autoSwitchMode:true,autoNavigateHome:true};
 const signal=AbortSignal.timeout(45000);
 // Only enter Codex if the caller explicitly requests a round-trip test.
 if(process.argv.includes('--codex-roundtrip')){
  const c=await CdpClient.connect();let opened=false;
  try{
   const point=await c.evaluate(`(()=>{const vis=e=>e.getClientRects().length>0;const b=[...document.querySelectorAll('button')].filter(vis);
   if([...document.querySelectorAll('[role=menu],[role=dialog],[role=alertdialog],[role=progressbar],[aria-busy=true],[contenteditable=true],textarea,input[type=text]')].some(e=>vis(e)&&(!e.matches('[contenteditable=true],textarea,input[type=text]')||!!(e.value||e.innerText||'').trim())))return null;
   if(b.some(e=>/^(Stop|Stop generating|Stop response|Interrupt|Остановить|Остановить генерацию|Остановить ответ|Прервать)$/i.test(e.getAttribute('aria-label')||'')))return null;
   const mode=b.filter(e=>/переключить режим|switch mode|current mode/i.test(e.getAttribute('aria-label')||'')&&/[:：]\\s*ChatGPT$/i.test(e.getAttribute('aria-label')||''));if(mode.length!==1)return null;const r=mode[0].getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
   if(!point)throw Error('Round-trip requires an idle explicit ChatGPT screen.');
   await click(c,point);opened=true;await sleep(350);
   const target=await c.evaluate(`(()=>{const menus=[...document.querySelectorAll('[role=menu]')].filter(e=>e.getClientRects().length);if(menus.length!==1)return null;const b=[...menus[0].querySelectorAll('[role=menuitem],[role=menuitemradio]')].filter(e=>e.getClientRects().length&&e.innerText.trim().split('\\n')[0]==='Codex'&&e.getAttribute('aria-disabled')!=='true');if(b.length!==1)return null;const r=b[0].getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
   if(!target)throw Error('Codex choice not available.');
   await click(c,target);opened=false;await sleep(1200);
   console.log(JSON.stringify(await c.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].filter(e=>e.getClientRects().length);return {switcher:b.filter(e=>/переключить режим|switch mode|current mode/i.test(e.getAttribute('aria-label')||'')).map(e=>e.getAttribute('aria-label')),returnControls:b.filter(e=>/^(Назад в ChatGPT|Back to ChatGPT)$/i.test(e.getAttribute('aria-label')||'')).length,modelPicker:b.filter(e=>/выбрать модель chatgpt|select chatgpt model/i.test(e.getAttribute('aria-label')||'')).length}})()`)));
  }finally{if(opened)await escape(c).catch(()=>{});c.close();}
 }
 const mode=await prepareDesktopMode('chat',options,signal);
 const catalog=await inspectDesktopCatalog();
 if(mode!=='chat'||catalog.mode!=='chat')throw Error('Chat mode not confirmed.');
 console.log(JSON.stringify({ok:true,mode,models:catalog.models.map(m=>m.label),reasoningMax:catalog.reasoningMax}));
})().catch(e=>{console.error(e.message);process.exitCode=1});
