import fs from 'node:fs';
import path from 'node:path';
import { StateStore } from './store';
import { ProviderKind } from './types';

export interface BudgetConfig {
  enabled: boolean;
  dailyCalls: number;
  dailyCostUsd: number;
  maxCallsPerTask: number;
  maxCostPerTask: number;
  /** 可选：单个 Run / 单模型的额外硬限制。 */
  maxRunCalls?: number;
  maxRunCostUsd?: number;
  maxModelCalls?: number;
  maxModelCostUsd?: number;
  warningPercent?: number;
  maxInputTokens?: number;
  maxOutputTokens?: number;
  blockUnknownPrice?: boolean;
}

export class BudgetExceededError extends Error {
  readonly code = 'budget';
  constructor(message: string) {
    super(message);
    this.name = 'BudgetExceededError';
  }
}

export function loadBudgetConfig(baseDir: string): BudgetConfig {
  const defaults: BudgetConfig = {
    enabled: true,
    dailyCalls: Number(process.env.MDC_DAILY_CALLS || 100),
    dailyCostUsd: Number(process.env.MDC_DAILY_COST_USD || 5),
    maxCallsPerTask: Number(process.env.MDC_TASK_CALLS || 20),
    maxCostPerTask: Number(process.env.MDC_TASK_COST_USD || 2),
    maxRunCalls: process.env.MDC_RUN_CALLS ? Number(process.env.MDC_RUN_CALLS) : undefined,
    maxRunCostUsd: process.env.MDC_RUN_COST_USD ? Number(process.env.MDC_RUN_COST_USD) : undefined,
    maxModelCalls: process.env.MDC_MODEL_CALLS ? Number(process.env.MDC_MODEL_CALLS) : undefined,
    maxModelCostUsd: process.env.MDC_MODEL_COST_USD ? Number(process.env.MDC_MODEL_COST_USD) : undefined,
    warningPercent: process.env.MDC_BUDGET_WARNING_PERCENT ? Number(process.env.MDC_BUDGET_WARNING_PERCENT) : 80,
    maxInputTokens: Number(process.env.MDC_MAX_INPUT_TOKENS || 32_000),
    maxOutputTokens: Number(process.env.MDC_MAX_OUTPUT_TOKENS || 1_024),
    blockUnknownPrice: process.env.MDC_BLOCK_UNKNOWN_PRICE !== '0',
  };
  const file = path.join(baseDir, 'config', 'budget.json');
  if (fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<BudgetConfig>;
      return { ...defaults, ...parsed };
    } catch {
      /* use defaults */
    }
  }
  return defaults;
}

export function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function todayKey(clock: () => Date = () => new Date()): string {
  return localDateKey(clock());
}

function usageDateKey(createdAt: string): string | undefined {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? undefined : localDateKey(date);
}

/** 真实调用前的硬预算检查；只允许在通过后调用 Provider。 */
export class BudgetGuard {
  constructor(
    private readonly store: StateStore,
    public readonly config: BudgetConfig,
    private readonly clock: () => Date = () => new Date(),
    private readonly providerBudgets: Partial<Record<ProviderKind, { calls?: number; costUsd?: number }>> = {},
  ) {}

  usageToday(provider?: ProviderKind): { calls: number; costUsd: number } {
    const day = todayKey(this.clock);
    let calls = 0;
    let costUsd = 0;
    for (const usage of this.store.state.usage) {
      if (usageDateKey(usage.createdAt) !== day) continue;
      if (provider && usage.provider !== provider) continue;
      calls += usage.calls || 1;
      costUsd += usage.costUsd || 0;
    }
    return { calls, costUsd };
  }

  taskUsage(taskId: string): { calls: number; costUsd: number } {
    const taskIds = new Set<string>();
    let current = this.store.getTask(taskId);
    while (current) {
      taskIds.add(current.id);
      current = current.parentTaskId ? this.store.getTask(current.parentTaskId) : undefined;
    }
    if (!taskIds.size) taskIds.add(taskId);
    let calls = 0;
    let costUsd = 0;
    for (const usage of this.store.state.usage) {
      if (!usage.taskId || !taskIds.has(usage.taskId)) continue;
      calls += usage.calls || 1;
      costUsd += usage.costUsd || 0;
    }
    return { calls, costUsd };
  }

