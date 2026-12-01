import * as vscode from 'vscode';
import { findCodexBinary, loadCodexModels, runCodex } from './cli';
import { FALLBACK_CATALOG, type CodexCatalogModel } from './models';
import { errorMessage, log } from '../log';
import { AgentGateway } from '../core/gateway';
import { desktopModels } from '../core/models';
import { desktopRoute } from '../core/desktop-route';

function toModelInfo(model: CodexCatalogModel): vscode.LanguageModelChatInformation {
  const contextWindow = model.context_window ?? model.max_context_window ?? 500_000;
  const maxInputTokens = Math.max(32_000, contextWindow - 16_000);

  return {
    id: model.slug,
    name: model.display_name,
    family: 'codex',
    version: '1.0.0',
    detail: 'Codex agent (native CLI)',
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
      this.models = [...UI_ALIASES.map(alias => alias.info), ...catalog.map(toModelInfo)];
      log(`Loaded ${this.models.length} models from ${binary}.`);
      return this.models;
    } catch (error) {
      const message = errorMessage(error);
      log(`Model catalog request failed: ${message}`);
      if (!options.silent) {
        void vscode.window.showErrorMessage(`ChatGPT (Codex): ${message}`);
      }
      if (this.models.length === 0) {
        this.models = [...UI_ALIASES.map(alias => alias.info), ...FALLBACK_CATALOG.map(toModelInfo)];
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
      return {
        resource: 'codex-workspace:' + (process.platform === 'win32' ? cwd.toLowerCase() : cwd),
        workspace: folders[0].uri.toString(), transport: 'codex-cli', model: model.id,
        async run(request) {
          const result = await runCodex({
            binary: findCodexBinary(), model: model.id, prompt: request.prompt,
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
