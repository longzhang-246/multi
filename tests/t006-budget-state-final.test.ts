import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore, newId, nowIso } from '../src/core/store';
import { tempDir, makeTask } from './helpers';

test('预算阻断 E2E：带 orchestrationId 的续接任务稳定 Blocked，无 Worker/Retry/Fallback', async () => {
  const dir = tempDir();
  const projectRoot = path.join(dir, 'project');
  fs.mkdirSync(path.join(projectRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'README.md'), 'budget-final');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: projectRoot });
  execFileSync('git', ['config', 'user.name', 'b'], { cwd: projectRoot });
  execFileSync('git', ['config', 'user.email', 'b@local'], { cwd: projectRoot });
  execFileSync('git', ['add', '-A'], { cwd: projectRoot });
  execFileSync('git', ['commit', '-qm', 'base'], { cwd: projectRoot });
  fs.mkdirSync(path.join(dir, 'config'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'config', 'budget.json'), JSON.stringify({ enabled: true, dailyCalls: 100, dailyCostUsd: 5, maxCallsPerTask: 20, maxCostPerTask: 2, maxInputTokens: 100, maxOutputTokens: 100 }), 'utf8');

  const store = new StateStore(path.join(dir, 'data')); store.load();
  const project = store.createProject({ name: 'budget-final', rootPath: projectRoot, baseBranch: 'main' });
  const parent = store.createTask(makeTask(project.id, {
    taskKey: 'parent-budget-final', role: 'worker', status: 'Completed', provider: 'deepseek',
    orchestrationId: 'orun-budget-final', title: '父任务',
  } as any));
  store.addUsage({ id: newId('use'), provider: 'deepseek', model: 'deepseek-chat', taskId: parent.id, inputTokens: 100, outputTokens: 100, totalTokens: 200, costUsd: 2, calls: 1, usageStatus: 'actual', createdAt: nowIso() });
  const child = store.createTask(makeTask(project.id, {
    taskKey: 'child-budget-final', role: 'worker', status: 'Ready', provider: 'deepseek',
    orchestrationId: 'orun-budget-final', parentTaskId: parent.id, title: '续接子任务',
    payload: { files: [{ path: 'src/add.js', content: 'module.exports=1;\n' }] },
  } as any));

  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir, concurrency: 1, workerMode: false, plannerMode: 'rules', reviewerMode: 'deterministic',
    providerOverride: 'deepseek', requireRealProvider: false, allowScriptedForTests: true,
    maxRepairCycles: 0, contextLimitTokens: 10000,
    providerFactory: () => ({ id: 'local', kind: 'deepseek', health: async () => ({ id: 'local', kind: 'deepseek', available: true, authenticated: true, reason: 'local' }), run: async () => { throw new Error('PROVIDER_SHOULD_NOT_RUN'); } }),
  } as any);
  const report = await orchestrator.resume(project.id, '恢复续接任务');
  assert.equal(report.ok, false);
  const after = store.getTask(child.id);
  assert.equal(after?.status, 'Blocked', JSON.stringify(after));
  assert.match(String(after?.blockedReason), /预算|费用|上限|budget/i);
  assert.ok(store.state.runs.filter((run: any) => run.taskId === child.id).every((run: any) => run.status === 'failed' && run.errorCode === 'budget'), 'budget run must be failed, no Worker execution');
  assert.equal(store.state.usage.filter((u: any) => u.taskId === parent.id).length, 1, 'usage must not duplicate');
  const events = (store.readEvents ? store.readEvents(0, 2000) : []).map((e: any) => e.type);
  assert.equal(events.includes('fallback_attempt'), false, 'no fallback');
  assert.equal(events.includes('task_retry_scheduled'), false, 'no retry');
  const reloaded = new StateStore(path.join(dir, 'data')); reloaded.load();
  assert.equal(reloaded.getTask(child.id)?.status, 'Blocked', 'blocked state must persist');
});
