import * as vscode from 'vscode';
import { runChatGptUiPrompt, type ReasoningLevel } from '../ui/app';
import type { AgentRoute } from './gateway';

export function desktopRoute(model: string, label: string): AgentRoute {
  return {
    resource: 'desktop', workspace: vscode.workspace.workspaceFile?.toString() ??
      vscode.workspace.workspaceFolders?.map(folder => folder.uri.toString()).join('|') ?? 'no-folder',
    transport: 'desktop', model,
    async run(request) {
      const config = vscode.workspace.getConfiguration('lv24.desktop');
      const level = config.get<string>('reasoningLevel','2');
      const reasoningLevel: ReasoningLevel = level === 'current' ? 'current' : ['0','1','2','3'].includes(level) ? Number(level) as 0|1|2|3 : 2;
      const seconds = config.get<number>('timeoutSeconds',300);
      await runChatGptUiPrompt(request.prompt, label, request.signal, true, {
        reasoningLevel, timeoutMs: Math.min(1800,Math.max(30,seconds))*1000,
        stream: config.get<boolean>('stream',true), onText: request.emit
      });
      return undefined;
    }
  };
}
