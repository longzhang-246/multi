import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RunQueue, QueueableRunService } from '../src/core/run-queue';
import { OrchestrationRun } from '../src/core/types';

function run(id: string, status: string, priority = 0): OrchestrationRun {
  return {
    id, projectId: 'p', goal: 'g', status, realAi: false, createdAt: new Date().toISOString(),
    events: [], priority,
  } as OrchestrationRun;
}

test('RunQueue 持久化 queued、按优先级启动、并发受限', () => {
  const runs = new Map<string, OrchestrationRun>();
  let active = 0;
  const service: QueueableRunService = {
    create(input) {
      const item = run(`run_${runs.size + 1}`, 'queued', input.priority || 0);
      runs.set(item.id, item);
      return item;
    },
    start(id) {
      const item = runs.get(id);
      if (!item || item.status !== 'queued') return item;
      item.status = 'running';
      active += 1;
      return item;
    },
    list: () => [...runs.values()],
    activeCount: () => active,
  };
  const queue = new RunQueue(service, { maxConcurrent: 1 });
  queue.enqueue({ projectId: 'p', goal: 'low', priority: 1 });
  queue.enqueue({ projectId: 'p', goal: 'high', priority: 10 });
  assert.equal(queue.status().queued, 2);
  const started = queue.tick();
  assert.equal(started.length, 1);
  assert.equal(started[0].id, 'run_2');
  assert.equal(queue.tick().length, 0);
  assert.equal(queue.status().active, 1);
});

test('RunQueue 连续模式受 maxConcurrent 与 stop 控制', () => {
  const runs: OrchestrationRun[] = [];
  const service: QueueableRunService = {
    create(input) { const item = run(`r${runs.length}`, 'queued', input.priority || 0); runs.push(item); return item; },
    start(id) { const item = runs.find((candidate) => candidate.id === id); if (item) item.status = 'running'; return item; },
    list: () => runs,
    activeCount: () => runs.filter((item) => item.status === 'running').length,
  };
  const queue = new RunQueue(service, { maxConcurrent: 2 });
  queue.enqueue({ projectId: 'p1', goal: 'g1' });
  queue.enqueue({ projectId: 'p2', goal: 'g2' });
  assert.equal(queue.tick().length, 2);
  queue.startContinuous(1000);
  queue.stop();
  assert.equal(queue.status().running, false);
});
