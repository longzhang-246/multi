import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer } from '../src/server';
import { StateStore } from '../src/core/store';

function setupProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui05-p203-'));
  const root = path.join(dir, 'project'); fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(root, 'app.js'), 'module.exports=1;\n');
  fs.writeFileSync(path.join(root, 'tests', 'smoke.test.js'), "const test=require('node:test');const assert=require('node:assert/strict');test('ok',()=>assert.equal(1,1));\n");
  for (const args of [['init','-q','-b','main'],['config','user.name','p'],['config','user.email','p@local'],['add','-A'],['commit','-qm','base']]) execFileSync('git', ['-C', root, ...args], { stdio:'ignore' });
  const dataDir = path.join(dir, 'data'); const store = new StateStore(dataDir); store.load();
  const project = store.createProject({ name: 'manual', rootPath: root, baseBranch: 'main' });
  return { dir, root, dataDir, project };
}
async function waitFor(fn: () => Promise<boolean>, timeout = 20000) { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; }

test('P2-03B approved manual plan creates real Run, materializes edited Task and completes', async () => {
  const { dir, root, dataDir, project } = setupProject();
  const server = await startServer({ port: 0, allowScriptedOrchestrator: true, baseDir: dir, dataDir, dashboardDir: path.join(process.cwd(), 'dashboard') });
  try {
    const acceptance = { file: process.execPath, args: ['--test', 'tests/smoke.test.js'], display: 'node --test tests/smoke.test.js', timeoutMs: 30000 };
    const plan = { id: 'manual-plan', projectId: project.id, goal: 'manual execution', summary: 'manual', assumptions: [], risks: [], scan: { rootPath: root, branch: 'main', files: [], languages: [], packageScripts: {} }, tasks: [{ key: 'work-1', title: 'manual edited task', description: 'edited by user', role: 'worker', provider: 'scripted', dependsOn: [], fileClaims: ['src/add.js'], acceptance, payload: { files: [{ path: 'src/add.js', content: 'module.exports=1;\n' }] } }], createdAt: new Date().toISOString(), aiBacked: false, maxRepairCycles: 1 };
    const created = await (await fetch(`${server.url}/api/manual/plans`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project.id, goal: plan.goal, plan }) })).json() as any;
    const id = created.plan.id;
    await fetch(`${server.url}/api/manual/plans/${id}/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    await fetch(`${server.url}/api/manual/plans/${id}/tasks/work-1/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const executed = await (await fetch(`${server.url}/api/manual/plans/${id}/execute`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ testMode: true }) })).json() as any;
    assert.ok(executed.runId);
    const duplicate = await (await fetch(`${server.url}/api/manual/plans/${id}/execute`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ testMode: true }) })).json() as any;
    assert.equal(duplicate.runId, executed.runId);
    assert.equal(duplicate.idempotent, true);
    const ok = await waitFor(async () => {
      const state = await (await fetch(`${server.url}/api/state`)).json() as any;
      const task = (state.tasks || []).find((item: any) => item.title === 'manual edited task');
      return Boolean(task && ['Completed', 'Failed', 'Blocked'].includes(task.status));
    });
    assert.equal(ok, true);
    const state = await (await fetch(`${server.url}/api/state`)).json() as any;
    const task = (state.tasks || []).find((item: any) => item.title === 'manual edited task');
    assert.ok(task, 'edited task must be materialized');
    assert.equal(task.status, 'Completed', JSON.stringify(task));
    assert.equal(task.orchestrationId, executed.runId);
    assert.ok(state.runs.some((run: any) => run.taskId === task.id && run.status === 'completed'));
  } finally { server.server.closeAllConnections(); await server.close(); }
});
