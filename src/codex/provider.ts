import * as vscode from 'vscode';
import { findCodexBinary, loadCodexModels, runCodex } from './cli';
import { FALLBACK_CATALOG, type CodexCatalogModel } from './models';
import { runChatGptUiPrompt } from '../ui/app';
import { isTitleRequest, titleFromRequest } from '../ui/prompt';
import { errorMessage, log } from '../log';
import { textOf, lastUserText, mapMessages } from '../message';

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

interface UiAlias {
  readonly id: string;
  readonly label: string;
  readonly info: vscode.LanguageModelChatInformation;
}

const UI_ALIASES: readonly UiAlias[] = [
  {
    id: 'ui-gpt-6.2',
    label: 'GPT-6.2',
    info: {
      id: 'ui-gpt-6.2',
      name: 'GPT-6.2 (High) — ChatGPT app',
      family: 'chatgpt-ui',
      version: '1.0.0',
      detail: 'ChatGPT app · reasoning High',
      tooltip: 'Uses the ChatGPT app UI bridge and Desktop Commander, not Codex quota.',
      maxInputTokens: 484_000,
      maxOutputTokens: 16_000,
      capabilities: { toolCalling: false, imageInput: false }
    }
  },
  {
    id: 'ui-gpt-6',
    label: 'GPT-6',
    info: {
      id: 'ui-gpt-6',
      name: 'GPT-6 (High) — ChatGPT app',
      family: 'chatgpt-ui',
      version: '1.0.0',
      detail: 'ChatGPT app · reasoning High',
      tooltip: 'Uses the ChatGPT app UI bridge and Desktop Commander, not Codex quota.',
      maxInputTokens: 484_000,
      maxOutputTokens: 16_000,
      capabilities: { toolCalling: false, imageInput: false }
    }
  },
  {
    id: 'ui-gpt-5.6-sol',
    label: 'GPT-5.6 Sol',
    info: {
      id: 'ui-gpt-5.6-sol',
      name: 'GPT-5.6 Sol (High) — ChatGPT app',
      family: 'chatgpt-ui',
      version: '1.0.0',
      detail: 'ChatGPT app · reasoning High',
      tooltip: 'Uses the ChatGPT app UI bridge and Desktop Commander, not Codex quota.',
      maxInputTokens: 484_000,
      maxOutputTokens: 16_000,
      capabilities: { toolCalling: false, imageInput: false }
    }
  }
];

export class CodexChatProvider implements vscode.LanguageModelChatProvider, vscode.Disposable {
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
    if (token.isCancellationRequested) {
      return;
    }

    const rawPrompt = lastUserText(messages);
    if (!rawPrompt) {
      throw new Error('No user message to send to Codex.');
    }

    if (isTitleRequest(rawPrompt)) {
      const title = titleFromRequest(rawPrompt) ?? 'ChatGPT';
      progress.report(new vscode.LanguageModelTextPart(title));
      return;
    }

    if (!vscode.workspace.isTrusted) throw new Error('Trust the workspace before sending project context.');
    const prompt = mapMessages(messages);

    const uiAlias = UI_ALIASES.find(alias => alias.id === model.id);
    if (uiAlias) {

      const controller = new AbortController();
      const cancellation = token.onCancellationRequested(() => controller.abort());
      if (token.isCancellationRequested) controller.abort();
      try {
        const answer = await runChatGptUiPrompt(
          prompt,
          uiAlias.label,
          controller.signal,
          true
        );
        if (answer) {
          progress.report(new vscode.LanguageModelTextPart(answer));
        }
      } catch (error) {

        if (controller.signal.aborted) {
          return;
        }
        const message = errorMessage(error);
        log(`ChatGPT UI bridge failed: ${message}`);
        void vscode.window.showErrorMessage(`ChatGPT (UI bridge): ${message}`);
        progress.report(new vscode.LanguageModelTextPart(`\n\n**ChatGPT UI bridge error:** ${message}`));
        return;
      } finally {
        cancellation.dispose();
      }
      return;
    }

    const binary = findCodexBinary();
    const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!cwd || !vscode.workspace.isTrusted) {
      throw new Error('Open a trusted workspace before running the Codex agent.');
    }
    const controller = new AbortController();
    const cancellation = token.onCancellationRequested(() => controller.abort());

    const run = async (): Promise<void> => {
      await runCodex({
        binary,
        model: model.id,
        prompt,
        cwd,
        signal: controller.signal,
        onText: text => progress.report(new vscode.LanguageModelTextPart(text))
      });
    };

    try {
      await run();
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      const message = errorMessage(error);
      log(`Codex run failed: ${message}`);
      void vscode.window.showErrorMessage(`ChatGPT (Codex): ${message}`);
      throw new Error(message);
    } finally {
      cancellation.dispose();
    }
  }

  async provideTokenCount(
    _model: vscode.LanguageModelChatInformation,
    text: string | vscode.LanguageModelChatRequestMessage,
    _token: vscode.CancellationToken
  ): Promise<number> {
    const value = typeof text === 'string' ? text : textOf(text);
    return Math.max(1, Math.ceil(value.length / 4));
  }

  refresh(): void {
    this.models = [];
    this.changeEmitter.fire();
  }

  dispose(): void {
    this.changeEmitter.dispose();
  }
}
