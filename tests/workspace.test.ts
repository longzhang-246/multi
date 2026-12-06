import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { WorkspaceManager } from '../src/core/workspace';
import { verifyChangedFiles } from '../src/core/test-runner';
import { AgentRuntime } from '../src/core/agent-runtime';
import { ScriptedProvider } from '../src/core/providers/scripted';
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

test('声明的新测试可写，已有测试仍受保护', () => {
  const dir = tempDir();
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  initRepo(repo);
  const store = createStore(dir);
  const project = store.createProject({ name: 'P', rootPath: repo, baseBranch: 'main' });
  const task = store.createTask(makeTask(project.id, { fileClaims: ['tests/new.test.js', 'tests/a.test.js'] }));
  const manager = new WorkspaceManager(path.join(dir, 'workspaces'));
  const workspace = manager.createTaskWorktree(project, task);
  try {
    manager.writeClaimedFile(workspace, 'tests/new.test.js', 'console.log("new test")');
    assert.equal(verifyChangedFiles(workspace, manager).violation, undefined);
    manager.writeClaimedFile(workspace, 'tests/a.test.js', 'console.log("changed test")');
    fs.writeFileSync(path.join(workspace.path, 'tests', 'other.test.js'), 'undeclared');
    const reason = verifyChangedFiles(workspace, manager).violation || '';
    assert.match(reason, /验收测试被修改: tests\/a.test.js/);
    assert.match(reason, /未声明文件: tests\/other.test.js/);
  } finally {
    manager.remove(workspace, repo);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('依赖任务启动前收到前置任务已提交的同一文件', async () => {
  const dir = tempDir();
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  initRepo(repo);
  const store = createStore(dir);
  const project = store.createProject({ name: 'P', rootPath: repo, baseBranch: 'main' });
  const manager = new WorkspaceManager(path.join(dir, 'workspaces'));
  const file = 'src/shared.js';
  const parent = store.createTask(makeTask(project.id, { status: 'Completed', fileClaims: [file] }));
  const parentWorkspace = manager.createTaskWorktree(project, parent);
  manager.writeClaimedFile(parentWorkspace, file, 'module.exports = "before";');
  const parentCommit = manager.commit(parentWorkspace, 'parent');
  store.addWorkspace(parentWorkspace);
  const child = store.createTask(makeTask(project.id, {
    dependsOn: [parent.id], fileClaims: [file], provider: 'scripted',
    acceptance: { file: process.execPath, args: ['--test'], display: 'node --test', expectedFiles: [file] },
    payload: { files: [{ path: file, content: 'module.exports = "after";' }] },
  }));
  class CheckingProvider extends ScriptedProvider {
    override async run(ctx: Parameters<ScriptedProvider['run']>[0]) {
      assert.match(fs.readFileSync(path.join(ctx.workspacePath, file), 'utf8'), /before/);
      return super.run(ctx);
    }
  }
  const runtime = new AgentRuntime(store, manager, {
    runsDir: path.join(dir, 'runs'),
    workspacesDir: manager.workspacesDir,
    providerFactory: () => new CheckingProvider(0),
  });
  try {
    const result = await runtime.execute(child, {
      id: 'dependency-test-agent', name: 'Worker', provider: 'scripted', role: 'worker',
      status: 'idle', createdAt: child.createdAt, updatedAt: child.updatedAt,
    }, new AbortController().signal);
    assert.equal(result.ok, true, result.summary);
    const childWorkspace = store.state.workspaces.find((item) => item.taskId === child.id)!;
    execFileSync('git', ['-C', childWorkspace.path, 'merge-base', '--is-ancestor', parentCommit, 'HEAD']);
    assert.match(fs.readFileSync(path.join(childWorkspace.path, file), 'utf8'), /after/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
