import * as vscode from 'vscode';
import { CodexChatProvider } from './codex/provider';
import { ChatGptUiProvider } from './ui/provider';
import { restartChatGptApp, isBridgeReady } from './ui/app';
import { log } from './log';
import { AgentGateway } from './core/gateway';
import { TaskJournal } from './core/task-journal';
import { registerManagement } from './core/management-view';
import { registerMemoryCommands } from './core/workspace-memory';

const CODEX_VENDOR = 'lv24-codex-chatgpt';
const UI_VENDOR = 'lv24-chatgpt-ui';

export function activate(context: vscode.ExtensionContext): void {
  const journal = new TaskJournal(context.workspaceState);
  const gateway = new AgentGateway(journal);
  registerMemoryCommands(context,journal);
  registerManagement(context,journal);
  const codexProvider = new CodexChatProvider(gateway);
  const uiProvider = new ChatGptUiProvider(gateway);
  context.subscriptions.push(gateway, codexProvider, uiProvider);

  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(CODEX_VENDOR, codexProvider));
  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(UI_VENDOR, uiProvider));

  context.subscriptions.push(
    vscode.commands.registerCommand('lv24-codex-chatgpt.signIn', () => {
      const terminal = vscode.window.createTerminal('Codex Login');
      terminal.show();
      terminal.sendText('codex login');
      void vscode.window.showInformationMessage(
        'Complete the Codex sign-in, then run "ChatGPT (Codex): Refresh Models".'
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('lv24-codex-chatgpt.refreshModels', () => {
      codexProvider.refresh();
      void vscode.window.showInformationMessage('ChatGPT (Codex): model list refresh requested.');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('lv24-chatgpt-ui.restartApp', async () => {
      const answer = await vscode.window.showWarningMessage(
        'This closes and restarts the ChatGPT desktop app with the local UI bridge enabled. Continue?',
        { modal: true },
        'Restart'
      );
      if (answer !== 'Restart') {
        return;
      }
      try {
        await restartChatGptApp();
        void vscode.window.showInformationMessage('ChatGPT app restarted with the UI bridge.');
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        void vscode.window.showErrorMessage(`ChatGPT (UI bridge): ${message}`);
      }
    })
  );

  context.subscriptions.push(vscode.commands.registerCommand('lv24-chatgpt-ui.checkConnection', async () => {
    const ready = await isBridgeReady();
    void vscode.window.showInformationMessage(ready ? 'ChatGPT Desktop: local debugging target is available.' : 'ChatGPT Desktop: expected local debugging target is unavailable.');
  }));

  log('ChatGPT (Codex) and ChatGPT (UI bridge) providers registered.');
}
