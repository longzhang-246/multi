import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IpcChannelState } from '../src/core/worker/ipc-channel';

test('IPC：heartbeat 与 task 各自 sequence，不互相覆盖', () => {
  const ipc = new IpcChannelState();
  assert.equal(ipc.accept({ type: 'heartbeat', channel: 'heartbeat', sequence: 1 }).accepted, true);
  assert.equal(ipc.accept({ type: 'task.result', channel: 'task', sequence: 1, requestId: 'r1', taskId: 't1' }).accepted, true);
  assert.equal(ipc.accept({ type: 'heartbeat', channel: 'heartbeat', sequence: 2 }).accepted, true);
});

test('IPC：重复 task.result 只接受一次', () => {
  const ipc = new IpcChannelState();
  assert.equal(ipc.accept({ type: 'task.result', channel: 'task', sequence: 1, requestId: 'r1', taskId: 't1' }).accepted, true);
  const second = ipc.accept({ type: 'task.result', channel: 'task', sequence: 2, requestId: 'r1', taskId: 't1' });
  assert.equal(second.accepted, false);
  assert.equal(second.duplicate, true);
});

test('IPC：终态后 heartbeat/progress 不覆盖', () => {
  const ipc = new IpcChannelState();
  ipc.accept({ type: 'task.result', channel: 'task', sequence: 1, requestId: 'r1', taskId: 't1' });
  assert.equal(ipc.accept({ type: 'heartbeat', channel: 'heartbeat', sequence: 9, taskId: 't1' }).accepted, false);
  assert.equal(ipc.accept({ type: 'task.progress', channel: 'task', sequence: 2, taskId: 't1' }).accepted, false);
});

test('IPC：同通道乱序消息拒绝', () => {
  const ipc = new IpcChannelState();
  assert.equal(ipc.accept({ type: 'phase', channel: 'control', sequence: 2 }).accepted, true);
  const stale = ipc.accept({ type: 'phase', channel: 'control', sequence: 1 });
  assert.equal(stale.accepted, false);
  assert.equal(stale.stale, true);
});
