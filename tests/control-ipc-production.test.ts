import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkerSupervisor } from '../src/core/worker/worker-supervisor';

test('生产 Control：ACK 丢失后重试，状态正确', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'control-ack', taskId: 'control-ack' });
  try {
    const instanceId = worker.getInstanceId();
    const requestId = `${instanceId}:pause:test`;
    worker.dropNextControlAck(requestId);
    await worker.pause(requestId);
    assert.equal(worker.snapshot().status, 'paused');
    assert.ok(worker.ipcLogSnapshot().some((item) => item.direction === 'drop-ack' && item.requestId === requestId));
  } finally {
    await worker.terminate();
  }
});

test('生产 Control：重复 requestId 幂等缓存', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'control-dup', taskId: 'control-dup' });
  try {
    const requestId = `${worker.getInstanceId()}:pause:dup`;
    await worker.pause(requestId);
    const before = worker.ipcLogSnapshot().length;
    await worker.pause(requestId);
    assert.equal(worker.ipcLogSnapshot().length, before);
  } finally {
    await worker.terminate();
  }
});

test('生产 Control：旧 generation 被拒绝，新 generation 正常', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'control-gen', taskId: 'control-gen' });
  try {
    const oldId = 'old-instance:pause:1';
    await assert.rejects(() => worker.pause(oldId), /stale control request generation/);
    await worker.pause(`${worker.getInstanceId()}:pause:new`);
    assert.equal(worker.snapshot().status, 'paused');
  } finally {
    await worker.terminate();
  }
});
