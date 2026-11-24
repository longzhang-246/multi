import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateStore, newId, nowIso } from '../src/core/store';
import { SettingsCenter } from '../src/core/settings-center';
import { migrateStateV2, rollbackStateV2 } from '../src/core/migrate-v2';
import { makeTask } from './helpers';

test('state v1 migrates to v2 with team/provider ids and can roll back', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-migrate-'));
  try {
    const settings = new SettingsCenter(root);
    settings.updateSettings({});
    const store = new StateStore(root);
    store.load();
    const project = store.createProject({ name: 'Migrate', rootPath: root, baseBranch: 'main' });
    const task = store.createTask(makeTask(project.id, { status: 'Pending', provider: 'deepseek' }));
    store.addUsage({ id: newId('use'), provider: 'deepseek', model: 'deepseek-flash', taskId: task.id,
      calls: 1, costUsd: 0.01, usageStatus: 'actual', createdAt: nowIso() });
    const before = JSON.parse(fs.readFileSync(path.join(root, 'state.json'), 'utf8'));
    assert.equal(before.version, 1);
    const report = migrateStateV2(root);
    assert.equal(report.fromVersion, 1);
    assert.equal(report.toVersion, 2);
    assert.ok(report.backupDir);
    const after = JSON.parse(fs.readFileSync(path.join(root, 'state.json'), 'utf8'));
    assert.equal(after.version, 2);
    assert.ok(after.projects[0].teamId);
    assert.ok(after.projects[0].leadAgentId);
    assert.equal(after.tasks[0].providerId, 'provider-deepseek');
    assert.equal(after.usage.length, before.usage.length);
    rollbackStateV2(root, report.backupDir);
    const rolledBack = JSON.parse(fs.readFileSync(path.join(root, 'state.json'), 'utf8'));
    assert.equal(rolledBack.version, 1);
    assert.equal(rolledBack.usage.length, before.usage.length);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
