import * as vscode from 'vscode';
import { runChatGptUiPrompt, type ReasoningLevel } from '../ui/app';
import { DesktopContextManager, budgetFor, type ContextPlan } from './desktop-context';
import { repositoryPolicy } from './repository-routing';
import { log } from '../log';
import type { AgentRoute } from './gateway';

const contexts = new DesktopContextManager();

export function desktopRoute(model: string, label: string): AgentRoute {
  const workspace = vscode.workspace.workspaceFile?.toString() ??
      vscode.workspace.workspaceFolders?.map(folder => folder.uri.toString()).join('|') ?? 'no-folder';
  return {
    resource: 'desktop', workspace,
    transport: 'desktop', model,
    async run(request) {
      const config = vscode.workspace.getConfiguration('lv24.desktop');
      const level = config.get<string>('reasoningLevel','2');
      const reasoningLevel: ReasoningLevel = level === 'current' ? 'current' : ['0','1','2','3'].includes(level) ? Number(level) as 0|1|2|3 : 2;
      const seconds = config.get<number>('timeoutSeconds',300);
      const overrides = config.get<Record<string,unknown>>('contextBudgets',{}) ?? {};
      const threshold = config.get<number>('rotationThreshold',0.75);
      const reuse = config.get<boolean>('reuseVerifiedChat',true);
      const routing = vscode.workspace.getConfiguration('lv24.repository');
      const policy = [routing.get<boolean>('fallbackEnabled',true) ? repositoryPolicy(routing.get<string>('githubRepository','')) : '',request.memoryContext??''].filter(Boolean).join('\n\n');
      let plan: ContextPlan | undefined;
      let scope = '';
      let committed = false;
      try {
        await runChatGptUiPrompt(request.prompt, label, request.signal, true, {
          reasoningLevel, timeoutMs: Math.min(1800,Math.max(30,seconds))*1000,
          stream: config.get<boolean>('stream',true), onText: request.emit,
          plan(mode,state) {
            scope = JSON.stringify([workspace,model,mode,reasoningLevel,policy]);
            plan = contexts.plan(scope,request.transcript,state,budgetFor(model.replace(/^(ui-|chatgpt-web-)/,''),mode,overrides,threshold),policy,reuse);
            log('Desktop context: '+plan.reason+', estimated input tokens='+plan.inputTokens+', omitted entries='+plan.omitted);
            return plan;
          },
          onComplete(_mode,state,answer) {
            if (plan) { contexts.commit(scope,request.transcript,state,plan,answer); committed=true; }
          }
        });
      } finally { if (!committed) contexts.invalidate(); }
      return undefined;
    }
  };
}
