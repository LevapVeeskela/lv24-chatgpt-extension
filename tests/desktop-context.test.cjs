const test=require('node:test');
const assert=require('node:assert/strict');
const {DesktopContextManager,budgetFor,estimateTokens}=require('../out/core/desktop-context');
const {repositoryPolicy}=require('../out/core/repository-routing');
const m=(text,role='user')=>({role,text});
const state=(keys=[],text='')=>({turnKeys:keys,text,identity:'app://-/index.html'});
const budget={limit:4000,threshold:0.75,reserve:500};
const initial=[m('Inspect C:\\repo')];
const history=[...initial,m('Found bug 1','assistant'),m('Fix bug 1')];
const seeded=()=>{
 const manager=new DesktopContextManager();
 const plan=manager.plan('scope',initial,state(),budget,'',true);
 manager.commit('scope',initial,state(['id1'],'Found bug 1'),plan,'Found bug 1');
 return manager;
};
test('reuses exact verified prefix and sends only latest user request',()=>{
 const manager=seeded(),p=manager.plan('scope',history,state(['id1'],'Found bug 1'),budget,'',true);
 assert.equal(p.reuse,true);assert.equal(p.prompt,'Fix bug 1');
});
test('different scope, visible turn keys, history, or answer force new chat',()=>{
 for(const [scope,transcript,s] of [
 ['different',history,state(['id1'],'Found bug 1')],
 ['scope',history,state(['other'],'Found bug 1')],
 ['scope',[m('Other task'),...history.slice(1)],state(['id1'],'Found bug 1')],
 ['scope',history,state(['id1'],'Different answer')],
 ['scope',history,state([], 'Found bug 1')]
 ])assert.equal(seeded().plan(scope,transcript,s,budget,'',true).reuse,false);
});
test('rotation at threshold starts a new bounded handoff',()=>{
 const manager=new DesktopContextManager(), first=[m('Inspect repo '+ 'x'.repeat(2000))];
 const previous=manager.plan('scope',first,state(),budget,'',true);
 manager.commit('scope',first,state(['id1'],'Found bug 1'),previous,'Found bug 1');
 const plan=manager.plan('scope',[...first,m('Found bug 1','assistant'),m('Fix bug 1')],state(['id1'],'Found bug 1'),{limit:800,threshold:0.75,reserve:100},'',true);
 assert.equal(plan.reuse,false);assert.equal(plan.reason,'context-budget');
 assert.match(plan.prompt,/Fix bug 1/);assert.ok(plan.inputTokens<=500);
});
test('budget compaction preserves exact current request and recent history',()=>{
 const manager=new DesktopContextManager();
 const transcript=[m('Initial task'),m('x'.repeat(8000),'assistant'),m('recent note','assistant'),m('Current C:\\path\nDo not delete')];
 const p=manager.plan('s',transcript,state(),budget,'',true);
 assert.ok(p.omitted>0);assert.match(p.prompt,/Earlier conversation entries omitted or excerpted/);
 assert.ok(p.prompt.endsWith('Current C:\\path\nDo not delete'));
 assert.match(p.prompt,/recent note/);assert.ok(p.inputTokens<=2500);
});
test('oversized current request is rejected, not truncated',()=>{
 assert.throws(()=>new DesktopContextManager().plan('s',[m('x'.repeat(10000))],state(),budget,'',true),/Current user request exceeds/);
});
test('model and mode budget overrides take precedence and are validated',()=>{
 assert.equal(budgetFor('gpt-6.2','chat').limit,48000);
 assert.equal(budgetFor('gpt-5.6-sol','chat').limit,24000);
 assert.equal(budgetFor('gpt-6.2','chat',{'gpt-6.2':32000,'chat:gpt-6.2':16000}).limit,16000);
 assert.equal(budgetFor('gpt-6.2','work',{'gpt-6.2':32000,'chat:gpt-6.2':16000}).limit,32000);
 assert.equal(budgetFor('gpt-6.2','chat',{'gpt-6.2':-1},2).threshold,0.9);
 assert.ok(estimateTokens('Привет')>estimateTokens('hello'));
});
test('invalidated or isolated session is never reused',()=>{
 const manager=seeded();
 assert.equal(manager.plan('scope',history,state(['id1'],'Found bug 1'),budget,'',false).reuse,false);
 manager.invalidate();
 assert.equal(manager.plan('scope',history,state(['id1'],'Found bug 1'),budget,'',true).reuse,false);
});
test('repository fallback policy verifies repository and never authorizes publishing or replay',()=>{
 const policy=repositoryPolicy('owner/repo');
 assert.match(policy,/Configured GitHub repository: owner\/repo/);
 assert.match(policy,/before any changes/);assert.match(policy,/reconcile state/);
 assert.match(policy,/without explicit authorization/);
 assert.match(repositoryPolicy(''),/Ask the user/);
 assert.doesNotMatch(repositoryPolicy('owner/repo\nmalicious'),/malicious/);
});

test('literal excerpt from a large omitted first request preserves a project fact',()=>{
 const manager=new DesktopContextManager();
 const transcript=[m('Project C:\\important-repo. '+ 'x'.repeat(9000)+' final decision: do not delete.'),m('recent context','assistant'),m('Continue safely')];
 const p=manager.plan('s',transcript,state(),budget,'',true);
 assert.match(p.prompt,/Partial earlier entry/);
 assert.match(p.prompt,/important-repo/);
 assert.match(p.prompt,/do not delete/);
 assert.ok(p.prompt.endsWith('Continue safely'));
 assert.ok(p.inputTokens<=2500);
});
test('adopts external turns appended to the same verified Desktop conversation',()=>{
 const manager=seeded();
 const external=[
  {turnKey:'id2',role:'user',text:'Asked directly in Desktop'},
  {turnKey:'id2',role:'assistant',text:'Desktop answer'}
 ];
 const observed=state(['older-history','id1','id2'],'Desktop answer');
 assert.equal(manager.adoptExternal('scope',observed,external),true);
 const merged=[...initial,m('Found bug 1','assistant'),...external.map(x=>m(x.text,x.role)),m('Continue after sync')];
 const plan=manager.plan('scope',merged,observed,budget,'',true);
 assert.equal(plan.reuse,true);
 assert.equal(plan.prompt,'Continue after sync');
});
test('does not adopt external turns from a different conversation or missing anchor',()=>{
 const manager=seeded();
 const external=[{turnKey:'id2',role:'user',text:'External question'}];
 assert.equal(manager.adoptExternal('scope',{...state(['other','id2'],'Answer'),identity:'other-app'},external),false);
 assert.equal(manager.adoptExternal('scope',state(['other','id2'],'Answer'),external),false);
});
