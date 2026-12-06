import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { StateStore, StateStoreConflictError } from '../src/core/store';
import { tempDir } from './helpers';

function readJson(file: string): any {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file: string, value: unknown): void {
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
}

function eventLines(dataDir: string): any[] {
  const file = path.join(dataDir, 'events.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

test('状态快照已提交但事件未写入时，启动用 pending journal 补齐事件', () => {
  const dir = tempDir('mdc-pending-');
  const dataDir = path.join(dir, 'data');
  const store = new StateStore(dataDir);
  store.load();
  store.appendEvent('first');

  const pendingEvent = {
    seq: 2,
    at: new Date().toISOString(),
    type: 'pending_after_crash',
    data: { expected: true },
  };
  writeJson(path.join(dataDir, 'event.pending.json'), pendingEvent);
  const state = readJson(path.join(dataDir, 'state.json'));
  state.lastEventSeq = 2;
  writeJson(path.join(dataDir, 'state.json'), state);
  assert.equal(eventLines(dataDir).length, 1);

  const recovered = new StateStore(dataDir);
  recovered.load();
  assert.deepEqual(eventLines(dataDir).map((event) => event.seq), [1, 2]);
  assert.equal(fs.existsSync(path.join(dataDir, 'event.pending.json')), false);
  assert.equal(recovered.state.lastEventSeq, 2);
});

test('状态快照未提交时，pending journal 被丢弃且不会重复序号', () => {
  const dir = tempDir('mdc-pending-drop-');
  const dataDir = path.join(dir, 'data');
  const store = new StateStore(dataDir);
  store.load();
  store.appendEvent('first');

  writeJson(path.join(dataDir, 'event.pending.json'), {
    seq: 2,
    at: new Date().toISOString(),
    type: 'never_committed',
    data: {},
  });
  const recovered = new StateStore(dataDir);
  recovered.load();
  assert.deepEqual(eventLines(dataDir).map((event) => event.seq), [1]);
  assert.equal(fs.existsSync(path.join(dataDir, 'event.pending.json')), false);
  assert.equal(recovered.appendEvent('next').seq, 2);
});

test('正常追加后 state 与事件日志序号一致且无 pending 残留', () => {
  const dir = tempDir('mdc-consistency-');
  const dataDir = path.join(dir, 'data');
  const store = new StateStore(dataDir);
  store.load();
  for (let i = 0; i < 20; i += 1) store.appendEvent('bulk', { data: { i } });
  const events = eventLines(dataDir);
  const state = readJson(path.join(dataDir, 'state.json'));
  assert.deepEqual(events.map((event) => event.seq), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.equal(state.lastEventSeq, 20);
  assert.equal(fs.existsSync(path.join(dataDir, 'event.pending.json')), false);
});

test('任务状态更新与 task 事件同一次提交，重启后仍对应', () => {
  const dir = tempDir('mdc-task-event-');
  const dataDir = path.join(dir, 'data');
  const store = new StateStore(dataDir);
  store.load();
  const project = store.createProject({ name: 'task-event', rootPath: dir, baseBranch: 'main' });
  const now = new Date().toISOString();
  const task = store.createTask({
    id: 'task-task-event',
    projectId: project.id,
    taskKey: 'task-key',
    inputHash: 'task-hash',
    title: 'task event consistency',
    description: 'test',
    role: 'worker',
    status: 'Pending',
    priority: 0,
    dependsOn: [],
    fileClaims: ['src/a.js'],
    acceptance: { file: process.execPath, args: ['--test'], display: 'node --test', timeoutMs: 1000 },
    provider: 'scripted',
    attempts: 0,
    maxAttempts: 1,
    repairCycles: 0,
    maxRepairCycles: 0,
    timeoutMs: 1000,
    createdAt: now,
    updatedAt: now,
  });
  store.setTaskStatus(task.id, 'Ready');
  store.setTaskStatus(task.id, 'Running');
  store.updateTask(task.id, { lastError: 'test' });
  const state = readJson(path.join(dataDir, 'state.json'));
  const events = eventLines(dataDir);
  const taskEvents = events.filter((event) => event.taskId === task.id);
  assert.equal(state.tasks.find((item: any) => item.id === task.id).status, 'Running');
  assert.equal(state.lastEventSeq, events.at(-1).seq);
  assert.ok(taskEvents.some((event) => event.type === 'task_created'));
  assert.ok(taskEvents.some((event) => event.type === 'task_status_changed'));
  assert.ok(taskEvents.some((event) => event.type === 'task_updated'));

  const restarted = new StateStore(dataDir);
  restarted.load();
  assert.equal(restarted.getTask(task.id)?.status, 'Running');
  assert.equal(restarted.state.lastEventSeq, events.at(-1).seq);
  assert.equal(fs.existsSync(path.join(dataDir, 'event.pending.json')), false);
});

test('fencing token: old writer cannot commit after takeover', () => {
  const dir = tempDir('mdc-fencing-');
  const dataDir = path.join(dir, 'data');
  const old = new StateStore(dataDir, { writerLease: true });
  old.load();
  old.appendEvent('before_takeover');
  const ownerPath = path.join(dataDir, 'state.owner.json');
  const owner = readJson(ownerPath);
  const oldTime = new Date(Date.now() - 60_000);
  writeJson(ownerPath, { pid: 999999, token: 'replacement-token', fence: Number(owner.fence) + 1, at: Date.now() });
  fs.utimesSync(ownerPath, oldTime, oldTime);

  assert.throws(() => old.appendEvent('stale_writer'), (error: unknown) => error instanceof StateStoreConflictError);
  assert.equal(eventLines(dataDir).length, 1);

  const next = new StateStore(dataDir, { writerLease: true });
  next.load();
  assert.ok(readJson(ownerPath).fence >= Number(owner.fence) + 1);
  assert.equal(next.appendEvent('after_takeover').seq, 2);
  assert.equal(eventLines(dataDir).map((event) => event.type).includes('stale_writer'), false);
  next.releaseWriterLease();
});

test('PID reuse with a live-looking foreign token is rejected until lease is stale', () => {
  const dir = tempDir('mdc-pid-reuse-');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const ownerPath = path.join(dataDir, 'state.owner.json');
  writeJson(ownerPath, { pid: process.pid, token: 'old-process-token', fence: 7, at: Date.now() });
  const blocked = new StateStore(dataDir, { writerLease: true });
  assert.throws(() => blocked.load(), (error: unknown) => error instanceof StateStoreConflictError);

  const stale = new Date(Date.now() - 60_000);
  fs.utimesSync(ownerPath, stale, stale);
  const recovered = new StateStore(dataDir, { writerLease: true });
  recovered.load();
  assert.ok(readJson(ownerPath).fence > 7);
  recovered.releaseWriterLease();
});

test('second writer conflicts at startup, lease can be reclaimed after exit', async () => {
  const dir = tempDir('mdc-owner-');
  const dataDir = path.join(dir, 'data');
  const seed = new StateStore(dataDir, { writerLease: true });
  seed.load();
  seed.releaseWriterLease();

  const childFile = path.join(dir, 'holder.js');
  const ready = path.join(dir, 'owner-ready');
  fs.writeFileSync(childFile, `
const { StateStore } = require(${JSON.stringify(path.join(process.cwd(), 'dist', 'src', 'core', 'store.js'))});
const store = new StateStore(${JSON.stringify(dataDir)}, { writerLease: true });
store.load();
require('fs').writeFileSync(${JSON.stringify(ready)}, '1');
setTimeout(() => { store.releaseWriterLease(); process.exit(0); }, 6000);
`, 'utf8');
  const child = spawn(process.execPath, [childFile], { cwd: process.cwd(), stdio: 'ignore' });
  try {
    for (let i = 0; i < 100 && !fs.existsSync(ready); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(fs.existsSync(ready), true);
    const second = new StateStore(dataDir, { writerLease: true });
    assert.throws(() => second.load(), (error: unknown) => error instanceof StateStoreConflictError);
    await new Promise<void>((resolve) => child.on('close', () => resolve()));
    const third = new StateStore(dataDir, { writerLease: true });
    third.load();
    assert.equal(fs.existsSync(path.join(dataDir, 'state.owner.json')), true);
    third.releaseWriterLease();
    assert.equal(fs.existsSync(path.join(dataDir, 'state.owner.json')), false);
  } finally {
    if (child.exitCode === null) child.kill();
  }
});

test('stale owner lease and stale operation lock are recoverable', () => {
  const dir = tempDir('mdc-stale-owner-');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  writeJson(path.join(dataDir, 'state.owner.json'), { pid: 999999, token: 'dead', at: Date.now() });
  const lockPath = path.join(dataDir, 'state.lock');
  fs.writeFileSync(lockPath, '{}', 'utf8');
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lockPath, old, old);

  const store = new StateStore(dataDir, { writerLease: true });
  store.load();
  const event = store.appendEvent('after_stale_lock');
  assert.equal(event.seq, 1);
  assert.equal(fs.existsSync(lockPath), false);
  assert.equal(fs.existsSync(path.join(dataDir, 'state.owner.json')), true);
  store.releaseWriterLease();
});

test('两个进程同时打开同一 Store 时，至少不会产生重复序号或静默覆盖', async () => {
  const dir = tempDir('mdc-multiprocess-');
  const dataDir = path.join(dir, 'data');
  const seed = new StateStore(dataDir);
  seed.load();
  seed.releaseWriterLease();

  const childFile = path.join(dir, 'writer.js');
  fs.writeFileSync(childFile, `
const { StateStore } = require(${JSON.stringify(path.join(process.cwd(), 'dist', 'src', 'core', 'store.js'))});
const store = new StateStore(${JSON.stringify(dataDir)}, { writerLease: true });
try {
  store.load();
} catch (error) {
  process.stdout.write(JSON.stringify({ pid: process.pid, ok: 0, errors: ['load:' + error.name + ':' + error.message] }));
  process.exit(0);
}
const ready = ${JSON.stringify(path.join(dir, 'ready'))} + '-' + process.pid;
require('fs').writeFileSync(ready, '1');
const go = ${JSON.stringify(path.join(dir, 'go'))};
while (!require('fs').existsSync(go)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
const result = { pid: process.pid, ok: 0, errors: [] };
for (let i = 0; i < 10; i += 1) {
  try { store.appendEvent('child_event', { data: { pid: process.pid, i } }); result.ok += 1; }
  catch (error) { result.errors.push(error.name + ':' + error.message); }
}
process.stdout.write(JSON.stringify(result));
`, 'utf8');

  const run = () => new Promise<any>((resolve) => {
    const child = spawn(process.execPath, [childFile], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('close', () => resolve({ out, err }));
  });

  const first = run();
  const second = run();
  for (let i = 0; i < 100 && fs.readdirSync(dir).filter((name) => name.startsWith('ready-')).length < 2; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  fs.writeFileSync(path.join(dir, 'go'), '1', 'utf8');
  const results = await Promise.all([first, second]);
  const parsed = results.map((result) => JSON.parse(result.out));
  const events = eventLines(dataDir);
  const seqs = events.map((event) => event.seq);
  assert.equal(new Set(seqs).size, seqs.length, 'event sequence must be unique');
  assert.deepEqual(seqs, Array.from({ length: seqs.length }, (_, i) => i + 1), 'event sequence must be contiguous');
  assert.ok(parsed.some((result) => result.ok > 0), 'at least one process must commit');
  assert.ok(parsed.some((result) => result.errors.length > 0), 'stale concurrent writer must fail explicitly');
});
