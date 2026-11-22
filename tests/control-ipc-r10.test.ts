import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkerSupervisor } from '../src/core/worker/worker-supervisor';

function sleep(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }

test('R10：ACK 超时后有限重试并清理 Pending', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r10-retry', taskId: 'r10-retry' });
  try {
    const id = `${worker.getInstanceId()}:pause:timeout`;
    worker.dropNextControlAck(id);
    await worker.pause(id);
    assert.equal(worker.snapshot().status, 'paused');
    assert.equal(worker.pendingCount(), 0);
  } finally {
    await worker.terminate();
  }
});

test('R10：Worker 强杀时 Pending 被清理，不永久挂起', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r10-kill', taskId: 'r10-kill' });
  const id = `${worker.getInstanceId()}:pause:kill`;
  worker.dropNextControlAck(id);
  const pending = worker.pause(id).catch((error) => error);
  await sleep(50);
  await worker.terminate();
  await Promise.race([pending, sleep(1500)]);
  assert.equal(worker.pendingCount(), 0);
  assert.ok(['exited', 'failed'].includes(worker.snapshot().status));
});

test('R10：运行中 Cancel 真实停止执行', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r10-cancel', taskId: 'r10-cancel' });
  try {
    const running = worker.execute('sleep', { sleepMs: 1000 });
    await sleep(100);
    await worker.cancel(`${worker.getInstanceId()}:cancel:run`);
    const result = await running;
    assert.equal(result.ok, false);
    assert.equal(worker.pendingCount(), 0);
  } finally {
    await worker.terminate();
  }
});

test('R10：重复 Cancel 只发送一次', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r10-cancel-dup', taskId: 'r10-cancel-dup' });
  try {
    const id = `${worker.getInstanceId()}:cancel:dup`;
    await worker.cancel(id);
    const before = worker.ipcLogSnapshot().length;
    await worker.cancel(id);
    assert.equal(worker.ipcLogSnapshot().length, before);
    assert.equal(worker.pendingCount(), 0);
  } finally {
    await worker.terminate();
  }
});
