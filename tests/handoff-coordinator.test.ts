import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { StateStore, newId, nowIso } from '../src/core/store';
import { WorkspaceManager } from '../src/core/workspace';
import { ModelRegistry } from '../src/core/model-registry';
import { AgentHandoffCoordinator } from '../src/core/agent-handoff-coordinator';
import { ProviderFailureHandler } from '../src/core/failure-handler';
import { Scheduler } from '../src/core/scheduler';
import { tempDir } from './helpers';

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function setup(quota: 'ok' | 'unknown' = 'ok') {
  const dir = tempDir('mdc-handoff-');
  const projectRoot = path.join(dir, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), projectRoot, { recursive: true });
  git(projectRoot, ['init', '-q', '-b', 'main']);
  git(projectRoot, ['config', 'user.name', 'Handoff Test']);
  git(projectRoot, ['config', 'user.email', 'handoff@local']);
  git(projectRoot, ['add', '-A']);
  git(projectRoot, ['commit', '-q', '-m', 'fixture']);
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'handoff', rootPath: projectRoot, baseBranch: 'main' });
  const task = store.createTask({
    id: 'task_handoff', projectId: project.id, taskKey: 'work-1', inputHash: 'h',
    title: '实现 add', description: '实现 src/add.js', role: 'worker', status: 'Running',
    priority: 1, dependsOn: [], fileClaims: ['src/add.js'],
    acceptance: { file: process.execPath, args: ['--test', 'tests/add.test.js'], display: 'node --test tests/add.test.js' },
    provider: 'deepseek', attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1,
    timeoutMs: 1000, createdAt: nowIso(), updatedAt: nowIso(),
  });
  const workspaces = new WorkspaceManager(path.join(dir, 'workspaces'));
  const workspace = workspaces.createTaskWorktree(project, task);
  store.addWorkspace(workspace);
  fs.writeFileSync(path.join(workspace.path, 'src', 'add.js'), "'use strict';\nfunction add(a,b){ return a+b; }\nmodule.exports={add};\n");
  store.addTestResult({
    id: newId('test'), taskId: task.id, command: 'node --test tests/add.test.js',
    cwd: workspace.path, exitCode: 0, passed: true, durationMs: 1, createdAt: nowIso(),
  });
  store.addUsage({
    id: newId('use'), provider: 'deepseek', taskId: task.id, inputTokens: 100, outputTokens: 20,
    calls: 1, usageStatus: 'actual', createdAt: nowIso(),
  });
  const registry = new ModelRegistry(store, {
    deepseek: {
      health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true, reason: 'Key' },
      model: 'deepseek-chat', quota: 'ok',
    },
    codex: {
      health: { id: 'codex', kind: 'codex', available: true, authenticated: true, reason: 'login' },
      model: 'codex-cli', quota,
    },
  });
  return { dir, store, task, workspace, workspaces, registry };
}

test('ProviderFailureHandler 区分超时/额度/认证，额度认证不允许同 Provider 无限重试', () => {
  const handler = new ProviderFailureHandler();
  const timeout = handler.classify({ errorCode: 'timeout', message: 'request timed out' });
  assert.equal(timeout.type, 'timeout');
  assert.equal(timeout.sameProviderRetryAllowed, true);
  const quota = handler.classify({ errorCode: 'quota', message: 'usage limit reached' });
  assert.equal(quota.type, 'quota_exhausted');
  assert.equal(quota.sameProviderRetryAllowed, false);
  assert.equal(quota.crossModelRequired, true);
  const auth = handler.classify({ errorCode: 'auth', message: '401 invalid api key' });
  assert.equal(auth.type, 'authentication_failed');
  assert.equal(auth.sameProviderRetryAllowed, false);
});

