import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkerSupervisor } from '../src/core/worker/worker-supervisor';

test('R9：真实 ACK 延迟后 Control 成功', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r9-delay', taskId: 'r9-delay' });
  try {
    const id = `${worker.getInstanceId()}:pause:delay`;
    worker.delayNextControlAck(id, 150);
    await worker.pause(id);
    assert.equal(worker.snapshot().status, 'paused');
  } finally {
    await worker.terminate();
  }
});

test('R9：Worker 重启后旧 generation 拒绝，新 generation 正常', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r9-restart', taskId: 'r9-restart' });
  const oldInstance = worker.getInstanceId();
  try {
    await worker.restart();
    const newInstance = worker.getInstanceId();
    assert.notEqual(newInstance, oldInstance);
    await assert.rejects(() => worker.pause(`${oldInstance}:pause:old`), /stale control request generation/);
    await worker.pause(`${newInstance}:pause:new`);
    assert.equal(worker.snapshot().status, 'paused');
  } finally {
    await worker.terminate();
  }
});

test('R9：heartbeat 不影响 Control 状态', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r9-heartbeat', taskId: 'r9-heartbeat' });
  try {
    await new Promise((resolve) => setTimeout(resolve, 250));
    await worker.pause(`${worker.getInstanceId()}:pause:hb`);
    assert.equal(worker.snapshot().status, 'paused');
  } finally {
    await worker.terminate();
  }
});
