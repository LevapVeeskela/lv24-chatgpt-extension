import * as vscode from 'vscode';
import { runChatGptUiPrompt } from '../ui/app';
import type { AgentRoute } from './gateway';

export function desktopRoute(model: string, label: string): AgentRoute {
  return {
    resource: 'desktop', workspace: vscode.workspace.workspaceFile?.toString() ??
      vscode.workspace.workspaceFolders?.map(folder => folder.uri.toString()).join('|') ?? 'no-folder',
    transport: 'desktop', model,
    async run(request) {
      const answer = await runChatGptUiPrompt(request.prompt, label, request.signal, true);
      request.emit(answer);
      return undefined;
    }
  };
}
