import type * as vscode from 'vscode';
import { inspectDesktopCatalog } from '../ui/app';
import { validateCatalog,type DesktopCatalog,type DesktopMode } from '../ui/catalog';
export class DesktopCatalogStore {
 private readonly snapshots=new Map<DesktopMode,DesktopCatalog>();
 private pending?:Promise<void>;
 private lastAttempt=0;
 private active?:DesktopMode;
 private readonly listeners=new Set<()=>void>();
 constructor(private readonly storage:vscode.Memento,private readonly inspect=inspectDesktopCatalog){
  for(const mode of ['chat','work'] as const){
   const c=validateCatalog(storage.get('lv24.desktop.catalog.'+mode),mode);
   if(c)this.snapshots.set(mode,c);
  }
 }
 get(mode:DesktopMode){return this.snapshots.get(mode);}
 isActive(mode:DesktopMode){return this.active===mode;}
 subscribe(fn:()=>void){this.listeners.add(fn);return()=>this.listeners.delete(fn);}
 refresh(force=false):Promise<void>{
  if(this.pending)return this.pending;
  if(!force&&Date.now()-this.lastAttempt<15000)return Promise.resolve();
  this.lastAttempt=Date.now();
  this.pending=(async()=>{
   const previous=this.active;
   try{
    const c=await this.inspect();
    const valid=validateCatalog(c,c.mode);
    if(!valid)throw Error('Invalid catalog.');
    const old=this.snapshots.get(c.mode);
    this.active=c.mode;this.snapshots.set(c.mode,valid);
    try{await this.storage.update('lv24.desktop.catalog.'+c.mode,valid);}catch{/* in-memory catalog remains usable */}
    if(previous!==this.active||JSON.stringify(old?.models)!==JSON.stringify(c.models)||old?.reasoningMax!==c.reasoningMax)this.changed();
   }catch{this.active=undefined;if(previous!==undefined)this.changed();}
  })().finally(()=>{this.pending=undefined;});
  return this.pending;
 }
 private changed(){for(const fn of this.listeners){try{fn();}catch{/* observer */}}}
}
