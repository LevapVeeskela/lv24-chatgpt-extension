import * as vscode from 'vscode';
import { CodexChatProvider } from './codex/provider';
import { ChatGptUiProvider } from './ui/provider';
import { DesktopCatalogStore } from './core/desktop-catalog';
import { OrchestratorProvider } from './core/orchestrator-provider';
import { restartChatGptApp, isBridgeReady } from './ui/app';
import { log } from './log';
import { AgentGateway } from './core/gateway';
import { TaskJournal } from './core/task-journal';
import { registerManagement } from './core/management-view';
import { registerMemoryCommands } from './core/workspace-memory';

const CODEX_VENDOR = 'lv24-codex-chatgpt';
const UI_VENDOR = 'lv24-chatgpt-ui';
const WORK_VENDOR = 'lv24-chatgpt-work';
const ORCHESTRATOR_VENDOR = 'lv24-orchestrator';

export function activate(context: vscode.ExtensionContext): void {
  const journal = new TaskJournal(context.workspaceState);
  const gateway = new AgentGateway(journal);
  registerMemoryCommands(context,journal);
  const codexProvider = new CodexChatProvider(gateway);
  const catalog = new DesktopCatalogStore(context.globalState);
  registerManagement(context,journal,catalog);
  const uiProvider = new ChatGptUiProvider(gateway,catalog,'chat');
  const workProvider = new ChatGptUiProvider(gateway,catalog,'work');
  const orchestratorProvider = new OrchestratorProvider(gateway);
  context.subscriptions.push(gateway, codexProvider, uiProvider, workProvider);

  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(CODEX_VENDOR, codexProvider));
  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(UI_VENDOR, uiProvider));
  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(WORK_VENDOR, workProvider));
  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(ORCHESTRATOR_VENDOR, orchestratorProvider));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e=>{if(e.affectsConfiguration('lv24.codex.transport'))codexProvider.refresh();if(e.affectsConfiguration('lv24.desktop')){uiProvider.refresh();workProvider.refresh();}}));

  context.subscriptions.push(
    vscode.commands.registerCommand('lv24-codex-chatgpt.signIn', () => {
      const terminal = vscode.window.createTerminal('Codex Login');
      terminal.show();
      terminal.sendText('codex login');
      void vscode.window.showInformationMessage(
        'Complete the Codex sign-in, then run "LV24: Refresh Models".'
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('lv24-codex-chatgpt.refreshModels', async () => {
      if(vscode.workspace.isTrusted)await catalog.refresh(true);
      codexProvider.refresh();uiProvider.refresh();workProvider.refresh();
      const mode=catalog.activeMode();
      if(mode)void vscode.window.showInformationMessage('LV24: '+mode+' catalog verified. Switch Desktop modes manually to discover the other catalog.');
      else void vscode.window.showWarningMessage('LV24: Desktop model discovery unavailable. Showing previously known or cached labels. Open ChatGPT or Work, close menus and drafts, check the bridge, then refresh.');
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
        if(vscode.workspace.isTrusted)await catalog.refresh(true);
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

  log('ChatGPT, ChatGPT Work, Codex and LV24 Orchestrator providers registered.');
}
