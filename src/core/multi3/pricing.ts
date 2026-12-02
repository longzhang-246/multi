import crypto from 'node:crypto';
import { Multi3Db, now } from './db';

export interface TokenUsage { inputTokens?: number; outputTokens?: number; cachedTokens?: number; }

export class ModelPricingService {
  constructor(private readonly db: Multi3Db) {}

  set(input: { provider: string; model: string; modelVersion: string; inputPer1kUsd: number; outputPer1kUsd: number; cachedPer1kUsd?: number }): void {
    for (const n of [input.inputPer1kUsd, input.outputPer1kUsd, input.cachedPer1kUsd ?? 0]) if (!Number.isFinite(n) || n < 0) throw new Error('INVALID_PRICE');
    const version = Number((this.db.prepare('SELECT COALESCE(MAX(version),0)+1 AS n FROM model_prices WHERE provider=? AND model=? AND model_version=?').get(input.provider, input.model, input.modelVersion) as any).n);
    this.db.prepare('INSERT INTO model_prices (id,provider,model,model_version,input_per_1k_usd,output_per_1k_usd,cached_per_1k_usd,effective_at,version) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(crypto.randomUUID(), input.provider, input.model, input.modelVersion, input.inputPer1kUsd, input.outputPer1kUsd, input.cachedPer1kUsd ?? 0, now(), version);
  }

  current(provider: string, model: string, modelVersion = 'unspecified'): any | undefined {
    return this.db.prepare("SELECT * FROM model_prices WHERE provider=? AND model=? AND (model_version=? OR model_version='unspecified') ORDER BY version DESC LIMIT 1").get(provider, model, modelVersion) as any;
  }

  cost(provider: string, model: string, usage: TokenUsage, modelVersion = 'unspecified'): number | undefined {
    const price = this.current(provider, model, modelVersion);
    if (!price) return undefined;
    const input = Math.max(0, Number(usage.inputTokens || 0) - Number(usage.cachedTokens || 0));
    const cached = Math.max(0, Number(usage.cachedTokens || 0));
    const output = Math.max(0, Number(usage.outputTokens || 0));
    return Number((((input / 1000) * price.input_per_1k_usd) + ((cached / 1000) * price.cached_per_1k_usd) + ((output / 1000) * price.output_per_1k_usd)).toFixed(6));
  }
}
