import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { ModelRegistry } from '../src/core/model-registry';
import { CostPolicy, defaultCostPolicyConfig } from '../src/core/cost-policy';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-cost-route-'));
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'route', rootPath: dir, baseBranch: 'main' });
  const task = store.createTask({
    id: 'task_cost_route', projectId: project.id, taskKey: 'work-cost', inputHash: 'h',
    title: 'Cost route', description: 'implement src/a.ts', role: 'worker', status: 'Pending',
    priority: 1, dependsOn: [], fileClaims: ['src/a.ts'],
    acceptance: { file: process.execPath, args: ['-e', ''], display: 'node' },
    provider: 'scripted', attempts: 0, maxAttempts: 1, repairCycles: 0,
    maxRepairCycles: 1, timeoutMs: 1000, createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  const registry = new ModelRegistry(store, {
    deepseek: { health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true }, model: 'deepseek-chat', quota: 'ok' },
    qwen: { health: { id: 'qwen', kind: 'qwen', available: true, authenticated: true }, model: 'qwen-max', quota: 'ok' },
  });
  return { dir, store, project, task, registry };
}

const policyConfig = {
  ...defaultCostPolicyConfig(),
  models: { 'deepseek:deepseek-chat': { calls: 1 }, 'qwen:qwen-max': { calls: 1 } },
  prices: [
    { provider: 'deepseek' as const, model: 'deepseek-chat', inputPerMillionUsd: 0.2, outputPerMillionUsd: 0.8, source: 'test', effectiveAt: '2026-01-01T00:00:00Z' },
    { provider: 'qwen' as const, model: 'qwen-max', inputPerMillionUsd: 0.4, outputPerMillionUsd: 1.2, source: 'test', effectiveAt: '2026-01-01T00:00:00Z' },
  ],
};

