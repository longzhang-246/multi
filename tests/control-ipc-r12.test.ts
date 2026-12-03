import { evidenceDir } from './test-evidence-dir';
import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { WorkerSupervisor } from '../src/core/worker/worker-supervisor';

function sleep(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }

test('R12：Resume 期间 Worker 自然退出，Pending 清理', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r12-resume', taskId: 'r12-resume' });
  try {
    await worker.pause(`${worker.getInstanceId()}:pause:pre`);
    const id = `${worker.getInstanceId()}:resume:crash`;
    worker.dropNextControlAck(id);
    const pending = worker.resume(id).catch((error) => error);
    await sleep(50);
    await worker.crashNatural(7);
    await Promise.race([pending, sleep(1200)]);
    assert.equal(worker.pendingCount(), 0);
    assert.ok(['exited', 'failed'].includes(worker.snapshot().status));
  } finally {
    await worker.terminate();
  }
});

test('R12：Cancel 期间 Worker 自然退出，不能伪造 Cancelled', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r12-cancel', taskId: 'r12-cancel' });
  try {
    const running = worker.execute('sleep', { sleepMs: 1000 });
    const id = `${worker.getInstanceId()}:cancel:crash`;
    worker.dropNextControlAck(id);
    const pending = worker.cancel(id).catch((error) => error);
    await sleep(50);
    await worker.crashNatural(9);
    await Promise.race([pending, sleep(1200)]);
    const result = await Promise.race([running, sleep(500).then(() => ({ ok: false, summary: 'exited' }))]);
    assert.equal(result.ok, false);
    assert.equal(worker.pendingCount(), 0);
    assert.ok(['exited', 'failed'].includes(worker.snapshot().status));
  } finally {
    await worker.terminate();
  }
});

test('R12：自然异常退出状态不是 Completed', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r12-natural', taskId: 'r12-natural' });
  try {
    await worker.crashNatural(13);
    await sleep(100);
    assert.ok(['exited', 'failed'].includes(worker.snapshot().status));
    assert.notEqual(worker.snapshot().status, 'ready');
  } finally {
    await worker.terminate();
  }
});

test('R12：Windows 平台记录与结果未知 Pending 清理', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r12-unknown', taskId: 'r12-unknown' });
  try {
    assert.equal(process.platform, 'win32');
    const record = {
      platform: process.platform, release: os.release(), hostPid: process.pid,
      workerPid: worker.snapshot().workerPid, instanceId: worker.getInstanceId(),
      requestId: `${worker.getInstanceId()}:pause:unknown`,
    };
    fs.mkdirSync(path.join(evidenceDir()), { recursive: true });
    fs.writeFileSync(path.join(process.cwd(), 'docs', 'evidence', 'control-r12-platform.json'), JSON.stringify(record, null, 2));
    worker.dropNextControlAck(record.requestId);
    const pending = worker.pause(record.requestId).catch((error) => error);
    await sleep(30);
    await worker.crashNatural(11);
    await Promise.race([pending, sleep(1000)]);
    assert.equal(worker.pendingCount(), 0);
  } finally {
    await worker.terminate();
  }
});
