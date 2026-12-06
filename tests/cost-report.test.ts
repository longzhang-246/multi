import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildCostReport } from '../src/core/cost-report';
import { loadBudgetConfig } from '../src/core/budget';
import { startServer } from '../src/server';
import { StateStore } from '../src/core/store';
import { tempDir } from './helpers';

const config = {
  enabled: true,
  dailyCalls: 10,
  dailyCostUsd: 5,
  maxCallsPerTask: 10,
  maxCostPerTask: 5,
};

function usage(id: string, createdAt: string, provider: 'qwen' | 'deepseek', costUsd?: number) {
  return {
    id, provider, model: provider === 'qwen' ? 'qwen-max' : 'deepseek-chat', runId: `run-${provider}`,
    taskId: 'task-1', calls: 1, costUsd, createdAt,
    usageStatus: costUsd === undefined ? 'unknown' as const : 'actual' as const,
  };
}

test('成本报告：按本地当天聚合 Provider/Run/模型，unknown 不伪造为 0 成本', () => {
  const now = new Date(2026, 4, 11, 12, 0, 0);
  const report = buildCostReport([
    usage('u1', new Date(2026, 4, 11, 9, 0, 0).toISOString(), 'qwen', 0.25),
    usage('u2', new Date(2026, 4, 11, 10, 0, 0).toISOString(), 'deepseek'),
    usage('u3', new Date(2026, 4, 10, 23, 59, 0).toISOString(), 'qwen', 9),
    usage('u4', 'not-a-date', 'qwen', 1),
  ], config, now);
  assert.equal(report.day, '2026-05-11');
  assert.equal(report.totals.calls, 2);
  assert.equal(report.totals.knownCostUsd, 0.25);
  assert.equal(report.totals.unknownCalls, 1);
  assert.equal(report.providers.qwen.calls, 1);
  assert.equal(report.providers.qwen.knownCostUsd, 0.25);
  assert.equal(report.providers.deepseek.unknownCalls, 1);
  assert.equal(report.runs['run-deepseek'].unknownCalls, 1);
  assert.equal(report.models['deepseek-chat'].unknownCalls, 1);
  assert.equal(report.budget.usedCalls, 2);
  assert.equal(report.budget.usedCostUsd, 0.25);
  assert.equal(report.budget.remainingCalls, 8);
  assert.equal(report.budget.remainingCostUsd, 4.75);
  assert.equal(report.budget.unknownCalls, 1);
});

test('成本报告：GET /api/costs 返回当天真实聚合', async () => {
  const dir = tempDir();
  const dataDir = path.join(dir, 'data');
  const seed = new StateStore(dataDir);
  seed.load();
  seed.addUsage({
    id: 'u-api', provider: 'qwen', model: 'qwen-max', runId: 'run-api', calls: 2, costUsd: 0.5,
    createdAt: new Date().toISOString(), usageStatus: 'actual',
  });
  const server = await startServer({ port: 0, baseDir: dir, dataDir });
  try {
    const response = await fetch(`${server.url}/api/costs`);
    assert.equal(response.status, 200);
    const report = (await response.json()) as any;
    assert.equal(report.totals.calls, 2);
    assert.equal(report.totals.knownCostUsd, 0.5);
    assert.equal(report.budget.usedCalls, 2);
    assert.equal(typeof report.budget.usedCostUsd, 'number');
    const stateResponse = await fetch(`${server.url}/api/state`);
    assert.equal(stateResponse.status, 200);
    const dashboardState = (await stateResponse.json()) as any;
    assert.equal(dashboardState.costReport.totals.calls, 2);
    assert.equal(dashboardState.costReport.budget.usedCostUsd, 0.5);
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
