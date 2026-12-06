import { BudgetConfig, BudgetGuard, BudgetExceededError, loadBudgetConfig, localDateKey } from './budget';
import { StateStore, newId, nowIso } from './store';
import { ProviderKind, ProviderUsage, ProviderUsageInput } from './types';
import { BudgetLimit, CostPolicy, loadCostPolicyConfig } from './cost-policy';

export class UnknownModelPriceError extends BudgetExceededError {}

export interface ModelCallRecord {
  provider: ProviderKind;
  model?: string;
  projectId?: string;
  taskId?: string;
  runId?: string;
  orchestrationId?: string;
  agentId?: string;
  workerId?: string;
  purpose: string;
  requestId?: string;
  attemptId?: string;
  usage?: ProviderUsageInput;
  calls?: number;
}

/**
 * 所有模型调用的统一预算与 usage 账本。
 * 没有真实 usage 时必须写 unknown，不能补 0 token 或伪造费用。
 */
export class BudgetManager extends BudgetGuard {
  private readonly priceResolver: (provider: ProviderKind, model: string, inputTokens?: number, outputTokens?: number, cachedInputTokens?: number) => number | undefined;
  constructor(
    private readonly usageStore: StateStore,
    config: BudgetConfig,
    clock: () => Date = () => new Date(),
    priceResolver: (provider: ProviderKind, model: string, inputTokens?: number, outputTokens?: number, cachedInputTokens?: number) => number | undefined = () => undefined,
    private readonly probePolicy?: CostPolicy,
    providerBudgets: Partial<Record<ProviderKind, { calls?: number; costUsd?: number }>> = {},
  ) {
    super(usageStore, config, clock, providerBudgets);
    this.priceResolver = priceResolver;
  }

  static fromStore(store: StateStore, baseDir: string, baseUrl?: string): BudgetManager {
    const snapshot = baseUrl ? new CostPolicy(loadCostPolicyConfig(baseDir)) : undefined;
    const policy = snapshot ?? new CostPolicy(loadCostPolicyConfig(baseDir));
    return new BudgetManager(store, loadBudgetConfig(baseDir), () => new Date(), (provider, model, inputTokens, outputTokens, cachedInputTokens) =>
      policy.estimateCost(provider, model, inputTokens, outputTokens, cachedInputTokens, baseUrl), snapshot, policy.config.providers);
  }

  estimateMaxCost(provider: ProviderKind, model?: string): number | undefined {
    if (!model) return undefined;
    return this.priceResolver(provider, model, this.config.maxInputTokens || 0, this.config.maxOutputTokens || 0);
  }

  preflightCall(input: Pick<ModelCallRecord, 'provider' | 'taskId' | 'runId' | 'model' | 'projectId'>, probe?: { inputTokens: number; outputTokens: number }): void {
    if (!this.config.enabled) return;
    if (probe && (probe.inputTokens > (this.config.maxInputTokens ?? Infinity) ||
      probe.outputTokens > (this.config.maxOutputTokens ?? Infinity))) {
      throw new BudgetExceededError('验证的 Token 预留超过预算上限');
    }
    if (input.model && (probe || this.config.blockUnknownPrice !== false)) {
      const maxCost = this.priceResolver(input.provider, input.model,
        probe?.inputTokens ?? this.config.maxInputTokens ?? 0, probe?.outputTokens ?? this.config.maxOutputTokens ?? 0);
      if (maxCost === undefined) throw new UnknownModelPriceError(`模型 ${input.model} 价格未知，请在模型设置中配置价格`);
      if (probe) this.preflightProbeLimits(input.provider, input.model, maxCost);
      const daily = this.usageToday(input.provider);
      if (daily.costUsd + maxCost >= this.config.dailyCostUsd) throw new BudgetExceededError(`每日 ${input.provider} 预估费用超过上限`);
      if (input.taskId) {
        const task = this.taskUsage(input.taskId);
        if (task.costUsd + maxCost >= this.config.maxCostPerTask) throw new BudgetExceededError(`任务 ${input.taskId} 预估费用超过上限`);
      }
    }
    if (input.runId) this.preflightRun(input.runId);
    if (input.model && !probe) this.preflightModel(input.model);
    if (!input.taskId) {
      this.preflightDaily(input.provider);
      return;
    }
    super.preflight(input.provider, input.taskId);
  }

