import fs from 'node:fs';
import path from 'node:path';
import { BudgetConfig, loadBudgetConfig } from './budget';

export interface BudgetAuditEntry {
  id: string;
  at: string;
  actor: string;
  reason: string;
  before: Pick<BudgetConfig, 'dailyCostUsd' | 'maxCostPerTask' | 'dailyCalls' | 'maxCallsPerTask'>;
  after: Pick<BudgetConfig, 'dailyCostUsd' | 'maxCostPerTask' | 'dailyCalls' | 'maxCallsPerTask'>;
}

export interface BudgetUpdateInput {
  dailyCostUsd?: number;
  maxCostPerTask?: number;
  dailyCalls?: number;
  maxCallsPerTask?: number;
  reason?: string;
  actor?: string;
}

const defaults = (): BudgetConfig => loadBudgetConfig(path.join(process.cwd(), '__no_budget_file__'));

function auditPath(dataDir: string): string { return path.join(dataDir, 'budget-audit.json'); }

export function readBudgetAudit(dataDir: string): BudgetAuditEntry[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(auditPath(dataDir), 'utf8'));
    return Array.isArray(parsed) ? parsed.slice(-200) : [];
  } catch { return []; }
}

function safeNumber(value: unknown, field: string, min: number, max: number): number {
  if (value === '' || value === null || value === undefined) throw new Error(`${field} 不能为空`);
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${field} 必须是大于 0 的有限数字`);
  if (number > max) throw new Error(`${field} 超过允许上限 ${max}`);
  if (number < min) throw new Error(`${field} 低于允许下限 ${min}`);
  return number;
}

export function validateBudgetUpdate(input: BudgetUpdateInput): Pick<BudgetConfig, 'dailyCostUsd' | 'maxCostPerTask' | 'dailyCalls' | 'maxCallsPerTask'> {
  if (!input || typeof input !== 'object') throw new Error('预算参数必须是对象');
  if (!input.reason || !String(input.reason).trim()) throw new Error('预算修改原因不能为空');
  return {
    maxCostPerTask: safeNumber(input.maxCostPerTask, '单任务预算', 0.01, 10_000),
    dailyCostUsd: safeNumber(input.dailyCostUsd, '每日预算', 0.01, 100_000),
    dailyCalls: input.dailyCalls === undefined ? defaults().dailyCalls : safeNumber(input.dailyCalls, '每日调用上限', 1, 1_000_000),
    maxCallsPerTask: input.maxCallsPerTask === undefined ? defaults().maxCallsPerTask : safeNumber(input.maxCallsPerTask, '单任务调用上限', 1, 100_000),
  };
}

export function updateBudgetConfig(baseDir: string, dataDir: string, input: BudgetUpdateInput): { config: BudgetConfig; audit: BudgetAuditEntry } {
  const beforeConfig = loadBudgetConfig(baseDir);
  const after = validateBudgetUpdate(input);
  if (after.maxCostPerTask > after.dailyCostUsd) throw new Error('单任务预算不能高于每日预算');
  const config: BudgetConfig = { ...beforeConfig, ...after, enabled: true };
  const dir = path.join(baseDir, 'config');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'budget.json');
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(temp, file);
  const audit: BudgetAuditEntry = {
    id: `ba_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
    actor: String(input.actor || 'user').slice(0, 80),
    reason: String(input.reason || 'settings update').slice(0, 500),
    before: { dailyCostUsd: beforeConfig.dailyCostUsd, maxCostPerTask: beforeConfig.maxCostPerTask, dailyCalls: beforeConfig.dailyCalls, maxCallsPerTask: beforeConfig.maxCallsPerTask },
    after: after,
  };
  const history = [...readBudgetAudit(dataDir), audit].slice(-200);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(auditPath(dataDir), JSON.stringify(history, null, 2), 'utf8');
  return { config, audit };
}

export function restoreBudgetDefaults(baseDir: string, dataDir: string, actor = 'user'): { config: BudgetConfig; audit: BudgetAuditEntry } {
  const d = defaults();
  return updateBudgetConfig(baseDir, dataDir, { dailyCostUsd: d.dailyCostUsd, maxCostPerTask: d.maxCostPerTask, dailyCalls: d.dailyCalls, maxCallsPerTask: d.maxCallsPerTask, actor, reason: '恢复默认预算' });
}
