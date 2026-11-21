import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ProjectLogStore } from '../src/core/project-log';

function runWriter(runsDir: string, projectId: string, prefix: string, count: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(process.cwd(), 'scripts', 'project-log-writer.js'), runsDir, projectId, prefix, String(count)], {
      stdio: 'ignore', windowsHide: true,
    });
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`writer ${prefix} exit ${code}`)));
    child.on('error', reject);
  });
}

test('项目日志：三个真实 OS 进程并发写入，无损坏、无丢失、无重复', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-log-'));
  await Promise.all(['a', 'b', 'c'].map((prefix) => runWriter(dir, 'p1', prefix, 60)));
  const events = new ProjectLogStore(dir, 'p1').readAll();
  assert.equal(events.length, 180);
  assert.equal(new Set(events.map((event) => event.eventId)).size, 180);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('项目索引：汇总任务/提交/文件/测试/token/故障', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-log-'));
  const store = new ProjectLogStore(dir, 'p2');
  store.append({ type: 'task.started', taskId: 't1', sessionId: 's1', eventId: 'e1' });
  store.append({ type: 'task.completed', taskId: 't1', sessionId: 's1', eventId: 'e2' });
  store.append({ type: 'task.failed', taskId: 't2', eventId: 'e3' });
  store.append({ type: 'git.commit', taskId: 't1', eventId: 'e4', data: { commit: 'abc123' } });
  store.append({ type: 'file.modified', taskId: 't1', eventId: 'e5', data: { path: 'src/a.ts' } });
  store.append({ type: 'test.result', taskId: 't1', eventId: 'e6', data: { command: 'npm test', passed: true } });
  store.append({ type: 'token.usage', provider: 'deepseek', eventId: 'e7', data: { totalTokens: 100 } });
  const index = store.rebuildIndex();
  assert.deepEqual(index.tasks.completed, ['t1']);
  assert.deepEqual(index.tasks.failed, ['t2']);
  assert.deepEqual(index.commits, ['abc123']);
  assert.deepEqual(index.files, ['src/a.ts']);
  assert.equal(index.tests.length, 1);
  assert.equal(index.tokenUsage[0].totalTokens, 100);
  assert.ok(index.failures.some((item) => item.eventId === 'e3'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('项目日志：写入失败抛错，不静默', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-log-'));
  const store = new ProjectLogStore(dir, 'p3');
  const eventPath = path.join(dir, 'projects', 'p3', 'events.jsonl');
  fs.mkdirSync(eventPath);
  assert.throws(() => store.append({ type: 'probe', eventId: 'fail' }));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('项目索引：重复 eventId 恢复时去重', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-log-'));
  const store = new ProjectLogStore(dir, 'p4');
  store.append({ type: 'task.started', taskId: 't1', eventId: 'dup' });
  store.append({ type: 'task.started', taskId: 't1', eventId: 'dup' });
  const index = store.rebuildIndex();
  assert.equal(index.eventCount, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R26：ProjectLog 死进程残留锁可恢复，活进程锁不回收', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-log-lock-'));
  const store = new ProjectLogStore(dir, 'p');
  const lock = path.join(dir, 'projects', 'p', 'events.lock');
  fs.writeFileSync(lock, JSON.stringify({ pid: 999999, createdAt: new Date(0).toISOString() }), 'utf8');
  const old = new Date(Date.now() - 30_000);
  fs.utimesSync(lock, old, old);
  store.append({ eventId: 'after-stale', type: 'probe' });
  assert.ok(fs.readFileSync(path.join(dir, 'projects', 'p', 'events.jsonl'), 'utf8').includes('after-stale'));
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }), 'utf8');
  fs.utimesSync(lock, old, old);
  assert.throws(() => store.append({ eventId: 'must-timeout', type: 'probe' }), /lock timeout/);
  fs.rmSync(dir, { recursive: true, force: true });
});
