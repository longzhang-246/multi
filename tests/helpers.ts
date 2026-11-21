import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateStore, newId, nowIso } from '../src/core/store';
import { Task, TestResult } from '../src/core/types';

export function tempDir(prefix = 'mdc-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function createStore(dir = tempDir()): StateStore {
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  return store;
}

export function makeTask(projectId: string, overrides: Partial<Task> = {}): Task {
  const createdAt = nowIso();
  const task: Task = {
    id: newId('task'),
    projectId,
    taskKey: newId('key'),
    inputHash: newId('hash'),
    title: '测试任务',
    description: '测试描述',
    role: 'worker',
    status: 'Pending',
    priority: 0,
    dependsOn: [],
    fileClaims: ['src/test.js'],
    acceptance: {
      file: process.execPath,
      args: ['--test', 'tests/test.test.js'],
      display: 'node --test tests/test.test.js',
      expectedFiles: ['src/test.js'],
      timeoutMs: 30000,
    },
    provider: 'scripted',
    attempts: 0,
    maxAttempts: 2,
    repairCycles: 0,
    maxRepairCycles: 1,
    timeoutMs: 30000,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
  return task;
}

export function passedTest(task: Task): TestResult {
  return {
    id: newId('tr'),
    taskId: task.id,
    command: task.acceptance.display,
    cwd: 'C:\\fake',
    exitCode: 0,
    passed: true,
    durationMs: 1,
    createdAt: nowIso(),
  };
}
