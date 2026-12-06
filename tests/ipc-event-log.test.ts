import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IpcEventLog } from '../src/core/worker/ipc-event-log';

test('IPC 日志：三 Worker 并发追加不覆盖、不重复', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipc-log-'));
  const file = path.join(dir, 'workers.jsonl');
  const writers = [IpcEventLog.forPath(file), IpcEventLog.forPath(file), IpcEventLog.forPath(file)];
  for (let i = 0; i < 50; i += 1) {
    for (let w = 0; w < 3; w += 1) writers[w].append({ type: 'event', workerId: `w${w}`, data: { i } });
  }
  const events = IpcEventLog.forPath(file).read();
  assert.equal(events.length, 150);
  assert.equal(new Set(events.map((event) => event.eventId)).size, 150);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IPC 日志：密钥脱敏', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipc-log-'));
  const file = path.join(dir, 'workers.jsonl');
  IpcEventLog.forPath(file).append({ type: 'event', data: { apiKey: 'sk-secret', password: 'p' } });
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!text.includes('sk-secret'));
  assert.ok(!text.includes('"p"'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IPC 日志：写入失败抛错，不静默', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipc-log-'));
  const target = path.join(dir, 'not-a-file');
  fs.mkdirSync(target);
  const writer = IpcEventLog.forPath(target);
  assert.throws(() => writer.append({ type: 'event' }));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IPC 日志：重新启动后历史仍存在', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipc-log-'));
  const file = path.join(dir, 'workers.jsonl');
  IpcEventLog.forPath(file).append({ type: 'before-crash' });
  IpcEventLog.forPath(file).append({ type: 'after-crash' });
  const events = IpcEventLog.forPath(file).read();
  assert.deepEqual(events.map((event) => event.type), ['before-crash', 'after-crash']);
  fs.rmSync(dir, { recursive: true, force: true });
});
