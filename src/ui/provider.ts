import * as vscode from 'vscode';
import { runChatGptUiPrompt } from './app';
import { cleanUserPrompt, isTitleRequest, titleFromRequest } from './prompt';
import { errorMessage, log } from '../log';

interface UiModel {
  readonly id: string;
  readonly name: string;
  readonly appLabel: string;
  readonly info: vscode.LanguageModelChatInformation;
}

const UI_MODELS: readonly UiModel[] = [
  {
    id: 'chatgpt-web-gpt-6.2',
    name: 'GPT-6.2 (High)',
    appLabel: 'GPT-6.2',
    info: {
      id: 'chatgpt-web-gpt-6.2',
      name: 'GPT-6.2 (High)',
      family: 'chatgpt-ui',
      version: '1.0.0',
      detail: 'ChatGPT app · reasoning High',
      tooltip: 'Selects GPT-6.2 with reasoning High in the ChatGPT app, then sends the prompt.',
      maxInputTokens: 484_000,
      maxOutputTokens: 16_000,
      capabilities: { toolCalling: false, imageInput: false }
    }
  },
  {
    id: 'chatgpt-web-gpt-6',
    name: 'GPT-6 (High)',
    appLabel: 'GPT-6',
    info: {
      id: 'chatgpt-web-gpt-6',
      name: 'GPT-6 (High)',
      family: 'chatgpt-ui',
      version: '1.0.0',
      detail: 'ChatGPT app · reasoning High',
      tooltip: 'Selects GPT-6 with reasoning High in the ChatGPT app, then sends the prompt.',
      maxInputTokens: 484_000,
      maxOutputTokens: 16_000,
      capabilities: { toolCalling: false, imageInput: false }
    }
  },
  {
    id: 'chatgpt-web-gpt-5.6-sol',
    name: 'GPT-5.6 Sol (High)',
    appLabel: 'GPT-5.6 Sol',
    info: {
      id: 'chatgpt-web-gpt-5.6-sol',
      name: 'GPT-5.6 Sol (High)',
      family: 'chatgpt-ui',
      version: '1.0.0',
      detail: 'ChatGPT app · reasoning High',
      tooltip: 'Selects GPT-5.6 Sol with reasoning High in the ChatGPT app, then sends the prompt.',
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
      return clean.slice(0, 500);
    }
  }
  return 'default';
}

export class ChatGptUiProvider implements vscode.LanguageModelChatProvider, vscode.Disposable {
  private activeConversationKey: string | undefined;
  private readonly changeEmitter = new vscode.EventEmitter<void>();

  readonly onDidChangeLanguageModelChatInformation = this.changeEmitter.event;

  async provideLanguageModelChatInformation(
    _options: vscode.PrepareLanguageModelChatModelOptions,
    _token: vscode.CancellationToken
  ): Promise<vscode.LanguageModelChatInformation[]> {
    return UI_MODELS.map(model => model.info);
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
      throw new Error('No user message to send to ChatGPT.');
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

    const key = conversationKey(messages);
    const startNewChat = this.activeConversationKey !== key;
    this.activeConversationKey = key;

    const selected = UI_MODELS.find(candidate => candidate.id === model.id) ?? UI_MODELS[0];
    const controller = new AbortController();
    const cancellation = token.onCancellationRequested(() => controller.abort());

    try {
      const answer = await runChatGptUiPrompt(
        prompt,
        selected.appLabel,
        controller.signal,
        startNewChat
      );
      if (answer) {
        progress.report(new vscode.LanguageModelTextPart(answer));
      }
    } catch (error) {
      this.activeConversationKey = undefined;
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
    this.changeEmitter.fire();
  }

  dispose(): void {
    this.changeEmitter.dispose();
  }
}
