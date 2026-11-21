export type ExecutorKind = 'deepseek' | 'codex';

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
}
