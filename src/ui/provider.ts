import * as vscode from 'vscode';
import { runChatGptUiPrompt } from './app';
import { isTitleRequest, titleFromRequest } from './prompt';
import { errorMessage, log } from '../log';
import { textOf, lastUserText, mapMessages } from '../message';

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

export class ChatGptUiProvider implements vscode.LanguageModelChatProvider, vscode.Disposable {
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

    if (!vscode.workspace.isTrusted) throw new Error('Trust the workspace before sending project context.');
    const prompt = mapMessages(messages);


    const selected = UI_MODELS.find(candidate => candidate.id === model.id);
    if (!selected) throw new Error('Unknown ChatGPT UI model. Refresh models.');
    const controller = new AbortController();
    const cancellation = token.onCancellationRequested(() => controller.abort());
    if (token.isCancellationRequested) controller.abort();

    try {
      const answer = await runChatGptUiPrompt(
        prompt,
        selected.appLabel,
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
