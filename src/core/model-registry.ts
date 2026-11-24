import { StateStore } from './store';
import { ProviderHealth, ProviderKind } from './types';
import { modelFor } from './model-config';

export type ModelStatus =
  | 'Online'
  | 'Offline'
  | 'Blocked'
  | 'QuotaExhausted'
  | 'AuthenticationFailed'
  | 'RateLimited'
  | 'Error';

export type ModelRole = 'planner' | 'developer' | 'reviewer' | 'fixer' | 'tester' | 'integrator';

export interface ModelCapabilities {
  roles: ModelRole[];
  streaming: boolean;
  tools: boolean;
  structuredOutput: boolean;
  contextLimitTokens: number;
  languages: string[];
}

export interface ModelMetrics {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  costStatus?: 'actual' | 'unknown';
  successRate: number;
  averageResponseMs: number;
  concurrency: number;
}

export interface ModelRecord {
  provider: ProviderKind;
  model: string;
  status: ModelStatus;
  quota: 'unknown' | 'ok' | 'exhausted';
  authenticated: boolean;
  capabilities: ModelCapabilities;
  metrics: ModelMetrics;
  reason: string;
}

export interface ModelProviderState {
  health: ProviderHealth;
  model: string;
  capabilities?: ModelCapabilities;
  quota?: 'unknown' | 'ok' | 'exhausted';
}

const ALL_ROLES: ModelRole[] = ['planner', 'developer', 'reviewer', 'fixer', 'tester', 'integrator'];

export const DEFAULT_MODEL_CAPABILITIES: Record<Exclude<ProviderKind, 'scripted'>, ModelCapabilities> = {
  deepseek: {
    roles: ALL_ROLES,
    streaming: true,
    tools: true,
    structuredOutput: true,
    contextLimitTokens: 64000,
    languages: ['javascript', 'typescript', 'python', 'rust', 'go'],
  },
  codex: {
    roles: ALL_ROLES,
    streaming: true,
    tools: true,
    structuredOutput: true,
    contextLimitTokens: 200000,
    languages: ['javascript', 'typescript', 'python', 'rust', 'go', 'csharp', 'java'],
  },
  openai: {
    // GPT 当前只有 Supervisor 的 plan/review 能力；没有代码工具前不能冒充 Developer。
    roles: ALL_ROLES,
    streaming: false,
    tools: false,
    structuredOutput: true,
    contextLimitTokens: 128000,
    languages: ['javascript', 'typescript', 'python', 'rust', 'go', 'csharp', 'java'],
  },
  qwen: {
    roles: ALL_ROLES,
    streaming: true,
    tools: true,
    structuredOutput: true,
    contextLimitTokens: 32768,
    languages: ['javascript', 'typescript', 'python', 'rust', 'go', 'csharp', 'java'],
  },
  claude: {
    roles: ALL_ROLES,
    streaming: true,
    tools: true,
    structuredOutput: true,
    contextLimitTokens: 200000,
    languages: ['javascript', 'typescript', 'python', 'rust', 'go', 'csharp', 'java'],
  },
  doubao: {
    roles: ALL_ROLES,
    streaming: true,
    tools: true,
    structuredOutput: true,
    contextLimitTokens: 128000,
    languages: ['javascript', 'typescript', 'python', 'rust', 'go'],
  },
  custom: {
    roles: ALL_ROLES,
    streaming: true,
    tools: true,
    structuredOutput: true,
    contextLimitTokens: 128000,
    languages: ['javascript', 'typescript', 'python', 'rust', 'go'],
  },
};

/**
 * 统一模型注册中心。
 * 状态来自真实 Provider 健康检查；没有 Key / 未认证时不会伪造 Online。
 */
export class ModelRegistry {
  private records = new Map<ProviderKind, ModelRecord>();

  constructor(
    private readonly store: StateStore,
    providers: Partial<Record<ProviderKind, ModelProviderState>> = {},
  ) {
    const kinds: ProviderKind[] = ['deepseek', 'codex', 'openai', 'qwen',
      ...(Object.keys(providers) as ProviderKind[]).filter((kind) => !['deepseek', 'codex', 'openai', 'qwen', 'scripted'].includes(kind))];
    for (const kind of [...new Set(kinds)]) {
      const state = providers[kind];
      if (!state) {
        if (['deepseek', 'codex', 'openai', 'qwen'].includes(kind)) this.records.set(kind, this.recordFromHealth(kind, undefined));
        continue;
      }
      this.records.set(kind, this.recordFromHealth(kind, state));
    }
    this.refreshMetrics();
  }

