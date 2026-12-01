/** Failover is permitted only for read-only probes before task submission.
 * This guard does not intercept tools executed inside the native agent. */
export class FailoverManager {
  private phase:'preflight'|'submitted'|'uncertain'|'finished'='preflight';
  private selected?:'desktop'|'github';
  select(route:'desktop'|'github'):void{
    if(this.phase!=='preflight')throw Error('Reconcile task state before switching repository access.');
    this.selected=route;
  }
  get route(){return this.selected;}
  submit():void{if(this.phase!=='preflight')throw Error('Task already submitted.');this.phase='submitted';}
  uncertain():void{if(this.phase==='submitted')this.phase='uncertain';}
  finish():void{this.phase='finished';}
  get canFailover(){return this.phase==='preflight';}
}
