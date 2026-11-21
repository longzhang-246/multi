import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AgentRuntime } from '../src/core/agent-runtime';
import { ContextManager } from '../src/core/context-manager';
import { WorkspaceManager } from '../src/core/workspace';
import { StateStore, newId, nowIso } from '../src/core/store';
import { Provider, ProviderRunContext, ProviderResult, Task } from '../src/core/types';
import { tempDir } from './helpers';

class UsageProvider implements Provider {
  readonly id = 'usage-provider';
  readonly kind = 'scripted' as const;
  async health() {
    return { id: this.id, kind: this.kind, available: true, authenticated: true, reason: 'test' };
  }
  async run(ctx: ProviderRunContext): Promise<ProviderResult> {
    await ctx.tools.writeFile('src/feature.js', "'use strict';\nmodule.exports = { feature: () => 42 };\n");
    ctx.reportUsage?.({ inputTokens: 9000, outputTokens: 1000, calls: 1 });
    return {
      ok: true,
      summary: 'wrote feature',
      usage: { inputTokens: 9000, outputTokens: 1000, calls: 1 },
    };
  }
}

test('真实 AgentRuntime 读取 Handoff checkpoint 续接任务', async () => {
  const dir = tempDir();
  const projectRoot = path.join(dir, 'project');
  fs.mkdirSync(path.join(projectRoot, 'src'), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  fs.writeFileSync(path.join(projectRoot, 'src', 'feature.js'), "'use strict';\nmodule.exports = {};\n");
  fs.writeFileSync(
    path.join(projectRoot, 'tests', 'feature.test.js'),
    "'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert/strict');\nconst { feature } = require('../src/feature');\ntest('feature', () => assert.equal(feature(), 42));\n",
  );
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: projectRoot });
  execFileSync('git', ['config', 'user.name', 'ctx-test'], { cwd: projectRoot });
  execFileSync('git', ['config', 'user.email', 'ctx@test'], { cwd: projectRoot });
  execFileSync('git', ['add', '-A'], { cwd: projectRoot });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: projectRoot });

  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'ctx-runtime', rootPath: projectRoot, baseBranch: 'main' });
  const task: Task = {
    id: newId('task'),
    projectId: project.id,
    taskKey: 'ctx-runtime:feature',
    inputHash: 'hash',
    title: 'feature',
    description: '实现 feature',
    role: 'worker',
    status: 'Pending',
    priority: 10,
    dependsOn: [],
    fileClaims: ['src/feature.js'],
    acceptance: {
      file: process.execPath,
      args: ['--test', 'tests/feature.test.js'],
      display: 'node --test tests/feature.test.js',
      expectedFiles: ['src/feature.js'],
    },
    provider: 'deepseek',
    payload: { files: [{ path: 'src/feature.js', content: 'placeholder' }] },
    attempts: 0,
    maxAttempts: 1,
    repairCycles: 0,
    maxRepairCycles: 1,
    timeoutMs: 60000,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  store.createTask(task);
  const agent = store.upsertAgent({ id: newId('ag'), name: 'Agent', role: 'worker', provider: 'scripted', status: 'idle' });
  const workspaces = new WorkspaceManager(path.join(dir, 'workspaces'));
  const context = new ContextManager(store, {
    workspaces,
    contextLimitTokens: 10000,
    warningThreshold: 0.8,
  });
  const runtime = new AgentRuntime(store, workspaces, {
    runsDir: path.join(dir, 'runs'),
    workspacesDir: path.join(dir, 'workspaces'),
    providerFactory: () => new UsageProvider(),
    contextManager: context,
  });
  const first = await runtime.execute(task, agent, new AbortController().signal);
  assert.equal(first.ok, true, first.summary);
  assert.ok(store.state.handoffs.some((handoff) => handoff.taskId === task.id));
  store.setTaskStatus(task.id, 'Ready');
  store.setTaskStatus(task.id, 'Running');
  store.setTaskStatus(task.id, 'Review');
  store.setTaskStatus(task.id, 'Completed');

  const handoff = context.list(task.id)[0];
  assert.ok(handoff);
  assert.equal(handoff.contextUsage.status, 'actual');
  assert.equal(handoff.contextUsage.percent, 100);
  assert.ok(handoff.continuationTaskId);
  const continuation = store.getTask(handoff.continuationTaskId as string);
  assert.ok(continuation);
  assert.equal(continuation?.parentTaskId, task.id);
  assert.equal(continuation?.handoffId, handoff.id);
  assert.ok(fs.existsSync(handoff.checkpointId ? path.join(dir, 'data', 'state.json') : ''));

  const second = await runtime.execute(continuation as Task, agent, new AbortController().signal);
  assert.equal(second.ok, true, second.summary);
  const continuationRun = store.state.runs.find((run) => run.taskId === continuation?.id);
  assert.ok(continuationRun);
  const checkpoint = store.state.checkpoints.find((entry) => entry.id === handoff.checkpointId);
  assert.ok(checkpoint);
  assert.equal((checkpoint?.data as { id?: string }).id, handoff.id);
  fs.rmSync(dir, { recursive: true, force: true });
});
