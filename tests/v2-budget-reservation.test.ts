import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BudgetManager } from '../src/core/budget-manager';
import { StateStore } from '../src/core/store';
import { makeTask } from './helpers';

test('in-flight budget reservations block concurrent overspend and release', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-reserve-'));
  try {
    const store = new StateStore(dir);
    store.load();
    const project = store.createProject({ name: 'Reserve', rootPath: dir, baseBranch: 'main' });
    const task = store.createTask(makeTask(project.id, { provider: 'deepseek' }));
    const budget = new BudgetManager(store, {
      enabled: true, dailyCalls: 100, dailyCostUsd: 1, maxCallsPerTask: 10, maxCostPerTask: 1,
    });
    const reservation = budget.reserveAttempt({ provider: 'deepseek', taskId: task.id, projectId: project.id, agentId: 'agent-planner', costUsd: 2 });
    assert.ok(reservation);
    assert.throws(() => budget.preflight('deepseek', task.id), /预留/);
    budget.release(reservation!);
    assert.doesNotThrow(() => budget.preflight('deepseek', task.id));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
