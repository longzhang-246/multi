'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createProvider } = require('../dist/src/core/providers');
const { TaskExecutor } = require('../dist/src/core/task-executor');
const { assertInside } = require('../dist/src/core/security');

const workspacePath = process.env.MDC_WORKER_WORKSPACE;
if (!workspacePath) { console.error('MDC_WORKER_WORKSPACE required'); process.exit(2); }
const providerKind = process.env.MDC_WORKER_PROVIDER;
const task = JSON.parse(process.env.MDC_WORKER_TASK || '{}');
const artifactDir = process.env.MDC_WORKER_ARTIFACTS || path.join(process.cwd(), 'artifacts');
fs.mkdirSync(artifactDir, { recursive: true });
const resolve = (relativePath) => { const target = path.resolve(workspacePath, relativePath); assertInside(workspacePath, target); return target; };
const provider = createProvider(providerKind);
const before = new Map(task.fileClaims.map((file) => [file, (() => { try { return fs.readFileSync(resolve(file), 'utf8'); } catch { return ''; } })()]));
const log = (event) => fs.appendFileSync(path.join(artifactDir, 'worker.log'), `${JSON.stringify(event)}\n`, 'utf8');
const usage = [];
const executor = new TaskExecutor({
  task, workspace: { path: workspacePath }, runId: task.id, artifactDir,
  prompt: task.title, handoffPrompt: '', provider,
  signal: new AbortController().signal,
  ports: {
    preflight: () => {},
    head: () => spawnSync('git', ['-C', workspacePath, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(),
    writeFile: async (relativePath, content) => { const target = resolve(relativePath); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content, 'utf8'); },
    readFile: async (relativePath) => fs.readFileSync(resolve(relativePath), 'utf8'),
    listFiles: async (relativeDir = '.') => fs.readdirSync(resolve(relativeDir)).filter((name) => !name.startsWith('.')),
    verifyChangedFiles: () => {
      const changedFiles = task.fileClaims.filter((file) => {
        try { return fs.readFileSync(resolve(file), 'utf8') !== before.get(file); } catch { return true; }
      });
      return { changedFiles, violation: undefined };
    },
    runAcceptance: async () => {
      const args = task.acceptance?.args || ['--test'];
      const result = spawnSync(process.execPath, args, { cwd: workspacePath, encoding: 'utf8', timeout: task.timeoutMs || 120000 });
      const stdoutPath = path.join(artifactDir, 'test.stdout.log');
      const stderrPath = path.join(artifactDir, 'test.stderr.log');
      fs.writeFileSync(stdoutPath, result.stdout || '', 'utf8');
      fs.writeFileSync(stderrPath, result.stderr || '', 'utf8');
      return {
        result: { id: `test-${task.id}`, taskId: task.id, command: args.join(' '), passed: result.status === 0, exitCode: result.status ?? 1, stdoutPath, stderrPath, startedAt: new Date().toISOString(), endedAt: new Date().toISOString() },
        changedFiles: task.fileClaims,
      };
    },
    commit: () => {
      spawnSync('git', ['-C', workspacePath, 'add', '-A'], { encoding: 'utf8' });
      spawnSync('git', ['-C', workspacePath, 'commit', '-m', `worker: ${task.title}`], { encoding: 'utf8' });
      return spawnSync('git', ['-C', workspacePath, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
    },
    log: (event) => { log(event); process.stdout.write(`${JSON.stringify({ type: 'task.progress', taskId: task.id, event, at: new Date().toISOString() })}\n`); },
    checkpoint: (phase, summary, data) => process.stdout.write(`${JSON.stringify({ type: 'task.progress', taskId: task.id, phase, summary, data, at: new Date().toISOString() })}\n`),
    reportUsage: (value) => { usage.push(value); process.stdout.write(`${JSON.stringify({ type: 'task.usage', taskId: task.id, usage: value, at: new Date().toISOString() })}\n`); },
    phase: (phase) => process.stdout.write(`${JSON.stringify({ type: 'task.progress', taskId: task.id, phase, at: new Date().toISOString() })}\n`),
  },
});

executor.execute().then((result) => {
  process.stdout.write(`${JSON.stringify({
    type: result.ok ? 'task.result' : 'task.error', taskId: task.id, id: process.env.MDC_WORKER_REQUEST_ID,
    ok: result.ok, summary: result.summary, errorCode: result.errorCode, usage, evidence: result.evidence,
    pid: process.pid, at: new Date().toISOString(),
  })}\n`);
}).catch((error) => {
  process.stdout.write(`${JSON.stringify({ type: 'task.error', taskId: task.id, id: process.env.MDC_WORKER_REQUEST_ID, ok: false, summary: error.message, pid: process.pid })}\n`);
  process.exitCode = 1;
});
