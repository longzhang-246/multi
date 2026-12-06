import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateStore, StateStoreConflictError, newId, nowIso } from '../src/core/store';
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

test('migration refuses to run while a live writer lease is active', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-migrate-lock-'));
  try {
    const writer = new StateStore(root, { writerLease: true });
    writer.load();
    const before = fs.readFileSync(path.join(root, 'state.json'), 'utf8');
    assert.throws(() => migrateStateV2(root), (error: unknown) => error instanceof StateStoreConflictError);
    assert.equal(fs.readFileSync(path.join(root, 'state.json'), 'utf8'), before);
    writer.releaseWriterLease();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

for (const failure of ['settings', 'state', 'report']) test('failed migration restores all files at ' + failure, () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-failed-migrate-'));
  const data = path.join(parent, 'data');
  const rename = fs.renameSync;
  try {
    const store = new StateStore(data);
    store.load();
    const snapshot = () => Object.fromEntries(fs.readdirSync(data).map((name) =>
      [name, fs.readFileSync(path.join(data, name)).toString('base64')]));
    const before = snapshot();
    fs.renameSync = (source, destination) => {
      const name = path.basename(destination.toString());
      if ((failure === 'settings' && name === 'settings.json') ||
          (failure === 'state' && name === 'state.json') ||
          (failure === 'report' && name.startsWith('migration-v2-'))) {
        throw new Error('injected migration failure');
      }
      rename(source, destination);
    };
    assert.throws(() => migrateStateV2(data), /injected migration failure/);
    assert.deepEqual(snapshot(), before);
  } finally {
    fs.renameSync = rename;
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('manual rollback removes migration artifacts and preserves unrelated files', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-rollback-'));
  const data = path.join(parent, 'data');
  try {
    new StateStore(data).load();
    const before = fs.readdirSync(data);
    const { backupDir } = migrateStateV2(data);
    fs.writeFileSync(path.join(data, 'unrelated.txt'), 'keep');
    rollbackStateV2(data, backupDir);
    assert.deepEqual(fs.readdirSync(data), [...before, 'unrelated.txt'].sort());
    assert.equal(fs.readFileSync(path.join(data, 'unrelated.txt'), 'utf8'), 'keep');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
