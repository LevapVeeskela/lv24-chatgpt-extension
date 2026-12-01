import * as crypto from 'node:crypto';
import * as os from 'node:os';
import * as vscode from 'vscode';
import { findCodexBinary, loadCodexModels, runCodex } from './cli';
import { FALLBACK_CATALOG, type CodexCatalogModel } from './models';
import { runChatGptUiPrompt } from '../ui/app';
import { cleanUserPrompt, isTitleRequest, titleFromRequest } from '../ui/prompt';
import { errorMessage, log } from '../log';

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
      imageInput: (model.input_modalities ?? []).includes('image')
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

function textOf(message: vscode.LanguageModelChatRequestMessage): string {
  return message.content
    .map(part => (part instanceof vscode.LanguageModelTextPart ? part.value : ''))
    .filter(Boolean)
    .join('\n');
}

function lastUserText(messages: readonly vscode.LanguageModelChatRequestMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === vscode.LanguageModelChatMessageRole.User) {
      const text = textOf(message).trim();
      if (text) {
        return text;
      }
    }
  }
  return messages.map(textOf).join('\n').trim();
}

function conversationKey(messages: readonly vscode.LanguageModelChatRequestMessage[]): string {
  for (const message of messages) {
    if (message.role !== vscode.LanguageModelChatMessageRole.User) {
      continue;
    }
    const raw = textOf(message);
    if (isTitleRequest(raw)) {
      continue;
    }
    const clean = cleanUserPrompt(raw);
    if (clean) {
      return crypto.createHash('sha1').update(clean).digest('hex');
    }
  }
  return crypto.createHash('sha1').update('default').digest('hex');
}

export class CodexChatProvider implements vscode.LanguageModelChatProvider, vscode.Disposable {
  private models: vscode.LanguageModelChatInformation[] = [];
  private uiConversationKey: string | undefined;
  private readonly threads = new Map<string, string>();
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

    const prompt = cleanUserPrompt(rawPrompt);
    if (!prompt) {
      progress.report(new vscode.LanguageModelTextPart('No prompt to send.'));
      return;
    }

    const uiAlias = UI_ALIASES.find(alias => alias.id === model.id);
    if (uiAlias) {
      const key = conversationKey(messages);
      const startNewChat = this.uiConversationKey !== key;
      this.uiConversationKey = key;
      const controller = new AbortController();
      const cancellation = token.onCancellationRequested(() => controller.abort());
      try {
        const answer = await runChatGptUiPrompt(
          prompt,
          uiAlias.label,
          controller.signal,
          startNewChat
        );
        if (answer) {
          progress.report(new vscode.LanguageModelTextPart(answer));
        }
      } catch (error) {
        this.uiConversationKey = undefined;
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
    const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir();
    const key = conversationKey(messages);
    const existingThread = this.threads.get(key);
    const controller = new AbortController();
    const cancellation = token.onCancellationRequested(() => controller.abort());

    const run = async (threadId?: string): Promise<string | undefined> => {
      const result = await runCodex({
        binary,
        model: model.id,
        prompt,
        cwd,
        threadId,
        signal: controller.signal,
        onText: text => progress.report(new vscode.LanguageModelTextPart(text))
      });
      return result.threadId;
    };

    try {
      let threadId: string | undefined;
      try {
        threadId = await run(existingThread);
      } catch (error) {
        if (!existingThread || controller.signal.aborted) {
          throw error;
        }
        log('Codex resume failed; starting a new thread.');
        this.threads.delete(key);
        threadId = await run(undefined);
      }

      if (threadId) {
        this.threads.set(key, threadId);
      }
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
    this.threads.clear();
    this.changeEmitter.fire();
  }

  dispose(): void {
    this.changeEmitter.dispose();
  }
}
