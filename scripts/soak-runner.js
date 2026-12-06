'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { performance, monitorEventLoopDelay } = require('node:perf_hooks');
const { startServer } = require('../dist/src/server');
const { StateStore } = require('../dist/src/core/store');

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const durationSec = Math.max(10, Number(arg('--duration', '7200')));
const intervalSec = Math.max(2, Number(arg('--interval', '60')));
const root = path.resolve(arg('--root', path.join('runs', `soak-${new Date().toISOString().replace(/[:.]/g, '-')}`)));
fs.mkdirSync(root, { recursive: true });
const statusPath = path.join(root, 'status.json');
const recordsPath = path.join(root, 'metrics.jsonl');
const eventsPath = path.join(root, 'events.jsonl');
fs.writeFileSync(path.join(process.cwd(), 'runs', 'soak-latest.txt'), root + '\n');
fs.writeFileSync(path.join(process.cwd(), 'runs', 'soak.pid'), String(process.pid));

const startedAt = new Date();
let server;
const state = {
  pid: process.pid, root, startedAt: startedAt.toISOString(), durationSec, intervalSec,
  status: 'starting', elapsedSec: 0, lastSampleAt: null, nextSampleAt: null,
  runsCreated: 0, runsCompleted: 0, runsFailed: 0, workersSeen: 0,
  pauseResumeCancel: 0, crashes: 0, restarts: 0,
  lastError: null, stoppedAt: null, lastCpu: process.cpuUsage(), lastAt: performance.now(),
};
const writeJson = (file, value) => {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
};
const event = (type, data = {}) => fs.appendFileSync(eventsPath, JSON.stringify({ at: new Date().toISOString(), type, ...data }) + '\n');
const status = () => { state.elapsedSec = Math.floor((Date.now() - startedAt.getTime()) / 1000); writeJson(statusPath, state); };
status();
const stopFile = path.join(root, 'STOP');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function git(cwd, a) { execFileSync('git', ['-C', cwd, ...a], { stdio: 'ignore', windowsHide: true }); }
function makeProject(dir) {
  const projectRoot = path.join(dir, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), projectRoot, { recursive: true });
  git(projectRoot, ['init', '-q', '-b', 'main']);
  git(projectRoot, ['config', 'user.name', 'Soak']);
  git(projectRoot, ['config', 'user.email', 'soak@local']);
  git(projectRoot, ['add', '-A']); git(projectRoot, ['commit', '-q', '-m', 'base']);
  return projectRoot;
}
async function req(url, options) {
  const res = await fetch(url, options);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}
async function waitRun(runId, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const r = await req(`${server.url}/api/orchestrator/runs/${runId}`);
    if (r.body.run && ['completed', 'failed', 'cancelled', 'timed_out', 'interrupted'].includes(r.body.run.status)) return r.body.run;
    await sleep(250);
  }
  throw new Error('run timeout ' + runId);
}
async function exerciseControl(projectId) {
  const created = await req(`${server.url}/api/workers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId, goal: 'soak lifecycle', fixture: true, mode: 'success', sleepMs: 15000 }) });
  if (created.status !== 202) throw new Error('control worker create ' + created.status);
  const id = created.body.worker.workerId;
  for (const action of ['pause', 'resume', 'cancel']) {
    const r = await req(`${server.url}/api/workers/${id}/${action}`, { method: 'POST' });
    if (r.status !== 200) throw new Error(`control ${action} ${r.status}`);
    await sleep(100);
  }
  state.pauseResumeCancel += 1;
}
async function exerciseCrash(projectId) {
  const created = await req(`${server.url}/api/workers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId, goal: 'soak crash', fixture: true, mode: 'crash' }) });
  if (created.status !== 202) throw new Error('crash worker create ' + created.status);
  const id = created.body.worker.workerId;
  for (let i = 0; i < 20; i += 1) {
    const r = await req(`${server.url}/api/workers/${id}`);
    if (r.body && ['abnormal_exit', 'failed', 'exited'].includes(r.body.status)) { state.crashes += 1; return; }
    await sleep(200);
  }
  throw new Error('crash worker did not exit');
}
async function sample() {
  const now = Date.now();
  const cpu = process.cpuUsage(state.lastCpu);
  const wallMs = Math.max(1, performance.now() - state.lastAt);
  state.lastCpu = process.cpuUsage(); state.lastAt = performance.now();
  const memory = process.memoryUsage();
  const workers = await req(`${server.url}/api/workers`).then((r) => r.body.workers || []).catch(() => []);
  const usage = await req(`${server.url}/api/usage?limit=1000`).then((r) => r.body.usage || []).catch(() => []);
  const elapsed = monitorEventLoopDelay({ resolution: 20 });
  elapsed.enable();
  await sleep(200);
  elapsed.disable();
  const row = {
    at: new Date(now).toISOString(), elapsedSec: Math.floor((now - startedAt.getTime()) / 1000),
    rssMb: Math.round(memory.rss / 1048576), heapUsedMb: Math.round(memory.heapUsed / 1048576),
    cpuPercent: Math.round(((cpu.user + cpu.system) / 1000 / wallMs) * 100),
    eventLoopMeanMs: Number((elapsed.mean / 1e6).toFixed(2)), eventLoopMaxMs: Number((elapsed.max / 1e6).toFixed(2)),
    workerCount: workers.length, runningWorkers: workers.filter((w) => w.status === 'running').length,
    successWorkers: workers.filter((w) => w.status === 'success').length,
    failedWorkers: workers.filter((w) => w.status === 'failed' || w.status === 'abnormal_exit').length,
    usageRecords: usage.length, totalTokens: usage.reduce((n, u) => n + Number(u.inputTokens || 0) + Number(u.outputTokens || 0), 0),
    costUsd: Number(usage.reduce((n, u) => n + (u.costUsd == null ? 0 : Number(u.costUsd)), 0).toFixed(6)),
    unknownUsage: usage.filter((u) => u.usageStatus === 'unknown').length,
    activeResources: process.getActiveResourcesInfo().length,
    runsCreated: state.runsCreated, runsCompleted: state.runsCompleted, runsFailed: state.runsFailed,
    pauseResumeCancel: state.pauseResumeCancel, crashes: state.crashes, restarts: state.restarts,
    lastError: state.lastError,
  };
  fs.appendFileSync(recordsPath, JSON.stringify(row) + '\n');
  state.lastSampleAt = row.at; state.nextSampleAt = new Date(now + intervalSec * 1000).toISOString();
  status();
}

