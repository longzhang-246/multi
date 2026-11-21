import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { WorkspaceManager } from '../src/core/workspace';
import { verifyChangedFiles } from '../src/core/test-runner';
import { createStore, makeTask, tempDir } from './helpers';

function initRepo(dir: string): void {
  const git = (args: string[]) =>
    execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Test']);
  git(['config', 'user.email', 'test@local']);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{"scripts":{"test":"node --test"}}', 'utf8');
  fs.writeFileSync(path.join(dir, 'tests', 'a.test.js'), 'console.log("ok")', 'utf8');
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'init']);
}

test('Git worktree 隔离、声明写入与提交', () => {
  const dir = tempDir();
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  initRepo(repo);

  const store = createStore(dir);
  const project = store.createProject({ name: 'P', rootPath: repo, baseBranch: 'main' });
  const task = store.createTask(makeTask(project.id, { fileClaims: ['src/greet.js'] }));
  const manager = new WorkspaceManager(path.join(dir, 'workspaces'));
  const workspace = manager.createTaskWorktree(project, task);
  store.addWorkspace(workspace);

  manager.writeClaimedFile(workspace, 'src/greet.js', 'module.exports = 1;');
  assert.throws(() => manager.writeClaimedFile(workspace, 'src/other.js', 'x'), /未在任务声明/);

  const changes = manager.changedFiles(workspace.path);
  assert.deepEqual(changes, ['src/greet.js']);
  assert.equal(verifyChangedFiles(workspace, manager).violation, undefined);

  const commit = manager.commit(workspace, 'feat: greet');
  assert.match(commit, /^[0-9a-f]{7,40}$/);
  assert.equal(manager.changedFiles(workspace.path).length, 0);

  manager.remove(workspace, repo);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('未声明文件变更被验收规则拦截', () => {
  const dir = tempDir();
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  initRepo(repo);
  const store = createStore(dir);
  const project = store.createProject({ name: 'P', rootPath: repo, baseBranch: 'main' });
  const task = store.createTask(makeTask(project.id, { fileClaims: ['src/greet.js'] }));
  const manager = new WorkspaceManager(path.join(dir, 'workspaces'));
  const workspace = manager.createTaskWorktree(project, task);
  store.addWorkspace(workspace);

  fs.mkdirSync(path.join(workspace.path, 'src'), { recursive: true });
  fs.writeFileSync(path.join(workspace.path, 'src', 'unclaimed.js'), 'x', 'utf8');
  const check = verifyChangedFiles(workspace, manager);
  assert.match(check.violation || '', /未声明文件/);

  manager.remove(workspace, repo);
  fs.rmSync(dir, { recursive: true, force: true });
});
