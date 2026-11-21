import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TaskExecutor, TaskExecutorPorts } from '../src/core/task-executor';
import { Provider, Task, TestResult, Workspace } from '../src/core/types';

function task(): Task {
  return {
    id: 'task-1', projectId: 'p1', taskKey: 'work-1', inputHash: 'h', title: 'task', description: 'd',
    role: 'worker', status: 'Ready', priority: 0, dependsOn: [], fileClaims: ['src/a.js'],
    acceptance: { file: 'node', args: ['test'], display: 'node test', expectedFiles: ['src/a.js'] },
    provider: 'deepseek', attempts: 0, maxAttempts: 2, repairCycles: 0, maxRepairCycles: 2,
    timeoutMs: 10000, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
}

function workspace(): Workspace {
  return {
    id: 'ws-1', projectId: 'p1', taskId: 'task-1', path: 'C:\\tmp\\ws', branch: 'b', baseBranch: 'main',
    status: 'active', fileClaims: ['src/a.js'], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
}

function testResult(passed = true): TestResult {
  return {
    id: 'tr-1', taskId: 'task-1', command: 'node test', cwd: 'C:\\tmp\\ws', exitCode: passed ? 0 : 1,
    passed, durationMs: 1, createdAt: new Date().toISOString(),
  };
}

function ports(overrides: Partial<TaskExecutorPorts> = {}): TaskExecutorPorts {
  return {
    preflight: () => {},
    head: () => 'head',
    writeFile: async () => {},
    readFile: async () => '',
    listFiles: async () => [],
    verifyChangedFiles: () => ({ changedFiles: ['src/a.js'] }),
    runAcceptance: async () => ({ result: testResult(), changedFiles: ['src/a.js'] }),
    commit: () => 'commit-1',
    log: () => {},
    checkpoint: () => {},
    reportUsage: () => {},
    ...overrides,
  };
}

function provider(run: Provider['run']): Provider {
  return {
    id: 'fake', kind: 'deepseek',
    health: async () => ({ id: 'fake', kind: 'deepseek', available: true, authenticated: true }),
    run,
  };
}

function executor(run: Provider['run'], p = ports(), signal = new AbortController().signal): TaskExecutor {
  return new TaskExecutor({
    task: task(), workspace: workspace(), runId: 'run-1', artifactDir: 'C:\\tmp\\art',
    prompt: 'prompt', provider: provider(run), signal, ports: p,
  });
}

test('TaskExecutor 成功：Provider/文件/测试/提交/usage/checkpoint，不含 Store', async () => {
  const checkpoints: string[] = [];
  const usages: unknown[] = [];
  const exec = executor(async (ctx) => {
    await ctx.tools.writeFile('src/a.js', 'console.log(1)');
    ctx.reportUsage?.({ inputTokens: 10, outputTokens: 5, calls: 1 });
    return { ok: true, summary: 'done', usage: { inputTokens: 10, outputTokens: 5, calls: 1 } };
  }, ports({
    checkpoint: (phase) => checkpoints.push(phase),
    reportUsage: (usage) => usages.push(usage),
  }));
  const result = await exec.execute();
  assert.equal(result.ok, true);
  assert.match(result.summary, /done/);
  assert.equal(result.evidence?.gitHead, 'commit-1');
  assert.deepEqual(checkpoints, ['completed']);
  assert.equal(usages.length, 1);
  assert.equal((usages[0] as { inputTokens: number }).inputTokens, 10);
});

test('TaskExecutor 取消：AbortSignal 传播，返回 timeout/cancelled', async () => {
  let started = false;
  const exec = executor(async (ctx) => new Promise((resolve) => {
    started = true;
    ctx.signal?.addEventListener('abort', () => resolve({
      ok: false, summary: 'aborted', errorCode: 'timeout', retryable: true,
    }), { once: true });
  }));
  const running = exec.execute();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(started, true);
  exec.cancel();
  const result = await running;
  assert.equal(result.ok, false);
  assert.ok(['timeout', 'cancelled'].includes(result.errorCode || ''));
});

test('TaskExecutor 暂停/恢复：暂停时 Provider 不开始，恢复后继续', async () => {
  let started = false;
  const exec = executor(async () => {
    started = true;
    return { ok: true, summary: 'ok' };
  });
  exec.pause();
  const running = exec.execute();
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(started, false);
  exec.resume();
  const result = await running;
  assert.equal(result.ok, true);
  assert.equal(started, true);
});

test('TaskExecutor 错误：Provider 失败/无文件变化/测试失败均结构化返回', async () => {
  const failed = await executor(async () => ({
    ok: false, summary: 'provider down', errorCode: 'provider_error', retryable: true,
  })).execute();
  assert.equal(failed.ok, false);
  assert.equal(failed.errorCode, 'provider_error');

  const noFiles = await executor(async () => ({ ok: true, summary: 'no files' }), ports({
    verifyChangedFiles: () => ({ changedFiles: [] }),
  })).execute();
  assert.equal(noFiles.ok, false);
  assert.equal(noFiles.errorCode, 'provider_error');

  const testFailed = await executor(async () => ({ ok: true, summary: 'done' }), ports({
    runAcceptance: async () => ({ result: testResult(false), changedFiles: ['src/a.js'] }),
  })).execute();
  assert.equal(testFailed.ok, false);
  assert.equal(testFailed.errorCode, 'test_failed');

  const budgetError = new Error('budget exceeded');
  budgetError.name = 'BudgetExceededError';
  const budget = await executor(async () => ({ ok: true, summary: 'never' }), ports({
    preflight: () => { throw budgetError; },
  })).execute();
  assert.equal(budget.ok, false);
  assert.equal(budget.errorCode, 'budget');
  assert.equal(budget.blocked, true);
});
