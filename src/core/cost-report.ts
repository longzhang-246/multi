import { BudgetConfig, localDateKey } from './budget';
import { ProviderUsage } from './types';

export interface CostBucket {
  calls: number;
  knownCostUsd: number;
  unknownCalls: number;
}

export interface CostReport {
  generatedAt: string;
  day: string;
  totals: CostBucket;
  providers: Record<string, CostBucket>;
  runs: Record<string, CostBucket>;
  models: Record<string, CostBucket>;
  budget: {
    dailyCalls: number;
    dailyCostUsd: number;
    usedCalls: number;
    usedCostUsd: number;
    remainingCalls: number;
    remainingCostUsd: number;
    callsPercent: number;
    costPercent: number;
    unknownCalls: number;
  };
}

function emptyBucket(): CostBucket {
  return { calls: 0, knownCostUsd: 0, unknownCalls: 0 };
}

function add(bucket: CostBucket, usage: ProviderUsage): void {
  bucket.calls += usage.calls || 1;
  if (typeof usage.costUsd === 'number') bucket.knownCostUsd += usage.costUsd;
  else bucket.unknownCalls += 1;
}

function addTo(map: Record<string, CostBucket>, key: string, usage: ProviderUsage): void {
  const bucket = map[key] || (map[key] = emptyBucket());
  add(bucket, usage);
}

function percent(used: number, limit: number): number {
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  return Number(((used / limit) * 100).toFixed(1));
}

/**
 * 仅汇总“本地当天”的 usage；unknown 成本单独计数，绝不按 0 费用伪装。
 */
export function buildCostReport(
  usages: readonly ProviderUsage[],
  config: BudgetConfig,
  now: Date = new Date(),
): CostReport {
  const day = localDateKey(now);
  const report: CostReport = {
    generatedAt: now.toISOString(),
    day,
    totals: emptyBucket(),
    providers: {},
    runs: {},
    models: {},
    budget: {
      dailyCalls: config.dailyCalls,
      dailyCostUsd: config.dailyCostUsd,
      usedCalls: 0,
      usedCostUsd: 0,
      remainingCalls: config.dailyCalls,
      remainingCostUsd: config.dailyCostUsd,
      callsPercent: 0,
      costPercent: 0,
      unknownCalls: 0,
    },
  };
  for (const usage of usages) {
    const at = new Date(usage.createdAt);
    if (Number.isNaN(at.getTime()) || localDateKey(at) !== day) continue;
    add(report.totals, usage);
    addTo(report.providers, usage.provider, usage);
    addTo(report.runs, usage.runId || 'unknown', usage);
    addTo(report.models, usage.model || 'unknown', usage);
  }
  const b = report.budget;
  b.usedCalls = report.totals.calls;
  b.usedCostUsd = Number(report.totals.knownCostUsd.toFixed(6));
  b.remainingCalls = Math.max(0, config.dailyCalls - b.usedCalls);
  b.remainingCostUsd = Number(Math.max(0, config.dailyCostUsd - b.usedCostUsd).toFixed(6));
  b.callsPercent = percent(b.usedCalls, config.dailyCalls);
  b.costPercent = percent(b.usedCostUsd, config.dailyCostUsd);
  b.unknownCalls = report.totals.unknownCalls;
  return report;
}

export interface CostDayBucket extends CostBucket {
  day: string;
  providers: Record<string, CostBucket>;
  models: Record<string, CostBucket>;
  runs: Record<string, CostBucket>;
}

export interface CostHistoryReport {
  generatedAt: string;
  month: string;
  monthTotals: CostBucket;
  monthlyBudget: {
    configured: boolean;
    limitUsd?: number;
    usedUsd: number;
    remainingUsd?: number;
    percent?: number;
    unknownCalls: number;
  };
  days: CostDayBucket[];
}

/** 按本地日历汇总历史 usage；未知成本保持独立。 */
export function buildCostHistory(
  usages: readonly ProviderUsage[],
  now: Date = new Date(),
  days = 30,
  monthlyCostUsd?: number,
): CostHistoryReport {
  const month = localDateKey(now).slice(0, 7);
  const byDay = new Map<string, CostDayBucket>();
  const monthTotals = emptyBucket();
  for (const usage of usages) {
    const at = new Date(usage.createdAt);
    if (Number.isNaN(at.getTime())) continue;
    const day = localDateKey(at);
    if (!byDay.has(day)) {
      const bucket = emptyBucket() as CostDayBucket;
      Object.assign(bucket, { day, providers: {}, models: {}, runs: {} });
      byDay.set(day, bucket);
    }
    const bucket = byDay.get(day)!;
    add(bucket, usage);
    addTo(bucket.providers, usage.provider, usage);
    addTo(bucket.models, usage.model || 'unknown', usage);
    addTo(bucket.runs, usage.runId || 'unknown', usage);
    if (day.startsWith(month)) add(monthTotals, usage);
  }
  const daysList = [...byDay.values()]
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(-Math.max(1, Math.min(366, days)));
  const configured = typeof monthlyCostUsd === 'number' && monthlyCostUsd > 0;
  return {
    generatedAt: now.toISOString(),
    month,
    monthTotals,
    monthlyBudget: {
      configured,
      limitUsd: configured ? monthlyCostUsd : undefined,
      usedUsd: Number(monthTotals.knownCostUsd.toFixed(6)),
      remainingUsd: configured ? Number(Math.max(0, monthlyCostUsd! - monthTotals.knownCostUsd).toFixed(6)) : undefined,
      percent: configured ? Number(((monthTotals.knownCostUsd / monthlyCostUsd!) * 100).toFixed(1)) : undefined,
      unknownCalls: monthTotals.unknownCalls,
    },
    days: daysList,
  };
}
