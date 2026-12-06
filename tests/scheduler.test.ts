import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Scheduler } from '../src/core/scheduler';
import { recover } from '../src/core/recovery';
import { ExecutionOutcome, Task } from '../src/core/types';
import { createStore, makeTask, passedTest, tempDir } from './helpers';
import { newId, nowIso } from '../src/core/store';
import { StateStore } from '../src/core/store';
import fs from 'node:fs';

function withProject(overrides: Partial<Task> = {}) {
  const dir = tempDir();
  const store = createStore(dir);
  const project = store.createProject({ name: 'P', rootPath: dir, baseBranch: 'main' });
  const task = store.createTask(makeTask(project.id, overrides));
  return { dir, store, project, task };
}

function ok(task: Task): ExecutionOutcome {
  return { ok: true, summary: 'done', evidence: { testResult: passedTest(task), changedFiles: task.fileClaims } };
}

test('两个独立任务真实并行', async () => {
  const { dir, store, project } = withProject();
  const second = store.createTask(makeTask(project.id, { fileClaims: ['src/two.js'], taskKey: newId('key') }));
  const starts: number[] = [];
  const ends: number[] = [];
  const executor = async (task: Task): Promise<ExecutionOutcome> => {
    starts.push(Date.now());
    await new Promise((resolve) => setTimeout(resolve, 220));
    ends.push(Date.now());
    return ok(task);
  };
  const scheduler = new Scheduler(store, executor, { concurrency: 2, retryBaseDelayMs: 10 });
  const summary = await scheduler.run(project.id);
  assert.equal(summary.completed, 2);
  assert.equal(store.listTasks(project.id).filter((task) => task.status === 'Completed').length, 2);
  const overlap = Math.min(...ends) - Math.max(...starts);
  assert.ok(overlap > 50, `expected real overlap, got ${overlap}ms`);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('依赖任务在依赖完成前不启动', async () => {
  const { dir, store, project } = withProject();
  const first = store.getTask(store.listTasks(project.id)[0].id) as Task;
  const second = store.createTask(
    makeTask(project.id, {
      taskKey: newId('key'),
      fileClaims: ['src/two.js'],
      dependsOn: [first.id],
    }),
  );
  const order: string[] = [];
  const executor = async (task: Task): Promise<ExecutionOutcome> => {
    order.push(`${task.id}:start`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    order.push(`${task.id}:end`);
    return ok(task);
  };
  const scheduler = new Scheduler(store, executor, { concurrency: 2 });
  const summary = await scheduler.run(project.id);
  assert.equal(summary.completed, 2);
  const firstStart = order.indexOf(`${first.id}:start`);
  const firstEnd = order.indexOf(`${first.id}:end`);
  const secondStart = order.indexOf(`${second.id}:start`);
  assert.ok(firstStart < firstEnd && firstEnd < secondStart, order.join(','));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('无依赖任务声明同一文件被计划校验拒绝', () => {
  const dir = tempDir();
  const store = createStore(dir);
  const project = store.createProject({ name: 'P', rootPath: dir, baseBranch: 'main' });
  const first = store.createTask(makeTask(project.id, { fileClaims: ['src/same.js'] }));
  store.createTask(makeTask(project.id, { fileClaims: ['src/same.js'], taskKey: newId('key') }));
  const scheduler = new Scheduler(store, async (task) => ok(task));
  assert.throws(() => scheduler.validateGraph(project.id), /声明同一文件/);
  assert.ok(first.id);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('失败后可重试，达到上限后 Failed', async () => {
  const { dir, store, project } = withProject({ maxAttempts: 2 });
  const task = store.listTasks(project.id)[0];
  let calls = 0;
  const executor = async (current: Task): Promise<ExecutionOutcome> => {
    calls += 1;
    if (calls === 1) return { ok: false, summary: 'first failure', errorCode: 'test_failed', retryable: true };
    return ok(current);
  };
  const scheduler = new Scheduler(store, executor, { concurrency: 1, retryBaseDelayMs: 10 });
  const summary = await scheduler.run(project.id);
  assert.equal(calls, 2);
  assert.equal(summary.completed, 1);
  assert.equal(store.getTask(task.id)?.attempts, 2);

  const secondDir = tempDir();
  const store2 = createStore(secondDir);
  const project2 = store2.createProject({ name: 'P2', rootPath: secondDir, baseBranch: 'main' });
  const failing = store2.createTask(makeTask(project2.id, { maxAttempts: 2 }));
  const scheduler2 = new Scheduler(
    store2,
    async () => ({ ok: false, summary: 'always fail', errorCode: 'test_failed', retryable: true }),
    { concurrency: 1, retryBaseDelayMs: 10 },
  );
  await scheduler2.run(project2.id);
  assert.equal(store2.getTask(failing.id)?.status, 'Failed');
  assert.equal(store2.getTask(failing.id)?.attempts, 2);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(secondDir, { recursive: true, force: true });
});

test('暂停时不启动任务，恢复后继续', async () => {
  const { dir, store, project } = withProject();
  const task = store.listTasks(project.id)[0];
  const scheduler = new Scheduler(store, async (current) => ok(current), { concurrency: 1 });
  scheduler.pause();
  const running = scheduler.run(project.id);
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.notEqual(store.getTask(task.id)?.status, 'Running');
  scheduler.resume();
  const summary = await running;
  assert.equal(summary.completed, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('没有测试证据不得标记完成', async () => {
  const { dir, store, project } = withProject();
  const scheduler = new Scheduler(
    store,
    async () => ({ ok: true, summary: '模型自称完成但没有测试' }),
    { concurrency: 1 },
  );
  const summary = await scheduler.run(project.id);
  assert.equal(summary.failed, 1);
  assert.equal(store.listTasks(project.id)[0].status, 'Failed');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('任务超时后进入失败并记录', async () => {
  const { dir, store, project } = withProject({ timeoutMs: 1000, maxAttempts: 1 });
  const task = store.listTasks(project.id)[0];
  const scheduler = new Scheduler(store, () => new Promise<ExecutionOutcome>(() => {}), { concurrency: 1 });
  const summary = await scheduler.run(project.id);
  assert.equal(summary.failed, 1);
  assert.match(store.getTask(task.id)?.lastError || '', /超时/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('心跳超时触发看门狗并终止任务', async () => {
  const { dir, store, project } = withProject({ maxAttempts: 1 });
  const task = store.listTasks(project.id)[0];
  const agentId = 'agent-watchdog';
  const scheduler = new Scheduler(
    store,
    async (current) => {
      store.createRun({
        id: newId('run'),
        taskId: current.id,
        agentId,
        provider: 'scripted',
        status: 'running',
        runToken: `watchdog-${Date.now()}`,
        workspacePath: dir,
        startedAt: new Date(Date.now() - 5000).toISOString(),
        heartbeatAt: new Date(Date.now() - 5000).toISOString(),
      });
      return new Promise<ExecutionOutcome>(() => {
        /* 永不主动结束，等待看门狗 */
      });
    },
    { concurrency: 1, heartbeatTimeoutMs: 300, watchdogIntervalMs: 100 },
  );
  const summary = await scheduler.run(project.id);
  assert.equal(summary.failed, 1);
  assert.match(store.getTask(task.id)?.lastError || '', /心跳超时/);
  assert.ok(store.readEvents(0).some((event) => event.type === 'task_heartbeat_timeout'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('恢复把 Running 任务放回 Ready，并标记 Run crashed', () => {
  const { dir, store, project } = withProject();
  const task = store.listTasks(project.id)[0];
  store.setTaskStatus(task.id, 'Ready');
  store.setTaskStatus(task.id, 'Running', { attempts: 1 });
  store.createRun({
    id: newId('run'),
    taskId: task.id,
    agentId: 'agent-1',
    provider: 'scripted',
    status: 'running',
    runToken: 'recovery-test',
    workspacePath: dir,
    startedAt: nowIso(),
  });
  const report = recover(store);
  assert.equal(report.paused, true);
  assert.equal(report.crashedRuns.length, 1);
  assert.equal(store.getTask(task.id)?.status, 'Ready');
  assert.equal(store.state.runs[0].status, 'crashed');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a blocked task does not stop an independent ready task', async () => {
  const { dir, store, project, task } = withProject();
  const second = store.createTask(makeTask(project.id, { fileClaims: ['src/two.js'], taskKey: newId('key') }));
  store.setTaskStatus(task.id, 'Blocked', { blockedReason: 'non-critical blocker' });
  const scheduler = new Scheduler(store, async (current) => ok(current), { concurrency: 2 });
  const summary = await scheduler.run(project.id);
  assert.equal(store.getTask(task.id)?.status, 'Blocked');
  assert.equal(store.getTask(second.id)?.status, 'Completed');
  assert.equal(summary.completed, 1);
  assert.equal(summary.blocked, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
