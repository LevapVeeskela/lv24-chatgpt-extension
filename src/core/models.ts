import type * as vscode from 'vscode';

export interface DesktopModel {
  readonly id: string;
  readonly label: string;
  readonly info: vscode.LanguageModelChatInformation;
}

const LABELS = [
  { suffix: 'gpt-6.2', label: 'GPT-6.2' },
  { suffix: 'gpt-6', label: 'GPT-6' },
  { suffix: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' }
] as const;

export function desktopModels(legacyAlias = false): DesktopModel[] {
  return LABELS.map(({ suffix, label }) => {
    const id = (legacyAlias ? 'ui-' : 'chatgpt-web-') + suffix;
    return {
      id, label,
      info: {
        id, name: label + ' (High)' + (legacyAlias ? ' — ChatGPT app' : ''),
        family: 'chatgpt-ui', version: '1.0.0',
        detail: 'Experimental ChatGPT desktop bridge',
        tooltip: 'Runs a text request in the ChatGPT desktop app; app owns its tools.',
        maxInputTokens: 484_000, maxOutputTokens: 16_000,
        capabilities: { toolCalling: false, imageInput: false }
      }
    };
  });
}
