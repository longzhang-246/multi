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

test('Run/模型预算与预警：超限前 preflight 失败，unknown 不计费用', () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const manager = new BudgetManager(store, {
    enabled: true, dailyCalls: 100, dailyCostUsd: 1,
    maxCallsPerTask: 20, maxCostPerTask: 1,
    maxRunCalls: 2, maxRunCostUsd: 1, maxModelCalls: 1, maxModelCostUsd: 1,
    warningPercent: 50,
  });
  manager.record({
    provider: 'qwen', model: 'qwen-max', runId: 'run-1', taskId: 'task-1', purpose: 'worker',
    usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.5, calls: 1 },
  });
  manager.record({
    provider: 'qwen', model: 'qwen-max', runId: 'run-1', taskId: 'task-2', purpose: 'worker',
    usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.2, calls: 1 },
  });
  assert.equal(manager.usageForRun('run-1').calls, 2);
  assert.equal(manager.usageForModel('qwen-max').calls, 2);
  assert.equal(manager.warnings('qwen').percent, 70);
  assert.equal(manager.warnings('qwen').warning, true);
  assert.throws(() => manager.preflightRun('run-1'), /Run run-1 调用已达上限/);
  assert.throws(() => manager.preflightModel('qwen-max'), /模型 qwen-max 调用已达上限/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('RunQueue 预算闸门：每日硬上限后 canStartNewRun 返回 blocked', () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const manager = new BudgetManager(store, {
    enabled: true, dailyCalls: 2, dailyCostUsd: 5,
    maxCallsPerTask: 20, maxCostPerTask: 2,
  });
  manager.record({ provider: 'qwen', taskId: 't1', purpose: 'worker', usage: { inputTokens: 1, outputTokens: 1, calls: 1 } });
  manager.record({ provider: 'deepseek', taskId: 't2', purpose: 'worker', usage: { inputTokens: 1, outputTokens: 1, calls: 1 } });
  manager.record({ provider: 'qwen', taskId: 't3', purpose: 'worker', usage: { inputTokens: 1, outputTokens: 1, calls: 1 } });
  const capacity = manager.canStartNewRun();
  assert.equal(capacity.allowed, false);
  assert.match(capacity.reason || '', /每日调用/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('预算日期边界：按本地日历归属，跨本地午夜/UTC 日期不同不误计', () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const now = new Date(2026, 4, 11, 0, 30, 0);
  const manager = new BudgetManager(store, {
    enabled: true, dailyCalls: 10, dailyCostUsd: 5, maxCallsPerTask: 10, maxCostPerTask: 5,
  }, () => now);
  const usage = (id: string, createdAt: string) => store.addUsage({
    id, provider: 'qwen', calls: 1, costUsd: 0.1, createdAt, usageStatus: 'actual',
  });
  // 本地 5/11 00:30，但 UTC 仍是 5/10。必须计入本地 5/11。
  usage('u-local-after-midnight', new Date(2026, 4, 11, 0, 10, 0).toISOString());
  // 本地 5/10 23:59，不计入本地 5/11。
  usage('u-local-before-midnight', new Date(2026, 4, 10, 23, 59, 0).toISOString());
  // 无效时间不能静默计入。
  usage('u-invalid', 'not-a-date');
  const today = manager.usageToday('qwen');
  assert.equal(today.calls, 1);
  assert.equal(today.costUsd, 0.1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('预算日期边界：重启后仍按本地日历读取当天 usage', () => {
  const dir = tempDir();
  const dataDir = path.join(dir, 'data');
  const first = new StateStore(dataDir);
  first.load();
  const now = new Date(2026, 4, 11, 12, 0, 0);
  first.addUsage({ id: 'u1', provider: 'deepseek', calls: 2, costUsd: 0.2, createdAt: new Date(2026, 4, 11, 9, 0, 0).toISOString(), usageStatus: 'actual' });
  first.addUsage({ id: 'u2', provider: 'deepseek', calls: 5, costUsd: 0.5, createdAt: new Date(2026, 4, 10, 9, 0, 0).toISOString(), usageStatus: 'actual' });
  const second = new StateStore(dataDir);
  second.load();
  const manager = new BudgetManager(second, {
    enabled: true, dailyCalls: 10, dailyCostUsd: 5, maxCallsPerTask: 10, maxCostPerTask: 5,
  }, () => now);
  const today = manager.usageToday('deepseek');
  assert.equal(today.calls, 2);
  assert.equal(today.costUsd, 0.2);
  fs.rmSync(dir, { recursive: true, force: true });
});
