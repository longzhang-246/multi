import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateStore, newId, nowIso } from '../src/core/store';
import { recordPrimaryRecovery } from '../src/core/primary-recovery';
import { makeTask } from './helpers';

test('primary recovery records a choice and refuses switch-back during an active run', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-v2-recovery-'));
  try {
    const store = new StateStore(dir);
    store.load();
    const project = store.createProject({ name: 'Recovery', rootPath: dir, baseBranch: 'main' });
    const task = store.createTask(makeTask(project.id, { status: 'Blocked', provider: 'codex', providerId: 'provider-codex', model: 'codex-cli' }));
    store.addHandoff({
      id: newId('handoff'), taskId: task.id, projectId: project.id, goal: 'recover', completed: [], filesChanged: [], tests: [],
      unresolved: [], nextSteps: [], contextUsage: { usedTokens: null, limitTokens: 1000, percent: null, status: 'not_tracked' },
      kind: 'failure', failedProvider: 'deepseek', failedModel: 'deepseek-flash', createdAt: nowIso(),
    });
    const stayed = recordPrimaryRecovery(store, task.id, 'stay_fallback', () => 'provider-deepseek');
    assert.equal(stayed.provider, 'codex');
    assert.equal(stayed.task.primaryRecoveryAction, 'stay_fallback');
    assert.ok(store.readEvents().some((event) => event.type === 'primary_agent_recovered'));
    const switched = recordPrimaryRecovery(store, task.id, 'switch_back', () => 'provider-deepseek', { resume: true });
    assert.equal(switched.provider, 'deepseek');
    assert.equal(switched.resumed, true);
    assert.equal(store.getTask(task.id)?.status, 'Ready');
    store.setTaskStatus(task.id, 'Running');
    store.createRun({
      id: newId('run'), taskId: task.id, agentId: 'agent-x', provider: 'codex', model: 'codex-cli',
      status: 'running', runToken: newId('token'), workspacePath: dir, startedAt: nowIso(),
    });
    assert.throws(() => recordPrimaryRecovery(store, task.id, 'switch_back', () => 'provider-deepseek'), /活动 Run/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
