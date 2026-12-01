export function estimateTokens(text: string): number {
  // Conservative approximation, not the model tokenizer: UTF-8 bytes / 2.
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 2) + 16;
}
