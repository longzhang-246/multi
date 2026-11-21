import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateStore, newId, nowIso } from '../src/core/store';
import { ModelRegistry } from '../src/core/model-registry';
import { ExecutionRouter } from '../src/core/execution-router';

function registryFor(store: StateStore, codexQuota: 'ok' | 'unknown' = 'unknown') {
  return new ModelRegistry(store, {
    deepseek: {
      health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true, reason: 'Key' },
      model: 'deepseek-chat',
      quota: 'ok',
    },
    codex: {
      health: { id: 'codex', kind: 'codex', available: true, authenticated: true, reason: 'ChatGPT login' },
      model: 'codex-cli',
      quota: codexQuota,
    },
    openai: {
      health: { id: 'openai', kind: 'openai', available: false, authenticated: false, reason: '未配置 OPENAI_API_KEY；Blocked' },
      model: 'gpt-4o-mini',
      quota: 'unknown',
    },
  });
}

test('ModelRegistry 保留三个 Provider；无 GPT Key 时排除 GPT 候选，不伪造状态', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-registry-'));
  try {
    const store = new StateStore(path.join(dir, 'data'));
    store.load();
    const registry = registryFor(store);
    const gpt = registry.get('openai');
    assert.equal(gpt?.status, 'Blocked');
    assert.equal(gpt?.capabilities.roles.includes('developer'), false);
    const developers = registry.candidates('developer').map((record) => record.provider);
    assert.deepEqual(developers.sort(), ['deepseek']);
    assert.equal(registry.get('codex')?.status, 'Online');
    assert.equal(registry.get('codex')?.quota, 'unknown');
    assert.equal(registry.candidates('planner').some((record) => record.provider === 'openai'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ModelRegistry 记录真实 usage / cost，并区分未知额度', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-registry-usage-'));
  try {
    const store = new StateStore(path.join(dir, 'data'));
    store.load();
    store.addUsage({
      id: newId('use'), provider: 'deepseek', inputTokens: 100, outputTokens: 40, calls: 1,
      costUsd: 0.02, usageStatus: 'actual', createdAt: nowIso(),
    });
    const registry = registryFor(store);
    const deepseek = registry.get('deepseek');
    assert.equal(deepseek?.metrics.calls, 1);
    assert.equal(deepseek?.metrics.inputTokens, 100);
    assert.equal(deepseek?.metrics.outputTokens, 40);
    assert.equal(deepseek?.metrics.costUsd, 0.02);
    assert.equal(registry.get('codex')?.quota, 'unknown');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ExecutionRouter 接入 Registry：自动选择、指定不可用必须报错、禁止静默切换', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-route-'));
  try {
    const store = new StateStore(path.join(dir, 'data'));
    store.load();
    const registry = registryFor(store, 'ok');
    const router = new ExecutionRouter();
    const auto = router.routeFromRegistry(registry, {
      taskKey: 't1', role: 'developer', language: 'typescript', complexity: 4,
    });
    assert.ok(['deepseek', 'codex'].includes(auto.executor));
    assert.ok(auto.reason.includes('strategy=auto'));
    assert.throws(
      () => router.routeFromRegistry(registry, {
        taskKey: 't2', role: 'developer', complexity: 3, strategy: 'specified', specified: 'openai',
      }),
      /指定模型 openai 不可用/,
    );
    const excluded = router.routeFromRegistry(registry, {
      taskKey: 't3', role: 'developer', complexity: 3, requireDifferentFrom: 'deepseek',
    });
    assert.equal(excluded.executor, 'codex');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