async function main() {
  process.env.MDC_ALLOW_WORKER_FIXTURE = '1';
  process.env.MDC_ALLOW_SCRIPTED_ORCHESTRATOR = '1';
  const dataDir = path.join(root, 'data');
  const projectRoot = makeProject(root);
  const seed = new StateStore(dataDir); seed.load();
  const project = seed.createProject({ name: 'soak', rootPath: projectRoot, baseBranch: 'main' });
  server = await startServer({ port: 0, baseDir: root, dataDir });
  event('server_started', { url: server.url });
  state.status = 'running'; status();
  const cycles = Math.max(1, Math.floor(durationSec / Math.min(30, intervalSec)));
  let lastRestart = Date.now();
  for (let i = 0; i < cycles && !fs.existsSync(stopFile); i += 1) {
    const cycleStart = Date.now();
    try {
      const created = await req(`${server.url}/api/workers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        projectId: project.id,
        goal: '实现 src/add.js；实现 src/multiply.js',
        provider: 'scripted', concurrency: 2,
        payloads: {
          'src/add.js': "'use strict';\nmodule.exports={add:(a,b)=>a+b};\n",
          'src/multiply.js': "'use strict';\nmodule.exports={multiply:(a,b)=>a*b};\n",
        },
      }) });
      if (created.status !== 202) throw new Error('run create ' + created.status);
      state.runsCreated += 1;
      const done = await waitRun(created.body.runId);
      if (done.status === 'completed') state.runsCompleted += 1; else { state.runsFailed += 1; state.lastError = done.blockedReason || done.status; }
      const workers = (await req(`${server.url}/api/workers`)).body.workers || [];
      state.workersSeen = Math.max(state.workersSeen, workers.length);
      if (i % 3 === 0) await exerciseControl(project.id);
      if (i % 7 === 3) await exerciseCrash(project.id);
      if (Date.now() - lastRestart > 20 * 60 * 1000) {
        await server.close(); server = await startServer({ port: 0, baseDir: root, dataDir });
        state.restarts += 1; lastRestart = Date.now();
        const history = await req(`${server.url}/api/workers`);
        if (history.status !== 200) throw new Error('restart history query failed');
        event('server_restarted', { url: server.url, workers: (history.body.workers || []).length });
      }
      event('cycle_ok', { cycle: i, runId: created.body.runId, status: done.status, workers: workers.length });
    } catch (error) {
      state.lastError = error.message; state.runsFailed += 1;
      event('cycle_error', { cycle: i, error: error.message });
    }
    const elapsed = Date.now() - cycleStart;
    await sleep(Math.max(1000, intervalSec * 1000 - elapsed));
    await sample();
  }
  state.status = fs.existsSync(stopFile) ? 'stopped' : 'completed';
  state.stoppedAt = new Date().toISOString();
  status();
  await server.close().catch(() => undefined);
  event('runner_finished', { status: state.status, elapsedSec: state.elapsedSec });
}
process.on('SIGTERM', () => { state.status = 'terminated'; state.stoppedAt = new Date().toISOString(); status(); process.exit(0); });
process.on('uncaughtException', (error) => { state.status = 'crashed'; state.lastError = error.stack || error.message; status(); event('uncaught', { error: error.message }); process.exit(1); });
main().catch((error) => { state.status = 'crashed'; state.lastError = error.stack || error.message; status(); event('fatal', { error: error.message }); process.exit(1); });
