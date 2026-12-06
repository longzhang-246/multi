import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateStore } from '../src/core/store';
import { taskProgress, projectProgress } from '../src/core/task-progress';
import { makeTask } from './helpers';

test('task progress is deterministic and only reports 100 after completion', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-progress-'));
  try {
    const store = new StateStore(dir);
    store.load();
    const project = store.createProject({ name: 'Progress', rootPath: dir, baseBranch: 'main' });
    const task = store.createTask(makeTask(project.id, { status: 'Pending' }));
    let progress = taskProgress(store, task.id);
    assert.equal(progress.percent, 0);
    assert.equal(progress.status, 'pending');
    store.setTaskStatus(task.id, 'Ready');
    store.setTaskStatus(task.id, 'Running');
    store.appendEvent('workspace_created', { taskId: task.id, projectId: project.id, data: { branch: 'task/fixture' } });
    progress = taskProgress(store, task.id);
    assert.equal(progress.stage, 'development');
    assert.equal(progress.percent, 50);
    assert.equal(progress.status, 'running');
    store.setTaskStatus(task.id, 'Review');
    store.setTaskStatus(task.id, 'Completed');
    progress = taskProgress(store, task.id);
    assert.equal(progress.percent, 100);
    assert.equal(progress.status, 'completed');
    assert.equal(projectProgress(store, project.id).percent, 100);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('blocked task progress is explicitly unknown, never fabricated', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-progress-blocked-'));
  try {
    const store = new StateStore(dir);
    store.load();
    const project = store.createProject({ name: 'Blocked', rootPath: dir, baseBranch: 'main' });
    const task = store.createTask(makeTask(project.id, { status: 'Running' }));
    store.setTaskStatus(task.id, 'Blocked', { blockedReason: 'permission_denied' });
    const progress = taskProgress(store, task.id);
    assert.equal(progress.percent, null);
    assert.equal(progress.status, 'blocked');
    assert.equal(projectProgress(store, project.id).percent, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
