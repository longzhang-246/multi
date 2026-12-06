import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProjectSessionLog } from '../src/core/project-session-log';

test('项目会话日志自动追加、去重、脱敏', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-session-'));
  const log = ProjectSessionLog.open(dir, 'project-a');
  log.append({ seq: 1, type: 'task_created', data: { password: 'secret' } });
  log.append({ seq: 1, type: 'task_created', data: { password: 'secret' } });
  log.append({ seq: 2, type: 'task_status_changed' });
  const summary = log.close();
  assert.equal(summary.eventCount, 2);
  const files = fs.readdirSync(path.join(dir, 'sessions', 'project-a'));
  const sessionFiles = files.filter((file) => file.startsWith('session-') && file.endsWith('.jsonl'));
  assert.equal(sessionFiles.length, 1);
  const text = fs.readFileSync(path.join(dir, 'sessions', 'project-a', sessionFiles[0]), 'utf8');
  assert.ok(!text.includes('secret'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('项目会话日志不覆盖历史，第二会话关联第一会话', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-session-'));
  const first = ProjectSessionLog.open(dir, 'project-a');
  first.append({ seq: 1, type: 'a' });
  first.close();
  const second = ProjectSessionLog.open(dir, 'project-a');
  second.append({ seq: 2, type: 'b' });
  const summary = second.close();
  assert.match(summary.sessionId, /^session-/);
  assert.equal(summary.previousSessionId, first.sessionId);
  assert.ok(fs.existsSync(path.join(dir, 'sessions', 'project-a', `${first.sessionId}.jsonl`)));
  assert.ok(fs.existsSync(path.join(dir, 'sessions', 'project-a', `${summary.sessionId}.jsonl`)));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R26：四个真实进程并发创建 Session，index 不覆盖', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-session-race-'));
  const { spawn } = await import('node:child_process');
  const run = (i: number): Promise<void> => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(process.cwd(), 'scripts', 'session-worker.js'), dir, 'p', String(i)], { stdio: 'ignore' });
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`exit ${code}`)));
  });
  await Promise.all([0, 1, 2, 3].map(run));
  const sessionDir = path.join(dir, 'sessions', 'p');
  const files = fs.readdirSync(sessionDir).filter((file) => file.startsWith('session-') && file.endsWith('.jsonl'));
  assert.equal(files.length, 4);
  const index = JSON.parse(fs.readFileSync(path.join(sessionDir, 'index.json'), 'utf8')) as Array<{ sessionId: string }>;
  assert.equal(index.length, 4);
  assert.equal(new Set(index.map((item) => item.sessionId)).size, 4);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R26：Session append 失败后同 eventId 可重试', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-session-retry-'));
  const log = ProjectSessionLog.open(dir, 'p');
  const file = path.join(dir, 'sessions', 'p', `${log.sessionId}.jsonl`);
  const content = fs.readFileSync(file);
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.throws(() => log.append({ eventId: 'same-event', seq: 1, type: 'probe' }));
  fs.rmSync(file, { recursive: true, force: true });
  fs.writeFileSync(file, content);
  log.append({ eventId: 'same-event', seq: 1, type: 'probe' });
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
  assert.equal(lines.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
