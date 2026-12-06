import { Provider, ProviderKind } from '../types';
import { CodexProvider } from './codex';
import { DeepSeekProvider } from './deepseek';
import { ScriptedProvider } from './scripted';
import { QwenProvider } from './qwen-provider';
import { OpenAiProvider } from './openai';
import { ClaudeProvider } from './claude';

export function createProvider(kind: ProviderKind): Provider {
  switch (kind) {
    case 'codex':
      return new CodexProvider();
    case 'deepseek':
      return new DeepSeekProvider();
    case 'qwen':
      return new QwenProvider();
    case 'openai':
      return new OpenAiProvider();
    case 'claude':
      return new ClaudeProvider();
    case 'doubao':
    case 'custom':
      return new OpenAiProvider();
    case 'scripted':
      return new ScriptedProvider();
    default:
      throw new Error(`未知 Provider: ${String(kind)}`);
  }
}

export { CodexProvider, DeepSeekProvider, ScriptedProvider, QwenProvider, OpenAiProvider, ClaudeProvider };
