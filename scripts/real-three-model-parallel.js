'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { StateStore } = require('../dist/src/core/store');
const { AutonomousOrchestrator } = require('../dist/src/core/orchestrator');
const { QwenProvider } = require('../dist/src/core/providers/qwen-provider');
const { OpenAiGptProvider } = require('../dist/src/core/supervisor/gpt-supervisor');
const { DeepSeekPlanningClient, DeepSeekReviewer } = require('../dist/src/core/ai-planner');
const { QwenCommander } = require('../dist/src/core/supervisor/qwen-commander');
const { GptReviewer } = require('../dist/src/core/gpt-reviewer');
const { createProvider } = require('../dist/src/core/providers');
const { ModelRegistry } = require('../dist/src/core/model-registry');

const root = path.join(__dirname, '..');
const runName = process.env.THREE_MODEL_RUN || 'three-model-parallel';
const baseDir = path.join(root, 'runs', runName);
const projectRoot = path.join(baseDir, 'project');
const fixture = path.join(root, 'test-projects', 'three-model-parallel');
const fault = process.env.THREE_MODEL_FAULT || '';

if (!process.env.DASHSCOPE_API_KEY || !process.env.DEEPSEEK_API_KEY || !process.env.OPENAI_API_KEY) {
  console.error('Qwen/DeepSeek/OpenAI keys are required');
  process.exit(2);
}

