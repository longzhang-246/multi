import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ProjectLogStore } from '../src/core/project-log';
import { LogConsistencyGuard, LogPersistenceError } from '../src/core/log-consistency';

function initRepo(): { dir: string; commit: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-consistency-git-'));
  execFileSync('git', ['init'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'test'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });
  return { dir, commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim() };
}

test('日志失败：关键审计写失败抛 LogPersistenceError，不静默', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-consistency-'));
  const store = new ProjectLogStore(dir, 'p');
  const guard = new LogConsistencyGuard(store, dir);
  const eventPath = path.join(dir, 'projects', 'p', 'events.jsonl');
  fs.mkdirSync(eventPath);
  assert.throws(() => guard.persistCritical('t1', { type: 'task.completed' }), LogPersistenceError);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('对账：日志 + Git + 文件一致才 Completed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-consistency-'));
  const repo = initRepo();
  const store = new ProjectLogStore(dir, 'p');
  const guard = new LogConsistencyGuard(store, dir);
  guard.persistCritical('t1', { type: 'task.completed', data: { commit: repo.commit } });
  const result = guard.reconcile({ taskId: 't1', expectedCommit: repo.commit, worktreePath: repo.dir, expectedFiles: ['a.txt'] });
  assert.equal(result.truth, 'Completed');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(repo.dir, { recursive: true, force: true });
});

test('对账：日志 commit 与 Git HEAD 不一致，进入 RECONCILIATION_REQUIRED', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-consistency-'));
  const repo = initRepo();
  const store = new ProjectLogStore(dir, 'p');
  const guard = new LogConsistencyGuard(store, dir);
  guard.persistCritical('t1', { type: 'task.completed', data: { commit: 'deadbeef' } });
  const result = guard.reconcile({ taskId: 't1', expectedCommit: repo.commit, worktreePath: repo.dir });
  assert.equal(result.truth, 'RECONCILIATION_REQUIRED');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(repo.dir, { recursive: true, force: true });
});

test('对账：无日志无 Git 证据，OUTCOME_UNKNOWN，不重放', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-consistency-'));
  const guard = new LogConsistencyGuard(new ProjectLogStore(dir, 'p'), dir);
  const result = guard.reconcile({ taskId: 'missing' });
  assert.equal(result.truth, 'OUTCOME_UNKNOWN');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('集成幂等：同一 task+commit 第二次不执行', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-consistency-'));
  const guard = new LogConsistencyGuard(new ProjectLogStore(dir, 'p'), dir);
  const first = guard.claimIntegration('t1', 'abc');
  const second = guard.claimIntegration('t1', 'abc');
  assert.equal(first.claimed, true);
  assert.equal(second.claimed, false);
  assert.throws(() => guard.claimIntegration('t1', 'def'), /different commit/);
  fs.rmSync(dir, { recursive: true, force: true });
});
