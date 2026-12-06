import { evidenceDir } from './test-evidence-dir';
import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WorkerSupervisor } from '../src/core/worker/worker-supervisor';

function sleep(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }

test('R13：Worker 未捕获异常退出，状态不是 Completed', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r13-uncaught', taskId: 'r13-uncaught' });
  try {
    worker.triggerUncaught();
    await sleep(250);
    assert.ok(['exited', 'failed'].includes(worker.snapshot().status));
  } finally {
    await worker.terminate();
  }
});

test('R13：Worker 未处理 Promise 异常退出', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r13-unhandled', taskId: 'r13-unhandled' });
  try {
    worker.triggerUnhandled();
    await sleep(250);
    assert.ok(['exited', 'failed'].includes(worker.snapshot().status));
  } finally {
    await worker.terminate();
  }
});

test('R13：stdout 关闭但 Worker 仍存活，Control 结果未知且不伪造状态', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r13-stdout', taskId: 'r13-stdout' });
  try {
    worker.closeStdout();
    const id = `${worker.getInstanceId()}:pause:stdout`;
    await assert.rejects(() => worker.pause(id), /failed\/timeout/);
    assert.equal(worker.pendingCount(), 0);
    const record = worker.controlRecords().find((item) => item.requestId === id);
    assert.equal(record?.state, 'OUTCOME_UNKNOWN');
    const dir = path.join(evidenceDir());
    fs.mkdirSync(dir, { recursive: true });
    worker.exportIpcLog(path.join(dir, 'control-r13-stdout.jsonl'));
    assert.ok(fs.existsSync(path.join(dir, 'control-r13-stdout.jsonl')));
  } finally {
    await worker.terminate();
  }
});

test('R13：IPC stdin 中断，Pending 超时清理并记录未知', async () => {
  const worker = await WorkerSupervisor.start({ workerId: 'r13-ipc', taskId: 'r13-ipc' });
  try {
    worker.interruptInput();
    const id = `${worker.getInstanceId()}:resume:ipc`;
    await assert.rejects(() => worker.resume(id), /failed\/timeout/);
    assert.equal(worker.pendingCount(), 0);
    const record = worker.controlRecords().find((item) => item.requestId === id);
    assert.equal(record?.state, 'OUTCOME_UNKNOWN');
  } finally {
    await worker.terminate();
  }
});
