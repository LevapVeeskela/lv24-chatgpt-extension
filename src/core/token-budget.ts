type Tiktoken={encode(text:string,allowedSpecial:string[],disallowedSpecial:string[]):number[]};
let encoding:Tiktoken|undefined;
/** o200k_base approximation plus safety margin. Not the private model tokenizer.
 * Avoid pathological very long regex runs; the fallback is deliberately conservative. */
export function estimateTokens(text:string):number{
 if(!text)return 16;
 if(text.length>2_000_000)return Math.ceil(Buffer.byteLength(text,'utf8')/2)+16;
 try{
  if(!encoding){const {Tiktoken}=require('js-tiktoken/lite') as {Tiktoken:new (ranks:unknown)=>Tiktoken};encoding=new Tiktoken(require('js-tiktoken/ranks/o200k_base'));}
  let count=0;
  for(let start=0;start<text.length;){
   let end=Math.min(start+4096,text.length);
   if(end<text.length){const boundary=text.lastIndexOf(' ',end);if(boundary>start+2048)end=boundary+1;if(/[\uD800-\uDBFF]/.test(text[end-1]))end--;}
   const chunk=text.slice(start,end);
   count+=/[^\s]{1024}/u.test(chunk)?Math.ceil(Buffer.byteLength(chunk,'utf8')/2):encoding.encode(chunk,[],[]).length;
   start=end;
  }
  return Math.ceil(count*1.10)+16;
 }catch{return Math.ceil(Buffer.byteLength(text,'utf8')/2)+16;}
}
