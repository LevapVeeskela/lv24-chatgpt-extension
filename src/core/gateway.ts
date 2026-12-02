import * as vscode from 'vscode';
import { lastUserText, toTranscript, textOf } from '../message';
import { isTitleRequest, titleFromRequest, buildPrompt, type TranscriptMessage } from '../ui/prompt';
import { errorMessage, log } from '../log';
import { estimateTokens } from './token-budget';
import { DesktopRequestStateError } from '../ui/request-state';
import { diagnostics } from './diagnostics-state';
import { RequestCoordinator } from './request-coordinator';
import { SessionManager } from './session-manager';
import { TaskJournal, memoryContext, type TaskLease } from './task-journal';
import { gitCheckpoint, workspaceIdentity } from './workspace-memory';

export interface AgentRequest {
  readonly diagnosticId?: string;
  readonly prompt: string;
  readonly memoryContext?: string;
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
  constructor(private readonly journal?: TaskJournal) {}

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
    const diagnosticId = diagnostics.begin(route.transport,route.model);
    const controller = new AbortController();
    this.controllers.add(controller);
    const cancellation = token.onCancellationRequested(() => controller.abort());
    if (token.isCancellationRequested) controller.abort();
    try {
      await this.queue.run(route.resource, controller.signal, async signal => {
        // Stable provider API exposes no conversation ID. Stay stateless rather
        // than guessing from prompt text or using modelOptions as identity.
        diagnostics.status(diagnosticId,'running');
        const lease = this.sessions.begin(route);
        let task:TaskLease|undefined;
        let successful=false;
        try {
          if (!vscode.workspace.isTrusted) throw new Error('Workspace is no longer trusted.');
          const memoryConfig = this.journal && vscode.workspace.workspaceFolders?.length
            ? vscode.workspace.getConfiguration('lv24.memory') : undefined;
          const scope = memoryConfig ? workspaceIdentity() : '';
          if (memoryConfig?.get<boolean>('journalEnabled',true) && this.journal) {
            const before = await gitCheckpoint(signal);
            signal.throwIfAborted();
            task = await this.journal.begin({...route,workspace:scope},before);
          }
          const checkpoint = memoryConfig?.get<boolean>('includeCheckpoint',false) && this.journal
            ? memoryContext(this.journal.note(scope)) : '';
          signal.throwIfAborted();
          const result = await route.run({
            diagnosticId, prompt, transcript, memoryContext:checkpoint, signal, previousThreadId: lease.previousThreadId,
            emit: text => { if (text && !signal.aborted) progress.report(new vscode.LanguageModelTextPart(text)); }
          });
          if (signal.aborted) throw signal.reason ?? new Error('Cancelled.');
          if (result) lease.commit(result); else lease.invalidate();
          successful=true;
        } catch (error) {
          lease.invalidate();
          throw error;
        } finally {
          if(task) {
            try{
              const after = await gitCheckpoint(AbortSignal.timeout(8000)).catch(()=>undefined);
              await task.finish(successful?'completed':'uncertain',after);
            }catch{log('Task journal finalization failed; recovery state may remain unresolved.');}
          }
        }
      });
      diagnostics.status(diagnosticId,'completed');
    } catch (error) {
      diagnostics.status(diagnosticId,controller.signal.aborted?'cancelled':'failed');
      if (controller.signal.aborted) return;
      const message = errorMessage(error);
      if(error instanceof DesktopRequestStateError&&error.kind==='submission-uncertain'&&error.cause){
        log('Desktop delivery uncertainty cause: '+errorMessage(error.cause));
      }
      log(route.transport + ' failed: ' + message);
      if (error instanceof DesktopRequestStateError && route.transport==='desktop') {
        // Resolve the provider call with an explicit failure notice rather than
        // throwing a generic model error that Copilot automatically retries.
        // The task journal and diagnostics have already recorded failure.
        progress.report(new vscode.LanguageModelTextPart('\n\n**LV24 — request not completed**\n\n'+message));
        return;
      }
      throw new Error(message);
    } finally {
      cancellation.dispose();
      this.controllers.delete(controller);
    }
  }

  tokenCount(value: string | vscode.LanguageModelChatRequestMessage): number {
    const text = typeof value === 'string' ? value : textOf(value);
    return estimateTokens(text);
  }

  dispose(): void {
    this.disposed = true;
    for (const controller of this.controllers) controller.abort();
    this.queue.dispose();
    this.sessions.clear();
  }
}
