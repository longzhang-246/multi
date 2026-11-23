import fs from 'node:fs';
import path from 'node:path';
import { localDateKey } from './budget';
import { ModelRecord, ModelRegistry, ModelRole } from './model-registry';
import { ProviderKind, ProviderUsage } from './types';

export interface ModelPrice {
  provider: ProviderKind;
  model: string;
  inputPerMillionUsd?: number;
  outputPerMillionUsd?: number;
  cachedInputPerMillionUsd?: number;
  inputPerMillionUsdPeak?: number;
  outputPerMillionUsdPeak?: number;
  cachedInputPerMillionUsdPeak?: number;
  priceVersion?: string;
  source: string;
  effectiveAt: string;
}

export interface BudgetLimit {
  calls?: number;
  costUsd?: number;
}

export interface CostPolicyConfig {
  enabled: boolean;
  daily: BudgetLimit;
  monthly: BudgetLimit;
  providers: Partial<Record<ProviderKind, BudgetLimit>>;
  models: Record<string, BudgetLimit>;
  warningPercent: number[];
  routing: {
    mode: 'auto' | 'manual';
    allowFallback: boolean;
    unknownPricePenalty: number;
  };
  prices: ModelPrice[];
}

export interface CostWarning {
  scope: 'daily' | 'provider' | 'model';
  key: string;
  percent: number;
  level: 'notice' | 'warning' | 'limit';
  message: string;
}

export interface CostPolicyReport {
  day: string;
  totalCalls: number;
  knownCostUsd: number;
  unknownCalls: number;
  providers: Record<string, { calls: number; knownCostUsd: number; unknownCalls: number; budget?: BudgetLimit; percent?: number }>;
  models: Record<string, { calls: number; knownCostUsd: number; unknownCalls: number; budget?: BudgetLimit; percent?: number }>;
  warnings: CostWarning[];
  prices: ModelPrice[];
}

export interface CostRouteRequest {
  role: ModelRole;
  complexity: number;
  language?: string;
  specified?: ProviderKind;
  providerLocked?: boolean;
  strategy?: 'auto' | 'manual';
  requireDifferentFrom?: ProviderKind;
}

export interface CostRouteDecision {
  provider: ProviderKind;
  model: string;
  reason: string;
  alternatives: ProviderKind[];
  switched: boolean;
  switchRecord?: { from: ProviderKind; to: ProviderKind; reason: string; priceImpact: 'lower' | 'higher' | 'unknown' | 'none' };
  warnings: CostWarning[];
}

const PROVIDERS: ProviderKind[] = ['deepseek', 'openai', 'codex', 'qwen'];

/** DeepSeek peak windows are UTC 01:00-04:00 and 06:00-10:00 on weekdays. */
export function isDeepSeekPeakUtc(date: Date): boolean {
  const day = date.getUTCDay();
  const hour = date.getUTCHours();
  return day >= 1 && day <= 5 && ((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10));
}

export function defaultCostPolicyConfig(): CostPolicyConfig {
  return {
    enabled: true,
    daily: {},
    monthly: {},
    providers: {},
    models: {},
    warningPercent: [50, 80, 100],
    routing: { mode: 'auto', allowFallback: false, unknownPricePenalty: 5 },
    prices: [],
  };
}

export function loadCostPolicyConfig(baseDir: string): CostPolicyConfig {
  const file = path.join(baseDir, 'config', 'cost-policy.json');
  if (!fs.existsSync(file)) return defaultCostPolicyConfig();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<CostPolicyConfig>;
    const defaults = defaultCostPolicyConfig();
    return {
      ...defaults,
      ...parsed,
      daily: { ...defaults.daily, ...(parsed.daily || {}) },
      monthly: { ...defaults.monthly, ...(parsed.monthly || {}) },
      models: { ...defaults.models, ...(parsed.models || {}) },
      routing: { ...defaults.routing, ...(parsed.routing || {}) },
      warningPercent: parsed.warningPercent?.length ? parsed.warningPercent : defaults.warningPercent,
      prices: parsed.prices || [],
    };
  } catch {
    return defaultCostPolicyConfig();
  }
}

export function saveCostPolicyConfig(baseDir: string, config: CostPolicyConfig): void {
  const dir = path.join(baseDir, 'config');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'cost-policy.json'), JSON.stringify(config, null, 2), 'utf8');
  const auditFile = path.join(dir, 'cost-price-history.jsonl');
  const fingerprint = JSON.stringify(config.prices.map((price) => ({
    provider: price.provider, model: price.model,
    input: price.inputPerMillionUsd, output: price.outputPerMillionUsd,
    source: price.source, effectiveAt: price.effectiveAt,
  })));
  let previous = '';
  try {
    const lines = fs.readFileSync(auditFile, 'utf8').trim().split('\n').filter(Boolean);
    previous = lines.length ? String(JSON.parse(lines[lines.length - 1]).fingerprint || '') : '';
  } catch { /* no history yet */ }
  if (previous !== fingerprint) {
    fs.appendFileSync(auditFile, JSON.stringify({ recordedAt: new Date().toISOString(), fingerprint, prices: config.prices }) + '\n', 'utf8');
  }
}

