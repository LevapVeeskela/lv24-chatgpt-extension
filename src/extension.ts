import * as vscode from 'vscode';
import { CodexChatProvider } from './codex/provider';
import { ChatGptUiProvider } from './ui/provider';
import { DesktopCatalogStore } from './core/desktop-catalog';
import { OrchestratorProvider } from './core/orchestrator-provider';
import { restartChatGptApp, isBridgeReady, isChatGptRunning } from './ui/app';
import { ensureRemoteCommander } from './core/startup-connections';
import { probeConnections } from './core/connection-probe';
import { diagnostics } from './core/diagnostics-state';
import { errorMessage, log } from './log';
import { AgentGateway } from './core/gateway';
import { TaskJournal } from './core/task-journal';
import { registerManagement } from './core/management-view';
import { registerMemoryCommands } from './core/workspace-memory';
import { ConversationSyncService } from './core/conversation-sync';

const CODEX_VENDOR = 'lv24-codex-chatgpt';
const UI_VENDOR = 'lv24-chatgpt-ui';
const WORK_VENDOR = 'lv24-chatgpt-work';
const ORCHESTRATOR_VENDOR = 'lv24-orchestrator';

let startupConnectionRun: Promise<void> | undefined;

async function bootstrapConnections(
  context: vscode.ExtensionContext,
  catalog: DesktopCatalogStore,
  codexProvider: CodexChatProvider,
  uiProvider: ChatGptUiProvider,
  workProvider: ChatGptUiProvider,
  force = false
): Promise<void> {
  const startup = vscode.workspace.getConfiguration('lv24.startup');
  if (!force && !startup.get<boolean>('autoConnect', true)) {
    log('Startup connection bootstrap disabled by lv24.startup.autoConnect.');
    return;
  }

  const warnings: string[] = [];
  if (process.platform === 'win32') {
    if (startup.get<boolean>('autoStartRemoteCommander', true)) {
      try {
        const result = await ensureRemoteCommander(
          context.asAbsolutePath('resources/DesktopCommander-Remote.cmd'),
          context.globalStorageUri.fsPath
        );
        if (result.status === 'running') {
          log('Remote Desktop Commander already running; matching remote processes=' + result.processCount + '.');
          if (result.processCount > 1) log('Multiple Remote Desktop Commander processes detected; leaving them untouched.');
        } else if (result.status === 'started') {
          log('Remote Desktop Commander launcher started; matching remote processes=' + result.processCount + '.');
        } else if (result.status === 'starting') {
          log('Remote Desktop Commander launcher is already starting or another VS Code window owns startup.');
        } else if (result.status === 'node-missing') {
          warnings.push('Remote Desktop Commander needs Node.js 22.12 or newer. Install Node.js, then run LV24: Connect All Services.');
        } else if (result.status === 'node-too-old') {
          warnings.push('Remote Desktop Commander needs Node.js 22.12 or newer; detected ' + (result.detail ?? 'an older version') + '.');
        } else if (result.status === 'npx-missing') {
          warnings.push('Remote Desktop Commander could not find npx.cmd. Repair the Node.js installation and run Connect All Services.');
        } else if (result.status === 'launcher-missing') {
          warnings.push('The bundled DesktopCommander-Remote.cmd launcher is missing from the installed extension.');
        } else if (result.status === 'failed') {
          warnings.push('Remote Desktop Commander could not start: ' + (result.detail ?? 'unknown error'));
        }
      } catch (error) {
        warnings.push('Remote Desktop Commander: ' + errorMessage(error));
      }
    }

    if (startup.get<boolean>('autoStartChatGpt', true)) {
      try {
        if (await isBridgeReady()) {
          log('ChatGPT Desktop UI bridge already available on 127.0.0.1:9222.');
        } else if (isChatGptRunning()) {
          const choice = await vscode.window.showWarningMessage(
            'ChatGPT Desktop is already open without the LV24 UI bridge. Restarting will close the app and may discard an unsent draft or active response. Save or finish any work first.',
            'Restart ChatGPT'
          );
          if (choice === 'Restart ChatGPT') {
            await restartChatGptApp();
            log('ChatGPT Desktop restarted with the LV24 UI bridge.');
          } else {
            warnings.push('ChatGPT Desktop is open without the UI bridge; restart skipped to protect the current session.');
          }
        } else {
          await restartChatGptApp();
          log('ChatGPT Desktop started with the LV24 UI bridge.');
        }

        if (await isBridgeReady()) {
          await catalog.refresh(true);
          uiProvider.refresh();
          workProvider.refresh();
          log(catalog.activeMode()
            ? 'Desktop model catalog verified for ' + catalog.activeMode() + '.'
            : 'Desktop bridge is ready; model catalog awaits an idle supported model picker.');
        } else if (!warnings.some(message => message.startsWith('ChatGPT Desktop is open'))) {
          warnings.push('ChatGPT Desktop did not expose 127.0.0.1:9222.');
        }
      } catch (error) {
        warnings.push('ChatGPT Desktop: ' + errorMessage(error));
      }
    }
  } else {
    log('Automatic ChatGPT Desktop and Remote Desktop Commander startup is Windows-only.');
  }

  try {
    await codexProvider.warmup();
    log('Codex model catalog warmup completed.');
  } catch (error) {
    warnings.push('Codex model catalog: ' + errorMessage(error));
  }

  if (startup.get<boolean>('probeMcp', true)) {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (vscode.workspace.isTrusted && folders.length === 1 && folders[0].uri.scheme === 'file') {
      try {
        const repository = vscode.workspace.getConfiguration('lv24.repository');
        const orchestration = vscode.workspace.getConfiguration('lv24.orchestration');
        const result = await probeConnections(
          folders[0].uri.fsPath,
          orchestration.get<string>('workerModel', 'gpt-6.2-sol'),
          repository.get<string>('githubRepository', ''),
          repository.get<string>('desktopDeviceId', ''),
          AbortSignal.timeout(45_000)
        );
        diagnostics.connections(result);
        log('Startup MCP probe: Codex=' + result.codex + ', Desktop=' + result.desktop +
          ', repository=' + result.repository + ', Desktop MCP=' + result.desktopMcp +
          ', GitHub MCP=' + result.githubMcp + '. ' + result.detail);
        if (result.codex === 'unavailable') {
          warnings.push('Codex App Server/MCP startup probe failed. Check Output → ChatGPT (Codex).');
        }
      } catch (error) {
        warnings.push('MCP startup probe: ' + errorMessage(error));
      }
    } else {
      log('MCP startup probe skipped; it requires one trusted local workspace folder.');
    }
  }

  if (warnings.length) {
    void vscode.window.showWarningMessage('LV24 startup: ' + warnings.join(' '));
  }
}

