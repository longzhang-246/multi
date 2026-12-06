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
function setupRepo(dir: string, name: string): string {
  const root = path.join(dir, name);
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), root, { recursive: true });
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.name', 'mw']); git(root, ['config', 'user.email', 'mw@test']);
  git(root, ['add', '-A']); git(root, ['commit', '-q', '-m', 'base']);
  return root;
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

test('生产 Orchestrator 多 Worker：按 orchestrationId 归属、独立 PID/任务/目录/Usage', async () => {
  const dir = tempDir();
  const rootA = setupRepo(dir, 'a');
  const rootB = setupRepo(dir, 'b');
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  try {
    const pA = server.store.createProject({ name: 'A', rootPath: rootA, baseBranch: 'main' });
    const pB = server.store.createProject({ name: 'B', rootPath: rootB, baseBranch: 'main' });
    const create = async (projectId: string, goal: string, file: string, content: string) => {
      const res = await fetch(`${server.url}/api/workers`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId, goal, provider: 'scripted', payloads: { [file]: content } }),
      });
      assert.equal(res.status, 202);
      return (await res.json() as any).runId as string;
    };
    const [runA, runB] = await Promise.all([
      create(pA.id, '实现 src/add.js', 'src/add.js', "'use strict';\nmodule.exports={add:(a,b)=>a+b};\n"),
      create(pB.id, '实现 src/multiply.js', 'src/multiply.js', "'use strict';\nmodule.exports={multiply:(a,b)=>a*b};\n"),
    ]);
    const [doneA, doneB] = await Promise.all([waitRun(server.url, runA), waitRun(server.url, runB)]);
    assert.equal(doneA.status, 'completed', doneA.blockedReason);
    assert.equal(doneB.status, 'completed', doneB.blockedReason);
    const workers = (await (await fetch(`${server.url}/api/workers`)).json() as any).workers as any[];
    const a = workers.filter((w) => w.orchestrationId === runA);
    const b = workers.filter((w) => w.orchestrationId === runB);
    assert.ok(a.length >= 1, JSON.stringify(workers));
    assert.ok(b.length >= 1, JSON.stringify(workers));
    assert.notEqual(a[0].workerId, b[0].workerId);
    assert.notEqual(a[0].projectId, b[0].projectId);
    assert.notEqual(a[0].taskId, b[0].taskId);
    assert.notEqual(a[0].workspacePath, b[0].workspacePath);
    assert.notEqual(a[0].pid, b[0].pid);
    for (const worker of [a[0], b[0]]) {
      assert.ok(['success', 'failed', 'cancelled'].includes(worker.status));
    }
    assert.ok(workers.every((w) => w.orchestrationId));
  } finally {
    await server.close().catch(() => undefined);
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* windows */ }
  }
});
