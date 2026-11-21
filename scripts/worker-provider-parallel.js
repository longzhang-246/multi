'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { WorkerSupervisor } = require('../dist/src/core/worker/worker-supervisor');

const root = path.join(__dirname, '..');
const base = path.join(root, 'runs', 'worker-provider-parallel');
const project = path.join(base, 'project');
const fixture = path.join(root, 'test-projects', 'three-model-parallel');
function git(args, cwd = project) { return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true }).trim(); }

async function main() {
  fs.rmSync(base, { recursive: true, force: true });
  fs.mkdirSync(base, { recursive: true });
  fs.cpSync(fixture, project, { recursive: true });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Worker Acceptance']);
  git(['config', 'user.email', 'worker@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: base']);

  const specs = [
    { provider: 'deepseek', id: 'deepseek', file: 'src/moduleA.js', test: 'tests/moduleA.test.js', title: 'implement formatUpper' },
    { provider: 'qwen', id: 'qwen', file: 'src/moduleB.js', test: 'tests/moduleB.test.js', title: 'implement sumRange' },
    { provider: 'openai', id: 'openai', file: 'src/moduleC.js', test: 'tests/moduleC.test.js', title: 'implement isPalindrome' },
  ];
  const tasks = specs.map((spec) => {
    const workspacePath = path.join(base, 'workspaces', spec.id);
    git(['worktree', 'add', '-q', '-b', `agent/${spec.id}`, workspacePath]);
    return {
      spec,
      workspacePath,
      task: {
        id: `task_${spec.id}`, projectId: 'p', taskKey: `worker-${spec.id}`, inputHash: 'h',
        title: spec.title, description: `Implement ${spec.file} only.`,
        role: 'worker', status: 'Ready', priority: 0, dependsOn: [],
        fileClaims: [spec.file], provider: spec.provider,
        acceptance: { file: process.execPath, args: ['--test', spec.test], display: `node --test ${spec.test}` },
        attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1,
        timeoutMs: 300000, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      },
    };
  });

  const workers = await Promise.all(tasks.map((item) => WorkerSupervisor.start({
    workerId: `worker-${item.spec.id}`,
    taskId: item.task.id,
    cwd: item.workspacePath,
    env: {
      ...(item.spec.provider === 'deepseek' ? { DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY } : {}),
      ...(item.spec.provider === 'qwen' ? { DASHSCOPE_API_KEY: process.env.DASHSCOPE_API_KEY } : {}),
      ...(item.spec.provider === 'openai' ? { OPENAI_API_KEY: process.env.OPENAI_API_KEY, OPENAI_BASE_URL: process.env.OPENAI_BASE_URL, OPENAI_MODEL: process.env.OPENAI_MODEL } : {}),
    },
  })));
  const startedAt = new Date().toISOString();
  const results = await Promise.all(workers.map((worker, index) => {
    const item = tasks[index];
    fs.mkdirSync(path.join(base, 'artifacts', item.spec.id), { recursive: true });
    return worker.executeTask({
      task: item.task,
      workspacePath: item.workspacePath,
      artifactDir: path.join(base, 'artifacts', item.spec.id),
      provider: item.spec.provider,
      taskId: item.task.id,
    });
  }));
  const endedAt = new Date().toISOString();
  const snapshots = workers.map((worker) => worker.snapshot());
  for (const worker of workers) await worker.terminate();
  const report = {
    startedAt, endedAt,
    workers: snapshots,
    results,
    distinctWorkerPids: new Set(snapshots.map((s) => s.workerPid)).size,
    distinctHostPids: new Set(snapshots.map((s) => s.hostPid)).size,
    files: tasks.map((item) => ({ task: item.task.id, file: item.spec.file, content: fs.readFileSync(path.join(item.workspacePath, item.spec.file), 'utf8') })),
    tests: results.map((result) => result.evidence),
    usage: results.map((result) => result.usage),
    commits: tasks.map((item) => ({ task: item.task.id, log: git(['log', '--oneline', '-1'], item.workspacePath) })),
    taskExecutorIntegrated: false,
    note: 'Worker executes real Provider + local test + commit; TaskExecutor/host StateStore/Consensus not wired in this proof.',
  };
  fs.mkdirSync(path.join(root, 'docs', 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'evidence', 'worker-provider-parallel.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.distinctWorkerPids === 3 && results.every((r) => r.ok) ? 0 : 2;
}

main().catch((error) => { console.error(error); process.exit(1); });
