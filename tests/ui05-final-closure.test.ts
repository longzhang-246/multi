import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { SettingsCenter } from '../src/core/settings-center';
import { StateStore } from '../src/core/store';
import type { AgentRole } from '../src/core/types';

const evidenceDir = process.env.UI05_FINAL_EVIDENCE;
function evidence(name: string, value: unknown) {
  if (!evidenceDir) return;
  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.writeFileSync(path.join(evidenceDir, name + '.json'), JSON.stringify(value, null, 2));
}

async function wait<T>(label: string, read: () => Promise<T | false>, timeout = 45000): Promise<T> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await read();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Timed out: ' + label);
}

test('UI-05 FINAL: real Scripted workers, approval revisions, DAG, controls and process restart', { timeout: 180000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui05-final-'));
  const rootPath = path.join(dir, 'project');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(rootPath);
  fs.writeFileSync(path.join(rootPath, 'smoke.test.js'), "require('node:test')('pass', () => {});\n");
  fs.writeFileSync(path.join(rootPath, 'fail.test.js'), "require('node:test')('fail', () => {throw Error('fixture rejection')});\n");
  for (const args of [['init','-q','-b','main'],['config','user.name','UI05'],['config','user.email','ui05@example.invalid'],['add','-A'],['commit','-qm','base']]) {
    execFileSync('git', ['-C', rootPath, ...args], { stdio: 'ignore' });
  }
  const options = { port: 0, baseDir: dir, dataDir, dashboardDir: path.resolve('dashboard'), scriptedOnly: { workerMode: true, fixPayloads: { 'Repair.js': 'module.exports = 2;\n' } } };
  let child: ChildProcess | undefined;
  let url = '';
  let processLog = '';
  async function launch() {
    const code = 'require(' + JSON.stringify(require.resolve('../src/server')) + ').startServer(' +
      JSON.stringify(options) + ').then(s => console.log("UI05_URL=" + s.url)).catch(e => {console.error(e);process.exit(1)});';
    child = spawn(process.execPath, ['-e', code], {
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
        USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
        MDC_SCRIPTED_DELAY_MS: '3000', MDC_SCRIPTED_TOKENS: '17' },
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let stdout = '';
    child.stdout!.on('data', (data) => { stdout += String(data); processLog += String(data); });
    child.stderr!.on('data', (data) => { processLog += String(data); });
    url = await wait('service URL', async () => {
      if (child?.exitCode != null) throw new Error(processLog);
      return /UI05_URL=(http:\/\/127\.0\.0\.1:\d+)/.exec(stdout)?.[1] || false;
    }, 10000);
    return child.pid;
  }
  async function cleanProject() {
    try {
      execFileSync('git', ['-C', rootPath, 'add', '-A'], { stdio: 'ignore' });
      execFileSync('git', ['-C', rootPath, 'status', '--porcelain'], { encoding: 'utf8' }).trim()
        ? execFileSync('git', ['-C', rootPath, '-c', 'user.name=UI05', '-c', 'user.email=ui05@example.invalid', 'commit', '-qm', 'task output checkpoint'], { stdio: 'ignore' })
        : undefined;
    } catch { /* keep test moving */ }
  }

  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }
  async function api(route: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', expected = 200) {
    const response = await fetch(url + '/api/' + route, {
      method, headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json() as any;
    assert.equal(response.status, expected, route + ' ' + JSON.stringify(data).slice(0, 1000));
    return data;
  }

  try {
    await launch();
    await stop();
    const store = new StateStore(dataDir);
    store.load();
    const project = store.createProject({ name: 'UI-05 fixture', rootPath, baseBranch: 'main' });
    const settings = new SettingsCenter(dataDir);
    const provider = settings.createProvider({ kind: 'scripted', name: 'UI05 Scripted' });
    const profiles = (['worker', 'worker', 'reviewer', 'tester'] as AgentRole[]).map((role, index) => {
      const agent = settings.createAgent({ name: ['Frontend', 'Backend', 'Reviewer', 'Tester'][index], role,
        providerId: provider.id, modelId: provider.models[0].id, capabilities: ['software-development'],
        permissions: ['project.read', 'file.read', 'file.write', 'git'] });
      settings.testAgent(agent.id);
      return settings.enableAgent(agent.id);
    });
    const insufficient = settings.createAgent({ name: 'Insufficient Scripted agent', role: 'worker', providerId: provider.id,
      modelId: provider.models[0].id, capabilities: ['software-development'], permissions: ['project.read', 'file.read'] });
    settings.testAgent(insufficient.id);
    settings.enableAgent(insufficient.id);
    const untested = settings.cloneAgent(profiles[0].id);
    const firstPid = await launch();
    const makeTask = (key: string, dependsOn: string[], profile = 0, failure = false) => {
      const file = key + '.js';
      const args = ['--test', failure ? 'fail.test.js' : 'smoke.test.js'];
      return { key, title: key, description: key, role: profiles[profile].role, provider: 'scripted',
        agentProfileId: profiles[profile].id, dependsOn, fileClaims: [file],
        acceptance: { file: process.execPath, args, display: 'node ' + args.join(' ') },
        payload: { files: [{ path: file, content: 'module.exports = 1;\n' }] } };
    };
    const create = async (goal: string, tasks: ReturnType<typeof makeTask>[]) => {
      const { plan } = await api('manual/plans', { projectId: project.id, goal, plan: { summary: goal, tasks } }, 'POST', 201);
      return 'manual/plans/' + plan.id;
    };
    const approve = async (plan: string, keys: string[]) => {
      await api(plan + '/approve', {});
      for (const key of keys) await api(plan + '/tasks/' + key + '/approve', {});
    };
    const workspace = (runId: string) => api('orchestrator/runs/' + runId + '/workspace');
    const control = (runId: string, action: string, task?: string) =>
      api('orchestrator/runs/' + runId + (task ? '/tasks/' + task : '') + '/' + action, {});
    const terminal = (id: string) => wait('terminal ' + id, async () => {
      const snapshot = await workspace(id);
      return ['completed', 'failed', 'cancelled'].includes(snapshot.run.status) && snapshot.run.finishedAt && snapshot;
    });

    if (process.env.UI05_FINAL_ELECTRON && evidenceDir) {
      const plan = await create('Electron UI-05 acceptance', [makeTask('Frontend UI', []), makeTask('Backend API', [], 1), makeTask('Review changes', ['Frontend UI', 'Backend API'], 2), makeTask('Test project', ['Review changes'], 3)]);
      const config = path.join(dir, 'electron.json');
      fs.writeFileSync(config, JSON.stringify({ url, evidence: path.resolve(evidenceDir), profile: path.join(dir, 'profile'), planId: plan.split('/').at(-1) }));
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const electron = spawn(require('electron') as string, [path.resolve('scripts/ui-05-final-electron.js'), config], { env, stdio: 'inherit' });
      const timer = setTimeout(() => electron.kill(), 90000);
      try {
        const [code] = await once(electron, 'exit');
        assert.equal(code, 0, 'Electron acceptance');
      } finally { clearTimeout(timer); }
      return;
    }

    await t.test('invalid Scripted agent assignments are blocked before Run creation', async () => {
      const invalid = async (profileId: string) => api('manual/plans', {
        projectId: project.id, goal: 'Invalid assignment', plan: {
          summary: 'Invalid assignment', tasks: [{ ...makeTask('Invalid', []), agentProfileId: profileId }],
        },
      }, 'POST', 400);
      const noPermissions = await invalid(insufficient.id);
      const noTest = await invalid(untested.id);
      assert.match(noPermissions.error, /缺少权限/);
      assert.match(noTest.error, /未启用/);
      const state = await api('workers');
      const runs = await api('orchestrator/runs');
      evidence('agent-permission-denials', { noPermissions, noTest, state, runs });
      assert.equal(runs.runs.length, 0);
    });

    await t.test('four assigned agents and A/B → C → D → E, with real overlapping PIDs', async () => {
      const draft = [makeTask('A', []), makeTask('B', [], 1), makeTask('C', ['A', 'B'], 2), makeTask('D', ['C'], 3), makeTask('E', ['D'])];
      const plan = await create('Parallel DAG', draft);
      await api(plan + '/execute', {}, 'POST', 409);
      await approve(plan, ['A', 'B', 'C', 'D', 'E']);
      const before = (await api(plan)).plan;
      const revised = (await api(plan, { version: 1, reason: 'Clarify last task', tasks: before.versions[0].tasks.map((item: any) =>
        item.key === 'E' ? { ...item, title: 'E revised' } : item) }, 'PATCH')).plan;
      assert.equal(revised.currentVersion, 2);
      assert.equal(revised.status, 'draft');
      assert.deepEqual(revised.versions[1].tasks.map((item: any) => item.approvalStatus), ['approved', 'approved', 'approved', 'approved', 'pending']);
      await api(plan + '/execute', {}, 'POST', 409);
      await api(plan + '/approve', {});
      await api(plan + '/tasks/E/reject', {});
      await api(plan + '/execute', {}, 'POST', 409);
      await api(plan + '/tasks/E/approve', {});
      const responses = await Promise.all(Array.from({ length: 5 }, async () => {
        const response = await fetch(url + '/api/' + plan + '/execute', { method: 'POST', body: '{}' });
        return { ...(await response.json() as any), status: response.status };
      }));
      assert.deepEqual(responses.map((item) => item.status).sort(), [200, 200, 200, 200, 202]);
      const runId = responses[0].runId;
      assert.ok(responses.every((item) => item.runId === runId));
      const result = await terminal(runId);
      evidence('dag-and-approvals', { result, plan: (await api(plan)).plan, requests: responses.map(({ status, runId }) => ({ status, runId })) });
      assert.equal(result.run.status, 'completed', JSON.stringify(result.run.reportSummary));
      assert.equal(result.workers.length, 5);
      const byTask = (title: string) => result.workers.find((worker: any) => worker.taskId === result.tasks.find((task: any) => task.title === title)?.id);
      const workers = ['A', 'B', 'C', 'D', 'E revised'].map(byTask);
      assert.deepEqual(workers.map((worker: any) => worker.agentProfileId), [0, 1, 2, 3, 0].map((index) => profiles[index].id));
      assert.ok(workers.every((worker: any) => worker.provider === 'scripted' && worker.agentPermissions.includes('git') && worker.model === provider.models[0].modelId && worker.status === 'success'));
      const [a, b, c, d, e] = workers;
      assert.notEqual(a.pid, b.pid);
      assert.equal(Math.max(...result.events.filter((event: any) => event.type === 'task_launched').map((event: any) => event.data.concurrency)), 2);
      assert.ok(a.startedAt < b.endedAt && b.startedAt < a.endedAt);
      assert.ok(a.endedAt <= c.startedAt && b.endedAt <= c.startedAt && c.endedAt <= d.startedAt && d.endedAt <= e.startedAt);
    });

    await t.test('failed dependency blocks downstream workers', async () => {
      await cleanProject();
      const plan = await create('Failure DAG', [makeTask('FailA', [], 0, true), makeTask('PassB', [], 1), makeTask('BlockedC', ['FailA', 'PassB']), makeTask('BlockedD', ['BlockedC']), makeTask('BlockedE', ['BlockedD'])]);
      await approve(plan, ['FailA', 'PassB', 'BlockedC', 'BlockedD', 'BlockedE']);
      const { runId } = await api(plan + '/execute', {}, 'POST', 202);
      const result = await terminal(runId);
      evidence('dag-failed', result);
      assert.equal(result.run.status, 'failed');
      assert.equal(result.tasks.find((task: any) => task.title === 'FailA').status, 'Failed');
      const blocked = result.tasks.filter((task: any) => task.title.startsWith('Blocked'));
      assert.equal(blocked.length, 3);
      assert.ok(blocked.every((task: any) => task.status === 'Blocked' && !result.workers.some((worker: any) => worker.taskId === task.id)));
    });

    await t.test('Review rejection waits for explicit Fixer approval, then re-review and integration', async () => {
      await cleanProject();
      const task = makeTask('Repair', []);
      task.payload.files[0].content = "const password = 'admin123';\nmodule.exports = 1;\n";
      const plan = await create('Review and repair', [task]);
      await approve(plan, ['Repair']);
      const { runId } = await api(plan + '/execute', {}, 'POST', 202);
      const pending = await wait('Fixer approval', async () => {
        const state = await workspace(runId);
        return state.approvals.some((item: any) => item.status === 'pending') && state;
      });
      const fix = pending.tasks.find((item: any) => item.role === 'fixer');
      const approval = pending.approvals.find((item: any) => item.taskId === fix.id);
      assert.equal(approval.status, 'pending');
      assert.ok(pending.reviews.some((review: any) => review.approved === false && review.taskId === fix.parentTaskId));
      assert.ok(!pending.workers.some((worker: any) => worker.taskId === fix.id));
      await api('rules/approvals/' + approval.approvalId + '/approve', {});
      const result = await terminal(runId);
      evidence('review-fixer-integrator', { pending, result });
      assert.equal(result.run.status, 'completed', JSON.stringify(result.run.reportSummary));
      assert.ok(result.workers.some((worker: any) => worker.taskId === fix.id && worker.status === 'success' && worker.agentProfileId === profiles[0].id));
      assert.ok(result.reviews.some((review: any) => review.taskId === fix.id && review.approved === true));
      assert.ok(result.run.reportSummary.integration.passed);
    });

    await t.test('task pause/resume/cancel and run pause/resume/cancel', async () => {
      await cleanProject();
      const plan = await create('Controls', [makeTask('ControlA', []), makeTask('ControlB', [], 1), makeTask('ControlC', ['ControlA', 'ControlB'])]);
      await approve(plan, ['ControlA', 'ControlB', 'ControlC']);
      const { runId } = await api(plan + '/execute', {}, 'POST', 202);
      const steps = [];
      const start = await wait('2 active workers', async () => { const value = await workspace(runId); return value.workers.filter((item: any) => item.status === 'running').length === 2 && value; });
      const a = start.tasks.find((item: any) => item.title === 'ControlA').id;
      const b = start.tasks.find((item: any) => item.title === 'ControlB').id;
      const c = start.tasks.find((item: any) => item.title === 'ControlC').id;
      const getWorker = (state: any, id: string) => state.workers.find((item: any) => item.taskId === id);
      await control(runId, 'pause', a);
      const taskPaused = await workspace(runId); steps.push(taskPaused);
      assert.equal(getWorker(taskPaused, a).status, 'paused');
      assert.equal(getWorker(taskPaused, b).status, 'running');
      await control(runId, 'resume', a);
      const taskResumed = await workspace(runId); steps.push(taskResumed);
      assert.equal(getWorker(taskResumed, a).workerId, getWorker(taskPaused, a).workerId);
      await control(runId, 'cancel', b);
      await control(runId, 'pause');
      const paused = await workspace(runId); steps.push(paused);
      assert.equal(paused.run.status, 'paused');
      assert.equal(getWorker(paused, a).status, 'paused');
      assert.equal(paused.workers.length, 2);
      assert.ok(paused.checkpoints.some((checkpoint: any) => checkpoint.taskId === a && checkpoint.phase === 'paused' && checkpoint.gitHead));
      await control(runId, 'resume');
      const resumed = await workspace(runId); steps.push(resumed);
      assert.equal(resumed.run.status, 'running');
      assert.equal(getWorker(resumed, a).status, 'running');
      await control(runId, 'cancel');
      const result = await terminal(runId); steps.push(result);
      evidence('run-task-controls', steps);
      assert.equal(result.run.status, 'cancelled');
      assert.equal(result.tasks.find((item: any) => item.id === b).status, 'Cancelled');
      assert.equal(result.tasks.find((item: any) => item.id === c).status, 'Cancelled');
      assert.equal(result.workers.length, 2);
      assert.ok(result.attempts.every((attempt: any) => attempt.status === 'cancelled'));
    });

    await t.test('forced restart, same dataDir and Run, completed work and usage preserved', async () => {
      await cleanProject();
      const plan = await create('Restart', [makeTask('RestartA', []), makeTask('RestartB', ['RestartA'], 1), makeTask('RestartC', ['RestartB'], 2)]);
      await approve(plan, ['RestartA', 'RestartB', 'RestartC']);
      const { runId } = await api(plan + '/execute', {}, 'POST', 202);
      const running = await wait('first completed and second running', async () => {
        const value = await workspace(runId);
        const a = value.tasks.find((item: any) => item.title === 'RestartA');
        const b = value.tasks.find((item: any) => item.title === 'RestartB');
        return a?.status === 'Completed' && value.workers.some((worker: any) => worker.taskId === b?.id && worker.status === 'running') && value;
      });
      assert.equal(running.workers.length, 2);
      await control(runId, 'pause');
      const before = await workspace(runId);
      const prior = (await api(plan)).plan;
      const edit = (tasks: any[]) => api(plan, { version: prior.currentVersion, tasks, reason: 'Revise only unstarted work' }, 'PATCH');
      await edit(prior.versions.at(-1).tasks.map((task: any) => task.key === 'RestartC' ? { ...task, title: 'RestartC revised' } : task));
      await api('orchestrator/runs/' + runId + '/resume', {}, 'POST', 409);
      await approve(plan, ['RestartC']);
      const approval = (await api(plan)).plan;
      assert.equal(approval.currentVersion, 2);
      const beforeBudget = (await api('settings')).budget;
      await stop();
      const newPid = await launch();
      const assessment = await api('orchestrator/runs/' + runId + '/recovery');
      const interrupted = await workspace(runId);
      evidence('restart', { firstPid, newPid, before, assessment, interrupted, approval });
      assert.notEqual(firstPid, newPid);
      assert.equal(interrupted.run.status, 'interrupted');
      const afterPlan = (await api(plan)).plan;
      assert.deepEqual(afterPlan, approval);
      assert.deepEqual(interrupted.usage, before.usage);
      const afterBudget = (await api('settings')).budget;
      assert.deepEqual(afterBudget, beforeBudget);
      const recovery = await api('orchestrator/runs/' + runId + '/recover', { confirm: true }, 'POST', 202);
      const after = await terminal(runId);
      evidence('restart', { firstPid, newPid, before, assessment, interrupted, approval, recovery, after, beforeBudget, afterBudget });
      assert.equal(after.run.manualPlanVersion, 2);
      assert.ok(after.tasks.some((item: any) => item.title === 'RestartC revised' && item.status === 'Completed'));
      assert.equal(after.run.status, 'completed');
      assert.deepEqual(after.tasks.filter((item: any) => item.role !== 'integrator').map((item: any) => item.id).sort(), before.tasks.map((item: any) => item.id).sort());
      const a = before.tasks.find((item: any) => item.title === 'RestartA');
      assert.equal(after.workers.filter((item: any) => item.taskId === a.id).length, 1);
      assert.equal(new Set(after.workers.map((item: any) => item.workerId)).size, after.workers.length);
      assert.ok(before.usage.length);
      assert.ok(before.usage.every((entry: any) => after.usage.some((item: any) => item.id === entry.id)));
    });
  } finally {
    await stop();
    evidence(process.env.UI05_FINAL_ELECTRON ? 'electron-service-log' : 'service-process-log', processLog);
  }
});
