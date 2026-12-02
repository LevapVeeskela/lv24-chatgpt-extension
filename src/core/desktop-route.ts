import * as vscode from 'vscode';
import type { DesktopSelection } from './model-configuration';
import { modeIntent } from '../ui/mode-intent';
import { manualActionMessage } from '../ui/manual-action';
import { modelSuffix,type DesktopMode } from '../ui/catalog';
import { runChatGptUiPrompt, type ReasoningLevel } from '../ui/app';
import { DesktopContextManager, budgetFor, type ContextPlan } from './desktop-context';
import { repositoryPolicy } from './repository-routing';
import { diagnostics,type ContextMetrics } from './diagnostics-state';
import { estimateTokens } from './token-budget';
import { log } from '../log';
import type { AgentRoute } from './gateway';
import type { ConversationSyncService } from './conversation-sync';

const contexts = new DesktopContextManager();

export function desktopRoute(model: string, label: string, expectedMode?:DesktopMode, selection:DesktopSelection={}, sync?:ConversationSyncService): AgentRoute {
  const workspace = vscode.workspace.workspaceFile?.toString() ??
      vscode.workspace.workspaceFolders?.map(folder => folder.uri.toString()).join('|') ?? 'no-folder';
  return {
    resource: 'desktop', workspace,
    transport: 'desktop', model,
    async run(request) {
      const pending=sync?.pendingMessages()??[];
      const pendingIds=pending.map(message=>message.id);
      const transcript=sync?sync.mergeTranscript(request.transcript,pending):request.transcript;
      const desktopExternal=pending.filter(message=>message.source==='desktop');
      const config = vscode.workspace.getConfiguration('lv24.desktop');
      const legacyLevel=config.get<string>('reasoningLevel','2');
      const level = expectedMode?config.get<string>(expectedMode+'ReasoningLevel','inherit'):legacyLevel;
      const selectedLevel=selection.reasoning??'inherit';
      const effective=selectedLevel==='inherit'?(level==='inherit'?legacyLevel:level):selectedLevel;
      const reasoningLevel: ReasoningLevel = effective === 'current' ? 'current' : ['0','1','2','3'].includes(effective) ? Number(effective) as 0|1|2|3 : 2;
      const seconds = config.get<number>('timeoutSeconds',900);
      const overrides = config.get<Record<string,unknown>>('contextBudgets',{}) ?? {};
      const threshold = config.get<number>('rotationThreshold',0.75);
      const reuse = config.get<boolean>('reuseVerifiedChat',true);
      const routing = vscode.workspace.getConfiguration('lv24.repository');
      const repositoryAndMemory = [routing.get<boolean>('fallbackEnabled',true) ? repositoryPolicy(routing.get<string>('githubRepository','')) : '',request.memoryContext??''].filter(Boolean).join('\n\n');
      let plan: ContextPlan | undefined;
      let scope = '';
      let committed = false;
      let metrics:ContextMetrics|undefined;
      try {
        await runChatGptUiPrompt(request.prompt, label, request.signal, true, {
          expectedMode, reasoningLevel, autoDetectMode:config.get<boolean>('autoDetectMode',true), autoSwitchMode:config.get<boolean>('autoSwitchMode',true), autoNavigateHome:config.get<boolean>('autoNavigateHome',false), timeoutMs: Math.min(1800,Math.max(30,seconds))*1000,
          stream: config.get<boolean>('stream',true), onText: request.emit,
          onUserAction(kind) {
            if(request.diagnosticId)diagnostics.stage(request.diagnosticId,'Desktop awaiting manual confirmation');
            void vscode.window.showWarningMessage(manualActionMessage(kind));
          },
          onStalled(state) {
            const detail='streaming='+state.streaming+', turnComplete='+!!state.turnComplete+', completedAction='+state.completedAction+', responseChars='+state.text.length+', visibleTurns='+state.turnKeys.length;
            if(request.diagnosticId)diagnostics.stage(request.diagnosticId,'Desktop stalled: '+detail);
            log('Desktop response has made no text progress for 45 seconds: '+detail+'. Continuing to observe the same turn without resubmitting.');
            const explanation=state.streaming
              ? 'Desktop still reports an active response; a long reasoning pause may be normal.'
              : state.turnComplete||state.completedAction
                ? 'Desktop reports completion, but LV24 has not received stable response text.'
                : 'Desktop does not report an active or completed response; check synchronization in the same conversation.';
            void vscode.window.showWarningMessage('LV24 has received no new response text from ChatGPT Desktop for 45 seconds. '+explanation+' Do not resend the task.');
          },
          plan(mode,state) {
            const policy=[modeIntent(mode==='work'?'work':'chat'),repositoryAndMemory].filter(Boolean).join('\n\n');
            scope = JSON.stringify([workspace,model,mode,reasoningLevel,policy]);
            const budget=budgetFor(expectedMode?modelSuffix(label):model.replace(/^(ui-|chatgpt-web-)/,''),mode,overrides,threshold);
            if(selection.context!==undefined){budget.limit=selection.context;budget.reserve=selection.reserve??budget.reserve;}
            budget.adaptive=config.get<boolean>('adaptiveContext',true);
            if(desktopExternal.length)contexts.adoptExternal(scope,state,desktopExternal);
            plan = contexts.plan(scope,transcript,state,budget,policy,reuse);
            metrics={mode,model,used:plan.estimatedUsed??plan.inputTokens,...budget,reserve:plan.responseReserve??budget.reserve,inputCeiling:plan.inputCeiling,reasoning:String(reasoningLevel),omitted:plan.omitted,reuse:plan.reuse,reason:plan.reason};
            if(request.diagnosticId)diagnostics.context(request.diagnosticId,metrics);
            log('Desktop context: '+plan.reason+', budget='+budget.limit+', estimated input tokens='+plan.inputTokens+', reasoning='+reasoningLevel+', omitted entries='+plan.omitted);
            return plan;
          },
          onComplete(_mode,state,answer) {
            if (plan) { contexts.commit(scope,transcript,state,plan,answer); committed=true; }
            if(sync){sync.acknowledge(pendingIds);sync.markOwnTurn('desktop',state.identity,state.turnKeys);}
            if(metrics&&request.diagnosticId)diagnostics.context(request.diagnosticId,{...metrics,used:metrics.used+estimateTokens(answer)});
          }
        });
      } finally { if (!committed) contexts.invalidate(); }
      return undefined;
    }
  };
}
