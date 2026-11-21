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
    assert.ok(Date.now() - started < 1500, 'create should return immediately');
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
  } finally {
    await restarted.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

