import * as vscode from 'vscode';
import { findCodexBinary, loadCodexModels, runCodex } from './cli';
import { runAppServer } from './app-server';
import { FALLBACK_CATALOG, type CodexCatalogModel } from './models';
import { errorMessage, log } from '../log';
import { AgentGateway } from '../core/gateway';
import { desktopModels } from '../core/models';
import { repositoryPolicy } from '../core/repository-routing';
import { readRepository } from '../core/repository-state';
import { routeRepository, routeInstruction } from '../core/repository-router';
import { desktopRoute } from '../core/desktop-route';
import { ORCHESTRATOR_MODELS, orchestratorRoute } from '../core/orchestrator-route';

function toModelInfo(model: CodexCatalogModel): vscode.LanguageModelChatInformation {
  const contextWindow = model.context_window ?? model.max_context_window ?? 500_000;
  const maxInputTokens = Math.max(32_000, contextWindow - 16_000);

  return {
    id: model.slug,
    name: model.display_name,
    family: 'codex',
    version: '1.0.0',
    detail: 'Codex agent (CLI / App Server)',
    tooltip: 'Runs the native Codex agent with the existing ChatGPT login; Desktop Commander is provided by Codex MCP.',
    maxInputTokens,
    maxOutputTokens: 16_000,
    capabilities: {
      // The Codex agent executes its own tools (including Desktop Commander),
      // so Copilot must not pass its tool catalog into this provider.
      toolCalling: false,
      imageInput: false
    }
  };
}

const UI_ALIASES = desktopModels(true);

export class CodexChatProvider implements vscode.LanguageModelChatProvider, vscode.Disposable {
  constructor(private readonly gateway: AgentGateway) {}
  private models: vscode.LanguageModelChatInformation[] = [];
  private readonly changeEmitter = new vscode.EventEmitter<void>();

  readonly onDidChangeLanguageModelChatInformation = this.changeEmitter.event;

  async provideLanguageModelChatInformation(
    options: vscode.PrepareLanguageModelChatModelOptions,
    _token: vscode.CancellationToken
  ): Promise<vscode.LanguageModelChatInformation[]> {
    if (options.silent && this.models.length > 0) {
      return this.models;
    }

    try {
      const binary = findCodexBinary();
      const catalog = await loadCodexModels(binary);
      this.models = [...ORCHESTRATOR_MODELS, ...UI_ALIASES.map(alias => alias.info), ...catalog.map(toModelInfo)];
      log(`Loaded ${this.models.length} models from ${binary}.`);
      return this.models;
    } catch (error) {
      const message = errorMessage(error);
      log(`Model catalog request failed: ${message}`);
      if (!options.silent) {
        void vscode.window.showErrorMessage(`ChatGPT (Codex): ${message}`);
      }
      if (this.models.length === 0) {
        this.models = [...ORCHESTRATOR_MODELS, ...UI_ALIASES.map(alias => alias.info), ...FALLBACK_CATALOG.map(toModelInfo)];
      }
      return this.models;
    }
  }

  async provideLanguageModelChatResponse(
    model: vscode.LanguageModelChatInformation,
    messages: readonly vscode.LanguageModelChatRequestMessage[],
    _options: vscode.ProvideLanguageModelChatResponseOptions,
    progress: vscode.Progress<vscode.LanguageModelResponsePart>,
    token: vscode.CancellationToken
  ): Promise<void> {
    await this.gateway.respond(messages, token, progress, () => {
      const alias = UI_ALIASES.find(candidate => candidate.id === model.id);
      if (alias) return desktopRoute(alias.id, alias.label);
      const folders = vscode.workspace.workspaceFolders ?? [];
      if (folders.length !== 1 || folders[0].uri.scheme !== 'file') {
        throw new Error('Open a single trusted local workspace folder before running Codex.');
      }
      const cwd = folders[0].uri.fsPath;
      if (ORCHESTRATOR_MODELS.some(m=>m.id===model.id)) return orchestratorRoute(model.id,cwd,folders[0].uri.toString());
      const config = vscode.workspace.getConfiguration('lv24.codex');
      const useAppServer = config.get<string>('transport', 'cli') === 'app-server';
      const askApproval = config.get<string>('approvalMode', 'deny') === 'ask';
      return {
        resource: 'codex-workspace:' + (process.platform === 'win32' ? cwd.toLowerCase() : cwd),
        workspace: folders[0].uri.toString(), transport: useAppServer ? 'codex-app-server' : 'codex-cli', model: model.id,
        async run(request) {
          const routing = vscode.workspace.getConfiguration('lv24.repository');
          const policy = routing.get<boolean>('fallbackEnabled',true) ? repositoryPolicy(routing.get<string>('githubRepository','')) : '';
          const prompt = [policy,request.memoryContext??'',request.prompt].filter(Boolean).join('\n\n');
          if (useAppServer) {
            const result = await runAppServer({
              binary: findCodexBinary(), cwd, model: model.id, prompt,
              signal: request.signal, onText: request.emit,
              preparePrompt: routing.get<boolean>('fallbackEnabled',true) && routing.get<boolean>('preflightEnabled',true)
                ? async (rpc,threadId,guard,signal) => {
                  const repo = await readRepository(cwd,routing.get<string>('githubRepository',''),signal);
                  const device = routing.get<string>('desktopDeviceId','').trim();
                  const route = await routeRepository(rpc,threadId,repo,signal,guard,device || undefined);
                  log('Repository preflight: '+route.kind+' — '+route.reason);
                  return routeInstruction(route)+'\n\n'+prompt;
                } : undefined,
              onEvent: kind => log('App Server event: ' + kind),
              approveCommand: askApproval ? async (approval, signal) => {
                if (signal.aborted || !vscode.workspace.isTrusted) return false;
                const choice = await vscode.window.showWarningMessage(
                  'Codex requests permission to execute a command outside its normal sandbox.',
                  {modal: true, detail: 'Command:\n' + approval.command + '\n\nWorking directory:\n' + approval.cwd},
                  'Approve once'
                );
                return choice === 'Approve once' && !signal.aborted && vscode.workspace.isTrusted;
              } : undefined
            });
            return result.threadId;
          }
          const result = await runCodex({
            binary: findCodexBinary(), model: model.id, prompt,
            cwd, signal: request.signal, onText: request.emit
          });
          return result.threadId;
        }
      };
    });
  }

  async provideTokenCount(
    _model: vscode.LanguageModelChatInformation,
    text: string | vscode.LanguageModelChatRequestMessage,
    _token: vscode.CancellationToken
  ): Promise<number> {
    return this.gateway.tokenCount(text);
  }

  refresh(): void {
    this.models = [];
    this.changeEmitter.fire();
  }

  dispose(): void {
    this.changeEmitter.dispose();
  }
}
