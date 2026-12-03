import { assertLegacyWrite } from './legacy-write-guard';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { StateStore, newId, nowIso } from './store';
import { WorkspaceManager } from './workspace';
import { AgentRuntime } from './agent-runtime';
import { Scheduler } from './scheduler';
import { createProvider } from './providers';
import { runAcceptance } from './test-runner';
import {
  Agent,
  ProviderHealth,
  ProviderKind,
  Task,
  TaskExecutor,
  Workspace,
} from './types';

export interface DemoOptions {
  provider?: ProviderKind;
  concurrency?: number;
  dataDir?: string;
  runsDir?: string;
  workspacesDir?: string;
  logsDir?: string;
  baseDir?: string;
  store?: StateStore;
}

export interface DemoReport {
  demoId: string;
  provider: ProviderKind;
  providerLabel: string;
  startedAt: string;
  finishedAt: string;
  project: { id: string; rootPath: string; baseBranch: string };
  providerHealth: ProviderHealth;
  tasks: Array<Record<string, unknown>>;
  runs: Array<Record<string, unknown>>;
  tests: Array<Record<string, unknown>>;
  parallelProof: { overlapMs: number; startedDeltaMs: number; parallel: boolean };
  integration: { attempted: boolean; passed: boolean; reason?: string; logPath?: string };
  blockers: string[];
  summaryPath: string;
  logPath: string;
}

const GREET_TEST = `'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { greet } = require('../src/greet');

test('greet returns a friendly message', () => {
  assert.equal(greet('Ada'), 'Hello, Ada!');
  assert.equal(greet('林'), 'Hello, 林!');
});
`;

const SUM_TEST = `'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sum } = require('../src/sum');

test('sum adds numbers', () => {
  assert.equal(sum(2, 3), 5);
  assert.equal(sum(-1, 1), 0);
  assert.equal(sum(0.5, 0.25), 0.75);
});
`;

function hashTask(task: Pick<Task, 'title' | 'fileClaims' | 'acceptance'>): string {
  return createHash('sha256')
    .update(JSON.stringify({ title: task.title, fileClaims: task.fileClaims, acceptance: task.acceptance }))
    .digest('hex');
}

function writeFixture(root: string): void {
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify(
      {
        name: 'multi-ai-demo-fixture',
        private: true,
        version: '1.0.0',
        scripts: { test: 'node --test' },
      },
      null,
      2,
    ),
    'utf8',
  );
  fs.writeFileSync(path.join(root, 'README.md'), '# Multi-AI Dev Console demo fixture\n', 'utf8');
  fs.writeFileSync(path.join(root, 'tests', 'greet.test.js'), GREET_TEST, 'utf8');
  fs.writeFileSync(path.join(root, 'tests', 'sum.test.js'), SUM_TEST, 'utf8');
}

function gitInit(root: string): void {
  const run = (args: string[]) => {
    const { execFileSync } = require('node:child_process') as typeof import('node:child_process');
    return execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  };
  run(['init', '-q', '-b', 'main']);
  run(['config', 'user.name', 'Multi-AI Dev Console']);
  run(['config', 'user.email', 'dev@local']);
  run(['add', '-A']);
  run(['commit', '-q', '-m', 'fixture: initial tests']);
}

function makeTask(input: {
  demoId: string;
  projectId: string;
  title: string;
  description: string;
  fileClaims: string[];
  testFile: string;
  sourceFile: string;
  content: string;
  provider: ProviderKind;
}): Task {
  const acceptance = {
    file: process.execPath,
    args: ['--test', input.testFile],
    display: `node --test ${input.testFile}`,
    expectedFiles: [input.sourceFile],
    timeoutMs: 60000,
  };
  const createdAt = nowIso();
  const task: Task = {
    id: newId('task'),
    projectId: input.projectId,
    taskKey: `${input.demoId}:${path.basename(input.sourceFile, path.extname(input.sourceFile))}`,
    inputHash: '',
    title: input.title,
    description: input.description,
    role: 'worker',
    status: 'Pending',
    priority: 10,
    dependsOn: [],
    fileClaims: input.fileClaims,
    acceptance,
    provider: input.provider,
    payload: { files: [{ path: input.sourceFile, content: input.content }] },
    attempts: 0,
    maxAttempts: 2,
    repairCycles: 0,
    maxRepairCycles: 1,
    timeoutMs: 120000,
    createdAt,
    updatedAt: createdAt,
  };
  task.inputHash = hashTask(task);
  return task;
}