function connectAllServices(
  context: vscode.ExtensionContext,
  catalog: DesktopCatalogStore,
  codexProvider: CodexChatProvider,
  uiProvider: ChatGptUiProvider,
  workProvider: ChatGptUiProvider,
  force = false
): Promise<void> {
  if (startupConnectionRun) return startupConnectionRun;
  startupConnectionRun = bootstrapConnections(context, catalog, codexProvider, uiProvider, workProvider, force)
    .finally(() => { startupConnectionRun = undefined; });
  return startupConnectionRun;
}

export function activate(context: vscode.ExtensionContext): void {
  const journal = new TaskJournal(context.workspaceState);
  const gateway = new AgentGateway(journal);
  const sync = new ConversationSyncService(context.workspaceState);
  sync.start();
  registerMemoryCommands(context,journal);
  const codexProvider = new CodexChatProvider(gateway,sync);
  const catalog = new DesktopCatalogStore(context.globalState);
  registerManagement(context,journal,catalog,sync);
  const uiProvider = new ChatGptUiProvider(gateway,catalog,'chat',sync);
  const workProvider = new ChatGptUiProvider(gateway,catalog,'work',sync);
  const orchestratorProvider = new OrchestratorProvider(gateway,sync);
  context.subscriptions.push(gateway, sync, codexProvider, uiProvider, workProvider);

  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(CODEX_VENDOR, codexProvider));
  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(UI_VENDOR, uiProvider));
  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(WORK_VENDOR, workProvider));
  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider(ORCHESTRATOR_VENDOR, orchestratorProvider));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e=>{if(e.affectsConfiguration('lv24.codex.transport'))codexProvider.refresh();if(e.affectsConfiguration('lv24.desktop')){uiProvider.refresh();workProvider.refresh();if(e.affectsConfiguration('lv24.desktop.syncIntervalSeconds'))sync.reconfigure();}}));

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
    vscode.commands.registerCommand('lv24.startup.connectAll', async () => {
      await connectAllServices(context, catalog, codexProvider, uiProvider, workProvider, true);
    })
  );

  context.subscriptions.push(vscode.commands.registerCommand('lv24.desktop.syncConversation',async()=>{
    const result=await sync.syncNow();
    const breakdown=result.sources
      ? ' ['+(['desktop','web','codex'] as const).map(s=>{const d=result.sources![s];return `${s}: ${d.status}${d.detail?` (${d.detail})`:''}`;}).join('; ')+']'
      : '';
    if(result.status==='synced'){
      const detail=result.imported
        ? 'Captured '+result.imported+' conversation messages.'
        : 'All readable conversations are already synchronized.';
      const extra=result.detail&&result.detail.includes('still active')?' '+result.detail:'';
      void vscode.window.showInformationMessage('LV24: '+detail+extra+' '+result.pending+' messages will be included in the next LV24 request.'+breakdown+' The visible Copilot history is not modified.');
    }else if(result.status==='busy'){
      void vscode.window.showInformationMessage('LV24: '+(result.detail||'a conversation is still generating or Desktop is busy. Automatic synchronization will retry when it is idle.')+breakdown);
    }else{
      void vscode.window.showWarningMessage('LV24: no readable conversation source found. Check ChatGPT Desktop Bridge, Codex Desktop, or configure the optional ChatGPT Web debugging port.'+breakdown);
    }
  }));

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
  void connectAllServices(context, catalog, codexProvider, uiProvider, workProvider)
    .catch(error => log('Startup connection bootstrap failed: ' + errorMessage(error)));
}
