import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ManualPlanStore } from '../src/core/manual-plans';
import { SettingsCenter } from '../src/core/settings-center';

function plan(tasks: any[] = []) {
  return { id: 'plan1', projectId: 'p1', goal: 'demo', summary: 's', assumptions: [], risks: [], scan: { rootPath: '.', branch: 'main', files: [], languages: [], packageScripts: {} }, tasks, createdAt: new Date().toISOString(), aiBacked: false, maxRepairCycles: 1 } as any;
}
function task(key: string, dependsOn: string[] = []) {
  return { key, title: key, description: key, role: 'worker', provider: 'scripted', dependsOn, fileClaims: ['app.js'], acceptance: { file: process.execPath, args: ['-e', '0'], display: 'node -e 0', timeoutMs: 1000 } };
}
function setup() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ui05-manual-')); return { d, settings: new SettingsCenter(path.join(d, 'data')), store: new ManualPlanStore(path.join(d, 'data'), new SettingsCenter(path.join(d, 'data'))) }; }

test('P2-02 DAG validation rejects cycles and unknown dependencies', () => {
  const { store } = setup();
  assert.throws(() => store.create({ projectId: 'p1', goal: 'g', plan: plan([task('a', ['b']), task('b', ['a'])]) }), /循环依赖/);
  assert.throws(() => store.create({ projectId: 'p1', goal: 'g', plan: plan([task('a', ['missing'])]) }), /依赖不存在/);
});

test('P2-02 plan versions, task edits and approvals persist', () => {
  const { d, store } = setup();
  const created = store.create({ projectId: 'p1', goal: 'g', plan: plan([task('a'), task('b', ['a'])]) });
  assert.equal(created.currentVersion, 1);
  assert.equal(created.versions[0].tasks.length, 2);
  const editedTasks = created.versions[0].tasks.map((t) => ({ ...t, title: t.key === 'a' ? 'A changed' : t.title }));
  const v2 = store.update(created.id, { version: 1, tasks: editedTasks, actor: 'user', reason: 'change A' });
  assert.equal(v2.currentVersion, 2);
  assert.equal(v2.versions[1].tasks[0].approvalStatus, 'pending');
  assert.throws(() => store.update(created.id, { version: 1, tasks: editedTasks, actor: 'user', reason: 'stale' }), /版本冲突/);
  const reopened = new ManualPlanStore(path.join(d, 'data'), new SettingsCenter(path.join(d, 'data')));
  assert.equal(reopened.get(created.id)?.currentVersion, 2);
});

test('P2-02 agent assignment is validated against real registry', () => {
  const { store, settings } = setup();
  const agent = settings.listAgents().find((a) => a.role === 'worker')!;
  const withAgent = store.create({ projectId: 'p1', goal: 'g', plan: plan([{ ...task('a'), agentProfileId: agent.id }]) });
  assert.equal(withAgent.status, 'draft');
  assert.throws(() => store.create({ projectId: 'p1', goal: 'g', plan: plan([{ ...task('bad'), agentProfileId: 'missing-agent' }]) }), /不存在/);
});

test('P2-02 plan approval and task decision persist after reload', () => {
  const { d, store } = setup();
  const created = store.create({ projectId: 'p1', goal: 'g', plan: plan([task('a')]) });
  store.decideTask(created.id, 'a', 'approved', 'user', 'ok');
  store.approve(created.id, 'user', 'plan okay');
  const reopened = new ManualPlanStore(path.join(d, 'data'), new SettingsCenter(path.join(d, 'data')));
  assert.equal(reopened.get(created.id)?.status, 'approved');
  assert.equal(reopened.get(created.id)?.versions.at(-1)?.tasks[0].approvalStatus, 'approved');
  assert.throws(() => reopened.update(created.id, { version: 1, tasks: [], actor: 'user', reason: 'late' }), /已批准/);
});
