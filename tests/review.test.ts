import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ReviewGate } from '../src/core/review';
import { StateStore, newId, nowIso } from '../src/core/store';
import { Task } from '../src/core/types';
import { tempDir } from './helpers';

function makeTask(projectId: string, maxRepairCycles = 2): Task {
  const now = nowIso();
  return {
    id: newId('task'),
    projectId,
    taskKey: `review-${Date.now()}`,
    inputHash: 'hash',
    title: '实现功能',
    description: '实现功能',
    role: 'worker',
    status: 'Running',
    priority: 10,
    dependsOn: [],
    fileClaims: ['src/feature.js'],
    acceptance: { file: process.execPath, args: ['--test'], display: 'node --test' },
    provider: 'scripted',
    attempts: 1,
    maxAttempts: 2,
    repairCycles: 0,
    maxRepairCycles,
    timeoutMs: 60000,
    createdAt: now,
    updatedAt: now,
  };
}

test('独立 Reviewer 通过 Review+Test 才允许集成', () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'review', rootPath: dir, baseBranch: 'main' });
  const task = store.createTask(makeTask(project.id));
  const developer = store.upsertAgent({ id: newId('ag'), name: 'Dev', role: 'worker', provider: 'scripted', status: 'idle' });
  store.createRun({
    id: newId('run'),
    taskId: task.id,
    agentId: developer.id,
    provider: 'scripted',
    status: 'completed',
    runToken: 'review-run',
    workspacePath: dir,
    startedAt: nowIso(),
  });
  store.addTestResult({
    id: newId('tr'),
    taskId: task.id,
    command: 'node --test',
    cwd: dir,
    exitCode: 0,
    passed: true,
    durationMs: 10,
    createdAt: nowIso(),
  });
  const gate = new ReviewGate(store);
  assert.throws(() => gate.review(task.id, developer.id), /不能与 Developer/);
  const result = gate.review(task.id);
  assert.equal(result.review.approved, true);
  assert.equal(result.review.reviewerAgentId === developer.id, false);
  assert.equal(gate.canMerge(task.id).allowed, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Review 失败自动创建 Fixer 任务；达到上限不无限循环', () => {
  const dir = tempDir();
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'review-fix', rootPath: dir, baseBranch: 'main' });
  const task = store.createTask(makeTask(project.id, 2));
  const developer = store.upsertAgent({ id: newId('ag'), name: 'Dev', role: 'worker', provider: 'scripted', status: 'idle' });
  store.createRun({
    id: newId('run'),
    taskId: task.id,
    agentId: developer.id,
    provider: 'scripted',
    status: 'completed',
    runToken: 'review-fix-run',
    workspacePath: dir,
    startedAt: nowIso(),
  });
  store.addTestResult({
    id: newId('tr'),
    taskId: task.id,
    command: 'node --test',
    cwd: dir,
    exitCode: 1,
    passed: false,
    durationMs: 10,
    createdAt: nowIso(),
  });
  const gate = new ReviewGate(store);
  const result = gate.review(task.id);
  assert.equal(result.review.approved, false);
  assert.ok(result.fixTask);
  assert.equal(result.fixTask?.role, 'fixer');
  assert.equal(result.fixTask?.parentTaskId, task.id);
  assert.equal(result.fixTask?.repairCycles, 1);
  assert.equal(gate.canMerge(task.id).allowed, false);

  const maxTask = store.createTask(makeTask(project.id, 0));
  store.createRun({
    id: newId('run'),
    taskId: maxTask.id,
    agentId: developer.id,
    provider: 'scripted',
    status: 'completed',
    runToken: 'review-max-run',
    workspacePath: dir,
    startedAt: nowIso(),
  });
  const maxResult = gate.review(maxTask.id);
  assert.equal(maxResult.fixTask, undefined);
  assert.equal(maxResult.maxRepairReached, true);
  fs.rmSync(dir, { recursive: true, force: true });
});
