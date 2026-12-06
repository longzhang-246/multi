import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkerSupervisor } from '../src/core/worker/worker-supervisor';
import { IpcEventLog } from '../src/core/worker/ipc-event-log';

test('生产 Worker：IPC 自动写 JSONL，Worker 崩溃后保留', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-ipc-'));
  const file = path.join(dir, 'worker.jsonl');
  const worker = await WorkerSupervisor.start({
    workerId: 'auto-log', taskId: 'auto-log', ipcLogPath: file,
  });
  try {
    await worker.pause(`${worker.getInstanceId()}:pause:log`);
    await worker.crashNatural(9);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const events = IpcEventLog.forPath(file).read();
    assert.ok(events.length >= 2);
    assert.ok(events.some((event) => event.direction === 'send'));
    assert.ok(events.some((event) => event.direction === 'recv'));
  } finally {
    await worker.terminate();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('生产 Worker：三 Worker 共用日志文件，事件不互相覆盖', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-ipc-'));
  const file = path.join(dir, 'workers.jsonl');
  const workers = await Promise.all(['a', 'b', 'c'].map((id) => WorkerSupervisor.start({
    workerId: `auto-${id}`, taskId: `auto-${id}`, ipcLogPath: file,
  })));
  try {
    await Promise.all(workers.map((worker) => worker.pause(`${worker.getInstanceId()}:pause:multi`)));
    const events = IpcEventLog.forPath(file).read();
    const ids = new Set(events.map((event) => event.workerId));
    assert.ok(ids.size >= 3);
    assert.equal(new Set(events.map((event) => event.eventId)).size, events.length);
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
