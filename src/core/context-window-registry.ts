/** Operational estimates, not verified upstream context windows. */
export const contextPresets = [16_000,24_000,32_000,48_000,64_000,128_000,256_000,400_000,512_000] as const;
export const MAX_CONTEXT=1_000_000;
export function validContext(v:unknown):v is number{
 return typeof v==='number'&&Number.isInteger(v)&&v>=2048&&v<=MAX_CONTEXT;
}
export function defaultContext(model:string,mode:string):number{
 // Preserve conservative historical defaults, until the user chooses a larger experimental budget.
 const registry:Record<string,number>={
  'chat:gpt-6.2':48000,'chat:gpt-6':32000,'chat:gpt-5.6-sol':24000,
  'work:gpt-6.2-astra':48000,'work:gpt-6.2-sol':48000,'work:gpt-6.1-sol':32000,
  'work:gpt-6.1-terra':32000,'work:gpt-6-astra':32000,'work:gpt-6-sol':32000,
  'work:gpt-6-luna':32000,'work:gpt-5.6-sol':24000,'work:gpt-5.6-terra':24000,'work:gpt-5.6-luna':24000
 };
 return registry[mode+':'+model]??(model.includes('5.6')?24000:model.includes('6.2')?48000:32000);
}
export const reserveFor=(limit:number)=>Math.min(8192,Math.floor(limit/4));
export const rotationCeiling=(limit:number,threshold:number,reserve:number)=>Math.max(1,Math.floor(limit*threshold)-reserve);
export const labelTokens=(n:number)=>n%1000===0?(n/1000)+'K':String(n);
export function contextChoices(base:number):number[]{
 return [...new Set([...contextPresets,base])].sort((a,b)=>a-b);
}
