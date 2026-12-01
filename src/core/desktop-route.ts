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

const contexts = new DesktopContextManager();

export function desktopRoute(model: string, label: string, expectedMode?:DesktopMode, selection:DesktopSelection={}): AgentRoute {
  const workspace = vscode.workspace.workspaceFile?.toString() ??
      vscode.workspace.workspaceFolders?.map(folder => folder.uri.toString()).join('|') ?? 'no-folder';
  return {
    resource: 'desktop', workspace,
    transport: 'desktop', model,
    async run(request) {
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
          onStalled() {
            if(request.diagnosticId)diagnostics.stage(request.diagnosticId,'Desktop awaiting response (no text progress)');
            void vscode.window.showWarningMessage('LV24 has received no new response text from ChatGPT Desktop for 45 seconds. This may be normal thinking. If the same web chat has finished, check Desktop synchronization without resending the task.');
          },
          plan(mode,state) {
            const policy=[modeIntent(mode==='work'?'work':'chat'),repositoryAndMemory].filter(Boolean).join('\n\n');
            scope = JSON.stringify([workspace,model,mode,reasoningLevel,policy]);
            const budget=budgetFor(expectedMode?modelSuffix(label):model.replace(/^(ui-|chatgpt-web-)/,''),mode,overrides,threshold);
            if(selection.context!==undefined){budget.limit=selection.context;budget.reserve=selection.reserve??budget.reserve;}
            budget.adaptive=config.get<boolean>('adaptiveContext',true);
            plan = contexts.plan(scope,request.transcript,state,budget,policy,reuse);
            metrics={mode,model,used:plan.estimatedUsed??plan.inputTokens,...budget,reserve:plan.responseReserve??budget.reserve,inputCeiling:plan.inputCeiling,reasoning:String(reasoningLevel),omitted:plan.omitted,reuse:plan.reuse,reason:plan.reason};
            if(request.diagnosticId)diagnostics.context(request.diagnosticId,metrics);
            log('Desktop context: '+plan.reason+', budget='+budget.limit+', estimated input tokens='+plan.inputTokens+', reasoning='+reasoningLevel+', omitted entries='+plan.omitted);
            return plan;
          },
          onComplete(_mode,state,answer) {
            if (plan) { contexts.commit(scope,request.transcript,state,plan,answer); committed=true; }
            if(metrics&&request.diagnosticId)diagnostics.context(request.diagnosticId,{...metrics,used:metrics.used+estimateTokens(answer)});
          }
        });
      } finally { if (!committed) contexts.invalidate(); }
      return undefined;
    }
  };
}
