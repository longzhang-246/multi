import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateStore, newId, nowIso } from '../src/core/store';
import { BudgetManager } from '../src/core/budget-manager';
import { makeTask } from './helpers';

test('project budget blocks known overspend and unknown cost', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-budget-'));
  try {
    const store = new StateStore(dir);
    store.load();
    const project = store.createProject({ name: 'Budget', rootPath: dir, baseBranch: 'main', budgetUsd: 0.5 });
    const task = store.createTask(makeTask(project.id, { status: 'Running' }));
    store.addUsage({
      id: newId('use'), provider: 'deepseek', model: 'deepseek-flash', projectId: project.id, taskId: task.id,
      calls: 1, costUsd: 0.75, usageStatus: 'actual', createdAt: nowIso(),
    });
    const manager = new BudgetManager(store, {
      enabled: true, dailyCalls: 100, dailyCostUsd: 5, maxCallsPerTask: 20, maxCostPerTask: 2,
    });
    assert.throws(() => manager.preflightProject(project.id, project.budgetUsd), { name: 'BudgetExceededError' });

    const store2 = new StateStore(path.join(dir, 'data2'));
    store2.load();
    const project2 = store2.createProject({ name: 'Unknown', rootPath: dir, baseBranch: 'main', budgetUsd: 5 });
    const task2 = store2.createTask(makeTask(project2.id, { status: 'Running' }));
    store2.addUsage({
      id: newId('use'), provider: 'deepseek', model: 'deepseek-flash', taskId: task2.id,
      calls: 1, usageStatus: 'unknown', createdAt: nowIso(),
    });
    const manager2 = new BudgetManager(store2, {
      enabled: true, dailyCalls: 100, dailyCostUsd: 5, maxCallsPerTask: 20, maxCostPerTask: 2,
    });
    assert.throws(() => manager2.preflightProject(project2.id, project2.budgetUsd), { name: 'BudgetExceededError' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('provider budget blocks the configured provider daily cost', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-provider-budget-'));
  try {
    const store = new StateStore(dir);
    store.load();
    const project = store.createProject({ name: 'ProviderBudget', rootPath: dir, baseBranch: 'main' });
    const task = store.createTask(makeTask(project.id, { status: 'Running' }));
    store.addUsage({
      id: newId('use'), provider: 'deepseek', model: 'deepseek-flash', taskId: task.id,
      calls: 1, costUsd: 0.3, usageStatus: 'actual', createdAt: nowIso(),
    });
    const manager = new BudgetManager(store, {
      enabled: true, dailyCalls: 100, dailyCostUsd: 5, maxCallsPerTask: 20, maxCostPerTask: 2,
    }, () => new Date(), () => 0, undefined, { deepseek: { costUsd: 0.2 } });
    assert.throws(() => manager.preflight('deepseek', task.id), { name: 'BudgetExceededError' });
    assert.doesNotThrow(() => manager.preflight('openai', task.id));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('agent budget blocks its own known usage', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-agent-budget-'));
  try {
    const store = new StateStore(dir);
    store.load();
    const project = store.createProject({ name: 'AgentBudget', rootPath: dir, baseBranch: 'main' });
    const task = store.createTask(makeTask(project.id, { status: 'Running' }));
    store.addUsage({
      id: newId('use'), provider: 'deepseek', model: 'deepseek-flash', taskId: task.id, agentId: 'agent-planner',
      calls: 1, costUsd: 0.4, usageStatus: 'actual', createdAt: nowIso(),
    });
    const manager = new BudgetManager(store, {
      enabled: true, dailyCalls: 100, dailyCostUsd: 5, maxCallsPerTask: 20, maxCostPerTask: 2,
    });
    assert.throws(() => manager.preflightAgent('agent-planner', 0.2), { name: 'BudgetExceededError' });
    assert.doesNotThrow(() => manager.preflightAgent('agent-other', 0.2));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
