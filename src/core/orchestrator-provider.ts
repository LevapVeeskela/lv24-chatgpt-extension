import * as vscode from 'vscode';
import { AgentGateway } from './gateway';
import { ORCHESTRATOR_MODELS,orchestratorRoute } from './orchestrator-route';
import type { ConversationSyncService } from './conversation-sync';
export class OrchestratorProvider implements vscode.LanguageModelChatProvider {
 constructor(private readonly gateway:AgentGateway,private readonly sync?:ConversationSyncService){}
 async provideLanguageModelChatInformation(){return ORCHESTRATOR_MODELS;}
 async provideLanguageModelChatResponse(model:vscode.LanguageModelChatInformation,messages:readonly vscode.LanguageModelChatRequestMessage[],_options:vscode.ProvideLanguageModelChatResponseOptions,progress:vscode.Progress<vscode.LanguageModelResponsePart>,token:vscode.CancellationToken){
  await this.gateway.respond(messages,token,progress,()=>{
   if(!ORCHESTRATOR_MODELS.some(m=>m.id===model.id))throw Error('Unknown orchestrator model.');
   const folders=vscode.workspace.workspaceFolders??[];
   if(folders.length!==1||folders[0].uri.scheme!=='file')throw Error('Open one trusted local workspace for orchestration.');
   return orchestratorRoute(model.id,folders[0].uri.fsPath,folders[0].uri.toString(),this.sync);
  });
 }
 async provideTokenCount(_model:vscode.LanguageModelChatInformation,text:string|vscode.LanguageModelChatRequestMessage){return this.gateway.tokenCount(text);}
}
