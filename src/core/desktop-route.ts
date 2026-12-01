import * as vscode from 'vscode';
import { modelSuffix,type DesktopMode } from '../ui/catalog';
import { runChatGptUiPrompt, type ReasoningLevel } from '../ui/app';
import { DesktopContextManager, budgetFor, type ContextPlan } from './desktop-context';
import { repositoryPolicy } from './repository-routing';
import { diagnostics,type ContextMetrics } from './diagnostics-state';
import { estimateTokens } from './token-budget';
import { log } from '../log';
import type { AgentRoute } from './gateway';

const contexts = new DesktopContextManager();

export function desktopRoute(model: string, label: string, expectedMode?:DesktopMode): AgentRoute {
  const workspace = vscode.workspace.workspaceFile?.toString() ??
      vscode.workspace.workspaceFolders?.map(folder => folder.uri.toString()).join('|') ?? 'no-folder';
  return {
    resource: 'desktop', workspace,
    transport: 'desktop', model,
    async run(request) {
      const config = vscode.workspace.getConfiguration('lv24.desktop');
      const legacyLevel=config.get<string>('reasoningLevel','2');
      const level = expectedMode?config.get<string>(expectedMode+'ReasoningLevel','inherit'):legacyLevel;
      const effective=level==='inherit'?legacyLevel:level;
      const reasoningLevel: ReasoningLevel = effective === 'current' ? 'current' : ['0','1','2','3'].includes(effective) ? Number(effective) as 0|1|2|3 : 2;
      const seconds = config.get<number>('timeoutSeconds',300);
      const overrides = config.get<Record<string,unknown>>('contextBudgets',{}) ?? {};
      const threshold = config.get<number>('rotationThreshold',0.75);
      const reuse = config.get<boolean>('reuseVerifiedChat',true);
      const routing = vscode.workspace.getConfiguration('lv24.repository');
      const policy = [routing.get<boolean>('fallbackEnabled',true) ? repositoryPolicy(routing.get<string>('githubRepository','')) : '',request.memoryContext??''].filter(Boolean).join('\n\n');
      let plan: ContextPlan | undefined;
      let scope = '';
      let committed = false;
      let metrics:ContextMetrics|undefined;
      try {
        await runChatGptUiPrompt(request.prompt, label, request.signal, true, {
          expectedMode, reasoningLevel, timeoutMs: Math.min(1800,Math.max(30,seconds))*1000,
          stream: config.get<boolean>('stream',true), onText: request.emit,
          plan(mode,state) {
            scope = JSON.stringify([workspace,model,mode,reasoningLevel,policy]);
            const budget=budgetFor(expectedMode?modelSuffix(label):model.replace(/^(ui-|chatgpt-web-)/,''),mode,overrides,threshold);
            plan = contexts.plan(scope,request.transcript,state,budget,policy,reuse);
            metrics={mode,model,used:plan.estimatedUsed??plan.inputTokens,...budget,omitted:plan.omitted,reuse:plan.reuse,reason:plan.reason};
            if(request.diagnosticId)diagnostics.context(request.diagnosticId,metrics);
            log('Desktop context: '+plan.reason+', estimated input tokens='+plan.inputTokens+', omitted entries='+plan.omitted);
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
