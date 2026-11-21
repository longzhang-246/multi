import { BudgetConfig, BudgetGuard, loadBudgetConfig } from './budget';
import { StateStore, newId, nowIso } from './store';
import { ProviderKind, ProviderUsage, ProviderUsageInput } from './types';

export interface ModelCallRecord {
  provider: ProviderKind;
  model?: string;
  taskId?: string;
  runId?: string;
  agentId?: string;
  purpose: string;
  usage?: ProviderUsageInput;
  calls?: number;
}

/**
 * 所有模型调用的统一预算与 usage 账本。
 * 没有真实 usage 时必须写 unknown，不能补 0 token 或伪造费用。
 */
export class BudgetManager extends BudgetGuard {
  constructor(
    private readonly usageStore: StateStore,
    config: BudgetConfig,
  ) {
    super(usageStore, config);
  }

  static fromStore(store: StateStore, baseDir: string): BudgetManager {
    return new BudgetManager(store, loadBudgetConfig(baseDir));
  }

  preflightCall(input: Pick<ModelCallRecord, 'provider' | 'taskId'>): void {
    if (!input.taskId) {
      this.preflightDaily(input.provider);
      return;
    }
    super.preflight(input.provider, input.taskId);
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
    const usage = input.usage;
    const actual = Boolean(
      usage &&
        (typeof usage.inputTokens === 'number' ||
          typeof usage.outputTokens === 'number' ||
          typeof usage.costUsd === 'number'),
    );
    const record: ProviderUsage = {
      id: newId('use'),
      provider: input.provider,
      model: input.model,
      taskId: input.taskId,
      runId: input.runId,
      agentId: input.agentId,
      purpose: input.purpose,
      // unknown 时保持 undefined，不写 0 冒充真实 token/cost。
      inputTokens: actual ? usage?.inputTokens : undefined,
      outputTokens: actual ? usage?.outputTokens : undefined,
      costUsd: actual ? usage?.costUsd : undefined,
      calls: usage?.calls ?? input.calls ?? 1,
      usageStatus: actual ? 'actual' : 'unknown',
      meta: actual ? undefined : { reason: 'provider_did_not_return_usage' },
      createdAt: nowIso(),
    };
    this.usageStore.addUsage(record);
    return record;
  }
}
