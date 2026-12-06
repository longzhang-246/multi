import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createStore, makeTask, tempDir } from './helpers';
import { WorkspaceManager } from '../src/core/workspace';

function initRepo(dir: string): void {
  const git = (args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'V2 Workspace']);
  git(['config', 'user.email', 'v2-workspace@test']);
  fs.writeFileSync(path.join(dir, 'README.md'), '# fixture\n');
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'init']);
}

test('V2 task branches are semantic and dirty project workspace is protected', () => {
  const dir = tempDir();
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  initRepo(repo);
  try {
    const store = createStore(dir);
    const project = store.createProject({ name: 'P2', rootPath: repo, baseBranch: 'main' });
    const task = store.createTask(makeTask(project.id, { taskKey: 'data collection', fileClaims: ['src/a.js'] }));
    const manager = new WorkspaceManager(path.join(dir, 'workspaces'));
    const workspace = manager.createTaskWorktree(project, task);
    assert.match(workspace.branch, /^task\/data-collection-/);
    fs.writeFileSync(path.join(repo, 'README.md'), 'dirty user change\n', 'utf8');
    const second = store.createTask(makeTask(project.id, { taskKey: 'second', fileClaims: ['src/b.js'] }));
    assert.throws(() => manager.createTaskWorktree(project, second), /未提交修改/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
