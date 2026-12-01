import { randomUUID } from 'node:crypto';
export type RunStatus='queued'|'running'|'completed'|'failed'|'cancelled';
export interface ContextMetrics { mode:string; model:string; used:number; limit:number; reserve:number; threshold:number; inputCeiling?:number; reasoning?:string; omitted:number; reuse:boolean; reason:string }
export interface GraphNode { id:string; role:'analysis'|'review'; dependsOn:readonly string[]; state:'waiting'|'started'|'completed'|'failed' }
export interface RunSnapshot { id:string; transport:string; model:string; status:RunStatus; startedAt:number; endedAt?:number; stage?:string; nodes:GraphNode[]; context?:ContextMetrics }
export interface ConnectionSnapshot { checkedAt:number; desktop:'available'|'unavailable'|'unknown'; codex:'available'|'unavailable'|'unknown'; repository:'desktop'|'github'|'unverified'|'unknown'; desktopMcp:boolean; githubMcp:boolean; detail:string }
const terminal=(s:RunStatus)=>['completed','failed','cancelled'].includes(s);
export class DiagnosticsState {
 private readonly runs=new Map<string,RunSnapshot>();
 private readonly listeners=new Set<()=>void>();
 private connection?:ConnectionSnapshot;
 constructor(private readonly retention=30,private readonly now=Date.now){}
 subscribe(fn:()=>void):()=>void{this.listeners.add(fn);return ()=>this.listeners.delete(fn);}
 private change(){for(const fn of this.listeners){try{fn();}catch{/* monitoring cannot break execution */}}}
 begin(transport:string,model:string):string{
  const id=randomUUID();this.runs.set(id,{id,transport,model,status:'queued',startedAt:this.now(),nodes:[]});this.change();return id;
 }
 status(id:string,status:RunStatus):void{
  const r=this.runs.get(id);if(!r||terminal(r.status))return;
  r.status=status;if(terminal(status))r.endedAt=this.now();
  const done=[...this.runs.values()].filter(x=>terminal(x.status));
  for(const old of done.slice(0,Math.max(0,done.length-this.retention)))this.runs.delete(old.id);
  this.change();
 }
 stage(id:string,stage:string):void{const r=this.runs.get(id);if(!r||terminal(r.status))return;r.stage=stage;this.change();}
 graph(id:string,nodes:readonly {id:string;role:'analysis'|'review';dependsOn:readonly string[]}[]):void{
  const r=this.runs.get(id);if(!r||terminal(r.status))return;
  r.nodes=nodes.slice(0,4).map(n=>({id:n.id,role:n.role,dependsOn:[...n.dependsOn],state:'waiting'}));this.change();
 }
 node(id:string,node:string,state:GraphNode['state']):void{
  const r=this.runs.get(id);const n=r?.nodes.find(n=>n.id===node);
  if(!r||!n||terminal(r.status)||n.state==='completed'||n.state==='failed')return;
  n.state=state;this.change();
 }
 context(id:string,data:ContextMetrics):void{const r=this.runs.get(id);if(!r||terminal(r.status))return;r.context={...data};this.change();}
 connections(data:ConnectionSnapshot):void{this.connection={...data};this.change();}
 snapshot(){return {runs:structuredClone([...this.runs.values()].reverse()),connection:this.connection?{...this.connection}:undefined};}
}
export const diagnostics=new DiagnosticsState();
