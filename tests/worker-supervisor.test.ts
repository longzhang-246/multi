import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkerSupervisor } from '../src/core/worker/worker-supervisor';

function alive(pid?: number): boolean {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function waitDead(pid: number, timeoutMs = 3000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!alive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return !alive(pid);
}

test('WorkerHost PoC: 真实 PID/Job/心跳/执行/暂停/恢复/终止/重启', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'poc-worker', taskId: 'task-poc' });
  const ready = worker.snapshot();
  assert.equal(ready.status, 'ready');
  assert.ok(ready.workerPid);
  assert.ok(ready.hostPid);
  assert.equal(ready.jobStatus, 'managed');
  assert.ok(ready.heartbeatAt);

  const echo = await worker.execute('echo', { text: 'WORKER_POC_OK' });
  assert.equal(echo.ok, true);
  assert.equal(echo.summary, 'WORKER_POC_OK');

  await worker.pause();
  assert.equal(worker.snapshot().status, 'paused');
  await worker.resume();
  assert.equal(worker.snapshot().status, 'ready');

  const workerPid = ready.workerPid as number;
  await worker.terminate();
  assert.equal(await waitDead(workerPid), true, `worker ${workerPid} still alive`);

  await worker.restart();
  const restarted = worker.snapshot();
  assert.equal(restarted.status, 'ready');
  assert.ok(restarted.workerPid);
  assert.notEqual(restarted.workerPid, workerPid);
  const second = restarted.workerPid as number;
  const result = await worker.execute('sleep', { sleepMs: 50 });
  assert.equal(result.ok, true);
  await worker.terminate();
  assert.equal(await waitDead(second), true, `restarted worker ${second} still alive`);
});
