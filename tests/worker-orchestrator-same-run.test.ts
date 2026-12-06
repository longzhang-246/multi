import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer } from '../src/server';
import { tempDir } from './helpers';

function git(root: string, args: string[]): void {
  execFileSync('git', ['-C', root, ...args], { stdio: 'ignore', windowsHide: true });
}
async function waitRun(base: string, id: string, timeout = 30000): Promise<any> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const body = await (await fetch(`${base}/api/orchestrator/runs/${id}`)).json() as any;
    if (['completed', 'failed', 'cancelled', 'timed_out', 'interrupted'].includes(body.run.status)) return body.run;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('run timeout');
}

test('同一 orchestrationId：一个 Orchestrator 并发调度两个真实 Worker', async () => {
  const dir = tempDir();
  const root = path.join(dir, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), root, { recursive: true });
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.name', 'mw']); git(root, ['config', 'user.email', 'mw@test']);
  git(root, ['add', '-A']); git(root, ['commit', '-q', '-m', 'base']);
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  try {
    const project = server.store.createProject({ name: 'same-orch', rootPath: root, baseBranch: 'main' });
    const response = await fetch(`${server.url}/api/workers`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        projectId: project.id,
        goal: '实现 src/add.js；实现 src/multiply.js',
        provider: 'scripted',
        concurrency: 2,
        payloads: {
          'src/add.js': "'use strict';\nmodule.exports={add:(a,b)=>a+b};\n",
          'src/multiply.js': "'use strict';\nmodule.exports={multiply:(a,b)=>a*b};\n",
        },
      }),
    });
    assert.equal(response.status, 202);
    const runId = (await response.json() as any).runId as string;
    const done = await waitRun(server.url, runId);
    assert.equal(done.status, 'completed', done.blockedReason);
    const workers = (await (await fetch(`${server.url}/api/workers`)).json() as any).workers as any[];
    const same = workers.filter((w) => w.orchestrationId === runId);
    assert.ok(same.length >= 2, JSON.stringify(workers));
    assert.equal(new Set(same.map((w) => w.taskId)).size >= 2, true);
    assert.equal(new Set(same.map((w) => w.workerId)).size, same.length);
    assert.equal(new Set(same.map((w) => w.pid)).size >= 2, true);
    assert.equal(new Set(same.map((w) => w.workspacePath)).size >= 2, true);
    const workerOnly = same.filter((w) => w.taskId && w.workspacePath && w.status === 'success');
    assert.ok(workerOnly.length >= 2);
    const starts = workerOnly.map((w) => Date.parse(w.startedAt));
    const ends = workerOnly.map((w) => Date.parse(w.endedAt));
    assert.equal(Math.max(...starts) < Math.min(...ends), true, JSON.stringify(workerOnly.map((w) => ({ startedAt: w.startedAt, endedAt: w.endedAt }))));
  } finally {
    await server.close().catch(() => undefined);
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* windows */ }
  }
});
