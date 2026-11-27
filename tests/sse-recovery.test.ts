import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { startServer } from '../src/server';
import { StateStore } from '../src/core/store';
import { tempDir } from './helpers';

type SseEvent = { id?: string; event?: string; data?: string };

async function collectSse(url: string, headers: Record<string, string>, stopAfter: number, timeoutMs = 8000): Promise<SseEvent[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers: { accept: 'text/event-stream', ...headers }, signal: controller.signal });
    assert.equal(response.status, 200);
    assert.ok(response.body, 'SSE response body');
    const reader = (response.body as any).getReader();
    const decoder = new TextDecoder();
    const events: SseEvent[] = [];
    let buffer = '';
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
          else if (line.startsWith('data: ')) event.data = line.slice(6);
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

function appendRawEvent(dataDir: string, record: Record<string, unknown>): void {
  fs.appendFileSync(path.join(dataDir, 'events.jsonl'), `${JSON.stringify(record)}\n`, 'utf8');
}

test('SSE 1000+ 历史事件全部补发，不只返回最后 1000 条', async () => {
  const dir = tempDir('mdc-sse-all-');
  const dataDir = path.join(dir, 'data');
  const seed = new StateStore(dataDir);
  seed.load();
  for (let i = 0; i < 1205; i += 1) seed.appendEvent('bulk_event', { data: { i } });

  const server = await startServer({ port: 0, baseDir: dir, dataDir });
  try {
    const events = await collectSse(`${server.url}/api/events?after=0`, {}, 1205);
    assert.equal(events.length, 1205);
    assert.equal(events[0].id, '1');
    assert.equal(events.at(-1)?.id, '1205');
  } finally {
    await server.close();
  }
});

test('Last-Event-ID 从已确认编号继续，不从头重发', async () => {
  const dir = tempDir('mdc-sse-resume-');
  const dataDir = path.join(dir, 'data');
  const seed = new StateStore(dataDir);
  seed.load();
  for (let i = 0; i < 1205; i += 1) seed.appendEvent('bulk_event', { data: { i } });

  const server = await startServer({ port: 0, baseDir: dir, dataDir });
  try {
    const events = await collectSse(`${server.url}/api/events`, { 'last-event-id': '1200' }, 5);
    assert.deepEqual(events.map((event) => event.id), ['1201', '1202', '1203', '1204', '1205']);
  } finally {
    await server.close();
  }
});

test('已确认编号之后无新事件时不再重发历史', async () => {
  const dir = tempDir('mdc-sse-tail-');
  const dataDir = path.join(dir, 'data');
  const seed = new StateStore(dataDir);
  seed.load();
  for (let i = 0; i < 3; i += 1) seed.appendEvent('bulk_event', { data: { i } });

  const server = await startServer({ port: 0, baseDir: dir, dataDir });
  try {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const controller = new AbortController();
    const response = await fetch(`${server.url}/api/events`, {
      headers: { accept: 'text/event-stream', 'last-event-id': '3' },
      signal: controller.signal,
    });
    assert.equal(response.status, 200);
    const reader = (response.body as any).getReader();
    const chunk = await Promise.race([
      reader.read(),
      new Promise<{ done: boolean; value?: Uint8Array }>((resolve) => setTimeout(() => resolve({ done: false, value: new Uint8Array() }), 300)),
    ]);
    const text = chunk.value ? new TextDecoder().decode(chunk.value) : '';
    assert.equal(text.includes('id: 1\n'), false);
    controller.abort();
    await reader.cancel().catch(() => undefined);
  } finally {
    await server.close();
  }
});

test('事件编号缺口返回 reset，要求客户端重新同步状态', async () => {
  const dir = tempDir('mdc-sse-gap-');
  const dataDir = path.join(dir, 'data');
  const seed = new StateStore(dataDir);
  seed.load();
  seed.appendEvent('first');
  seed.appendEvent('second');
  appendRawEvent(dataDir, {
    seq: 4,
    at: new Date().toISOString(),
    type: 'gap_event',
    data: { synthetic: true },
  });

  const server = await startServer({ port: 0, baseDir: dir, dataDir });
  try {
    const events = await collectSse(`${server.url}/api/events?after=0`, {}, 1);
    assert.equal(events[0].event, 'reset');
    const payload = JSON.parse(events[0].data || '{}');
    assert.equal(payload.snapshot, '/api/state');
    assert.ok(payload.cursor >= 4);
  } finally {
    await server.close();
  }
});

test('请求编号大于当前 head 返回 reset，不伪造空成功', async () => {
  const dir = tempDir('mdc-sse-ahead-');
  const dataDir = path.join(dir, 'data');
  const seed = new StateStore(dataDir);
  seed.load();
  seed.appendEvent('only');

  const server = await startServer({ port: 0, baseDir: dir, dataDir });
  try {
    const events = await collectSse(`${server.url}/api/events?after=99`, {}, 1);
    assert.equal(events[0].event, 'reset');
  } finally {
    await server.close();
  }
});

test('非法 Last-Event-ID 返回 400', async () => {
  const dir = tempDir('mdc-sse-invalid-');
  const dataDir = path.join(dir, 'data');
  const server = await startServer({ port: 0, baseDir: dir, dataDir });
  try {
    const response = await fetch(`${server.url}/api/events`, { headers: { 'last-event-id': '1x' } });
    assert.equal(response.status, 400);
  } finally {
    await server.close();
  }
});

test('启动恢复事件日志最大编号，避免重启后重复发号', () => {
  const dir = tempDir('mdc-seq-recover-');
  const dataDir = path.join(dir, 'data');
  const first = new StateStore(dataDir);
  first.load();
  for (let i = 0; i < 5; i += 1) first.appendEvent('event_before_crash', { data: { i } });

  const statePath = path.join(dataDir, 'state.json');
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  state.lastEventSeq = 2;
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');

  const recovered = new StateStore(dataDir);
  recovered.load();
  assert.equal(recovered.state.lastEventSeq, 5);
  assert.equal(recovered.appendEvent('after_restart').seq, 6);
});
