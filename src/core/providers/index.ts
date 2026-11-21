import { Provider, ProviderKind } from '../types';
import { CodexProvider } from './codex';
import { DeepSeekProvider } from './deepseek';
import { ScriptedProvider } from './scripted';

export function createProvider(kind: ProviderKind): Provider {
  switch (kind) {
    case 'codex':
      return new CodexProvider();
    case 'deepseek':
      return new DeepSeekProvider();
    case 'scripted':
      return new ScriptedProvider();
    default:
      throw new Error(`未知 Provider: ${String(kind)}`);
  }
}

export { CodexProvider, DeepSeekProvider, ScriptedProvider };
