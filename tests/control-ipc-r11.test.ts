import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkerSupervisor } from '../src/core/worker/worker-supervisor';

function sleep(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }

test('R11：Worker 执行 pause 时意外崩溃，Pending 清理', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r11-crash', taskId: 'r11-crash' });
  const pid = worker.snapshot().workerPid;
  const id = `${worker.getInstanceId()}:pause:crash`;
  worker.dropNextControlAck(id);
  void worker.pause(id).catch(() => undefined);
  await sleep(50);
  await worker.crash();
  await sleep(200);
  assert.equal(worker.pendingCount(), 0);
  assert.ok(['exited', 'failed'].includes(worker.snapshot().status));
  assert.ok(pid);
  await worker.terminate();
});

test('R11：ACK 超时后迟到 ACK 不覆盖终态', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r11-late', taskId: 'r11-late' });
  try {
    const id = `${worker.getInstanceId()}:pause:late`;
    worker.delayNextControlAck(id, 6000);
    await worker.pause(id);
    assert.equal(worker.snapshot().status, 'paused');
    assert.equal(worker.pendingCount(), 0);
  } finally {
    await worker.terminate();
  }
});

test('R11：重启后旧 generation ACK 被拒绝', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r11-stale', taskId: 'r11-stale' });
  try {
    const oldInstance = worker.getInstanceId();
    await worker.restart();
    worker.injectIpcMessage({ type: 'paused', requestId: 'old-request', instanceId: oldInstance });
    assert.notEqual(worker.snapshot().status, 'paused');
    await worker.pause(`${worker.getInstanceId()}:pause:new`);
    assert.equal(worker.snapshot().status, 'paused');
  } finally {
    await worker.terminate();
  }
});