  private preflightProbeLimits(provider: ProviderKind, model: string, maxCost: number): void {
    const day = localDateKey(new Date());
    const month = day.slice(0, 7);
    const monthlyUsage = this.usageStore.state.usage.filter((usage) => {
      const date = new Date(usage.createdAt);
      return Number.isFinite(date.getTime()) && localDateKey(date).startsWith(month);
    });
    const dailyUsage = monthlyUsage.filter((usage) => localDateKey(new Date(usage.createdAt)) === day);
    const config = this.probePolicy?.config;
    const check = (label: string, limit: BudgetLimit | undefined, usages: ProviderUsage[]) => {
      if (!limit) return;
      const calls = usages.reduce((total, usage) => total + (usage.calls || 1), 0);
      const cost = usages.reduce((total, usage) => total + (usage.costUsd ?? 0), 0);
      if ((limit.calls !== undefined && calls + 1 > limit.calls) ||
          (limit.costUsd !== undefined && cost + maxCost > limit.costUsd)) {
        throw new BudgetExceededError(label + '预算不足');
      }
    };
    check('每日', { calls: this.config.dailyCalls, costUsd: this.config.dailyCostUsd }, dailyUsage);
    check('模型', { calls: this.config.maxModelCalls, costUsd: this.config.maxModelCostUsd },
      this.usageStore.state.usage.filter((usage) => usage.provider === provider && usage.model === model));
    if (!config?.enabled) return;
    check('每日', config.daily, dailyUsage);
    check('每月', config.monthly, monthlyUsage);
    check('服务商', config.providers[provider], dailyUsage.filter((usage) => usage.provider === provider));
    check('模型每日', config.models[provider + ':' + model], dailyUsage.filter((usage) => usage.provider === provider && usage.model === model));
  }

  /** 单 Run 预算；未配置 maxRun* 时不限制。 */
  preflightRun(runId: string): void {
    if (!this.config.enabled || (!this.config.maxRunCalls && !this.config.maxRunCostUsd)) return;
    const usage = this.usageForRun(runId);
    if (this.config.maxRunCalls && usage.calls >= this.config.maxRunCalls) {
      throw new Error(`Run ${runId} 调用已达上限 ${this.config.maxRunCalls}`);
    }
    if (this.config.maxRunCostUsd && usage.costUsd >= this.config.maxRunCostUsd) {
      throw new Error(`Run ${runId} 费用已达上限 $${this.config.maxRunCostUsd}`);
    }
  }

  /** 单模型预算；未配置 maxModel* 时不限制。 */
  preflightModel(model: string): void {
    if (!this.config.enabled || (!this.config.maxModelCalls && !this.config.maxModelCostUsd)) return;
    const usage = this.usageForModel(model);
    if (this.config.maxModelCalls && usage.calls >= this.config.maxModelCalls) {
      throw new Error(`模型 ${model} 调用已达上限 ${this.config.maxModelCalls}`);
    }
    if (this.config.maxModelCostUsd && usage.costUsd >= this.config.maxModelCostUsd) {
      throw new Error(`模型 ${model} 费用已达上限 $${this.config.maxModelCostUsd}`);
    }
  }

  usageForRun(runId: string): { calls: number; costUsd: number } {
    let calls = 0;
    let costUsd = 0;
    for (const usage of this.usageStore.state.usage) {
      if (usage.runId !== runId) continue;
      calls += usage.calls || 1;
      costUsd += usage.costUsd || 0;
    }
    return { calls, costUsd };
  }

  usageForModel(model: string): { calls: number; costUsd: number } {
    let calls = 0;
    let costUsd = 0;
    for (const usage of this.usageStore.state.usage) {
      if (usage.model !== model) continue;
      calls += usage.calls || 1;
      costUsd += usage.costUsd || 0;
    }
    return { calls, costUsd };
  }

