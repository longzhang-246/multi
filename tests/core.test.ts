import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { assertTransition, canTransition } from '../src/core/state-machine';
import { SecurityError, classifyCommand, normalizeClaimPath, redactSecrets, resolveInside } from '../src/core/security';
import { StateStore } from '../src/core/store';
import { createStore, makeTask, tempDir } from './helpers';

test('合法状态转换通过', () => {
  assert.equal(canTransition('Pending', 'Ready'), true);
  assert.equal(canTransition('Ready', 'Running'), true);
  assert.equal(canTransition('Running', 'Review'), true);
  assert.equal(canTransition('Review', 'Completed'), true);
  assert.doesNotThrow(() => assertTransition('Retrying', 'Ready'));
});

test('非法状态转换被拒绝', () => {
  assert.equal(canTransition('Completed', 'Running'), false);
  assert.throws(() => assertTransition('Completed', 'Running'), /非法任务状态转换/);
  assert.throws(() => assertTransition('Pending', 'Completed'), /非法任务状态转换/);
});

test('路径穿越与绝对路径被拒绝', () => {
  const root = tempDir();
  assert.throws(() => normalizeClaimPath('../secret.txt'), SecurityError);
  assert.throws(() => normalizeClaimPath('C:\\Windows\\system.ini'), SecurityError);
  assert.throws(() => resolveInside(root, 'a/../../b.txt'), SecurityError);
  assert.equal(normalizeClaimPath('./src/./a.js'), 'src/a.js');
  fs.rmSync(root, { recursive: true, force: true });
});

test('危险命令与未授权可执行文件被拒绝', () => {
  assert.equal(classifyCommand({ file: 'node', args: ['--test', 'x.test.js'] }).allowed, true);
  assert.equal(classifyCommand({ file: 'powershell', args: ['-Command', 'rm -rf C:\\x'] }).allowed, false);
  assert.equal(classifyCommand({ file: 'node', args: ['-e', 'process.exit(0)'] }).requiresApproval, true);
  assert.equal(classifyCommand({ file: 'bash', args: ['-c', 'echo x'] }).allowed, false);
  assert.equal(classifyCommand({ file: 'git', args: ['push'] }).requiresApproval, true);
});

test('日志脱敏不保留明文 Key', () => {
  const text = redactSecrets('Authorization: Bearer sk-abcdefghijklmnop api_key=secret123');
  assert.equal(text.includes('sk-abcdefghijklmnop'), false);
  assert.equal(text.includes('secret123'), false);
  assert.equal(text.includes('REDACTED'), true);
  assert.equal(redactSecrets('task-task-event'), 'task-task-event');
});

test('Store 原子写与重新加载', () => {
  const dir = tempDir();
  const store = createStore(dir);
  const project = store.createProject({ name: 'P', rootPath: dir, baseBranch: 'main' });
  const task = store.createTask(makeTask(project.id));
  store.appendEvent('custom_event', { taskId: task.id, data: { ok: true } });

  const reopened = new StateStore(path.join(dir, 'data'));
  reopened.load();
  assert.equal(reopened.getProject(project.id)?.name, 'P');
  assert.equal(reopened.getTask(task.id)?.title, '测试任务');
  assert.ok(reopened.state.lastEventSeq >= 3);
  assert.ok(fs.existsSync(path.join(dir, 'data', 'state.json')));
  assert.ok(reopened.readEvents(0).some((event) => event.type === 'custom_event'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('任务去重：同 key + hash 返回原任务', () => {
  const dir = tempDir();
  const store = createStore(dir);
  const project = store.createProject({ name: 'P', rootPath: dir, baseBranch: 'main' });
  const task = makeTask(project.id, { taskKey: 'same', inputHash: 'same-hash' });
  const first = store.createTask(task);
  const second = store.createTask({ ...task, id: 'different-id' });
  assert.equal(second.id, first.id);
  assert.equal(store.listTasks(project.id).length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('非法状态转换不会写入 Store', () => {
  const dir = tempDir();
  const store = createStore(dir);
  const project = store.createProject({ name: 'P', rootPath: dir, baseBranch: 'main' });
  const task = store.createTask(makeTask(project.id));
  store.setTaskStatus(task.id, 'Ready');
  store.setTaskStatus(task.id, 'Running');
  store.setTaskStatus(task.id, 'Review');
  store.setTaskStatus(task.id, 'Completed');
  assert.throws(() => store.setTaskStatus(task.id, 'Running'), /非法任务状态转换/);
  assert.equal(store.getTask(task.id)?.status, 'Completed');
  fs.rmSync(dir, { recursive: true, force: true });
});
