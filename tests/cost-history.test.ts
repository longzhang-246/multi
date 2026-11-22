import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildCostHistory } from '../src/core/cost-report';
import { defaultCostPolicyConfig, readPriceHistory, saveCostPolicyConfig } from '../src/core/cost-policy';
import { tempDir } from './helpers';

function usage(id: string, createdAt: string, provider: 'deepseek' | 'qwen', runId: string, costUsd?: number) {
  return {
    id, provider, model: provider === 'qwen' ? 'qwen-max' : 'deepseek-chat', runId,
    calls: 1, costUsd, createdAt,
    usageStatus: costUsd === undefined ? 'unknown' as const : 'actual' as const,
  };
}

test('成本历史：按天/Provider/模型/Run 聚合，未知成本独立', () => {
  const now = new Date(2026, 4, 11, 12, 0, 0);
  const report = buildCostHistory([
    usage('u1', new Date(2026, 4, 10, 9, 0, 0).toISOString(), 'deepseek', 'run-a', 0.2),
    usage('u2', new Date(2026, 4, 10, 10, 0, 0).toISOString(), 'qwen', 'run-b'),
    usage('u3', new Date(2026, 4, 11, 9, 0, 0).toISOString(), 'qwen', 'run-b', 0.3),
    usage('u4', new Date(2026, 3, 30, 9, 0, 0).toISOString(), 'deepseek', 'run-old', 0.4),
  ], now, 30);
  assert.equal(report.month, '2026-05');
  assert.equal(report.monthTotals.calls, 3);
  assert.equal(report.monthTotals.knownCostUsd, 0.5);
  assert.equal(report.monthTotals.unknownCalls, 1);
  assert.equal(report.days.length, 3);
  const may10 = report.days.find((day) => day.day === '2026-05-10')!;
  assert.equal(may10.calls, 2);
  assert.equal(may10.knownCostUsd, 0.2);
  assert.equal(may10.unknownCalls, 1);
  assert.equal(may10.providers.qwen.unknownCalls, 1);
  assert.equal(may10.models['qwen-max'].unknownCalls, 1);
  assert.equal(may10.runs['run-b'].calls, 1);
  const withBudget = buildCostHistory([usage('u5', now.toISOString(), 'qwen', 'run-c', 0.5)], now, 30, 2);
  assert.equal(withBudget.monthlyBudget.configured, true);
  assert.equal(withBudget.monthlyBudget.percent, 25);
  assert.equal(withBudget.monthlyBudget.remainingUsd, 1.5);
});

test('价格历史：相同价格不重复记录，变更价格追加审计版本', () => {
  const dir = tempDir();
  const cfg = defaultCostPolicyConfig();
  cfg.prices = [{ provider: 'deepseek', model: 'deepseek-chat', inputPerMillionUsd: 0.2, outputPerMillionUsd: 0.8, source: 'test', effectiveAt: '2026-05-01T00:00:00Z' }];
  saveCostPolicyConfig(dir, cfg);
  saveCostPolicyConfig(dir, cfg);
  assert.equal(readPriceHistory(dir).length, 1);
  cfg.prices[0] = { ...cfg.prices[0], inputPerMillionUsd: 0.3 };
  saveCostPolicyConfig(dir, cfg);
  const history = readPriceHistory(dir);
  assert.equal(history.length, 2);
  assert.equal((history[1].prices as any[])[0].inputPerMillionUsd, 0.3);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('成本历史 API：/api/costs/history 与 /api/cost-prices/history 返回真实数据', async () => {
  const { StateStore } = require('../src/core/store');
  const { startServer } = require('../src/server');
  const dir = tempDir();
  const dataDir = path.join(dir, 'data');
  const store = new StateStore(dataDir);
  store.load();
  store.addUsage({ id: 'u-api', provider: 'qwen', model: 'qwen-max', runId: 'run-api', calls: 1, costUsd: 0.5, createdAt: new Date().toISOString(), usageStatus: 'actual' });
  const server = await startServer({ port: 0, baseDir: dir, dataDir });
  try {
    const history = await (await fetch(`${server.url}/api/costs/history?days=30`)).json() as any;
    assert.equal(history.days.length, 1);
    assert.equal(history.days[0].knownCostUsd, 0.5);
    assert.equal(history.days[0].providers.qwen.calls, 1);
    assert.equal(history.monthlyBudget.configured, false);
    const usageResponse = await fetch(`${server.url}/api/usage?limit=10`);
    const usageBody = await usageResponse.json() as any;
    assert.equal(usageBody.usage[0].provider, 'qwen');
    assert.equal(usageBody.usage[0].costUsd, 0.5);
    const prices = await (await fetch(`${server.url}/api/cost-prices/history`)).json() as any;
    assert.ok(Array.isArray(prices.history));
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
