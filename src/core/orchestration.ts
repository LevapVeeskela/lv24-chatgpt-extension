export interface Step { id:string; task:string; dependsOn:readonly string[]; role:'analysis'|'review' }
export interface StepResult { id:string; text:string }
export function parsePlan(raw:string):Step[]{
  if(raw.length>16000)throw Error('Plan output too large.');
  let value:unknown;
  try{value=JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*\n([\s\S]*?)\n\x60{3}$/i,'$1'));}catch{throw Error('Planner returned invalid JSON.');}
  const tasks=(value as {tasks?:unknown})?.tasks;
  if(!Array.isArray(tasks)||tasks.length<1||tasks.length>4)throw Error('Plan requires 1–4 analysis tasks.');
  const ids=new Set<string>();
  const plan=tasks.map((v:unknown):Step=>{
    const t=v as Step;
    if(!t||typeof t.id!=='string'||!/^[a-z][a-z0-9-]{0,31}$/.test(t.id)||ids.has(t.id)||
       typeof t.task!=='string'||!t.task.trim()||t.task.length>3000||!['analysis','review'].includes(t.role)||
       !Array.isArray(t.dependsOn)||t.dependsOn.some(x=>typeof x!=='string')||new Set(t.dependsOn).size!==t.dependsOn.length)throw Error('Invalid or duplicate plan task.');
    ids.add(t.id);
    return {id:t.id,task:t.task,role:t.role,dependsOn:[...t.dependsOn]};
  });
  const done=new Set<string>();
  while(done.size<plan.length){
    const ready=plan.filter(t=>!done.has(t.id)&&t.dependsOn.every(d=>done.has(d)));
    if(!ready.length)throw Error('Plan contains a cycle or unknown dependency.');
    for(const t of ready)done.add(t.id);
  }
  return plan;
}
/** Validate before any dispatch; failure stops new work and waits for active cleanup. */
export async function executePlan(plan:readonly Step[],concurrency:number,signal:AbortSignal,
  run:(step:Step,dependencies:readonly StepResult[],signal:AbortSignal)=>Promise<string>,
  onEvent:(id:string,state:'started'|'completed'|'failed')=>void=()=>{}):Promise<StepResult[]>{
  const steps=parsePlan(JSON.stringify({tasks:plan}));
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>4)throw Error('Invalid orchestration concurrency.');
  signal.throwIfAborted();
  const local=new AbortController(), combined=AbortSignal.any([signal,local.signal]);
  const results=new Map<string,StepResult>();
  const active=new Map<string,Promise<void>>();
  let failure:unknown;
  const launch=(step:Step)=>{
    const work=Promise.resolve().then(async()=>{
      combined.throwIfAborted();
      onEvent(step.id,'started');
      const text=await run(step,step.dependsOn.map(id=>results.get(id)!),combined);
      combined.throwIfAborted();
      if(!text.trim()||text.length>24000)throw Error('Worker returned empty or oversized output.');
      results.set(step.id,{id:step.id,text});
      onEvent(step.id,'completed');
    }).catch(error=>{failure??=error;local.abort();onEvent(step.id,'failed');}).finally(()=>{active.delete(step.id);});
    active.set(step.id,work);
  };
  try{
    while(results.size<steps.length){
      if(combined.aborted)break;
      for(const step of steps){
        if(active.size>=concurrency)break;
        if(!results.has(step.id)&&!active.has(step.id)&&step.dependsOn.every(id=>results.has(id)))launch(step);
      }
      if(!active.size)break;
      await Promise.race(active.values());
    }
  }finally{
    if(failure||signal.aborted)local.abort();
    await Promise.allSettled(active.values());
  }
  if(failure)throw failure;
  signal.throwIfAborted();
  if(results.size!==steps.length)throw Error('Orchestration did not complete.');
  return steps.map(s=>results.get(s.id)!);
}