  projectUsage(projectId: string): { calls: number; costUsd: number; unknownCalls: number } {
    let calls = 0;
    let costUsd = 0;
    let unknownCalls = 0;
    for (const usage of this.store.state.usage) {
      const project = usage.projectId || (usage.taskId ? this.store.getTask(usage.taskId)?.projectId : undefined);
      if (project !== projectId) continue;
      calls += usage.calls || 1;
      if (typeof usage.costUsd === 'number') costUsd += usage.costUsd;
      else unknownCalls += 1;
    }
    return { calls, costUsd, unknownCalls };
  }

  /** Project-level hard budget. Unknown cost is never treated as zero. */
  agentUsage(agentId: string): { calls: number; costUsd: number; unknownCalls: number } {
    let calls = 0;
    let costUsd = 0;
    let unknownCalls = 0;
    for (const usage of this.store.state.usage) {
      if (usage.agentId !== agentId) continue;
      calls += usage.calls || 1;
      if (typeof usage.costUsd === 'number') costUsd += usage.costUsd;
      else unknownCalls += 1;
    }
    return { calls, costUsd, unknownCalls };
  }

  preflightAgent(agentId: string, limitUsd?: number): void {
    if (!this.config.enabled || !limitUsd || limitUsd <= 0) return;
    const usage = this.agentUsage(agentId);
    if (usage.costUsd >= limitUsd) {
      throw new BudgetExceededError(`Agent ${agentId} 费用已达上限 $${limitUsd}`);
    }
    if (usage.unknownCalls > 0) {
      throw new BudgetExceededError(`Agent ${agentId} 存在未知成本调用，已阻断后续付费调用`);
    }
  }

  preflightProject(projectId: string, limitUsd?: number): void {
    if (!this.config.enabled || !limitUsd || limitUsd <= 0) return;
    const usage = this.projectUsage(projectId);
    if (usage.costUsd >= limitUsd) {
      throw new BudgetExceededError(`项目 ${projectId} 费用已达上限 $${limitUsd}`);
    }
    if (usage.unknownCalls > 0) {
      throw new BudgetExceededError(`项目 ${projectId} 存在未知成本调用，已阻断后续付费调用`);
    }
  }

  private checkProviderBudget(provider: ProviderKind, daily: { calls: number; costUsd: number }): void {
    const limit = this.providerBudgets[provider];
    if (limit?.calls !== undefined && daily.calls >= limit.calls) {
      throw new BudgetExceededError(`Provider ${provider} 调用已达上限 ${limit.calls}`);
    }
    if (limit?.costUsd !== undefined && daily.costUsd >= limit.costUsd) {
      throw new BudgetExceededError(`Provider ${provider} 费用已达上限 $${limit.costUsd}`);
    }
  }

  preflight(provider: ProviderKind, taskId: string): void {
    if (!this.config.enabled) return;
    const daily = this.usageToday(provider);
    this.checkProviderBudget(provider, daily);
    const task = this.taskUsage(taskId);
    if (daily.calls >= this.config.dailyCalls) {
      throw new BudgetExceededError(`每日 ${provider} 调用已达上限 ${this.config.dailyCalls}`);
    }
    if (daily.costUsd >= this.config.dailyCostUsd) {
      throw new BudgetExceededError(`每日 ${provider} 费用已达上限 $${this.config.dailyCostUsd}`);
    }
    if (task.calls >= this.config.maxCallsPerTask) {
      throw new BudgetExceededError(`任务 ${taskId} 调用已达上限 ${this.config.maxCallsPerTask}`);
    }
    if (task.costUsd >= this.config.maxCostPerTask) {
      throw new BudgetExceededError(`任务 ${taskId} 费用已达上限 $${this.config.maxCostPerTask}`);
    }
  }
}
