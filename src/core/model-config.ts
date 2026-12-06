import { ProviderKind } from './types';

export const DEFAULT_MODELS: Partial<Record<ProviderKind, string>> = {
  deepseek: 'deepseek-flash',
  openai: 'gpt-6.2-sol',
  qwen: 'qwen-max',
  codex: 'codex-cli',
};

export const DEFAULT_INPUT_TOKEN_LIMIT = 32_000;
export const DEFAULT_OUTPUT_TOKEN_LIMIT = 1_024;

export function modelFor(provider: ProviderKind, configured?: string): string {
  return configured || DEFAULT_MODELS[provider] || provider;
}