export async function runDemo(options: DemoOptions = {}): Promise<DemoReport> {
  const baseDir = path.resolve(options.baseDir || path.resolve(__dirname, '..', '..', '..'));
  const dataDir = path.resolve(options.dataDir || path.join(baseDir, 'data'));
  const runsDir = path.resolve(options.runsDir || path.join(baseDir, 'runs'));
  const workspacesDir = path.resolve(options.workspacesDir || path.join(baseDir, 'workspaces'));
  const logsDir = path.resolve(options.logsDir || path.join(baseDir, 'logs'));
  for (const target of [runsDir,workspacesDir,logsDir]) assertLegacyWrite(options.store?.dataDir??dataDir,target);
  fs.mkdirSync(runsDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });

  const demoId = `demo_${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}_${randomUUID().slice(0, 6)}`;
  const startedAt = nowIso();
  const providerKind: ProviderKind = options.provider || 'scripted';
  const store = options.store || new StateStore(dataDir);
  if (!options.store) store.load();

  const provider = createProvider(providerKind);
  const providerHealth = await provider.health();

  const demoDir = path.join(runsDir, demoId);
  const fixtureRoot = path.join(demoDir, 'fixture');
  fs.mkdirSync(fixtureRoot, { recursive: true });
  writeFixture(fixtureRoot);
  gitInit(fixtureRoot);

  const project = store.createProject({
    name: `Demo ${demoId}`,
    rootPath: fixtureRoot,
    baseBranch: 'main',
  });

  const alpha = store.upsertAgent({
    id: newId('ag'),
    name: 'Agent Alpha',
    role: 'worker',
    provider: providerKind,
    status: 'idle',
  });
  const beta = store.upsertAgent({
    id: newId('ag'),
    name: 'Agent Beta',
    role: 'worker',
    provider: providerKind,
    status: 'idle',
  });

  const taskA = store.createTask(
    makeTask({
      demoId,
      projectId: project.id,
      title: '实现 greet()',
      description: '在 src/greet.js 中实现 greet(name)，返回 Hello, name!',
      fileClaims: ['src/greet.js'],
      testFile: 'tests/greet.test.js',
      sourceFile: 'src/greet.js',
      content: "'use strict';\n\nfunction greet(name) {\n  return `Hello, ${name}!`;\n}\n\nmodule.exports = { greet };\n",
      provider: providerKind,
    }),
  );
  const taskB = store.createTask(
    makeTask({
      demoId,
      projectId: project.id,
      title: '实现 sum()',
      description: '在 src/sum.js 中实现 sum(a, b)，返回两数之和。',
      fileClaims: ['src/sum.js'],
      testFile: 'tests/sum.test.js',
      sourceFile: 'src/sum.js',
      content: "'use strict';\n\nfunction sum(a, b) {\n  return a + b;\n}\n\nmodule.exports = { sum };\n",
      provider: providerKind,
    }),
  );

  const agentsByTask = new Map<string, Agent>([
    [taskA.id, alpha],
    [taskB.id, beta],
  ]);

  const workspaces = new WorkspaceManager(workspacesDir);
  const runtime = new AgentRuntime(store, workspaces, { runsDir, workspacesDir });
  const executor: TaskExecutor = async (task, signal) => {
    const agent = agentsByTask.get(task.id);
    if (!agent) {
      return { ok: false, summary: '找不到任务对应的 Agent', errorCode: 'internal', retryable: false };
    }
    return runtime.execute(task, agent, signal);
  };

  const scheduler = new Scheduler(store, executor, {
    concurrency: Math.max(2, options.concurrency || 2),
    retryBaseDelayMs: 500,
  });
  const schedulerSummary = await scheduler.run(project.id);

  const tasks = store.listTasks(project.id);
  const runs = store.state.runs.filter((run) => tasks.some((task) => task.id === run.taskId));
  const tests = store.state.testResults.filter((result) => tasks.some((task) => task.id === result.taskId));

  const sortedRuns = [...runs].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const startedDeltaMs = sortedRuns.length >= 2
    ? Math.abs(new Date(sortedRuns[0].startedAt).getTime() - new Date(sortedRuns[1].startedAt).getTime())
    : Number.POSITIVE_INFINITY;
  let overlapMs = 0;
  if (sortedRuns.length >= 2 && sortedRuns.every((run) => run.endedAt)) {
    const start = Math.max(...sortedRuns.map((run) => new Date(run.startedAt).getTime()));
    const end = Math.min(...sortedRuns.map((run) => new Date(run.endedAt as string).getTime()));
    overlapMs = Math.max(0, end - start);
  }
  const parallel = overlapMs > 0 && startedDeltaMs < 2000;

  const blockers: string[] = [];
  for (const task of tasks) {
    if (task.status === 'Blocked') blockers.push(`${task.title}: ${task.blockedReason || task.lastError || 'blocked'}`);
    if (task.status === 'Failed') blockers.push(`${task.title}: ${task.lastError || 'failed'}`);
  }
  if (!providerHealth.available) blockers.push(`Provider 不可用: ${providerHealth.reason || providerKind}`);

  let integration: DemoReport['integration'] = { attempted: false, passed: false };
  if (tasks.every((task) => task.status === 'Completed')) {
    const integrationDir = path.join(demoDir, 'integration');
    try {
      const integrationWorkspace = workspaces.createIntegrationWorktree(project);
      store.addWorkspace(integrationWorkspace);
      const branches = tasks.map((task) => `agent/${task.id}`);
      workspaces.merge(integrationWorkspace, branches);
      const integrationRunId = `integration_${demoId}`;
      const integrationTaskId = `integration_${demoId}`;
      const acceptance = await runAcceptance(
        integrationTaskId,
        integrationWorkspace,
        integrationRunId,
        store,
        workspaces,
        path.join(demoDir, 'integration-artifacts'),
        new AbortController().signal,
        {
          file: process.execPath,
          args: ['--test'],
          display: 'node --test',
          expectedFiles: ['src/greet.js', 'src/sum.js'],
          timeoutMs: 120000,
        },
      );
      integration = {
        attempted: true,
        passed: acceptance.result.passed,
        reason: acceptance.violation,
        logPath: acceptance.result.stdoutPath,
      };
      if (!acceptance.result.passed) blockers.push('集成回归失败');
    } catch (error) {
      integration = {
        attempted: true,
        passed: false,
        reason: (error as Error).message,
        logPath: path.join(demoDir, 'integration-artifacts'),
      };
      blockers.push(`集成失败: ${(error as Error).message}`);
    }
  } else {
    integration.reason = '并非所有任务都 Completed，跳过集成';
  }

  const finishedAt = nowIso();
  const report: DemoReport = {
    demoId,
    provider: providerKind,
    providerLabel: providerKind === 'scripted' ? 'Scripted（非 AI，仅用于调度验证）' : providerKind,
    startedAt,
    finishedAt,
    project: { id: project.id, rootPath: fixtureRoot, baseBranch: project.baseBranch },
    providerHealth,
    tasks: tasks.map((task) => ({
      id: task.id,
      title: task.title,
      status: task.status,
      attempts: task.attempts,
      fileClaims: task.fileClaims,
      startedAt: task.startedAt,
      completedAt: task.completedAt,
      error: task.lastError,
    })),
    runs: runs.map((run) => ({
      id: run.id,
      taskId: run.taskId,
      status: run.status,
      provider: run.provider,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      workspacePath: run.workspacePath,
      logPath: run.logPath,
      error: run.errorMessage,
    })),
    tests: tests.map((result) => ({
      id: result.id,
      taskId: result.taskId,
      command: result.command,
      exitCode: result.exitCode,
      passed: result.passed,
      durationMs: result.durationMs,
      stdoutPath: result.stdoutPath,
    })),
    parallelProof: { overlapMs, startedDeltaMs, parallel },
    integration,
    blockers,
    summaryPath: path.join(demoDir, 'summary.json'),
    logPath: path.join(logsDir, `${demoId}.log`),
  };

  fs.mkdirSync(demoDir, { recursive: true });
  fs.writeFileSync(report.summaryPath, JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(
    report.logPath,
    [
      `Multi-AI Dev Console demo ${demoId}`,
      `provider=${providerKind} (${report.providerLabel})`,
      `scheduler=${JSON.stringify(schedulerSummary)}`,
      `parallel=${parallel} overlapMs=${overlapMs} startedDeltaMs=${startedDeltaMs}`,
      `tasks=${tasks.map((task) => `${task.title}:${task.status}`).join(', ')}`,
      `tests=${tests.map((result) => `${result.command}:${result.exitCode}`).join(' | ')}`,
      `integration=${JSON.stringify(integration)}`,
      `blockers=${blockers.join(' | ') || 'none'}`,
      `summary=${report.summaryPath}`,
    ].join('\n'),
    'utf8',
  );
  store.appendEvent('demo_finished', { projectId: project.id, data: { demoId, provider: providerKind, parallel, integrationPassed: integration.passed } });
  return report;
}

export { writeFixture, gitInit };
