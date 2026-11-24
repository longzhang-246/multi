import type { ProviderVerification } from './settings-center';
import { ProviderHealth, ProviderKind } from './types';

export type ConnectionState = 'unconfigured' | 'unverified' | 'connecting' | 'connected' | 'auth_failed' | 'connection_failed' | 'price_blocked' | 'budget_blocked' | 'configuration_failed';

export interface ProviderConnection {
  state: ConnectionState;
  source: 'none' | 'environment' | 'windows' | 'environment_and_windows' | 'cli' | 'local';
  verification: 'none' | 'model_list' | 'cli_login' | 'model_call';
  modelCallVerified: boolean;
}

export interface ConnectionEvidence {
  health?: ProviderHealth;
  environmentConfigured: boolean;
  savedKey: boolean;
  isolated?: boolean;
  /** Result of a real model-call probe, if one has been run. */
  verification?: Pick<ProviderVerification, 'status' | 'reason'>;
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
  // A successful real model call is stronger evidence than configuration or /models.
  if (evidence.verification?.status === 'verified') {
    return { ...result, state: 'connected', verification: 'model_call', modelCallVerified: true };
  }
  if (evidence.verification?.status === 'auth_failed') {
    return { ...result, state: 'auth_failed', verification: 'model_call' };
  }
  const status = evidence.verification?.status;
  if (status === 'price_blocked' || (status === 'blocked' && evidence.verification?.reason?.includes('价格未知'))) {
    return { ...result, state: 'price_blocked' };
  }
  if (status === 'blocked') return { ...result, state: 'budget_blocked' };
  if (status === 'configuration_failed') return { ...result, state: 'configuration_failed' };
  if (status === 'connection_failed') {
    return { ...result, state: 'connection_failed', verification: 'model_call' };
  }
  if (kind !== 'openai' || isolated || !environmentConfigured || !health) return { ...result, state: 'unverified' };
  if (health.available && health.authenticated) return { ...result, state: 'unverified', verification: 'model_list' };
  const state = /\b(401|403)\b/.test(health.reason || '') ? 'auth_failed' : 'connection_failed';
  return { ...result, state, verification: 'model_list' };
}
