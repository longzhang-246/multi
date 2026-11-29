import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer } from '../src/server';
import { tempDir } from './helpers';

test('V1.2 workspace APIs expose real project files and Git diff with path isolation', async () => {
  const dir = tempDir();
  const projectRoot = path.join(dir, 'project');
  fs.mkdirSync(projectRoot, { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'app.js'), 'module.exports = 1;\n');
  execFileSync('git', ['init', projectRoot], { stdio: 'ignore' });
  execFileSync('git', ['-C', projectRoot, 'add', 'app.js']);
  execFileSync('git', ['-C', projectRoot, 'commit', '-m', 'seed'], {
    stdio: 'ignore',
    env: { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' },
  });
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data') });
  const project = server.store.createProject({ name: 'workspace-e2e', rootPath: projectRoot, baseBranch: 'master' });
  try {
    const files = await fetch(`${server.url}/api/projects/${project.id}/files`).then((response) => response.json()) as any;
    assert.equal(files.files.some((file: any) => file.path === 'app.js'), true);
    const file = await fetch(`${server.url}/api/projects/${project.id}/file?path=app.js`).then((response) => response.json()) as any;
    assert.match(file.content, /module\.exports = 1/);
    fs.writeFileSync(path.join(projectRoot, 'app.js'), 'module.exports = 2;\n');
    const diff = await fetch(`${server.url}/api/projects/${project.id}/diff`).then((response) => response.json()) as any;
    assert.equal(diff.files.length, 1);
    assert.match(diff.files[0].diff, /-module\.exports = 1/);
    assert.match(diff.files[0].diff, /\+module\.exports = 2/);
    const traversal = await fetch(`${server.url}/api/projects/${project.id}/file?path=../secret`).then((response) => response.json()) as any;
    assert.equal(traversal.error, 'invalid path');
  } finally {
    await server.close().catch(() => undefined);
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows handles may linger */ }
  }
});
