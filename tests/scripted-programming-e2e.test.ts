import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer } from '../src/server';
import { tempDir } from './helpers';

test('V1.2 scripted programming E2E creates tasks, writes a real file, runs acceptance, and exposes matching diff', async () => {
  const dir = tempDir();
  const root = path.join(dir, 'repo');
  fs.mkdirSync(path.join(root, 'test'), { recursive: true });
  fs.writeFileSync(path.join(root, 'app.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(root, 'test', 'app.test.js'), "const test=require('node:test');const assert=require('node:assert/strict');assert.equal(require('../app'), 2);\n");
  execFileSync('git', ['init', root], { stdio: 'ignore' });
  execFileSync('git', ['-C', root, 'config', 'user.email', 'test@example.invalid']);
  execFileSync('git', ['-C', root, 'config', 'user.name', 'Test']);
  execFileSync('git', ['-C', root, 'add', '.']);
  execFileSync('git', ['-C', root, 'commit', '-m', 'seed'], { stdio: 'ignore' });
  const server = await startServer({ port: 0, baseDir: dir, dataDir: path.join(dir, 'data'), allowScriptedOrchestrator: true });
  const project = server.store.createProject({ name: 'scripted-e2e', rootPath: root, baseBranch: 'master' });
  try {
    const planResponse = await fetch(`${server.url}/api/planner/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project.id, goal: '修改 app.js' }) });
    assert.equal(planResponse.status, 201);
    const planned = await planResponse.json() as any;
    assert.ok(planned.tasks.some((task: any) => task.fileClaims.includes('app.js')));
    const runResponse = await fetch(`${server.url}/api/orchestrator/runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project.id, goal: '修改 app.js', testMode: true, plannerMode: 'rules', reviewerMode: 'deterministic', payloads: { 'app.js': 'module.exports = 2;\n' } }) });
    assert.equal(runResponse.status, 202);
    const run = await runResponse.json() as any;
    let finalRun: any;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const current = await fetch(`${server.url}/api/orchestrator/runs/${run.runId}`).then((response) => response.json()) as any;
      finalRun = current.run;
      if (['completed', 'failed', 'blocked', 'cancelled'].includes(current.run?.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const state = await fetch(`${server.url}/api/state`).then((response) => response.json()) as any;
    assert.ok(state.tasks.some((task: any) => task.projectId === project.id));
    const integration = state.workspaces.find((workspace: any) => workspace.projectId === project.id && !workspace.taskId);
    assert.ok(integration?.path, JSON.stringify(finalRun));
    assert.equal(fs.readFileSync(path.join(integration.path, 'app.js'), 'utf8').replace(/\r\n/g, '\n'), 'module.exports = 2;\n');
    const integrationDiff = execFileSync('git', ['-C', integration.path, 'diff', 'HEAD^', 'HEAD', '--', 'app.js'], { encoding: 'utf8' });
    assert.match(integrationDiff, /\+module\.exports = 2/);
    const workspaceFile = await fetch(`${server.url}/api/projects/${project.id}/file?path=app.js`).then((response) => response.json()) as any;
    assert.match(workspaceFile.content, /module\.exports = 2/);
    const workspaceDiff = await fetch(`${server.url}/api/projects/${project.id}/diff`).then((response) => response.json()) as any;
    assert.match(workspaceDiff.files.find((file: any) => file.path === 'app.js').diff, /\+module\.exports = 2/);
  } finally {
    await server.close().catch(() => undefined);
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows handles may linger */ }
  }
});
