import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CostPolicy, defaultCostPolicyConfig, loadCostPolicyConfig, saveCostPolicyConfig } from '../src/core/cost-policy';
import { ModelRegistry } from '../src/core/model-registry';
import { StateStore } from '../src/core/store';
import { startServer } from '../src/server';
import { tempDir } from './helpers';

const prices = [
  { provider: 'deepseek' as const, model: 'deepseek-chat', inputPerMillionUsd: 0.2, outputPerMillionUsd: 0.8, source: 'test-config', effectiveAt: '2026-01-01T00:00:00Z' },
  { provider: 'openai' as const, model: 'gpt-6.2-sol', inputPerMillionUsd: 2, outputPerMillionUsd: 8, source: 'test-config', effectiveAt: '2026-01-01T00:00:00Z' },
  { provider: 'codex' as const, model: 'codex', inputPerMillionUsd: 1, outputPerMillionUsd: 4, source: 'test-config', effectiveAt: '2026-01-01T00:00:00Z' },
  { provider: 'qwen' as const, model: 'qwen-max', inputPerMillionUsd: 0.4, outputPerMillionUsd: 1.2, source: 'test-config', effectiveAt: '2026-01-01T00:00:00Z' },
];

function config(overrides: Partial<ReturnType<typeof defaultCostPolicyConfig>> = {}) {
  return { ...defaultCostPolicyConfig(), prices, ...overrides };
}

function usage(provider: 'deepseek' | 'openai' | 'codex' | 'qwen', costUsd?: number, createdAt = new Date().toISOString()) {
  const model = provider === 'qwen' ? 'qwen-max' : provider === 'deepseek' ? 'deepseek-chat' : provider === 'openai' ? 'gpt-6.2-sol' : 'codex';
  return { id: `u-${provider}-${Math.random()}`, provider, model, calls: 1, costUsd, createdAt, usageStatus: costUsd === undefined ? 'unknown' as const : 'actual' as const };
}

test('成本策略：四模型与未知成本独立统计，价格可追溯', () => {
  const policy = new CostPolicy(config());
  const report = policy.report([
    usage('deepseek', 0.5), usage('openai', 0.8), usage('codex'), usage('qwen', 0.2),
  ], new Date());
  assert.equal(report.totalCalls, 4);
  assert.equal(report.knownCostUsd, 1.5);
  assert.equal(report.unknownCalls, 1);
  assert.equal(report.providers.codex.unknownCalls, 1);
  assert.equal(report.prices.length, 4);
  assert.equal(policy.estimateCost('codex', 'unknown-codex-model'), undefined);
  assert.equal(policy.estimateCost('deepseek', 'deepseek-chat', 1_000_000, 0), 0.2);
});

test('预算策略：阈值可配置，50/80/100 产生不同级别', () => {
  const policy = new CostPolicy(config({ daily: { costUsd: 1 }, warningPercent: [50, 80, 100] }));
  assert.equal(policy.report([usage('deepseek', 0.6)]).warnings[0].level, 'notice');
  assert.equal(policy.report([usage('deepseek', 0.85)]).warnings[0].level, 'warning');
  const limit = policy.canCall([usage('deepseek', 1)], 'deepseek', 'deepseek-chat');
  assert.equal(limit.allowed, false);
  assert.match(limit.reason || '', /100/);
});

test('模型/Provider 预算与手动指定不自动切换', () => {
  const policy = new CostPolicy(config({ models: { 'qwen:qwen-max': { calls: 1 } }, providers: { openai: { calls: 1 } } }));
  const store = new StateStore(path.join(tempDir(), 'd'));
  store.load();
  const registry = new ModelRegistry(store, {
    qwen: { health: { id: 'qwen', kind: 'qwen', available: true, authenticated: true }, model: 'qwen-max', quota: 'ok' },
    deepseek: { health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true }, model: 'deepseek-chat', quota: 'ok' },
  });
  const manual = policy.chooseModel(registry, { role: 'developer', complexity: 1, specified: 'qwen', providerLocked: true, strategy: 'manual' }, []);
  assert.equal(manual.provider, 'qwen');
  assert.equal(manual.switched, false);
  assert.throws(() => policy.chooseModel(registry, { role: 'developer', complexity: 1, specified: 'qwen', providerLocked: true, strategy: 'manual' }, [usage('qwen', 0.1)]), /预算|上限|100/);
});

test('自动路由与切换记录：锁定/指定不切换，fallback 显式记录价格影响', () => {
  const policy = new CostPolicy(config({ routing: { mode: 'auto', allowFallback: true, unknownPricePenalty: 5 } }));
  const store = new StateStore(path.join(tempDir(), 'd'));
  store.load();
  const registry = new ModelRegistry(store, {
    deepseek: { health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true }, model: 'deepseek-chat', quota: 'ok' },
    qwen: { health: { id: 'qwen', kind: 'qwen', available: true, authenticated: true }, model: 'qwen-max', quota: 'ok' },
  });
  const automatic = policy.chooseModel(registry, { role: 'developer', complexity: 1, strategy: 'auto' });
  assert.ok(['deepseek', 'qwen'].includes(automatic.provider));
  assert.equal(automatic.switched, false);
  const switched = policy.switchModel(registry, 'qwen', 'deepseek', 'budget pressure');
  assert.equal(switched.switched, true);
  assert.deepEqual(switched.switchRecord?.from, 'qwen');
  assert.deepEqual(switched.switchRecord?.to, 'deepseek');
  assert.equal(switched.switchRecord?.priceImpact, 'lower');
});

test('预算配置持久化后重新加载，未知价格保持 unknown', () => {
  const dir = tempDir();
  const cfg = config({ prices: [] });
  saveCostPolicyConfig(dir, cfg);
  const loaded = loadCostPolicyConfig(dir);
  assert.deepEqual(loaded.prices, []);
  assert.equal(new CostPolicy(loaded).estimateCost('openai', 'gpt-6.2-sol', 1000, 1000), undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('成本策略 API：保存价格配置并重新读取，未知价格不被编造', async () => {
  const dir = tempDir();
  const dataDir = path.join(dir, 'data');
  const seed = new StateStore(dataDir);
  seed.load();
  seed.addUsage({ id: 'u-api', provider: 'qwen', model: 'qwen-max', calls: 1, costUsd: 0.3, createdAt: new Date().toISOString(), usageStatus: 'actual' });
  const server = await startServer({ port: 0, baseDir: dir, dataDir });
  try {
    const before = await (await fetch(`${server.url}/api/cost-policy`)).json() as any;
    assert.deepEqual(before.config.prices, []);
    const cfg = config({ daily: { costUsd: 1 }, warningPercent: [50, 80, 100] });
    const saved = await fetch(`${server.url}/api/cost-policy`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cfg),
    });
    assert.equal(saved.status, 200);
    const after = await (await fetch(`${server.url}/api/cost-policy`)).json() as any;
    assert.equal(after.config.prices.length, 4);
    assert.equal(after.report.providers.qwen.calls, 1);
    assert.equal(after.report.providers.qwen.knownCostUsd, 0.3);
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});