import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateStore } from '../src/core/store';

test('R19：Store 终态守卫失败时不得标记 Completed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-guard-'));
  const store = new StateStore(dir);
  store.createProject({ id: 'p', name: 'p', rootPath: dir, baseBranch: 'main', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } as never);
  store.createTask({
    id: 't1', projectId: 'p', taskKey: 't1', title: 't1', description: '', status: 'Running',
    provider: 'scripted', role: 'developer', priority: 10, dependsOn: [], fileClaims: [], attempts: 1,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  } as never);
  store.setStatusGuard(() => { throw new Error('audit persistence failed'); });
  store.setTaskStatus('t1', 'Review');
  assert.throws(() => store.setTaskStatus('t1', 'Completed'), /audit persistence failed/);
  assert.equal(store.getTask('t1')?.status, 'Review');
  fs.rmSync(dir, { recursive: true, force: true });
});