test('接管：保存 checkpoint/diff/tests/usage，选择 Codex，任务重新 Ready 且不覆盖 worktree', () => {
  const { dir, store, task, workspace, workspaces, registry } = setup('ok');
  try {
    const beforeHead = workspaces.head(workspace.path);
    const coordinator = new AgentHandoffCoordinator(store, { workspaces, registry, contextLimitTokens: 1000 });
    const result = coordinator.handleFailure(task, {
      ok: false, summary: 'request timed out', errorCode: 'timeout', retryable: true,
    });
    assert.equal(result.recovered, true);
    assert.equal(result.mode, 'cross_model');
    assert.equal(store.getTask(task.id)?.provider, 'codex');
    assert.equal(store.getTask(task.id)?.status, 'Ready');
    assert.equal(store.getTask(task.id)?.handoffId, result.handoff?.id);
    assert.equal(result.handoff?.kind, 'failure');
    assert.ok(result.handoff?.gitHead);
    assert.ok(result.handoff?.gitHead !== beforeHead);
    assert.ok(result.handoff?.filesChanged.includes('src/add.js'));
    assert.ok(result.handoff?.tests.some((test) => test.passed));
    assert.ok(result.handoff?.contextUsage.status === 'actual');
    assert.ok(store.state.checkpoints.some((checkpoint) => checkpoint.id === result.checkpoint?.id));
    assert.ok(store.readEvents().some((event) => event.type === 'model_takeover'));
    assert.equal(fs.existsSync(workspace.path), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('额度耗尽且只有原模型时拒绝接管，不伪造跨模型成功', () => {
  const { dir, store, task, workspaces, registry } = setup('unknown');
  try {
    const coordinator = new AgentHandoffCoordinator(store, { workspaces, registry });
    const result = coordinator.handleFailure(task, {
      ok: false, summary: 'quota exhausted', errorCode: 'quota', blocked: true,
    });
    assert.equal(result.recovered, false);
    assert.equal(result.mode, 'none');
    assert.equal(result.paused, true);
    assert.equal(store.getTask(task.id)?.status, 'Blocked');
    assert.ok(store.readEvents().some((event) => event.type === 'takeover_exhausted_paused'));
    assert.notEqual(store.getTask(task.id)?.status, 'Ready');
    assert.ok(result.handoff, 'Even when blocked, the failure handoff should be recorded');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Scheduler 故障注入：超时后自动切换执行模型并完成，不重复完成测试', async () => {
  const { dir, store, task, workspaces, registry } = setup('ok');
  try {
    store.setTaskStatus(task.id, 'Ready');
    let attempts = 0;
    const coordinator = new AgentHandoffCoordinator(store, { workspaces, registry });
    const scheduler = new Scheduler(store, async (current) => {
      attempts += 1;
      if (attempts === 1) {
        return { ok: false, summary: 'request timed out', errorCode: 'timeout', retryable: true };
      }
      assert.equal(current.provider, 'codex');
      assert.ok(current.handoffId);
      const passed = {
        id: newId('test'), taskId: current.id, command: 'node --test',
        cwd: dir, exitCode: 0, passed: true, durationMs: 1, createdAt: nowIso(),
      };
      return { ok: true, summary: 'done', evidence: { testResult: passed } };
    }, {
      concurrency: 1,
      onFailure: (current, outcome) => coordinator.handleFailure(current, outcome).recovered,
    });
    const summary = await scheduler.run(store.getProject(task.projectId)!.id, [task.id]);
    assert.equal(attempts, 2);
    assert.equal(summary.completed, 1);
    assert.equal(store.getTask(task.id)?.status, 'Completed');
    assert.equal(store.getTask(task.id)?.provider, 'codex');
    assert.ok(store.readEvents().some((event) => event.type === 'model_takeover'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('同组接管保留备用成员身份，无候选时停止在原任务', () => {
  for (const allowed of [true, false]) {
    const { dir, store, task, workspaces, registry } = setup();
    try {
      const coordinator = new AgentHandoffCoordinator(store, {
        workspaces, registry,
        fallbackAgent: (_task, provider) => allowed && provider === 'codex'
          ? { agentId: 'backup-profile', providerId: 'backup-provider', model: 'backup-model', name: '备用成员',
              permissions: ['file.write'], lifecycle: 'ENABLED' }
          : undefined,
      });
      const result = coordinator.handleFailure(task, { ok: false, summary: 'request timed out', errorCode: 'timeout', retryable: true });
      assert.equal(result.recovered, allowed);
      const updated = store.getTask(task.id)!;
      assert.equal(updated.status, allowed ? 'Ready' : 'Blocked');
      if (allowed) {
        assert.equal(updated.agentProfileId, 'backup-profile');
        assert.equal(updated.providerId, 'backup-provider');
        assert.equal(updated.model, 'backup-model');
        assert.deepEqual(updated.agentPermissions, ['file.write']);
        assert.ok(updated.handoffId);
      } else {
        assert.equal(updated.provider, 'deepseek');
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
