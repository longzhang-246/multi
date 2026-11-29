import fs from 'node:fs';
import path from 'node:path';
import { localDateKey } from './budget';
import type { ModelRecord, ModelRegistry, ModelRole } from './model-registry';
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
  baseUrl?: string;
  unit?: 'per_million_tokens';
  currency?: string;
  inputPerMillion?: number;
  outputPerMillion?: number;
  cachedInputPerMillion?: number;
  usdPerCurrencyUnit?: number;
  updatedAt?: string;
  source: string;
  effectiveAt: string;
}

const QWEN_DEFAULT_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
const QWEN_MAX_SOURCE = 'https://www.alibabacloud.com/help/en/model-studio/qwen-max';

const QWEN_MAX_PRICES: ModelPrice[] = [
  { baseUrl: QWEN_DEFAULT_URL, inputPerMillionUsd: 0.345, outputPerMillionUsd: 1.377, cachedInputPerMillionUsd: 0.072 },
  { baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', inputPerMillionUsd: 1.6, outputPerMillionUsd: 6.4, cachedInputPerMillionUsd: 0.32 },
].map((rates) => ({
  ...rates, provider: 'qwen', model: 'qwen-max', currency: 'USD', unit: 'per_million_tokens',
  source: QWEN_MAX_SOURCE, effectiveAt: '2026-11-24', updatedAt: '2026-11-24',
}));

const DEEPSEEK_DEFAULT_URL = 'https://api.deepseek.com';
const DEEPSEEK_FLASH_PRICE: ModelPrice = {
  provider: 'deepseek', model: 'deepseek-flash', baseUrl: DEEPSEEK_DEFAULT_URL,
  inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6, cachedInputPerMillionUsd: 0.003,
  inputPerMillionUsdPeak: 0.3, outputPerMillionUsdPeak: 1.2, cachedInputPerMillionUsdPeak: 0.006,
  source: 'https://api-docs.deepseek.com/quick_start/pricing/',
  effectiveAt: '2026-11-23T00:00:00Z', priceVersion: 'deepseek-v4.1-flash-1017-2026-11-23',
};

const OFFICIAL_MODEL_PRICES = [...QWEN_MAX_PRICES, DEEPSEEK_FLASH_PRICE];

function officialPriceEndpoint(provider: ProviderKind, value: string): string {
  const endpoint = priceEndpoint(value);
  return provider === 'deepseek' && endpoint === DEEPSEEK_DEFAULT_URL + '/v1' ? DEEPSEEK_DEFAULT_URL : endpoint;
}

export function priceEndpoint(value: string): string {
  return value.trim().replace(/\/+$/, '').replace(/\/(?:chat\/completions|messages)$/, '');
}

export function modelPriceKey(price: Pick<ModelPrice, 'provider' | 'model' | 'baseUrl'>): string {
  return JSON.stringify([price.provider, price.model, price.baseUrl ? priceEndpoint(price.baseUrl) : '']);
}

function validRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function validModelPrice(price: ModelPrice): boolean {
  if (!price || (price.unit !== undefined && price.unit !== 'per_million_tokens')) return false;
  const native = price.inputPerMillion !== undefined || price.outputPerMillion !== undefined || price.cachedInputPerMillion !== undefined;
  if (native && (!/^[A-Z]{3}$/.test(price.currency || '') || (price.currency !== 'USD' && !validRate(price.usdPerCurrencyUnit)))) {
    return false;
  }
  if (native && [price.inputPerMillionUsdPeak, price.outputPerMillionUsdPeak, price.cachedInputPerMillionUsdPeak].some((rate) => rate !== undefined)) return false;
  if (!native && price.currency !== undefined && price.currency !== 'USD') return false;
  const input = native ? price.inputPerMillion : price.inputPerMillionUsd;
  const output = native ? price.outputPerMillion : price.outputPerMillionUsd;
  return validRate(input) && validRate(output) &&
    [price.cachedInputPerMillion, price.cachedInputPerMillionUsd, price.inputPerMillionUsdPeak,
      price.outputPerMillionUsdPeak, price.cachedInputPerMillionUsdPeak].every((rate) => rate === undefined || validRate(rate));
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

const PROVIDERS: ProviderKind[] = ['deepseek', 'openai', 'codex', 'qwen', 'claude', 'doubao', 'custom'];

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
      prices: Array.isArray(parsed.prices) ? parsed.prices.filter((price) => price && typeof price.model === 'string' && (price.baseUrl === undefined || typeof price.baseUrl === 'string')) : [],
    };
  } catch {
    return defaultCostPolicyConfig();
  }
}