export function readPriceHistory(baseDir: string): Array<Record<string, unknown>> {
  const file = path.join(baseDir, 'config', 'cost-price-history.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => {
    try { return JSON.parse(line) as Record<string, unknown>; } catch { return { error: 'invalid history line' }; }
  });
}

function addBucket(map: Record<string, { calls: number; knownCostUsd: number; unknownCalls: number }>, key: string, usage: ProviderUsage): void {
  const bucket = map[key] || (map[key] = { calls: 0, knownCostUsd: 0, unknownCalls: 0 });
  bucket.calls += usage.calls || 1;
  if (typeof usage.costUsd === 'number') bucket.knownCostUsd += usage.costUsd;
  else bucket.unknownCalls += 1;
}

function percent(used: number, limit?: number): number | undefined {
  if (limit === undefined || limit <= 0) return undefined;
  return Number(((used / limit) * 100).toFixed(1));
}

export class CostPolicy {
  constructor(readonly config: CostPolicyConfig) {}

  price(provider: ProviderKind, model: string): ModelPrice | undefined {
    return this.config.prices.find((item) => item.provider === provider && item.model === model);
  }

  estimateCost(provider: ProviderKind, model: string, inputTokens = 0, outputTokens = 0, cachedInputTokens = 0): number | undefined {
    const price = this.price(provider, model);
    if (!price) return undefined;
    const peak = provider === 'deepseek' && isDeepSeekPeakUtc(new Date());
    const inputRate = peak ? price.inputPerMillionUsdPeak ?? price.inputPerMillionUsd : price.inputPerMillionUsd;
    const outputRate = peak ? price.outputPerMillionUsdPeak ?? price.outputPerMillionUsd : price.outputPerMillionUsd;
    if (inputRate === undefined && outputRate === undefined) return undefined;
    const cachedRate = peak
      ? price.cachedInputPerMillionUsdPeak ?? price.cachedInputPerMillionUsd ?? inputRate
      : price.cachedInputPerMillionUsd ?? inputRate;
    const uncachedTokens = Math.max(0, inputTokens - cachedInputTokens);
    const input = inputRate === undefined ? 0 : (uncachedTokens / 1_000_000) * inputRate + (cachedInputTokens / 1_000_000) * (cachedRate || 0);
    const output = outputRate === undefined ? 0 : (outputTokens / 1_000_000) * outputRate;
    return Number((input + output).toFixed(6));
  }

  report(usages: readonly ProviderUsage[], now: Date = new Date()): CostPolicyReport {
    const day = localDateKey(now);
    const providers: CostPolicyReport['providers'] = {};
    const models: CostPolicyReport['models'] = {};
    let totalCalls = 0;
    let knownCostUsd = 0;
    let unknownCalls = 0;
    for (const usage of usages) {
      const at = new Date(usage.createdAt);
      if (Number.isNaN(at.getTime()) || localDateKey(at) !== day) continue;
      addBucket(providers, usage.provider, usage);
      addBucket(models, `${usage.provider}:${usage.model || 'unknown'}`, usage);
      totalCalls += usage.calls || 1;
      if (typeof usage.costUsd === 'number') knownCostUsd += usage.costUsd;
      else unknownCalls += 1;
    }
    const warnings: CostWarning[] = [];
    this.warn('daily', 'daily', totalCalls, knownCostUsd, this.config.daily, warnings, unknownCalls);
    for (const provider of PROVIDERS) {
      const bucket = providers[provider];
      if (!bucket) continue;
      this.warn('provider', provider, bucket.calls, bucket.knownCostUsd, this.config.providers[provider], warnings, bucket.unknownCalls);
    }
    for (const [key, bucket] of Object.entries(models)) {
      const limit = this.config.models[key];
      if (limit) this.warn('model', key, bucket.calls, bucket.knownCostUsd, limit, warnings, bucket.unknownCalls);
    }
    for (const provider of Object.values(providers)) {
      const limit = this.config.providers[Object.keys(providers).find((key) => providers[key] === provider) as ProviderKind];
      provider.budget = limit;
      provider.percent = limit?.costUsd ? percent(provider.knownCostUsd, limit.costUsd) : percent(provider.calls, limit?.calls);
    }
    for (const [key, bucket] of Object.entries(models)) {
      const limit = this.config.models[key];
      bucket.budget = limit;
      bucket.percent = limit?.costUsd ? percent(bucket.knownCostUsd, limit.costUsd) : percent(bucket.calls, limit?.calls);
    }
    return { day, totalCalls, knownCostUsd: Number(knownCostUsd.toFixed(6)), unknownCalls, providers, models, warnings, prices: this.config.prices };
  }

