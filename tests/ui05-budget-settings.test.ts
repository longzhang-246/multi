import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BudgetGuard, loadBudgetConfig } from '../src/core/budget';
import { updateBudgetConfig, restoreBudgetDefaults, readBudgetAudit } from '../src/core/budget-settings';
import { StateStore } from '../src/core/store';

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ui05-budget-'));
  const dataDir = path.join(base, 'data');
  const store = new StateStore(dataDir); store.load();
  return { base, dataDir, store };
}

test('UI-05 P2-01 budget edit persists audit and rejects empty/invalid/infinite values', () => {
  const { base, dataDir } = setup();
  const first = updateBudgetConfig(base, dataDir, { maxCostPerTask: 3, dailyCostUsd: 8, reason: 'raise for review', actor: 'tester' });
  assert.equal(first.config.maxCostPerTask, 3);
  assert.equal(first.config.dailyCostUsd, 8);
  assert.equal(loadBudgetConfig(base).maxCostPerTask, 3);
  const history = readBudgetAudit(dataDir);
  assert.equal(history.length, 1);
  assert.equal(history[0].actor, 'tester');
  assert.equal(history[0].before.maxCostPerTask, 2);
  assert.equal(history[0].after.maxCostPerTask, 3);
  for (const invalid of [0, -1, '', null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => updateBudgetConfig(base, dataDir, { maxCostPerTask: invalid as any, dailyCostUsd: 8, reason: 'bad' }), /预算/);
  }
  assert.throws(() => updateBudgetConfig(base, dataDir, { maxCostPerTask: 20, dailyCostUsd: 10, reason: 'bad' }), /不能高于/);
  const restored = restoreBudgetDefaults(base, dataDir, 'tester');
  assert.equal(restored.config.maxCostPerTask, 2);
  assert.equal(readBudgetAudit(dataDir).length, 2);
});

test('UI-05 P2-01 budget edit takes effect for subsequent BudgetGuard and uses >=', () => {
  const { base, dataDir, store } = setup();
  const project = store.createProject({ name: 'p', rootPath: base, baseBranch: 'main' });
  const at = new Date().toISOString();
  const task = store.createTask({ id: 'task_budget', projectId: project.id, taskKey: 'b', inputHash: 'b', title: 'b', description: 'b', role: 'worker', status: 'Running', priority: 0, dependsOn: [], fileClaims: ['app.js'], acceptance: { file: process.execPath, args: ['-e', '0'], display: 'node -e 0', timeoutMs: 1000 }, provider: 'scripted', attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 1000, createdAt: at, updatedAt: at });
  store.addUsage({ id: 'use_1', provider: 'scripted', model: 'scripted', taskId: task.id, inputTokens: 100, outputTokens: 10, calls: 1, costUsd: 2, usageStatus: 'actual', createdAt: at });
  const guardBefore = new BudgetGuard(store, loadBudgetConfig(base));
  assert.throws(() => guardBefore.preflight('scripted', task.id), /已达上限 \$2/);
  updateBudgetConfig(base, dataDir, { maxCostPerTask: 3, dailyCostUsd: 5, reason: 'raise' });
  const guardAfter = new BudgetGuard(store, loadBudgetConfig(base));
  assert.doesNotThrow(() => guardAfter.preflight('scripted', task.id));
  updateBudgetConfig(base, dataDir, { maxCostPerTask: 1, dailyCostUsd: 5, reason: 'lower' });
  assert.throws(() => new BudgetGuard(store, loadBudgetConfig(base)).preflight('scripted', task.id), /已达上限 \$1/);
});

test('UI-05 P2-01 parent/continuation share budget boundary after edits', () => {
  const { base, dataDir, store } = setup();
  const project = store.createProject({ name: 'p', rootPath: base, baseBranch: 'main' });
  const at = new Date().toISOString();
  const parent = store.createTask({ id: 'parent_b', projectId: project.id, taskKey: 'p', inputHash: 'p', title: 'p', description: 'p', role: 'worker', status: 'Completed', priority: 0, dependsOn: [], fileClaims: ['app.js'], acceptance: { file: process.execPath, args: ['-e', '0'], display: 'node -e 0', timeoutMs: 1000 }, provider: 'scripted', attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 1000, createdAt: at, updatedAt: at });
  const child = store.createTask({ id: 'child_b', projectId: project.id, taskKey: 'c', inputHash: 'c', title: 'c', description: 'c', role: 'worker', status: 'Ready', priority: 0, dependsOn: [], parentTaskId: parent.id, fileClaims: ['app.js'], acceptance: { file: process.execPath, args: ['-e', '0'], display: 'node -e 0', timeoutMs: 1000 }, provider: 'scripted', attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 1000, createdAt: at, updatedAt: at });
  store.addUsage({ id: 'use_parent', provider: 'scripted', model: 'scripted', taskId: parent.id, costUsd: 2, calls: 1, usageStatus: 'actual', createdAt: at });
  updateBudgetConfig(base, dataDir, { maxCostPerTask: 2, dailyCostUsd: 5, reason: 'boundary' });
  assert.throws(() => new BudgetGuard(store, loadBudgetConfig(base)).preflight('scripted', child.id), /已达上限 \$2/);
  const reloaded = new StateStore(path.join(base, 'data')); reloaded.load();
  assert.equal(loadBudgetConfig(base).maxCostPerTask, 2);
  assert.equal(reloaded.getTask(child.id)?.parentTaskId, parent.id);
});
