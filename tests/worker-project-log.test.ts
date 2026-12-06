import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkerSupervisor } from '../src/core/worker/worker-supervisor';
import { ProjectLogStore } from '../src/core/project-log';

test('R17：三个真实 Worker IPC 汇入同一项目统一日志', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-project-'));
  const store = new ProjectLogStore(dir, 'demo');
  const sink = (event: Record<string, unknown>) => {
    store.append({
      eventId: String(event.eventId || `ipc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`),
      projectId: 'demo', sessionId: 'session-001', runId: 'run-1',
      taskId: event.taskId as string, workerId: event.workerId as string,
      instanceId: event.instanceId as string, generation: Number(event.generation || 0),
      type: 'worker.ipc', data: event,
    });
  };
  const workers = await Promise.all(['a', 'b', 'c'].map((id) => WorkerSupervisor.start({
    workerId: `w-${id}`, taskId: `t-${id}`, ipcEventSink: sink,
  })));
  try {
    await Promise.all(workers.map((worker) => worker.pause(`${worker.getInstanceId()}:pause:unified`)));
    const index = store.rebuildIndex();
    assert.equal(index.eventCount > 0, true);
    assert.equal(index.sessions.includes('session-001'), true);
    for (const id of ['a', 'b', 'c']) {
      assert.ok(store.readAll().some((event) => event.workerId === `w-${id}`));
    }
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
