import { Multi3Db, now } from './db';

export interface RuntimeSettingsView {
  globalBudgetUsd: number;
  projectBudgets: Record<string, number>;
  maxConcurrency: number;
  timeoutMs: number;
  retries: number;
  contextThreshold: number;
  autoPause: boolean;
}

const DEFAULTS: RuntimeSettingsView = {
  globalBudgetUsd: 0,
  projectBudgets: {},
  maxConcurrency: 2,
  timeoutMs: 30000,
  retries: 2,
  contextThreshold: 0.8,
  autoPause: true,
};

export class RuntimeSettingsService {
  constructor(private readonly db: Multi3Db) {}

  get(): RuntimeSettingsView {
    const row = this.db.prepare("SELECT value_json FROM runtime_settings WHERE key='runtime'").get() as any;
    if (!row) return { ...DEFAULTS };
    return { ...DEFAULTS, ...JSON.parse(row.value_json) };
  }

  save(patch: Partial<RuntimeSettingsView>): RuntimeSettingsView {
    const next = { ...this.get(), ...patch };
    if (!Number.isFinite(next.globalBudgetUsd) || next.globalBudgetUsd < 0) throw new Error('INVALID_GLOBAL_BUDGET');
    if (!Number.isInteger(next.maxConcurrency) || next.maxConcurrency < 1 || next.maxConcurrency > 64) throw new Error('INVALID_CONCURRENCY');
    if (!Number.isInteger(next.timeoutMs) || next.timeoutMs < 1000 || next.timeoutMs > 3600000) throw new Error('INVALID_TIMEOUT');
    if (!Number.isInteger(next.retries) || next.retries < 0 || next.retries > 10) throw new Error('INVALID_RETRIES');
    if (!Number.isFinite(next.contextThreshold) || next.contextThreshold <= 0 || next.contextThreshold > 1) throw new Error('INVALID_CONTEXT_THRESHOLD');
    for (const [projectId, value] of Object.entries(next.projectBudgets || {})) {
      if (!Number.isFinite(value) || value < 0) throw new Error(`INVALID_PROJECT_BUDGET:${projectId}`);
    }
    this.db.prepare("INSERT INTO runtime_settings (key,value_json,updated_at) VALUES ('runtime',?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at")
      .run(JSON.stringify(next), now());
    return next;
  }
}