  private recordFromHealth(
    provider: ProviderKind,
    state?: ModelProviderState,
  ): ModelRecord {
    const health = state?.health;
    const reason = health?.reason || '未注册/未检查';
    let status: ModelStatus = 'Offline';
    if (!health) status = 'Offline';
    else if (!health.available) {
      if (/额度|quota|usage limit/i.test(reason)) status = 'QuotaExhausted';
      else if (/认证|auth|login|登录/i.test(reason)) status = 'AuthenticationFailed';
      else if (/未配置|not configured|missing/i.test(reason)) status = 'Blocked';
      else status = 'Offline';
    } else if (!health.authenticated) {
      status = 'AuthenticationFailed';
    } else {
      status = state?.quota === 'exhausted' ? 'QuotaExhausted' : 'Online';
    }
    return {
      provider,
      model: modelFor(provider, state?.model),
      status,
      quota: state?.quota || (provider === 'codex' ? 'unknown' : 'ok'),
      authenticated: Boolean(health?.authenticated),
      capabilities: state?.capabilities || DEFAULT_MODEL_CAPABILITIES[provider as keyof typeof DEFAULT_MODEL_CAPABILITIES],
      metrics: {
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        costStatus: 'unknown',
        successRate: 0,
        averageResponseMs: 0,
        concurrency: 0,
      },
      reason,
    };
  }

  private refreshMetrics(): void {
    for (const record of this.records.values()) {
      const usages = this.store.state.usage.filter((usage) => usage.provider === record.provider);
      const calls = usages.reduce((sum, usage) => sum + (usage.calls || 1), 0);
      const inputTokens = usages.reduce((sum, usage) => sum + (usage.inputTokens || 0), 0);
      const outputTokens = usages.reduce((sum, usage) => sum + (usage.outputTokens || 0), 0);
      const costUsd = usages.reduce((sum, usage) => sum + (usage.costUsd || 0), 0);
      const costStatus: 'actual' | 'unknown' = usages.some(
        (usage) => usage.usageStatus === 'actual' && typeof usage.costUsd === 'number',
      ) ? 'actual' : 'unknown';
      const tasks = this.store.state.tasks.filter((task) => task.provider === record.provider);
      const completed = tasks.filter((task) => task.status === 'Completed').length;
      const runs = this.store.state.runs.filter((run) => run.provider === record.provider && run.endedAt);
      const durations = runs
        .map((run) => Date.parse(run.endedAt || '') - Date.parse(run.startedAt))
        .filter((ms) => Number.isFinite(ms) && ms > 0);
      const active = this.store.state.agents.filter(
        (agent) => agent.provider === record.provider && agent.currentTaskId,
      ).length;
      record.metrics = {
        calls,
        inputTokens,
        outputTokens,
        costUsd,
        costStatus,
        successRate: tasks.length ? Number((completed / tasks.length).toFixed(3)) : 0,
        averageResponseMs: durations.length
          ? Math.round(durations.reduce((sum, ms) => sum + ms, 0) / durations.length)
          : 0,
        concurrency: active,
      };
    }
  }

  refresh(providers: Partial<Record<ProviderKind, ModelProviderState>>): void {
    for (const kind of Object.keys(providers) as ProviderKind[]) {
      const state = providers[kind];
      if (state) this.records.set(kind, this.recordFromHealth(kind, state));
    }
    this.refreshMetrics();
  }

  list(): ModelRecord[] {
    this.refreshMetrics();
    return [...this.records.values()];
  }

  get(provider: ProviderKind): ModelRecord | undefined {
    return this.records.get(provider);
  }

  candidates(role: ModelRole): ModelRecord[] {
    return this.list().filter((record) =>
      record.status === 'Online' &&
      record.authenticated &&
      record.quota === 'ok' &&
      record.capabilities.roles.includes(role),
    );
  }

  require(provider: ProviderKind, role: ModelRole): ModelRecord {
    const record = this.get(provider);
    if (!record) throw new Error(`模型未注册: ${provider}`);
    if (record.status !== 'Online') throw new Error(`模型 ${provider} 不可用: ${record.status} (${record.reason})`);
    if (!record.authenticated) throw new Error(`模型 ${provider} 未认证`);
    if (!record.capabilities.roles.includes(role)) throw new Error(`模型 ${provider} 不支持角色 ${role}`);
    return record;
  }
}