export function saveCostPolicyConfig(baseDir: string, config: CostPolicyConfig): void {
  const dir = path.join(baseDir, 'config');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'cost-policy.json');
  const temporary = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(temporary, file);
  const auditFile = path.join(dir, 'cost-price-history.jsonl');
  const fingerprint = JSON.stringify(config.prices);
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
  else bucket.unknownCalls += usage.calls || 1;
}

function percent(used: number, limit?: number): number | undefined {
  if (limit === undefined || limit <= 0) return undefined;
  return Number(((used / limit) * 100).toFixed(1));
}

export class CostPolicy {
  constructor(readonly config: CostPolicyConfig) {}

  price(provider: ProviderKind, model: string, baseUrl?: string): ModelPrice | undefined {
    const endpoint = (baseUrl && baseUrl.trim()) || (provider === 'qwen' ? process.env.QWEN_BASE_URL || QWEN_DEFAULT_URL : provider === 'deepseek' ? DEEPSEEK_DEFAULT_URL : '');
    const matching = this.config.prices.filter((item) => item.provider === provider && item.model === model);
    const scoped = matching.find((item) => item.baseUrl && officialPriceEndpoint(provider, item.baseUrl) === officialPriceEndpoint(provider, endpoint));
    const catalog = OFFICIAL_MODEL_PRICES.find((item) =>
      item.provider === provider && item.model === model && officialPriceEndpoint(provider, item.baseUrl!) === officialPriceEndpoint(provider, endpoint));
    // Unscoped Qwen Max entries cannot identify the region behind a custom endpoint.
    const requiresScopedPrice = (provider === 'qwen' && model === 'qwen-max') ||
      (provider === 'deepseek' && model === 'deepseek-flash' && officialPriceEndpoint(provider, endpoint) !== DEEPSEEK_DEFAULT_URL);
    const legacy = requiresScopedPrice ? undefined : matching.find((item) => !item.baseUrl);
    const price = scoped ?? legacy ?? catalog;
    if (!price || !validModelPrice(price)) return undefined;
    return { ...price, unit: price.unit ?? 'per_million_tokens', currency: price.currency ?? 'USD', updatedAt: price.updatedAt ?? price.effectiveAt };
  }

  estimateCost(provider: ProviderKind, model: string, inputTokens = 0, outputTokens = 0, cachedInputTokens = 0, baseUrl?: string): number | undefined {
    const price = this.price(provider, model, baseUrl);
    if (!price || ![inputTokens, outputTokens, cachedInputTokens].every((value) => Number.isSafeInteger(value) && value >= 0) ||
      cachedInputTokens > inputTokens) return undefined;
    const peak = provider === 'deepseek' && isDeepSeekPeakUtc(new Date());
    const inputRate = (peak ? price.inputPerMillionUsdPeak : undefined) ?? price.inputPerMillion ?? price.inputPerMillionUsd!;
    const outputRate = (peak ? price.outputPerMillionUsdPeak : undefined) ?? price.outputPerMillion ?? price.outputPerMillionUsd!;
    const cachedRate = (peak ? price.cachedInputPerMillionUsdPeak : undefined) ?? price.cachedInputPerMillion ?? price.cachedInputPerMillionUsd ?? inputRate;
    const usd = price.currency === 'USD' ? 1 : price.usdPerCurrencyUnit!;
    return ((inputTokens - cachedInputTokens) * inputRate + cachedInputTokens * cachedRate + outputTokens * outputRate) * usd / 1_000_000;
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
      else unknownCalls += usage.calls || 1;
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
    return { day, totalCalls, knownCostUsd, unknownCalls, providers, models, warnings, prices: this.config.prices };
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
