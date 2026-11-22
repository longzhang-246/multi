import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkerSupervisor } from '../src/core/worker/worker-supervisor';

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) { if (predicate()) return; await new Promise((resolve) => setTimeout(resolve, 25)); }
  throw new Error('fixture state timeout');
}

test('real controlled Worker fixture: running -> paused -> running -> cancelled', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'fixture-lifecycle', runId: 'run-fixture', taskId: 'task-fixture' });
  try {
    const execution = worker.execute('sleep', { sleepMs: 10000 });
    await waitFor(() => worker.snapshot().status === 'running');
    assert.equal(worker.snapshot().jobStatus, 'managed');
    await worker.pause();
    assert.equal(worker.snapshot().status, 'paused');
    await worker.resume();
    assert.equal(worker.snapshot().status, 'ready');
    await worker.cancel();
    const result = await execution;
    assert.equal(result.ok, false);
    assert.equal(result.errorCode, 'cancelled');
    await worker.terminate();
  } finally { await worker.terminate().catch(() => undefined); }
});

test('real controlled Worker fixture: abnormal exit is observable and cleaned up', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'fixture-crash', runId: 'run-crash', taskId: 'task-crash' });
  await worker.crashNatural(23);
  await waitFor(() => ['failed', 'exited'].includes(worker.snapshot().status));
  assert.ok(['failed', 'exited'].includes(worker.snapshot().status));
  await worker.terminate().catch(() => undefined);
});
