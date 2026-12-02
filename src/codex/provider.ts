import * as vscode from 'vscode';
import { findCodexBinary, loadCodexModels, runCodex } from './cli';
import { runAppServer } from './app-server';
import type { CodexCatalogModel } from './models';
import { loadAppServerModels } from './app-server-catalog';
import * as os from 'node:os';
import { errorMessage, log } from '../log';
import { AgentGateway } from '../core/gateway';
import { desktopModels } from '../core/models';
import { repositoryPolicy } from '../core/repository-routing';
import { readRepository } from '../core/repository-state';
import { routeRepository, routeInstruction } from '../core/repository-router';
import { desktopRoute } from '../core/desktop-route';
import { ORCHESTRATOR_MODELS, orchestratorRoute } from '../core/orchestrator-route';
import { buildPrompt } from '../ui/prompt';
import type { ConversationSyncService } from '../core/conversation-sync';

function toModelInfo(model: CodexCatalogModel): vscode.LanguageModelChatInformation {
  const contextWindow = model.context_window ?? model.max_context_window ?? 48_000;
  const maxInputTokens = Math.max(1, contextWindow - 16_000);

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
      toolCalling: 0,
      imageInput: false
    }
  };
}

const UI_ALIASES = desktopModels(true);

export class CodexChatProvider implements vscode.LanguageModelChatProvider, vscode.Disposable {
  constructor(private readonly gateway: AgentGateway, private readonly sync?:ConversationSyncService) {}
  private models: vscode.LanguageModelChatInformation[] = [];
  private catalogTransport = '';
  private checkedAt = 0;
  private pending?: Promise<vscode.LanguageModelChatInformation[]>;
  private readonly changeEmitter = new vscode.EventEmitter<void>();

  readonly onDidChangeLanguageModelChatInformation = this.changeEmitter.event;

  async provideLanguageModelChatInformation(
    options: vscode.PrepareLanguageModelChatModelOptions,
    _token: vscode.CancellationToken
  ): Promise<vscode.LanguageModelChatInformation[]> {
    const transport=vscode.workspace.getConfiguration('lv24.codex').get<string>('transport','cli');
    if(_token.isCancellationRequested)return [];
    if(this.pending){await this.pending;if(_token.isCancellationRequested)return [];}
    if(this.catalogTransport===transport&&Date.now()-this.checkedAt<30000)return this.models;
    if(this.catalogTransport!==transport){this.models=[];this.catalogTransport=transport;}
    this.checkedAt=Date.now();
    this.pending=(async()=>{
      try{
        const binary=findCodexBinary();
        const folders=vscode.workspace.workspaceFolders??[];
        const cwd=vscode.workspace.isTrusted&&folders.length===1&&folders[0].uri.scheme==='file'?folders[0].uri.fsPath:os.homedir();
        const catalog=transport==='app-server'?await loadAppServerModels(binary,cwd):await loadCodexModels(binary);
        this.models=[...new Map(catalog.map(m=>[m.slug,toModelInfo(m)])).values()];
        log('Loaded '+this.models.length+' Codex models via '+transport+'.');
      }catch(error){
        log('Codex model catalog failed: '+errorMessage(error));
        if(!options.silent)void vscode.window.showWarningMessage('Codex catalog unavailable. Refresh models after checking the connection.');
        this.models=this.models.map(m=>({...m,detail:'Last detected; catalog refresh unavailable'}));
      }
      return this.models;
    })().finally(()=>{this.pending=undefined;});
    const models=await this.pending;
    return _token.isCancellationRequested?[]:models;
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
      if (alias) return desktopRoute(alias.id, alias.label,undefined,{},this.sync);
      const folders = vscode.workspace.workspaceFolders ?? [];
      if (folders.length !== 1 || folders[0].uri.scheme !== 'file') {
        throw new Error('Open a single trusted local workspace folder before running Codex.');
      }
      const cwd = folders[0].uri.fsPath;
      if (ORCHESTRATOR_MODELS.some(m=>m.id===model.id)) return orchestratorRoute(model.id,cwd,folders[0].uri.toString(),this.sync);
      const config = vscode.workspace.getConfiguration('lv24.codex');
      const transport = config.get<string>('transport', 'cli');
      if(this.catalogTransport===transport&&this.models.length&&!this.models.some(m=>m.id===model.id))throw Error('Codex model is no longer in the detected catalog. Refresh models.');
      const useAppServer = transport === 'app-server';
      const askApproval = config.get<string>('approvalMode', 'deny') === 'ask';
      const sync=this.sync;
      return {
        resource: 'codex-workspace:' + (process.platform === 'win32' ? cwd.toLowerCase() : cwd),
        workspace: folders[0].uri.toString(), transport: useAppServer ? 'codex-app-server' : 'codex-cli', model: model.id,
        async run(request) {
          const routing = vscode.workspace.getConfiguration('lv24.repository');
          const policy = routing.get<boolean>('fallbackEnabled',true) ? repositoryPolicy(routing.get<string>('githubRepository','')) : '';
          const pending=sync?.pendingMessages()??[];
          const pendingIds=pending.map(message=>message.id);
          const transcript=sync?sync.mergeTranscript(request.transcript,pending):request.transcript;
          const prompt = [policy,request.memoryContext??'',buildPrompt(transcript)].filter(Boolean).join('\n\n');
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
            sync?.acknowledge(pendingIds);
            return result.threadId;
          }
          const result = await runCodex({
            binary: findCodexBinary(), model: model.id, prompt,
            cwd, signal: request.signal, onText: request.emit
          });
          sync?.acknowledge(pendingIds);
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

  async warmup(): Promise<void> {
    const source = new vscode.CancellationTokenSource();
    try {
      await this.provideLanguageModelChatInformation({ silent: true }, source.token);
    } finally {
      source.dispose();
    }
  }

  refresh(): void {
    this.checkedAt = 0;
    this.changeEmitter.fire();
  }

  dispose(): void {
    this.changeEmitter.dispose();
  }
}
