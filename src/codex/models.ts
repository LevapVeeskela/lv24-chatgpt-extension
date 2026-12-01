export interface CodexCatalogModel {
  readonly slug: string;
  readonly display_name: string;
  readonly visibility?: string;
  readonly supported_in_api?: boolean;
  readonly context_window?: number;
  readonly max_context_window?: number;
  readonly input_modalities?: readonly string[];
}

export const FALLBACK_CATALOG: readonly CodexCatalogModel[] = [
  { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2-Sol', visibility: 'list', supported_in_api: true, context_window: 500000, input_modalities: ['text', 'image'] },
  { slug: 'gpt-6.2-astra', display_name: 'GPT-6.2-Astra', visibility: 'list', supported_in_api: true, context_window: 500000, input_modalities: ['text', 'image'] },
  { slug: 'gpt-6.1-terra', display_name: 'GPT-6.1 Terra', visibility: 'list', supported_in_api: true, context_window: 500000, input_modalities: ['text', 'image'] },
  { slug: 'gpt-6.1-sol', display_name: 'GPT-6.1-Sol', visibility: 'list', supported_in_api: true, context_window: 500000, input_modalities: ['text', 'image'] },
  { slug: 'gpt-6-astra', display_name: 'GPT-6-Astra', visibility: 'list', supported_in_api: true, context_window: 500000, input_modalities: ['text', 'image'] },
  { slug: 'gpt-6-sol', display_name: 'GPT-6-Sol', visibility: 'list', supported_in_api: true, context_window: 500000, input_modalities: ['text', 'image'] },
  { slug: 'gpt-6-luna', display_name: 'GPT-6-Luna', visibility: 'list', supported_in_api: true, context_window: 500000, input_modalities: ['text', 'image'] },
  { slug: 'gpt-5.6-sol', display_name: 'GPT-5.6-Sol', visibility: 'list', supported_in_api: true, context_window: 500000, input_modalities: ['text', 'image'] },
  { slug: 'gpt-5.6-terra', display_name: 'GPT-5.6-Terra', visibility: 'list', supported_in_api: true, context_window: 500000, input_modalities: ['text', 'image'] },
  { slug: 'gpt-5.6-luna', display_name: 'GPT-5.6-Luna', visibility: 'list', supported_in_api: true, context_window: 500000, input_modalities: ['text', 'image'] }
];
