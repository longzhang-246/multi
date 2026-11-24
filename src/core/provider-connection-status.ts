import { ProviderHealth, ProviderKind } from './types';

export type ConnectionState = 'unconfigured' | 'unverified' | 'connecting' | 'connected' | 'auth_failed' | 'connection_failed';

export interface ProviderConnection {
  state: ConnectionState;
  source: 'none' | 'environment' | 'windows' | 'environment_and_windows' | 'cli' | 'local';
  verification: 'none' | 'model_list' | 'cli_login';
  modelCallVerified: false;
}

export interface ConnectionEvidence {
  health?: ProviderHealth;
  environmentConfigured: boolean;
  savedKey: boolean;
  isolated?: boolean;
}

export function providerConnection(kind: ProviderKind, evidence: ConnectionEvidence): ProviderConnection {
  const { savedKey, environmentConfigured, health, isolated } = evidence;
  const source = kind === 'codex' ? 'cli' : kind === 'scripted' ? 'local'
    : environmentConfigured && savedKey ? 'environment_and_windows'
      : environmentConfigured ? 'environment' : savedKey ? 'windows' : 'none';
  const result: ProviderConnection = { state: 'unconfigured', source, verification: 'none', modelCallVerified: false };
  if (kind === 'scripted') return { ...result, state: 'unverified' };
  if (kind === 'codex') {
    if (isolated || !health) return { ...result, state: 'unverified' };
    if (health.available && health.authenticated) return { ...result, state: 'connected', verification: 'cli_login' };
    if (health.available || health.reason === '未找到 Codex CLI') return result;
    return { ...result, state: 'connection_failed' };
  }
  if (source === 'none') return result;
  if (kind !== 'openai' || isolated || !environmentConfigured || !health) return { ...result, state: 'unverified' };
  if (health.available && health.authenticated) return { ...result, state: 'unverified', verification: 'model_list' };
  const state = /\b(401|403)\b/.test(health.reason || '') ? 'auth_failed' : 'connection_failed';
  return { ...result, state, verification: 'model_list' };
}
