import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { startServer } from '../src/server';
import { OrchestrationRun } from '../src/core/types';
import { nowIso } from '../src/core/store';
import { tempDir } from './helpers';

type SseEvent = { id?: string; event?: string; data?: any };

async function collect(url: string, headers: Record<string, string>, stopAfter: number, timeoutMs = 5000): Promise<SseEvent[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers: { accept: 'text/event-stream', ...headers }, signal: controller.signal });
    assert.equal(response.status, 200);
    const reader = (response.body as any).getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const events: SseEvent[] = [];
    while (events.length < stopAfter) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event: SseEvent = {};
        for (const line of block.split('\n')) {
          if (line.startsWith('id: ')) event.id = line.slice(4);
          else if (line.startsWith('event: ')) event.event = line.slice(7);
          else if (line.startsWith('data: ')) event.data = JSON.parse(line.slice(6));
        }
        if (event.id || event.event || event.data) events.push(event);
        if (events.length >= stopAfter) break;
        boundary = buffer.indexOf('\n\n');
      }
    }
    await reader.cancel().catch(() => undefined);
    return events;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

function makeRun(projectId: string): OrchestrationRun {
  const at = nowIso();
  return {
    id: 'orun_sse_fixture',
    projectId,
    goal: 'run sse fixture',
    status: 'queued',
    realAi: false,
    createdAt: at,
    events: [
      { seq: 1, at, stage: 'queue', status: 'info', message: 'created' },
      { seq: 2, at, stage: 'develop', status: 'started', message: 'develop' },
    ],
    lastEventSeq: 2,
  };
}

test('运行级 SSE 按 Last-Event-ID 只补发后续事件，并保留 snapshot', async () => {
  const dir = tempDir('mdc-run-sse-');
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  try {
    const project = server.store.createProject({ name: 'run-sse', rootPath: dir, baseBranch: 'main' });
    const run = makeRun(project.id);
    server.store.createOrchestrationRun(run);
    const events = await collect(`${server.url}/api/orchestrator/runs/${run.id}/events`, { 'last-event-id': '1' }, 2);
    assert.equal(events[0].data?.type, 'snapshot');
    assert.equal(events[1].event, undefined);
    assert.equal(events[1].id, '2');
    assert.equal(events[1].data?.type, 'event');
    assert.equal(events[1].data?.event?.seq, 2);
  } finally {
    await server.close();
  }
});

test('运行级 SSE 游标超前返回 reset，不伪造连续事件', async () => {
  const dir = tempDir('mdc-run-reset-');
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  try {
    const project = server.store.createProject({ name: 'run-reset', rootPath: dir, baseBranch: 'main' });
    const run = makeRun(project.id);
    server.store.createOrchestrationRun(run);
    const events = await collect(`${server.url}/api/orchestrator/runs/${run.id}/events`, { 'last-event-id': '99' }, 1);
    assert.equal(events[0].event, 'reset');
    assert.equal(events[0].data?.cursor, 2);
    assert.equal(events[0].data?.run?.id, run.id);
  } finally {
    await server.close();
  }
});

test('运行级 SSE 超出 500 条保留窗口从最老游标恢复时返回 reset 快照', async () => {
  const dir = tempDir('mdc-run-window-');
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  try {
    const project = server.store.createProject({ name: 'run-window', rootPath: dir, baseBranch: 'main' });
    const run = makeRun(project.id);
    const at = nowIso();
    run.events = Array.from({ length: 500 }, (_, index) => ({
      seq: index + 101,
      at,
      stage: 'develop',
      status: 'info' as const,
      message: `event-${index + 101}`,
    }));
    run.lastEventSeq = 600;
    server.store.createOrchestrationRun(run);
    const events = await collect(`${server.url}/api/orchestrator/runs/${run.id}/events`, { 'last-event-id': '1' }, 1);
    assert.equal(events[0].event, 'reset');
    assert.equal(events[0].data?.cursor, 600);
    assert.equal(events[0].data?.run?.lastEventSeq, 600);
    assert.equal(events[0].data?.run?.events?.length, 500);
  } finally {
    await server.close();
  }
});

test('运行级 SSE 非法游标返回 400', async () => {
  const dir = tempDir('mdc-run-invalid-');
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  try {
    const project = server.store.createProject({ name: 'run-invalid', rootPath: dir, baseBranch: 'main' });
    const run = makeRun(project.id);
    server.store.createOrchestrationRun(run);
    const response = await fetch(`${server.url}/api/orchestrator/runs/${run.id}/events`, { headers: { 'last-event-id': 'x' } });
    assert.equal(response.status, 400);
  } finally {
    await server.close();
  }
});

test('Visual SSE 首次连接返回完整快照，断线游标返回 reset 快照', async () => {
  const dir = tempDir('mdc-visual-sse-');
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  try {
    const created = await fetch(`${server.url}/api/visual/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ agentId: 'visual-sse-test', agentName: 'visual-sse-test', cwd: dir, cols: 80, rows: 24 }),
    });
    assert.equal(created.status, 201);
    const session = (await created.json() as any).session;
    const first = await collect(`${server.url}/api/visual/sessions/${session.id}/events`, {}, 1);
    assert.equal(first[0].data?.type, 'snapshot');
    assert.equal(typeof first[0].data?.data, 'string');

    const reset = await collect(`${server.url}/api/visual/sessions/${session.id}/events`, { 'last-event-id': '1' }, 1);
    assert.equal(reset[0].event, 'reset');
    assert.equal(reset[0].data?.type, 'snapshot');
    assert.equal(reset[0].data?.session?.id, session.id);

    const invalid = await fetch(`${server.url}/api/visual/sessions/${session.id}/events`, { headers: { 'last-event-id': 'bad' } });
    assert.equal(invalid.status, 400);
  } finally {
    await server.close();
  }
});
