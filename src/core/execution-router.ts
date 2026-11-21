import { ModelRecord, ModelRegistry, ModelRole } from './model-registry';

export type ExecutorKind = 'deepseek' | 'codex';

export type RoutingStrategy =
  | 'auto'
  | 'lowest_cost'
  | 'highest_success'
  | 'fastest'
  | 'specified'
  | 'collaborative';

export interface RegistryRoutingRequest {
  taskKey: string;
  role: ModelRole;
  language?: string;
  complexity: number;
  strategy?: RoutingStrategy;
  specified?: ExecutorKind | 'openai';
  requireDifferentFrom?: ExecutorKind | 'openai';
}

export interface RegistryRoutingDecision {
  executor: ExecutorKind | 'openai';
  reason: string;
  alternatives: Array<ExecutorKind | 'openai'>;
  strategy: RoutingStrategy;
}


export interface ExecutorProfile {
  kind: ExecutorKind;
  role: 'executor';
  available: boolean;
  authenticated: boolean;
  quota: 'ok' | 'exhausted' | 'unknown';
  languages: string[];
  maxComplexity: number;
  costTier: number;
  successRate: number;
}

export interface RoutingRequest {
  taskKey: string;
  language?: string;
  complexity: number;
  preferred?: ExecutorKind;
  requireDifferentFrom?: ExecutorKind;
}

export interface RoutingDecision {
  executor: ExecutorKind;
  reason: string;
  alternatives: ExecutorKind[];
}

/**
 * 数据驱动执行模型选择；不把 GPT/DeepSeek/Codex 的角色写死在 if/else 中。
 * GPT 的 assignments 可以作为 preferred/策略输入，但最终仍检查在线/额度/预算。
 */
export class ExecutionRouter {
  route(profiles: ExecutorProfile[], request: RoutingRequest): RoutingDecision {
    const eligible = profiles.filter((profile) =>
      profile.role === 'executor' &&
      profile.available &&
      profile.authenticated &&
      profile.quota !== 'exhausted' &&
      profile.kind !== request.requireDifferentFrom,
    );
    if (!eligible.length) throw new Error('没有可用的执行模型（在线/认证/额度均需满足）');
    const scored = eligible.map((profile) => {
      let score = 0;
      if (request.preferred === profile.kind) score += 20;
      if (request.language && profile.languages.includes(request.language)) score += 10;
      if (profile.maxComplexity >= request.complexity) score += 8;
      else score -= (request.complexity - profile.maxComplexity) * 5;
      score += profile.successRate;
      score -= profile.costTier;
      return { profile, score };
    }).sort((a, b) => b.score - a.score || a.profile.kind.localeCompare(b.profile.kind));
    const chosen = scored[0].profile;
    return {
      executor: chosen.kind,
      reason: [
        `score=${scored[0].score}`,
        request.language ? `language=${request.language}` : 'language=any',
        `complexity=${request.complexity}`,
        `quota=${chosen.quota}`,
        `costTier=${chosen.costTier}`,
      ].join(', '),
      alternatives: scored.slice(1).map((entry) => entry.profile.kind),
    };
  }

  routeFromRegistry(registry: ModelRegistry, request: RegistryRoutingRequest): RegistryRoutingDecision {
    const strategy = request.strategy || 'auto';
    if (strategy === 'specified') {
      if (!request.specified) throw new Error('指定模型策略必须提供 specified');
      const record = registry.get(request.specified as never);
      if (
        !record ||
        record.status !== 'Online' ||
        !record.authenticated ||
        record.quota === 'exhausted' ||
        !record.capabilities.roles.includes(request.role)
      ) {
        throw new Error(`指定模型 ${request.specified} 不可用或不支持 ${request.role}，不静默切换`);
      }
      return {
        executor: record.provider as ExecutorKind | 'openai',
        reason: `specified=${record.provider}, status=${record.status}, role=${request.role}`,
        alternatives: [],
        strategy,
      };
    }
    const eligible = registry.candidates(request.role).filter((record) =>
      record.provider !== request.requireDifferentFrom,
    );
    if (!eligible.length) {
      throw new Error(`没有可用的 ${request.role} 模型（在线/认证/额度/能力均需满足）`);
    }
    const scored = eligible.map((record) => ({ record, score: this.score(record, request) }))
      .sort((a, b) => b.score - a.score || String(a.record.provider).localeCompare(String(b.record.provider)));
    const chosen = scored[0].record;
    return {
      executor: chosen.provider as ExecutorKind | 'openai',
      reason: [
        `strategy=${strategy}`,
        `score=${scored[0].score}`,
        `role=${request.role}`,
        `success=${chosen.metrics.successRate}`,
        `avgMs=${chosen.metrics.averageResponseMs}`,
        `tokens=${chosen.metrics.inputTokens + chosen.metrics.outputTokens}`,
        `cost=${chosen.metrics.costUsd}`,
        `concurrency=${chosen.metrics.concurrency}`,
        `quota=${chosen.quota}`,
      ].join(', '),
      alternatives: scored.slice(1).map((entry) => entry.record.provider as ExecutorKind | 'openai'),
      strategy,
    };
  }

  private score(record: ModelRecord, request: RegistryRoutingRequest): number {
    const strategy = request.strategy || 'auto';
    let score = 0;
    if (strategy === 'highest_success') score += record.metrics.successRate * 100;
    else if (strategy === 'fastest') score += record.metrics.averageResponseMs ? 10000 / record.metrics.averageResponseMs : 0;
    else if (strategy === 'lowest_cost') score -= record.metrics.costUsd * 10 + record.metrics.calls;
    else score += record.metrics.successRate * 30;
    if (request.language && record.capabilities.languages.includes(request.language)) score += 15;
    if (request.complexity <= Math.max(1, Math.round(record.capabilities.contextLimitTokens / 10000))) score += 10;
    score -= record.metrics.concurrency * 8;
    if (strategy !== 'lowest_cost') score -= record.metrics.costUsd * 2;
    if (strategy !== 'fastest') score += record.metrics.averageResponseMs ? 3000 / record.metrics.averageResponseMs : 0;
    return Number(score.toFixed(4));
  }
}
