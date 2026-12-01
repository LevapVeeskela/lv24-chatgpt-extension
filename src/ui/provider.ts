import * as vscode from 'vscode';
import { AgentGateway } from '../core/gateway';
import { desktopModels } from '../core/models';
import { desktopRoute } from '../core/desktop-route';

const UI_MODELS = desktopModels();

export class ChatGptUiProvider implements vscode.LanguageModelChatProvider, vscode.Disposable {
  constructor(private readonly gateway: AgentGateway) {}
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
    await this.gateway.respond(messages, token, progress, () => {
      const selected = UI_MODELS.find(candidate => candidate.id === model.id);
      if (!selected) throw new Error('Unknown ChatGPT UI model. Refresh models.');
      return desktopRoute(selected.id, selected.label);
    });
  }

  async provideTokenCount(
    _model: vscode.LanguageModelChatInformation,
    text: string | vscode.LanguageModelChatRequestMessage,
    _token: vscode.CancellationToken
  ): Promise<number> {
    return this.gateway.tokenCount(text);
  }
  refresh(): void { this.changeEmitter.fire(); }
  dispose(): void { this.changeEmitter.dispose(); }
}
