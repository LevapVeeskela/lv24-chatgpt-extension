export type DesktopMode = 'chat'|'work';
export interface PickerModel {label:string;notice:string;disabled:boolean}
export interface DesktopCatalog {mode:DesktopMode;models:PickerModel[];reasoningMax:number;checkedAt:number}
export function parseDesktopMode(label:string):DesktopMode|undefined{
 const value=label.trim().split(/[:：]/).at(-1)?.trim().toLowerCase();
 if(value==='chatgpt'||value==='chat')return 'chat';
 if(value==='work'||value==='chatgpt work')return 'work';
 return undefined;
}
export function normalizePickerModels(rows:unknown):PickerModel[]{
 if(!Array.isArray(rows))throw Error('Invalid Desktop picker catalog.');
 const result:PickerModel[]=[];const seen=new Set<string>();
 for(const row of rows){
  if(!row||typeof row.text!=='string'||typeof row.disabled!=='boolean')throw Error('Invalid Desktop picker item.');
  const [first,...rest]=row.text.trim().split(/\r?\n/);
  const label=first.trim();
  if(!label||label.length>100||/[\x00-\x1f]/.test(label)||seen.has(label))throw Error('Ambiguous Desktop model catalog.');
  seen.add(label);result.push({label,notice:rest.join(' ').trim().slice(0,200),disabled:row.disabled});
 }
 if(!result.length||result.length>100)throw Error('Empty or oversized Desktop model catalog.');
 return result;
}
export function modelSuffix(label:string):string{
 const normalized=label.trim().toLowerCase().replace(/\s+/g,'-');
 // Stable IDs for existing GPT family labels; encode unfamiliar names without collisions.
 return /^[a-z0-9][a-z0-9.-]*$/.test(normalized)?normalized:'label-'+Buffer.from(label,'utf8').toString('hex');
}
export function validateCatalog(value:unknown,mode:DesktopMode):DesktopCatalog|undefined{
 if(!value||typeof value!=='object')return;
 const c=value as DesktopCatalog;
 if(c.mode!==mode||!Number.isFinite(c.checkedAt)||c.checkedAt<=0||![2,3].includes(c.reasoningMax)||!Array.isArray(c.models)||!c.models.length||c.models.length>100)return;
 const ids=new Set<string>();
 for(const m of c.models){
  if(!m||typeof m.label!=='string'||!m.label.trim()||m.label.length>100||/[\x00-\x1f]/.test(m.label)||typeof m.notice!=='string'||m.notice.length>200||typeof m.disabled!=='boolean'||ids.has(modelSuffix(m.label)))return;
  ids.add(modelSuffix(m.label));
 }
 return c;
}

export interface CatalogView { models:PickerModel[]; source:"verified"|"cached"|"baseline"; checkedAt?:number }
/** Previously observed labels, not a claim of present account entitlement. */
export function baselineModels(mode:DesktopMode):PickerModel[]{
 const labels=mode==="chat"?["GPT-6.2","GPT-6.2 Sol","GPT-6.2 Astra","GPT-6","GPT-5.6 Sol"]:["GPT-6.2 Astra","GPT-6.2 Sol","GPT-6.1 Sol","GPT-6.1 Terra","GPT-6 Astra","GPT-6 Sol","GPT-6 Luna","GPT-5.6 Sol","GPT-5.6 Terra","GPT-5.6 Luna"];
 return labels.map(label=>({label,notice:label==="GPT-5.6 Sol"&&mode==="chat"?"Previously announced retirement: December 23; verify in Desktop.":"",disabled:false}));
}
