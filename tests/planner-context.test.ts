import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DynamicPlanner } from '../src/core/planner';
import { ContextManager } from '../src/core/context-manager';
import { StateStore, newId, nowIso } from '../src/core/store';
import { Task } from '../src/core/types';
import { tempDir } from './helpers';

function taskFor(projectId: string, overrides: Partial<Task> = {}): Task {
  const now = nowIso();
  return {
    id: newId('task'),
    projectId,
    taskKey: `goal-${Date.now()}`,
    inputHash: 'hash',
    title: '实现目标',
    description: '实现 src/feature.js',
    role: 'worker',
    status: 'Pending',
    priority: 10,
    dependsOn: [],
    fileClaims: ['src/feature.js'],
    acceptance: {
      file: process.execPath,
      args: ['--test'],
      display: 'node --test',
      expectedFiles: ['src/feature.js'],
    },
    provider: 'scripted',
    attempts: 0,
    maxAttempts: 2,
    repairCycles: 0,
    maxRepairCycles: 2,
    timeoutMs: 60000,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test('Dynamic Planner 扫描工程、拆分目标、生成依赖与验收条件', () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  fs.writeFileSync(path.join(dir, 'tests', 'a.test.js'), "require('node:test')('a',()=>{});");
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'planner', rootPath: dir, baseBranch: 'main' });
  const planner = new DynamicPlanner({ availableProviders: ['scripted'] });
  const plan = planner.plan(project, '实现 src/a.js\n实现 src/b.js');
  assert.equal(plan.tasks.length, 3);
  assert.equal(plan.tasks[2].role, 'integrator');
  assert.equal(plan.tasks[2].dependsOn.length, 2);
  assert.equal(plan.tasks[0].acceptance.display, 'npm test');
  assert.equal(plan.aiBacked, false);
  const tasks = planner.materialize(plan, store);
  assert.equal(tasks.length, 3);
  assert.ok(tasks[0].dependsOn.length === 0);
  assert.equal(tasks[2].dependsOn.length, 2);

  const revised = planner.revise(plan, plan.tasks[0].key, '测试失败');
  assert.equal(revised.tasks.some((task) => task.role === 'fixer'), true);
  const integration = revised.tasks.find((task) => task.key === 'integration');
  assert.ok(integration?.dependsOn.includes('fix-1') || integration?.dependsOn.includes('fix-work-1'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ContextManager 只使用真实 Token，80% 才创建续接任务', () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'ctx', rootPath: dir, baseBranch: 'main' });
  const task = store.createTask(taskFor(project.id));
  const manager = new ContextManager(store, { contextLimitTokens: 10000, warningThreshold: 0.8 });

  const noUsage = manager.build(task.id, { createContinuation: true });
  assert.equal(noUsage.contextUsage.status, 'estimated');
  assert.ok(noUsage.contextUsage.percent !== null && noUsage.contextUsage.percent < 80);
  assert.equal(noUsage.continuationTaskId, undefined);

  store.addUsage({
    id: newId('use'),
    provider: 'codex',
    taskId: task.id,
    inputTokens: 5000,
    outputTokens: 3500,
    calls: 1,
    createdAt: nowIso(),
  });
  const handoff = manager.build(task.id, { createContinuation: true });
  assert.equal(handoff.contextUsage.status, 'actual');
  assert.equal(handoff.contextUsage.percent, 85);
  assert.ok(handoff.continuationTaskId);
  const continuation = store.getTask(handoff.continuationTaskId as string);
  assert.equal(continuation?.parentTaskId, task.id);
  assert.equal(continuation?.status, 'Pending');
  assert.equal(store.state.handoffs.length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});
