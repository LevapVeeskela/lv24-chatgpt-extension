import * as vscode from 'vscode';
import { AgentGateway } from '../core/gateway';
import { desktopModels } from '../core/models';
import { DesktopCatalogStore } from '../core/desktop-catalog';
import { desktopRoute } from '../core/desktop-route';
import { budgetFor } from '../core/desktop-context';
import { modelSuffix,type DesktopMode } from './catalog';

export class ChatGptUiProvider implements vscode.LanguageModelChatProvider, vscode.Disposable {
 private readonly changeEmitter = new vscode.EventEmitter<void>();
 readonly onDidChangeLanguageModelChatInformation = this.changeEmitter.event;
 private readonly unsubscribe:()=>void;
 constructor(private readonly gateway:AgentGateway,private readonly catalog:DesktopCatalogStore,private readonly mode:DesktopMode){
  this.unsubscribe=catalog.subscribe(()=>this.changeEmitter.fire());
 }
 private id(label:string){return (this.mode==='chat'?'chatgpt-web-':'chatgpt-work-')+modelSuffix(label);}
 async provideLanguageModelChatInformation(_options:vscode.PrepareLanguageModelChatModelOptions,token:vscode.CancellationToken):Promise<vscode.LanguageModelChatInformation[]>{
  if(token.isCancellationRequested)return [];
  if(vscode.workspace.isTrusted)await this.catalog.refresh();
  if(token.isCancellationRequested)return [];
  const snapshot=this.catalog.get(this.mode);
  if(!snapshot)return [];
  const config=vscode.workspace.getConfiguration('lv24.desktop');
  const overrides=config.get<Record<string,unknown>>('contextBudgets',{})??{};
  const threshold=config.get<number>('rotationThreshold',0.75);
  const active=this.catalog.isActive(this.mode);
  return snapshot.models.filter(m=>!m.disabled).map(m=>{
   const budget=budgetFor(modelSuffix(m.label),this.mode,overrides,threshold);
   return {id:this.id(m.label),name:m.label,family:'chatgpt-'+this.mode,version:'0.9.3',
    detail:active?(m.notice||'Detected in Desktop picker'):'Last detected; switch Desktop to '+this.mode+' and refresh',
    tooltip:[m.notice,'Desktop '+this.mode+'; catalog checked '+new Date(snapshot.checkedAt).toISOString()+'. Exact model and mode are rechecked before sending.'].filter(Boolean).join(' '),
    maxInputTokens:Math.max(1,Math.floor(budget.limit*budget.threshold)-budget.reserve),maxOutputTokens:budget.reserve,
    capabilities:{toolCalling:false,imageInput:false}};
  });
 }
 async provideLanguageModelChatResponse(model:vscode.LanguageModelChatInformation,messages:readonly vscode.LanguageModelChatRequestMessage[],_options:vscode.ProvideLanguageModelChatResponseOptions,progress:vscode.Progress<vscode.LanguageModelResponsePart>,token:vscode.CancellationToken){
  await this.gateway.respond(messages,token,progress,()=>{
   const selected=this.catalog.get(this.mode)?.models.find(m=>!m.disabled&&this.id(m.label)===model.id);
   if(selected)return desktopRoute(model.id,selected.label,this.mode);
   // Previously selected Work-only models under the old UI vendor are still
   // routable, but are no longer advertised under ChatGPT.
   const old=this.mode==='chat'?desktopModels().find(m=>m.id===model.id):undefined;
   if(old){
    const chat=old.label==='GPT-6.2 Sol'||old.label==='GPT-6 Sol'||old.label==='GPT-5.6 Sol';
    if(!chat)return desktopRoute(old.id,old.label,'work');
    if(!this.catalog.get('chat'))return desktopRoute(old.id,old.label.replace(/^GPT-6(\.2)? Sol$/,'GPT-6$1'),'chat');
   }
   throw Error('Model is no longer in the verified Desktop catalog. Switch mode and refresh models.');
  });
 }
 async provideTokenCount(_model:vscode.LanguageModelChatInformation,text:string|vscode.LanguageModelChatRequestMessage){return this.gateway.tokenCount(text);}
 refresh(){this.changeEmitter.fire();}
 dispose(){this.unsubscribe();this.changeEmitter.dispose();}
}
