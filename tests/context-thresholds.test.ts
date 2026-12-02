import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ContextManager } from '../src/core/context-manager';
import { StateStore, nowIso, newId } from '../src/core/store';
import { makeTask, tempDir } from './helpers';

function setup(total: number) {
  const dir = tempDir('context-threshold-');
  const store = new StateStore(path.join(dir, 'data')); store.load();
  const project = store.createProject({ name: 'context', rootPath: dir, baseBranch: 'main' });
  const task = store.createTask(makeTask(project.id, { provider: 'deepseek', status: 'Running' }));
  store.addUsage({ id: newId('use'), provider: 'deepseek', model: 'deepseek-flash', taskId: task.id, runId: 'run-1', workerId: 'worker-1', inputTokens: total, outputTokens: 0, totalTokens: total, calls: 1, usageStatus: 'actual', createdAt: nowIso() });
  return { dir, store, task };
}

test('正式阈值边界：64/65/69/70/74/75/76', () => {
  for (const [total, state, continuation] of [[640, 'normal', false], [650, 'warning', false], [690, 'warning', false], [700, 'continuation_ready', true], [740, 'continuation_ready', true], [750, 'blocked', true], [760, 'blocked', true]] as const) {
    const { dir, store, task } = setup(total);
    const manager = new ContextManager(store, { contextLimitTokens: 1000 });
    const usage = manager.currentUsage(task.id);
    assert.equal(usage.thresholdState, state);
    if (continuation) manager.build(task.id, { createContinuation: true });
    assert.equal(Boolean(store.state.tasks.find((candidate) => candidate.parentTaskId === task.id)), continuation);
    assert.equal(manager.canContinue(task.id), total < 750);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('续接幂等并在重启后保留父子关系和 Checkpoint 版本', () => {
  const { dir, store, task } = setup(700);
  const manager = new ContextManager(store, { contextLimitTokens: 1000 });
  const first = manager.build(task.id, { createContinuation: true });
  const second = manager.build(task.id, { createContinuation: true });
  assert.equal(store.state.tasks.filter((candidate) => candidate.parentTaskId === task.id).length, 1);
  assert.ok(first.continuationTaskId);
  assert.ok(second.checkpointId);
  const reloaded = new StateStore(path.join(dir, 'data')); reloaded.load();
  assert.equal(reloaded.state.tasks.filter((candidate) => candidate.parentTaskId === task.id).length, 1);
  assert.equal(reloaded.state.checkpoints.length, 2);
  assert.equal((reloaded.state.checkpoints[1].version || 0), 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('threshold hot update applies to existing ContextManager', () => {
  const { dir, store, task } = setup(500);
  const manager = new ContextManager(store, { contextLimitTokens: 1000 });
  manager.updateContinuationPercent(50);
  assert.equal(manager.currentUsage(task.id).thresholdState, 'continuation_ready');
  assert.equal(manager.canContinue(task.id), true);
  manager.updateContinuationPercent(40);
  assert.equal(manager.currentUsage(task.id).thresholdState, 'blocked');
  assert.equal(manager.canContinue(task.id), false);
  assert.throws(() => manager.updateContinuationPercent(0), /INVALID_CONTEXT_PERCENT/);
  fs.rmSync(dir, { recursive: true, force: true });
});
