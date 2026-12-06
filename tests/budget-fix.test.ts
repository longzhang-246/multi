import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateStore } from '../src/core/store';
import { BudgetManager } from '../src/core/budget-manager';
import { CostPolicy, isDeepSeekPeakUtc, loadCostPolicyConfig } from '../src/core/cost-policy';
import { modelFor } from '../src/core/model-config';

test('模型默认路由使用 deepseek-flash 与 gpt-6.2-sol', () => {
  assert.equal(modelFor('deepseek'), 'deepseek-flash');
  assert.equal(modelFor('openai'), 'gpt-6.2-sol');
});

test('官方价格配置计算输入、缓存输入和输出费用，并按 UTC 峰时切换', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'budget-fix-'));
  fs.mkdirSync(path.join(base, 'config'));
  const policy = new CostPolicy(loadCostPolicyConfig(process.cwd()));
  assert.equal(isDeepSeekPeakUtc(new Date('2026-11-23T02:00:00Z')), true);
  assert.equal(isDeepSeekPeakUtc(new Date('2026-11-22T02:00:00Z')), false);
  assert.ok([0.75, 1.5].includes(policy.estimateCost('deepseek', 'deepseek-flash', 1_000_000, 1_000_000) as number));
  assert.equal(policy.estimateCost('openai', 'gpt-6.2-sol', 1_000_000, 1_000_000), 12);
  fs.rmSync(base, { recursive: true, force: true });
});

test('价格未知时 BudgetManager 在付费调用前阻断', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'budget-unknown-'));
  const store = new StateStore(path.join(base, 'data')); store.load();
  const manager = new BudgetManager(store, { enabled: true, dailyCalls: 100, dailyCostUsd: 5, maxCallsPerTask: 20, maxCostPerTask: 2, blockUnknownPrice: true }, () => new Date(), () => undefined);
  assert.throws(() => manager.preflightCall({ provider: 'deepseek', model: 'unknown-model', taskId: 'task-1' }), /价格未知/);
  fs.rmSync(base, { recursive: true, force: true });
});

test('已知价格且预计费用超过任务预算时阻断', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'budget-known-'));
  const store = new StateStore(path.join(base, 'data')); store.load();
  const manager = new BudgetManager(store, { enabled: true, dailyCalls: 100, dailyCostUsd: 5, maxCallsPerTask: 20, maxCostPerTask: 2, maxInputTokens: 1_000_000, maxOutputTokens: 1_000_000, blockUnknownPrice: true }, () => new Date(), () => 3);
  assert.throws(() => manager.preflightCall({ provider: 'deepseek', model: 'deepseek-flash', taskId: 'task-1' }), /预估费用超过上限/);
  fs.rmSync(base, { recursive: true, force: true });
});
