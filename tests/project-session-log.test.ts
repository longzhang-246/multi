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
  assert.ok(files.includes('session-001.jsonl'));
  const text = fs.readFileSync(path.join(dir, 'sessions', 'project-a', 'session-001.jsonl'), 'utf8');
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
  assert.equal(summary.sessionId, 'session-002');
  assert.equal(summary.previousSessionId, 'session-001');
  assert.ok(fs.existsSync(path.join(dir, 'sessions', 'project-a', 'session-001.jsonl')));
  fs.rmSync(dir, { recursive: true, force: true });
});
