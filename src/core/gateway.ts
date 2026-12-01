import * as vscode from 'vscode';
import { lastUserText, toTranscript, textOf } from '../message';
import { isTitleRequest, titleFromRequest, buildPrompt, type TranscriptMessage } from '../ui/prompt';
import { errorMessage, log } from '../log';
import { RequestCoordinator } from './request-coordinator';
import { SessionManager } from './session-manager';

export interface AgentRequest {
  readonly prompt: string;
  readonly transcript: readonly TranscriptMessage[];
  readonly signal: AbortSignal;
  readonly previousThreadId?: string;
  emit(text: string): void;
}
export interface AgentRoute {
  readonly resource: string;
  readonly workspace: string;
  readonly transport: string;
  readonly model: string;
  run(request: AgentRequest): Promise<string | undefined>;
}

/** One gateway is shared by both providers, including legacy UI aliases. */
export class AgentGateway implements vscode.Disposable {
  private readonly queue = new RequestCoordinator();
  private readonly sessions = new SessionManager();
  private readonly controllers = new Set<AbortController>();
  private disposed = false;

  async respond(
    messages: readonly vscode.LanguageModelChatRequestMessage[],
    token: vscode.CancellationToken,
    progress: vscode.Progress<vscode.LanguageModelResponsePart>,
    routeFactory: () => AgentRoute
  ): Promise<void> {
    if (token.isCancellationRequested) return;
    if (this.disposed) throw new Error('Agent gateway is disposed.');
    const raw = lastUserText(messages);
    if (!raw) throw new Error('No user message to send.');
    if (isTitleRequest(raw)) {
      progress.report(new vscode.LanguageModelTextPart(titleFromRequest(raw) ?? 'ChatGPT'));
      return;
    }
    if (!vscode.workspace.isTrusted) throw new Error('Trust the workspace before sending project context.');
    const route = routeFactory();
    const transcript = toTranscript(messages);
    const prompt = buildPrompt(transcript);
    const controller = new AbortController();
    this.controllers.add(controller);
    const cancellation = token.onCancellationRequested(() => controller.abort());
    if (token.isCancellationRequested) controller.abort();
    try {
      await this.queue.run(route.resource, controller.signal, async signal => {
        // Stable provider API exposes no conversation ID. Stay stateless rather
        // than guessing from prompt text or using modelOptions as identity.
        const lease = this.sessions.begin(route);
        try {
          if (!vscode.workspace.isTrusted) throw new Error('Workspace is no longer trusted.');
          const result = await route.run({
            prompt, transcript, signal, previousThreadId: lease.previousThreadId,
            emit: text => { if (text && !signal.aborted) progress.report(new vscode.LanguageModelTextPart(text)); }
          });
          if (signal.aborted) throw signal.reason ?? new Error('Cancelled.');
          if (result) lease.commit(result); else lease.invalidate();
        } catch (error) {
          lease.invalidate();
          throw error;
        }
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = errorMessage(error);
      log(route.transport + ' failed: ' + message);
      throw new Error(message);
    } finally {
      cancellation.dispose();
      this.controllers.delete(controller);
    }
  }

  tokenCount(value: string | vscode.LanguageModelChatRequestMessage): number {
    const text = typeof value === 'string' ? value : textOf(value);
    return Math.max(1, Math.ceil(text.length / 4));
  }

  dispose(): void {
    this.disposed = true;
    for (const controller of this.controllers) controller.abort();
    this.queue.dispose();
    this.sessions.clear();
  }
}
