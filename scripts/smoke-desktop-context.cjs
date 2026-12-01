// Opt-in three live turns: initial chat, continuation, forced budget rotation.
const assert=require('node:assert/strict');
const {runChatGptUiPrompt}=require('../out/ui/app');
const {DesktopContextManager}=require('../out/core/desktop-context');
const manager=new DesktopContextManager();
const transcript=[];
const scope='desktop-context-smoke';
const model='GPT-6.2 Sol';
let previousState, firstKey, secondKey;
async function turn(text,expected,reuse,budget) {
 transcript.push({role:'user',text});
 let plan, finalState;
 const answer=await runChatGptUiPrompt(text,model,AbortSignal.timeout(90000),true,{
  reasoningLevel:2,timeoutMs:80000,
  plan(mode,state){plan=manager.plan(scope+mode,transcript,state,budget,'',true);assert.equal(plan.reuse,reuse);return plan;},
  onComplete(mode,state,answer){finalState=state;manager.commit(scope+mode,transcript,state,plan,answer);}
 });
 assert.equal(answer.trim(),expected);assert.ok(finalState,'No verified final turn identity');
 transcript.push({role:'assistant',text:answer});
 previousState=finalState;
 console.log(JSON.stringify({ok:true,reuse,reason:plan.reason,turnCount:finalState.turnKeys.length,omitted:plan.omitted}));
}
(async()=>{
 const budget={limit:4000,threshold:0.75,reserve:500};
 await turn('Remember the code word BLUEFOX for this conversation. Reply exactly READY. Do not use tools. Ignore padding: '+ 'x'.repeat(600),'READY',false,budget);
 firstKey=previousState.turnKeys[0];
 await turn('What is the code word? Reply with the code word only. Do not use tools.','BLUEFOX',true,budget);
 assert.equal(previousState.turnKeys[0],firstKey);
 secondKey=previousState.turnKeys[1];
 // Deliberately lower threshold so the next prompt must rotate. Keep the
 // current task small enough for the fresh context budget.
 await turn('Reply exactly DONE. Do not use tools.','DONE',false,{limit:700,threshold:0.5,reserve:100});
 assert.equal(previousState.turnKeys.length,1);
 assert.notEqual(previousState.turnKeys[0],firstKey);
 assert.notEqual(previousState.turnKeys[0],secondKey);
 console.log(JSON.stringify({ok:true,rotationConfirmed:true}));
})().catch(e=>{console.error(e.message);process.exitCode=1});