  warnings(provider?: ProviderKind): { percent: number; warning: boolean } {
    const daily = this.usageToday(provider);
    const percent = this.config.dailyCostUsd > 0
      ? Math.min(100, Number(((daily.costUsd / this.config.dailyCostUsd) * 100).toFixed(1)))
      : 0;
    return { percent, warning: percent >= (this.config.warningPercent ?? 80) };
  }

  /** RunQueue 启动新 Run 前的全局闸门；任一真实执行 Provider 达到硬上限即暂停。 */
  canStartNewRun(): { allowed: boolean; reason?: string; warnings: Array<{ provider: ProviderKind; percent: number }> } {
    if (!this.config.enabled) return { allowed: true, warnings: [] };
    const warnings: Array<{ provider: ProviderKind; percent: number }> = [];
    for (const provider of ['qwen', 'deepseek', 'codex'] as ProviderKind[]) {
      const daily = this.usageToday(provider);
      const percent = this.config.dailyCostUsd > 0
        ? Math.min(100, Number(((daily.costUsd / this.config.dailyCostUsd) * 100).toFixed(1)))
        : 0;
      warnings.push({ provider, percent });
      if (daily.calls >= this.config.dailyCalls) {
        return { allowed: false, reason: `${provider} 每日调用达到上限`, warnings };
      }
      if (daily.costUsd >= this.config.dailyCostUsd) {
        return { allowed: false, reason: `${provider} 每日费用达到上限`, warnings };
      }
    }
    return { allowed: true, warnings };
  }

  preflightDaily(provider: ProviderKind): void {
    if (!this.config.enabled) return;
    const daily = this.usageToday(provider);
    if (daily.calls >= this.config.dailyCalls) {
      throw new Error(`每日 ${provider} 调用已达上限 ${this.config.dailyCalls}`);
    }
    if (daily.costUsd >= this.config.dailyCostUsd) {
      throw new Error(`每日 ${provider} 费用已达上限 $${this.config.dailyCostUsd}`);
    }
  }

  record(input: ModelCallRecord): ProviderUsage {
    if (input.requestId && input.attemptId) {
      const existing = this.usageStore.state.usage.find(
        (item) => item.requestId === input.requestId && item.attemptId === input.attemptId,
      );
      if (existing) return existing;
    }
    const usage = input.usage;
    const actual = Boolean(
      usage &&
        (typeof usage.inputTokens === 'number' ||
          typeof usage.outputTokens === 'number' ||
          typeof usage.costUsd === 'number'),
    );
    const estimatedCost = usage?.costUsd === undefined && usage && (usage.inputTokens !== undefined && usage.outputTokens !== undefined)
      ? this.priceResolver(input.provider, input.model || '', usage.inputTokens, usage.outputTokens, usage.cachedInputTokens)
      : undefined;
    const record: ProviderUsage = {
      id: newId('use'),
      provider: input.provider,
      model: input.model,
      taskId: input.taskId,
      runId: input.runId,
      orchestrationId: input.orchestrationId,
      agentId: input.agentId,
      workerId: input.workerId,
      purpose: input.purpose,
      // unknown 时保持 undefined，不写 0 冒充真实 token/cost。
      inputTokens: actual ? usage?.inputTokens : undefined,
      outputTokens: actual ? usage?.outputTokens : undefined,
      cachedInputTokens: actual ? usage?.cachedInputTokens : undefined,
      totalTokens: actual && (usage?.inputTokens !== undefined || usage?.outputTokens !== undefined)
        ? (usage?.inputTokens || 0) + (usage?.outputTokens || 0)
        : undefined,
      requestId: input.requestId,
      attemptId: input.attemptId,
      costUsd: actual ? (usage?.costUsd ?? estimatedCost) : undefined,
      calls: usage?.calls ?? input.calls ?? 1,
      usageStatus: actual ? 'actual' : 'unknown',
      meta: actual ? undefined : { reason: 'provider_did_not_return_usage' },
      createdAt: nowIso(),
    };
    this.usageStore.addUsage(record);
    return record;
  }
}
