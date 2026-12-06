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

async function waitRun(base: string, runId: string, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await fetch(`${base}/api/orchestrator/runs/${runId}`);
    const body = (await response.json()) as any;
    if (['completed', 'failed', 'cancelled', 'timed_out', 'interrupted'].includes(body.run.status)) return body.run;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('run timeout');
}

test('后台 Orchestrator：创建/SSE/状态真实，宿主外部执行被隔离策略拒绝', async () => {
  process.env.MDC_ALLOW_SCRIPTED_ORCHESTRATOR = '1';
  const dir = tempDir();
  const projectRoot = setupProject(dir);
  const before = execFileSync('git', ['-C', projectRoot, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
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
          'src/add.js': "'use strict';\nfunction add(a,b){ return a+b; }\nmodule.exports={add};\n",
          'src/multiply.js': "'use strict';\nfunction multiply(a,b){ return a*b; }\nmodule.exports={multiply};\n",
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
    assert.equal(done.status, 'failed');
    assert.match(String(done.error || done.blockedReason || ''), /EXTERNAL_EXECUTION_REQUIRES_OS_ISOLATION/);
    assert.equal(done.realAi, false);
    assert.ok((done.events || []).some((event: { stage: string }) => event.stage === 'develop'));

    const after = execFileSync('git', ['-C', projectRoot, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
    assert.equal(after, before, 'host execution denial must not write the original project');
  } finally {
    await server.close();
  }
});