test('真实 Orchestrator：首选模型预算耗尽时选择备用 Provider 并持久化切换记录', () => {
  const { dir, store, project, task, registry } = setup();
  try {
    store.addUsage({ id: 'u-deep', provider: 'deepseek', model: 'deepseek-chat', calls: 1, costUsd: 0.1, createdAt: new Date().toISOString(), usageStatus: 'actual' });
    store.updateTask(task.id, { provider: 'deepseek', model: 'deepseek-chat' });
    const deepTask = store.getTask(task.id)!;
    const orchestrator = new AutonomousOrchestrator(store, {
      baseDir: dir, registry, plannerMode: 'rules', reviewerMode: 'deterministic',
      requireRealProvider: false, allowScriptedForTests: true,
      costPolicy: new CostPolicy(policyConfig),
    });
    const state = { modelRoutes: [] as Array<Record<string, unknown>> };
    (orchestrator as any).assignModelProviders([deepTask], state, 'developer');
    assert.equal(state.modelRoutes[0].switched, true);
    assert.equal(state.modelRoutes[0].fromProvider, 'deepseek');
    assert.equal(state.modelRoutes[0].fromModel, 'deepseek-chat');
    assert.equal(state.modelRoutes[0].toProvider, 'qwen');
    assert.match(String(state.modelRoutes[0].reason), /cost-aware/);
    const persisted = store.readEvents().filter((event) => event.type === 'model_routed');
    assert.equal(persisted.length, 1);
    const reloaded = new StateStore(path.join(dir, 'data'));
    reloaded.load();
    const afterRestart = reloaded.readEvents().filter((event) => event.type === 'model_routed');
    assert.equal(afterRestart.length, 1);
    assert.equal((afterRestart[0].data as any).toProvider, 'qwen');
    assert.equal((afterRestart[0].data as any).priceImpact, 'unknown');
    assert.equal(project.id, task.projectId);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('真实 Orchestrator：所有模型预算耗尽时任务被 Blocked，且不写成功路由', () => {
  const { dir, store, task, registry } = setup();
  try {
    const now = new Date().toISOString();
    store.addUsage({ id: 'u-deep', provider: 'deepseek', model: 'deepseek-chat', calls: 1, costUsd: 0.1, createdAt: now, usageStatus: 'actual' });
    store.addUsage({ id: 'u-qwen', provider: 'qwen', model: 'qwen-max', calls: 1, costUsd: 0.1, createdAt: now, usageStatus: 'actual' });
    const orchestrator = new AutonomousOrchestrator(store, {
      baseDir: dir, registry, plannerMode: 'rules', reviewerMode: 'deterministic',
      requireRealProvider: false, allowScriptedForTests: true,
      costPolicy: new CostPolicy(policyConfig),
    });
    const state = { modelRoutes: [] as Array<Record<string, unknown>> };
    (orchestrator as any).assignModelProviders([task], state, 'developer');
    assert.equal(store.getTask(task.id)?.status, 'Blocked');
    assert.match(String(store.getTask(task.id)?.lastError), /cost routing blocked/);
    assert.equal(state.modelRoutes.length, 0);
    assert.equal(store.readEvents().filter((event) => event.type === 'model_routed').length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('真实 Orchestrator：providerLocked 任务保持原 Provider', () => {
  const { dir, store, task, registry } = setup();
  try {
    store.updateTask(task.id, { providerLocked: true, provider: 'deepseek' });
    store.addUsage({ id: 'u-deep', provider: 'deepseek', model: 'deepseek-chat', calls: 1, costUsd: 0.1, createdAt: new Date().toISOString(), usageStatus: 'actual' });
    const orchestrator = new AutonomousOrchestrator(store, {
      baseDir: dir, registry, plannerMode: 'rules', reviewerMode: 'deterministic',
      requireRealProvider: false, allowScriptedForTests: true,
      costPolicy: new CostPolicy(policyConfig),
    });
    const state = { modelRoutes: [] as Array<Record<string, unknown>> };
    (orchestrator as any).assignModelProviders([task], state, 'developer');
    assert.equal(store.getTask(task.id)?.provider, 'deepseek');
    assert.equal(state.modelRoutes[0].reason, 'commander_assigned_locked');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Usage 账本：实际模型、token、runId、orchestrationId 与 agentId 一致且只记一次', () => {
  const { dir, store } = setup();
  try {
    const manager = new (require('../src/core/budget-manager').BudgetManager)(store, {
      enabled: true, dailyCalls: 10, dailyCostUsd: 5, maxCallsPerTask: 10, maxCostPerTask: 5,
    });
    const usage = manager.record({
      provider: 'qwen', model: 'qwen-max', taskId: 'task_cost_route', runId: 'run-1',
      orchestrationId: 'orch-1', agentId: 'agent-1', workerId: 'worker-1', purpose: 'developer',
      usage: { inputTokens: 100, outputTokens: 50, costUsd: 0.01, calls: 1 },
    });
    assert.equal(usage.provider, 'qwen');
    assert.equal(usage.model, 'qwen-max');
    assert.equal(usage.inputTokens, 100);
    assert.equal(usage.outputTokens, 50);
    assert.equal(usage.totalTokens, 150);
    assert.equal(usage.runId, 'run-1');
    assert.equal(usage.orchestrationId, 'orch-1');
    assert.equal(usage.agentId, 'agent-1');
    assert.equal(usage.workerId, 'worker-1');
    assert.equal(store.state.usage.filter((item) => item.id === usage.id).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Usage 幂等：同 requestId+attemptId 只计一次，新 attempt 独立，重启后仍去重', () => {
  const { dir, store } = setup();
  try {
    const { BudgetManager } = require('../src/core/budget-manager');
    const manager = new BudgetManager(store, {
      enabled: true, dailyCalls: 10, dailyCostUsd: 5, maxCallsPerTask: 10, maxCostPerTask: 5,
    });
    const input = {
      provider: 'qwen' as const, model: 'qwen-max', taskId: 'task_cost_route', runId: 'run-1',
      orchestrationId: 'orch-1', agentId: 'agent-1', workerId: 'worker-1', purpose: 'developer',
      requestId: 'req-1', attemptId: 'attempt-1',
      usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.01, calls: 1 },
    };
    const first = manager.record(input);
    const duplicate = manager.record(input);
    assert.equal(first.id, duplicate.id);
    assert.equal(store.state.usage.length, 1);
    manager.record({ ...input, attemptId: 'attempt-2' });
    assert.equal(store.state.usage.length, 2);
    const reloaded = new StateStore(path.join(dir, 'data'));
    reloaded.load();
    const manager2 = new BudgetManager(reloaded, {
      enabled: true, dailyCalls: 10, dailyCostUsd: 5, maxCallsPerTask: 10, maxCostPerTask: 5,
    });
    manager2.record(input);
    assert.equal(reloaded.state.usage.length, 2);
    const unknown = manager2.record({ ...input, requestId: 'req-unknown', attemptId: 'attempt-x', usage: undefined });
    assert.equal(unknown.usageStatus, 'unknown');
    assert.equal(unknown.costUsd, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
