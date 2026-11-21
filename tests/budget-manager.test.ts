import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BudgetManager } from '../src/core/budget-manager';
import { StateStore } from '../src/core/store';
import { tempDir } from './helpers';

test('统一预算账本：真实 usage 记录，无 usage 标 unknown 不伪造', () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const manager = new BudgetManager(store, {
    enabled: true,
    dailyCalls: 10,
    dailyCostUsd: 5,
    maxCallsPerTask: 5,
    maxCostPerTask: 2,
  });
  const unknown = manager.record({
    provider: 'deepseek',
    model: 'deepseek-chat',
    taskId: 'task-1',
    agentId: 'agent-1',
    purpose: 'developer',
  });
  assert.equal(unknown.usageStatus, 'unknown');
  assert.equal(unknown.inputTokens, undefined);
  assert.equal(unknown.outputTokens, undefined);
  assert.equal(unknown.costUsd, undefined);
  assert.equal(unknown.calls, 1);

  const actual = manager.record({
    provider: 'deepseek',
    model: 'deepseek-chat',
    taskId: 'task-1',
    agentId: 'agent-1',
    purpose: 'developer',
    usage: { inputTokens: 100, outputTokens: 50, costUsd: 0.01, calls: 1 },
  });
  assert.equal(actual.usageStatus, 'actual');
  assert.equal(actual.inputTokens, 100);
  assert.equal(actual.outputTokens, 50);
  assert.equal(actual.costUsd, 0.01);
  assert.equal(actual.agentId, 'agent-1');
  assert.equal(actual.purpose, 'developer');

  // 两次调用已到 task 上限 5 之前，先验证计数真实累加。
  const today = manager.usageToday('deepseek');
  assert.equal(today.calls, 2);
  assert.equal(today.costUsd, 0.01);
  fs.rmSync(dir, { recursive: true, force: true });
});
