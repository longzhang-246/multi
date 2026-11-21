'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const base = path.join(root, 'runs', 'worker-taskexecutor-parallel');
const project = path.join(base, 'project');
const fixture = path.join(root, 'test-projects', 'three-model-parallel');
const git = (args, cwd = project) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true }).trim();

async function main() {
  fs.rmSync(base, { recursive: true, force: true });
  fs.mkdirSync(base, { recursive: true });
  fs.cpSync(fixture, project, { recursive: true });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Worker TaskExecutor']);
  git(['config', 'user.email', 'worker@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: base']);
  const specs = [
    { provider: 'deepseek', id: 'deepseek', file: 'src/moduleA.js', test: 'tests/moduleA.test.js', title: 'implement formatUpper' },
    { provider: 'qwen', id: 'qwen', file: 'src/moduleB.js', test: 'tests/moduleB.test.js', title: 'implement sumRange' },
    { provider: 'openai', id: 'openai', file: 'src/moduleC.js', test: 'tests/moduleC.test.js', title: 'implement isPalindrome' },
  ];
  const children = specs.map((spec) => {
    const workspacePath = path.join(base, 'workspaces', spec.id);
    git(['worktree', 'add', '-q', '-b', `agent/${spec.id}`, workspacePath]);
    const task = {
      id: `task_${spec.id}`, projectId: 'p', taskKey: `worker-${spec.id}`, inputHash: 'h',
      title: spec.title, description: `Implement ${spec.file} only.`, role: 'worker', status: 'Ready',
      priority: 0, dependsOn: [], fileClaims: [spec.file], provider: spec.provider,
      acceptance: { file: process.execPath, args: ['--test', spec.test], display: `node --test ${spec.test}` },
      attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 300000,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    const artifactDir = path.join(base, 'artifacts', spec.id);
    fs.mkdirSync(artifactDir, { recursive: true });
    const env = {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
      MDC_WORKER_WORKSPACE: workspacePath, MDC_WORKER_PROVIDER: spec.provider,
      MDC_WORKER_TASK: JSON.stringify(task), MDC_WORKER_ARTIFACTS: artifactDir,
      MDC_WORKER_REQUEST_ID: `req_${spec.id}`,
      ...(spec.provider === 'deepseek' ? { DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY } : {}),
      ...(spec.provider === 'qwen' ? { DASHSCOPE_API_KEY: process.env.DASHSCOPE_API_KEY } : {}),
      ...(spec.provider === 'openai' ? { OPENAI_API_KEY: process.env.OPENAI_API_KEY, OPENAI_BASE_URL: process.env.OPENAI_BASE_URL, OPENAI_MODEL: process.env.OPENAI_MODEL } : {}),
    };
    const started = Date.now();
    const child = spawn(process.execPath, [path.join(root, 'scripts', 'worker-task-executor.js')], { cwd: workspacePath, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    return { spec, workspacePath, task, child, started, get stdout() { return stdout; }, get stderr() { return stderr; } };
  });
  await Promise.all(children.map((item) => new Promise((resolve) => item.child.on('close', (code) => { item.exitCode = code; item.ended = Date.now(); resolve(); }))));
  const report = {
    purpose: 'TaskExecutor in three real OS processes',
    workers: children.map((item) => ({
      provider: item.spec.provider, pid: item.child.pid, exitCode: item.exitCode,
      durationMs: item.ended - item.started, stdout: item.stdout, stderr: item.stderr,
      file: item.spec.file, content: fs.readFileSync(path.join(item.workspacePath, item.spec.file), 'utf8'),
      commit: execFileSync('git', ['-C', item.workspacePath, 'log', '--oneline', '-1'], { encoding: 'utf8' }).trim(),
    })),
    distinctPids: new Set(children.map((item) => item.child.pid)).size,
    taskExecutor: true,
    workerHost: false,
    orchestrator: false,
  };
  fs.writeFileSync(path.join(root, 'docs', 'evidence', 'worker-taskexecutor-parallel.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = children.every((item) => item.exitCode === 0) && report.distinctPids === 3 ? 0 : 2;
}
main().catch((error) => { console.error(error); process.exit(1); });