function git(args) {
  return execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

class FlakyOpenAi {
  constructor(inner) { this.inner = inner; }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  async health() { return this.inner.health(); }
  async run(ctx) {
    if (fault === 'openai' && ctx.task.role === 'worker') {
      return { ok: false, summary: 'injected OpenAI timeout for failure isolation test', errorCode: 'timeout', retryable: true };
    }
    return this.inner.run(ctx);
  }
}
class FlakyDeepSeek {
  constructor(inner) { this.inner = inner; }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  async health() { return this.inner.health(); }
  async run(ctx) {
    if (fault === 'deepseek' && ctx.task.role === 'worker') {
      return { ok: false, summary: 'injected DeepSeek timeout for failure isolation test', errorCode: 'timeout', retryable: true };
    }
    return this.inner.run(ctx);
  }
}

async function main() {
  fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });
  fs.cpSync(fixture, projectRoot, { recursive: true });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Three Model Acceptance']);
  git(['config', 'user.email', 'three@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: base']);

  const store = new StateStore(path.join(baseDir, 'data'));
  store.load();
  const project = store.createProject({ name: 'Three Model Parallel', rootPath: projectRoot, baseBranch: 'main' });
  const qwenCommander = new QwenCommander(new QwenProvider());
  const deepseekClient = new DeepSeekPlanningClient();
  const gptReviewer = new GptReviewer(new OpenAiGptProvider({ maxOutputTokens: 1024 }));
  const registry = new ModelRegistry(store, {
    qwen: {
      health: { id: 'qwen', kind: 'qwen', available: true, authenticated: true, reason: 'Key' },
      model: process.env.QWEN_MODEL || 'qwen-max', quota: 'ok',
    },
    deepseek: {
      health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true, reason: 'Key' },
      model: process.env.DEEPSEEK_MODEL || 'deepseek-chat', quota: 'ok',
    },
    openai: {
      health: { id: 'openai', kind: 'openai', available: true, authenticated: true, reason: 'Key' },
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini', quota: 'ok',
    },
    codex: {
      health: { id: 'codex', kind: 'codex', available: true, authenticated: true, reason: 'login' },
      model: 'codex-cli', quota: 'unknown',
    },
  });
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir,
    runsDir: path.join(baseDir, 'runs'),
    workspacesDir: path.join(baseDir, 'workspaces'),
    concurrency: 3,
    plannerMode: 'ai',
    reviewerMode: 'ai',
    requireRealProvider: true,
    maxRepairCycles: 1,
    finalReview: true,
    contextLimitTokens: 20000,
    registry,
    routingStrategy: 'auto',
    aiPlanner: qwenCommander,
    aiReviewer: qwenCommander,
    aiReviewers: {
      qwen: qwenCommander,
      deepseek: new DeepSeekReviewer(deepseekClient),
      openai: gptReviewer,
    },
    planTransform: (plan) => ({
      ...plan,
      tasks: plan.tasks.map((task) => {
        const moduleFile = task.fileClaims.find((file) => /module[A-C]\.js$/.test(file));
        if (!moduleFile) return task;
        const testFile = `tests/${path.basename(moduleFile, '.js')}.test.js`;
        return {
          ...task,
          acceptance: {
            file: process.execPath,
            args: ['--test', testFile],
            display: `node --test ${testFile}`,
            expectedFiles: [moduleFile],
          },
        };
      }),
    }),
    providerFactory: (kind) => {
      const inner = createProvider(kind);
      if (fault === 'openai' && kind === 'openai') return new FlakyOpenAi(inner);
      if (fault === 'deepseek' && kind === 'deepseek') return new FlakyDeepSeek(inner);
      return inner;
    },
  });
  const report = await orchestrator.run(
    project.id,
    '实现三个独立模块。只能生成三个开发任务，不要生成测试任务：' +
    '任务1 executor=deepseek，fileClaims=["src/moduleA.js"]，实现 formatUpper(text) 并保留 CommonJS 导出；' +
    '任务2 executor=qwen，fileClaims=["src/moduleB.js"]，实现 sumRange(n) 并保留 CommonJS 导出；' +
    '任务3 executor=openai，fileClaims=["src/moduleC.js"]，实现 isPalindrome(text) 并保留 CommonJS 导出。' +
    '不要修改 tests，不要声明其他文件。三个任务都独立，不依赖彼此。',
  );
  const workerTasks = report.tasks.filter((task) => task.role === 'worker');
  const workerIds = new Set(workerTasks.map((task) => task.id));
  const runs = store.state.runs
    .filter((run) => workerIds.has(run.taskId))
    .map((run) => ({
      taskId: run.taskId,
      provider: run.provider,
      model: run.model,
      status: run.status,
      pid: run.pid ?? null,
      pidStatus: run.pid ? 'actual' : 'unavailable_inprocess',
      startedAt: run.startedAt,
      endedAt: run.endedAt || null,
      workspacePath: run.workspacePath,
      logPath: run.logPath,
    }));
  const intervals = runs
    .filter((run) => run.startedAt)
    .map((run) => ({ start: Date.parse(run.startedAt), end: run.endedAt ? Date.parse(run.endedAt) : Date.now() }));
  const overlapping = intervals.some((a, i) => intervals.some((b, j) => i !== j && a.start < b.end && b.start < a.end));
  const workspaces = store.state.workspaces
    .filter((ws) => workerIds.has(ws.taskId || ''))
    .map((ws) => ({ taskId: ws.taskId, path: ws.path, branch: ws.branch, baseCommit: ws.baseCommit }));
  const usage = store.state.usage.map((u) => ({
    provider: u.provider, model: u.model, purpose: u.purpose, taskId: u.taskId,
    inputTokens: u.inputTokens, outputTokens: u.outputTokens, usageStatus: u.usageStatus, costUsd: u.costUsd,
  }));
  const summary = {
    ok: report.ok,
    realAi: report.realAi,
    commander: 'qwen',
    concurrency: 3,
    plan: report.plan?.tasks,
    tasks: report.tasks,
    workerRuns: runs,
    parallel: {
      workerCount: runs.length,
      overlapping,
      startDeltaMs: intervals.length >= 2 ? Math.max(...intervals.map((i) => i.start)) - Math.min(...intervals.map((i) => i.start)) : null,
    },
    workspaces,
    reviews: report.reviews.map((r) => ({
      taskId: r.taskId, reviewerProvider: r.reviewerProvider, reviewerModel: r.reviewerModel,
      reviewMode: r.reviewMode, final: r.final, approved: r.approved, findings: r.findings,
    })),
    finalReview: report.finalReview,
    integration: report.integration,
    usage,
    handoffs: store.state.handoffs.filter((h) => h.kind === 'failure'),
    fault,
    reportPath: path.join(baseDir, 'report.json'),
  };
  fs.writeFileSync(path.join(baseDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(path.join(baseDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
  const providers = new Set(workerTasks.map((task) => task.provider));
  const success = report.ok && providers.has('deepseek') && providers.has('qwen') && providers.has('openai') && overlapping;
  process.exitCode = fault ? (report.ok ? 2 : 0) : (success ? 0 : 2);
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: String(error && error.stack || error) }, null, 2));
  process.exit(1);
});