  private warn(scope: CostWarning['scope'], key: string, calls: number, cost: number, limit: BudgetLimit | undefined, out: CostWarning[], unknownCalls: number): void {
    if (!limit) return;
    const budget = limit.costUsd !== undefined ? limit.costUsd : limit.calls;
    const used = limit.costUsd !== undefined ? cost : calls;
    const pct = percent(used, budget);
    if (pct === undefined) return;
    const threshold = [...this.config.warningPercent].sort((a, b) => b - a).find((value) => pct >= value) || 0;
    if (!threshold) return;
    out.push({
      scope, key, percent: pct,
      level: pct >= 100 ? 'limit' : threshold >= 80 ? 'warning' : 'notice',
      message: `${scope} ${key} 已使用 ${pct}%${unknownCalls ? `（另有 ${unknownCalls} 次未知成本）` : ''}`,
    });
  }

  canCall(usages: readonly ProviderUsage[], provider: ProviderKind, model: string, now: Date = new Date()): { allowed: boolean; warnings: CostWarning[]; reason?: string } {
    const report = this.report(usages, now);
    const warnings = report.warnings.filter((item) =>
      item.scope === 'daily' || (item.scope === 'provider' && item.key === provider) || (item.scope === 'model' && item.key === `${provider}:${model}`),
    );
    const limit = warnings.find((item) => item.level === 'limit');
    if (limit) return { allowed: false, warnings, reason: limit.message };
    return { allowed: true, warnings };
  }

  chooseModel(registry: ModelRegistry, request: CostRouteRequest, usages: readonly ProviderUsage[] = []): CostRouteDecision {
    if (request.strategy === 'manual' || request.providerLocked || request.specified) {
      const specified = request.specified;
      if (!specified) throw new Error('manual routing requires specified provider');
      const record = registry.get(specified);
      if (!record || record.status !== 'Online' || !record.authenticated || record.quota === 'exhausted') {
        throw new Error(`指定模型 ${specified} 不可用，不静默切换`);
      }
      const check = this.canCall(usages, specified, record.model);
      if (!check.allowed) throw new Error(check.reason);
      return { provider: specified, model: record.model, reason: `manual/locked: ${specified}`, alternatives: [], switched: false, warnings: check.warnings };
    }
    const eligible = registry.candidates(request.role).filter((record) =>
      record.provider !== request.requireDifferentFrom && this.canCall(usages, record.provider, record.model).allowed,
    );
    if (!eligible.length) throw new Error(`没有满足预算与能力的 ${request.role} 模型`);
    const scored = eligible.map((record) => ({ record, score: this.score(record, request) }))
      .sort((a, b) => b.score - a.score || a.record.provider.localeCompare(b.record.provider));
    const chosen = scored[0].record;
    const price = this.price(chosen.provider, chosen.model);
    const warnings = this.canCall(usages, chosen.provider, chosen.model).warnings;
    return {
      provider: chosen.provider,
      model: chosen.model,
      reason: `cost-aware: score=${scored[0].score}, price=${price ? price.source : 'unknown'}, warnings=${warnings.length}`,
      alternatives: scored.slice(1).map((item) => item.record.provider),
      switched: false,
      warnings,
    };
  }

  switchModel(registry: ModelRegistry, from: ProviderKind, to: ProviderKind, reason: string, usages: readonly ProviderUsage[] = []): CostRouteDecision {
    if (!this.config.routing.allowFallback) throw new Error('automatic fallback is disabled');
    const fromRecord = registry.get(from);
    const toRecord = registry.get(to);
    if (!fromRecord || !toRecord) throw new Error('model not registered');
    if (toRecord.provider === fromRecord.provider) throw new Error('fallback target must differ');
    if (toRecord.status !== 'Online' || !toRecord.authenticated || toRecord.quota === 'exhausted') {
      throw new Error(`fallback target ${to} unavailable`);
    }
    const check = this.canCall(usages, toRecord.provider, toRecord.model);
    if (!check.allowed) throw new Error(check.reason);
    const fromPrice = this.price(fromRecord.provider, fromRecord.model);
    const toPrice = this.price(toRecord.provider, toRecord.model);
    const priceImpact = !fromPrice || !toPrice || toPrice.inputPerMillionUsd === undefined || fromPrice.inputPerMillionUsd === undefined
      ? 'unknown' as const
      : toPrice.inputPerMillionUsd < fromPrice.inputPerMillionUsd ? 'lower' as const
        : toPrice.inputPerMillionUsd > fromPrice.inputPerMillionUsd ? 'higher' as const : 'none' as const;
    return {
      provider: toRecord.provider, model: toRecord.model,
      reason: `fallback ${from} -> ${to}: ${reason}`,
      alternatives: [], switched: true,
      switchRecord: { from, to, reason, priceImpact },
      warnings: check.warnings,
    };
  }

  private score(record: ModelRecord, request: CostRouteRequest): number {
    this.price(record.provider, record.model);
    let score = record.metrics.successRate * 30;
    if (request.language && record.capabilities.languages.includes(request.language)) score += 15;
    if (record.capabilities.roles.includes(request.role)) score += 20;
    if (record.capabilities.contextLimitTokens >= request.complexity * 1000) score += 10;
    const price = this.price(record.provider, record.model);
    if (!price) score -= this.config.routing.unknownPricePenalty;
    else score -= ((price.inputPerMillionUsd || 0) + (price.outputPerMillionUsd || 0)) * 0.01;
    return Number(score.toFixed(4));
  }
}
