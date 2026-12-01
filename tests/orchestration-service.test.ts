import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../src/server';
import { tempDir } from './helpers';
import { execFileSync } from 'node:child_process';

function git(root: string, args: string[]): void {
  execFileSync('git', ['-C', root, ...args], { stdio: 'ignore', windowsHide: true });
}

function setupProject(dir: string) {
  const projectRoot = path.join(dir, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), projectRoot, { recursive: true });
  git(projectRoot, ['init', '-q', '-b', 'main']);
  git(projectRoot, ['config', 'user.name', 'bg-test']);
  git(projectRoot, ['config', 'user.email', 'bg@test']);
  git(projectRoot, ['add', '-A']);
  git(projectRoot, ['commit', '-q', '-m', 'base']);
  return projectRoot;
}

async function waitRun(base: string, runId: string, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await fetch(`${base}/api/orchestrator/runs/${runId}`);
    const body = (await response.json()) as any;
    if (['completed', 'failed', 'cancelled', 'timed_out', 'interrupted'].includes(body.run.status)) return body.run;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('run timeout');
}

test('后台 Orchestrator：立即返回 runId、SSE/状态、暂停恢复取消、重启可查询', async () => {
  process.env.MDC_ALLOW_SCRIPTED_ORCHESTRATOR = '1';
  const dir = tempDir();
  const projectRoot = setupProject(dir);
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  try {
    const project = server.store.createProject({ name: 'BG', rootPath: projectRoot, baseBranch: 'main' });
    const started = Date.now();
    const response = await fetch(`${server.url}/api/orchestrator/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        goal: '实现 src/add.js\n实现 src/multiply.js',
        projectId: project.id,
        testMode: true,
        plannerMode: 'rules',
        reviewerMode: 'deterministic',
        payloads: {
          'src/add.js': "'use strict';\nfunction add(a,b){ const password='x'; return eval(`${a}+${b}`); }\nmodule.exports={add};\n",
          'src/multiply.js': "'use strict';\nfunction multiply(a,b){ return a*b; }\nmodule.exports={multiply};\n",
        },
        fixPayloads: {
          'src/add.js': "'use strict';\nfunction add(a,b){ return a+b; }\nmodule.exports={add};\n",
        },
      }),
    });
    assert.equal(response.status, 202);
    const created = (await response.json()) as any;
    assert.ok(created.runId);
    const elapsed = Date.now() - started;
    const serverElapsed = response.headers.get('x-mdc-create-ms') || 'n/a';
    assert.ok(elapsed < 1500, `create should return immediately (${elapsed}ms server=${serverElapsed}ms)`);
    const sse = await fetch(`${server.url}/api/orchestrator/runs/${created.runId}/events`);
    assert.equal(sse.status, 200);
    await sse.body?.cancel();

    const done = await waitRun(server.url, created.runId);
    assert.equal(done.status, 'completed', done.error || done.blockedReason);
    assert.equal(done.realAi, false);
    assert.ok(done.events.length >= 4);
    assert.ok(done.events.some((event: { stage: string }) => event.stage === 'develop'));
    assert.ok(done.events.some((event: { stage: string }) => event.stage === 'integrate'));
    assert.ok(done.reportSummary?.integration?.passed || done.reportPath);

    git(projectRoot, ['add', '-A']);
    if (execFileSync('git', ['-C', projectRoot, 'status', '--porcelain'], { encoding: 'utf8' }).trim()) {
      git(projectRoot, ['commit', '-q', '-m', 'completed task output']);
    }

    // 构造“已完成 run + 一个未完成任务”的恢复场景；必须经过 assessment，不能直接改 running。
    const recoveryTask = {
      id: 'task_recovery_pending',
      projectId: project.id,
      taskKey: `${done.id}:recovery-pending`,
      inputHash: `${done.id}:recovery`,
      title: '恢复未完成任务',
      description: '恢复 add',
      role: 'worker',
      status: 'Pending',
      priority: 10,
      dependsOn: [],
      fileClaims: ['src/recovery-extra.js'],
      acceptance: {
        file: process.execPath,
        args: ['--test', 'tests/add.test.js', 'tests/multiply.test.js'],
        display: 'node --test tests/add.test.js tests/multiply.test.js',
      },
      provider: 'scripted',
      payload: { files: [{ path: 'src/recovery-extra.js', content: "'use strict';\nmodule.exports = { recovered: true };\n" }] },
      attempts: 0,
      maxAttempts: 1,
      repairCycles: 0,
      maxRepairCycles: 1,
      timeoutMs: 60000,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      orchestrationId: done.id,
    };
    (server.store as any).createTask(recoveryTask);
    server.store.updateOrchestrationRun(done.id, { status: 'interrupted' });
    const assessment = (await (await fetch(`${server.url}/api/orchestrator/runs/${done.id}/recovery`)).json()) as any;
    assert.equal(assessment.assessment.canResume, true, JSON.stringify(assessment));
    const recovered = await fetch(`${server.url}/api/orchestrator/runs/${done.id}/recover`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(recovered.status, 202);
    const recoveredDone = await waitRun(server.url, done.id);
    assert.equal(recoveredDone.status, 'completed', recoveredDone.error);
    assert.equal(server.store.getTask('task_recovery_pending')?.status, 'Completed');

    const second = await fetch(`${server.url}/api/orchestrator/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        goal: '实现 src/add.js',
        projectId: project.id,
        testMode: true,
        plannerMode: 'rules',
        reviewerMode: 'deterministic',
        payloads: { 'src/add.js': "'use strict';\nfunction add(a,b){ return a+b; }\nmodule.exports={add};\n" },
      }),
    });
    const secondBody = (await second.json()) as any;
    const cancelled = await fetch(`${server.url}/api/orchestrator/runs/${secondBody.runId}/cancel`, { method: 'POST' });
    assert.equal(cancelled.status, 200);
    const cancelBody = (await cancelled.json()) as any;
    assert.ok(['cancelled', 'completed', 'failed'].includes(cancelBody.run.status));

    const third = await fetch(`${server.url}/api/orchestrator/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        goal: '实现 src/add.js',
        projectId: project.id,
        testMode: true,
        plannerMode: 'rules',
        reviewerMode: 'deterministic',
        payloads: { 'src/add.js': "'use strict';\nfunction add(a,b){ return a+b; }\nmodule.exports={add};\n" },
      }),
    });
    const thirdBody = (await third.json()) as any;
    await new Promise((resolve) => setTimeout(resolve, 150));
    const paused = await fetch(`${server.url}/api/orchestrator/runs/${thirdBody.runId}/pause`, { method: 'POST' });
    assert.equal(paused.status, 200);
    const pausedBody = (await paused.json()) as any;
    if (pausedBody.run.status === 'paused') {
      const resumed = await fetch(`${server.url}/api/orchestrator/runs/${thirdBody.runId}/resume`, { method: 'POST' });
      assert.equal(resumed.status, 200);
    }
    const thirdDone = await waitRun(server.url, thirdBody.runId);
    assert.ok(['completed', 'failed', 'cancelled'].includes(thirdDone.status));

    git(projectRoot, ['add', '-A']);
    if (execFileSync('git', ['-C', projectRoot, 'status', '--porcelain'], { encoding: 'utf8' }).trim()) {
      git(projectRoot, ['commit', '-q', '-m', 'timed fixture output']);
    }

    const timed = await fetch(`${server.url}/api/orchestrator/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        goal: '实现 src/add.js',
        projectId: project.id,
        testMode: true,
        plannerMode: 'rules',
        reviewerMode: 'deterministic',
        maxDurationMs: 120,
        payloads: { 'src/add.js': "'use strict';\nfunction add(a,b){ return a+b; }\nmodule.exports={add};\n" },
      }),
    });
    const timedBody = (await timed.json()) as any;
    const timedDone = await waitRun(server.url, timedBody.runId);
    assert.equal(timedDone.status, 'timed_out');
  } finally {
    await server.close();
  }

  const restarted = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  try {
    const runs = (await (await fetch(`${restarted.url}/api/orchestrator/runs`)).json()) as any;
    assert.ok(runs.runs.length >= 1);
    const done = runs.runs.find((run: { status: string }) => run.status === 'completed');
    assert.ok(done, 'completed run should persist across server restart');
    assert.ok(done.events.length > 0);

    // 重启后：检查点/任务/worktree 可验证，才允许恢复；不能把 interrupted 直接改 running。
    (restarted.store as any).createTask({
      id: 'task_restart_recovery',
      projectId: done.projectId,
      taskKey: `${done.id}:restart-recovery`,
      inputHash: `${done.id}:restart`,
      title: '重启后恢复任务',
      description: '重启后恢复',
      role: 'worker',
      status: 'Pending',
      priority: 10,
      dependsOn: [],
      fileClaims: ['src/recovery-after-restart.js'],
      acceptance: {
        file: process.execPath,
        args: ['--test', 'tests/add.test.js', 'tests/multiply.test.js'],
        display: 'node --test tests/add.test.js tests/multiply.test.js',
      },
      provider: 'scripted',
      payload: { files: [{ path: 'src/recovery-after-restart.js', content: "'use strict';\nmodule.exports = { restarted: true };\n" }] },
      attempts: 0,
      maxAttempts: 1,
      repairCycles: 0,
      maxRepairCycles: 1,
      timeoutMs: 60000,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      orchestrationId: done.id,
    });
    restarted.store.updateOrchestrationRun(done.id, { status: 'interrupted' });
    const restartAssessment = (await (await fetch(`${restarted.url}/api/orchestrator/runs/${done.id}/recovery`)).json()) as any;
    assert.equal(restartAssessment.assessment.canResume, true, JSON.stringify(restartAssessment));
    const restartRecover = await fetch(`${restarted.url}/api/orchestrator/runs/${done.id}/recover`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(restartRecover.status, 202);
    const restartDone = await waitRun(restarted.url, done.id);
    assert.equal(restartDone.status, 'completed', restartDone.error);
    assert.equal(restarted.store.getTask('task_restart_recovery')?.status, 'Completed');
  } finally {
    await restarted.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

