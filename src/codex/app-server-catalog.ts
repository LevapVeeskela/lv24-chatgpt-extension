import { StdioRpc,object } from './rpc';
import type { CodexCatalogModel } from './models';
export function parseAppServerModels(data:unknown):CodexCatalogModel[]{
 if(!Array.isArray(data))throw Error('Invalid Codex model catalog.');
 return data.map(object).filter(m=>m.hidden===false&&typeof m.model==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(m.model)&&typeof m.displayName==='string'&&m.displayName.trim().length>0).map(m=>({slug:m.model as string,display_name:m.displayName as string}));
}
export async function loadAppServerModels(binary:string,cwd:string):Promise<CodexCatalogModel[]>{
 const rpc=new StdioRpc(binary,cwd);
 try{
  await rpc.request('initialize',{clientInfo:{name:'lv24-model-catalog',version:'0.9.3'}},10000);
  rpc.notify('initialized');
  const models=new Map<string,CodexCatalogModel>();const cursors=new Set<string>();let cursor:string|undefined;
  for(let i=0;i<5;i++){
   const page=object(await rpc.request('model/list',{includeHidden:false,limit:100,...(cursor?{cursor}:{})},12000));
   for(const model of parseAppServerModels(page.data))models.set(model.slug,model);
   if(page.nextCursor==null){if(!models.size)throw Error('Codex returned no visible models.');return [...models.values()];}
   if(typeof page.nextCursor!=='string'||!page.nextCursor||cursors.has(page.nextCursor))break;
   cursor=page.nextCursor;cursors.add(cursor);
  }
  throw Error('Incomplete Codex catalog.');
 }finally{await rpc.close();}
}
