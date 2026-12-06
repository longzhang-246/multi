import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../src/server';
import { StateStore } from '../src/core/store';
import { tempDir } from './helpers';

async function waitFor(fn: () => Promise<boolean>, timeoutMs = 8000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('timeout waiting for worker state');
}

test('多 Worker 真实 HTTP：独立 PID/任务、互不影响控制、崩溃隔离、重启历史', async () => {
  process.env.MDC_ALLOW_WORKER_FIXTURE = '1';
  const dir = tempDir();
  const dataDir = path.join(dir, 'data');
  const seed = new StateStore(dataDir);
  seed.load();
  const projectA = seed.createProject({ name: 'A', rootPath: path.join(dir, 'a'), baseBranch: 'main' });
  const projectB = seed.createProject({ name: 'B', rootPath: path.join(dir, 'b'), baseBranch: 'main' });
  const server = await startServer({ port: 0, baseDir: dir, dataDir });
  try {
    let seq = 0;
    const post = async (projectId: string, mode = 'success') => {
      seq += 1;
      const response = await fetch(`${server.url}/api/workers`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId, taskId: `task-multi-${seq}`, goal: `multi worker ${mode}`, fixture: true, mode, sleepMs: 60000 }),
      });
      assert.equal(response.status, 202);
      return (await response.json() as any).worker;
    };
    const a = await post(projectA.id);
    const b = await post(projectB.id);
    const c = await post(projectA.id);
    const crash = await post(projectB.id, 'crash');
    assert.equal(new Set([a.workerId, b.workerId, c.workerId, crash.workerId]).size, 4);
    assert.equal(a.projectId, projectA.id);
    assert.equal(b.projectId, projectB.id);
    assert.notEqual(a.pid, b.pid);
    assert.notEqual(b.pid, c.pid);
    assert.notEqual(a.runId, b.runId);
    assert.notEqual(a.taskId, b.taskId);
    assert.notEqual(a.artifactDir, b.artifactDir);

    await waitFor(async () => {
      const workers = (await (await fetch(`${server.url}/api/workers`)).json() as any).workers as any[];
      return workers.filter((w) => w.status === 'running').length >= 3;
    });
    const pause = await fetch(`${server.url}/api/workers/${a.workerId}/pause`, { method: 'POST' });
    assert.equal(pause.status, 200);
    const workers1 = (await (await fetch(`${server.url}/api/workers`)).json() as any).workers as any[];
    assert.equal(workers1.find((w) => w.workerId === a.workerId).status, 'paused');
    assert.equal(workers1.find((w) => w.workerId === b.workerId).status, 'running');
    assert.equal(workers1.find((w) => w.workerId === c.workerId).status, 'running');

    const resume = await fetch(`${server.url}/api/workers/${a.workerId}/resume`, { method: 'POST' });
    assert.equal(resume.status, 200);
    const cancel = await fetch(`${server.url}/api/workers/${b.workerId}/cancel`, { method: 'POST' });
    assert.equal(cancel.status, 200);
    const workers2 = (await (await fetch(`${server.url}/api/workers`)).json() as any).workers as any[];
    assert.equal(workers2.find((w) => w.workerId === b.workerId).status, 'cancelled');
    assert.equal(workers2.find((w) => w.workerId === c.workerId).status, 'running');

    await waitFor(async () => {
      const workers = (await (await fetch(`${server.url}/api/workers`)).json() as any).workers as any[];
      const crashed = workers.find((w) => w.workerId === crash.workerId);
      return Boolean(crashed && ['abnormal_exit', 'failed'].includes(crashed.status));
    });
    const cancelC = await fetch(`${server.url}/api/workers/${c.workerId}/cancel`, { method: 'POST' });
    assert.equal(cancelC.status, 200);
    const cancelA = await fetch(`${server.url}/api/workers/${a.workerId}/cancel`, { method: 'POST' });
    assert.equal(cancelA.status, 200);
    await server.close();

    const restarted = await startServer({ port: 0, baseDir: dir, dataDir });
    try {
      const workers = (await (await fetch(`${restarted.url}/api/workers`)).json() as any).workers as any[];
      assert.equal(workers.length, 4);
      assert.equal(workers.find((w) => w.workerId === b.workerId).status, 'cancelled');
      assert.equal(workers.find((w) => w.workerId === c.workerId).status, 'cancelled');
      assert.ok(['abnormal_exit', 'failed'].includes(workers.find((w) => w.workerId === crash.workerId).status));
    } finally {
      await restarted.close();
    }
  } finally {
    await server.close().catch(() => undefined);
    delete process.env.MDC_ALLOW_WORKER_FIXTURE;
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* Windows fixture handles may linger */ }
  }
});
