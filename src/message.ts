import * as vscode from 'vscode';
import { buildPrompt, type TranscriptMessage } from './ui/prompt';

export function textOf(message: vscode.LanguageModelChatRequestMessage): string {
  return message.content.map(part =>
    part instanceof vscode.LanguageModelTextPart ? part.value : ''
  ).filter(Boolean).join('\n');
}

export function lastUserText(messages: readonly vscode.LanguageModelChatRequestMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === vscode.LanguageModelChatMessageRole.User) {
      return textOf(messages[i]).trim();
    }
  }
  return '';
}

export function toTranscript(messages: readonly vscode.LanguageModelChatRequestMessage[]): TranscriptMessage[] {
  return messages.map(message => {
    if (message.content.some(part => !(part instanceof vscode.LanguageModelTextPart))) {
      throw new Error('This transport supports text only. Attachments and native tool parts are not supported.');
    }
    return {
      role: message.role === vscode.LanguageModelChatMessageRole.User ? 'user' :
        message.role === vscode.LanguageModelChatMessageRole.Assistant ? 'assistant' : 'other',
      text: textOf(message)
    };
  });
}

export function mapMessages(messages: readonly vscode.LanguageModelChatRequestMessage[]): string {
  return buildPrompt(toTranscript(messages));
}
