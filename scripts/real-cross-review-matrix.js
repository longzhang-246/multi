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
const pathName = (process.env.CROSS_PATH || 'A').toUpperCase();
if (!['A', 'B', 'C'].includes(pathName)) throw new Error(`Unknown CROSS_PATH ${pathName}`);
const expected = {
  A: { developer: 'deepseek', reviewer: 'openai' },
  B: { developer: 'openai', reviewer: 'qwen' },
  C: { developer: 'qwen', reviewer: 'deepseek' },
}[pathName];
const baseDir = path.join(root, 'runs', `cross-review-${pathName.toLowerCase()}`);
const projectRoot = path.join(baseDir, 'project');
const fixture = path.join(root, 'test-projects', 'gpt-acceptance');
const negative = process.env.CROSS_NEGATIVE === '1';
const fixerMode = process.env.CROSS_FIXER === '1';

if (!process.env.DASHSCOPE_API_KEY || !process.env.DEEPSEEK_API_KEY || !process.env.OPENAI_API_KEY) {
  console.error('Missing API keys');
  process.exit(2);
}
function git(args) { return execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', windowsHide: true }).trim(); }

class FlakyDeveloper {
  constructor(inner, provider) { this.inner = inner; this.provider = provider; }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  health() { return this.inner.health(); }
  async run(ctx) {
    const result = await this.inner.run(ctx);
    if (negative && this.provider === expected.developer && ctx.task.role === 'worker' && result.ok) {
      let content = await ctx.tools.readFile('src/greeting.js').catch(() => '');
      content += "\nconst password = 'cross-review-proof';\n";
      await ctx.tools.writeFile('src/greeting.js', content);
    }
    return result;
  }
}

async function main() {
  fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });
  fs.cpSync(fixture, projectRoot, { recursive: true });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Cross Review Acceptance']);
  git(['config', 'user.email', 'cross@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: base']);

  const store = new StateStore(path.join(baseDir, 'data'));
  store.load();
  const project = store.createProject({ name: `Cross ${pathName}`, rootPath: projectRoot, baseBranch: 'main' });
  const qwen = new QwenCommander(new QwenProvider());
  const dsClient = new DeepSeekPlanningClient();
  const dsReviewer = new DeepSeekReviewer(dsClient);
  const gptReviewer = new GptReviewer(new OpenAiGptProvider({ maxOutputTokens: 1024 }));
  const reviewerForPath = pathName === 'A' ? gptReviewer : pathName === 'B' ? qwen : dsReviewer;
  const registry = new ModelRegistry(store, {
    qwen: { health: { id: 'qwen', kind: 'qwen', available: true, authenticated: true, reason: 'Key' }, model: process.env.QWEN_MODEL || 'qwen-max', quota: 'ok' },
    deepseek: { health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true, reason: 'Key' }, model: process.env.DEEPSEEK_MODEL || 'deepseek-chat', quota: 'ok' },
    openai: { health: { id: 'openai', kind: 'openai', available: true, authenticated: true, reason: 'Key' }, model: process.env.OPENAI_MODEL || 'gpt-4o-mini', quota: 'ok' },
    codex: { health: { id: 'codex', kind: 'codex', available: true, authenticated: true, reason: 'login' }, model: 'codex-cli', quota: 'unknown' },
  });
  const reviewerForTask = (developerProvider) => {
    if (pathName === 'A') return developerProvider === 'openai' ? qwen : gptReviewer;
    if (pathName === 'B') return developerProvider === 'qwen' ? dsReviewer : qwen;
    return developerProvider === 'deepseek' ? qwen : dsReviewer;
  };
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir,
    runsDir: path.join(baseDir, 'runs'),
    workspacesDir: path.join(baseDir, 'workspaces'),
    concurrency: 1,
    plannerMode: 'ai',
    reviewerMode: 'ai',
    requireRealProvider: true,
    maxRepairCycles: fixerMode ? 1 : 0,
    finalReview: true,
    fixerProvider: fixerMode ? 'openai' : undefined,
    contextLimitTokens: 20000,
    registry,
    routingStrategy: 'auto',
    aiPlanner: qwen,
    aiReviewer: reviewerForPath,
    aiReviewers: { qwen, deepseek: dsReviewer, openai: gptReviewer },
    aiReviewerForTask: (_task, developerProvider) => reviewerForTask(developerProvider),
    planTransform: (plan) => ({
      ...plan,
      maxRepairCycles: fixerMode ? 1 : 0,
      tasks: plan.tasks.filter((task) => task.fileClaims.includes('src/greeting.js')).slice(0, 1),
    }),
    providerFactory: (kind) => {
      const inner = createProvider(kind);
      return negative ? new FlakyDeveloper(inner, kind) : inner;
    },
  });
  const report = await orchestrator.run(
    project.id,
    `交叉审查路径 ${pathName}。唯一任务 executor=${expected.developer}，实现 src/greeting.js 的 formatGreeting(name) 返回 Hello, <name>!；` +
    '不要修改 tests，不要声明其他文件。Reviewer 必须使用真实 Git diff。',
  );
  const tasks = report.tasks.filter((task) => task.role === 'worker');
  const worker = tasks[0];
  const reviews = report.reviews.map((review) => ({
    taskId: review.taskId, reviewerProvider: review.reviewerProvider,
    reviewerModel: review.reviewerModel, reviewMode: review.reviewMode,
    final: review.final, approved: review.approved, findings: review.findings,
    rawResponsePath: review.rawResponsePath,
  }));
  const finalRecord = store.state.reviews.filter((review) => review.final === true).at(-1);
  const summary = {
    path: pathName,
    expected,
    negative,
    ok: report.ok,
    plan: report.plan?.tasks,
    tasks: report.tasks,
    worker,
    reviews,
    finalReview: report.finalReview,
    integration: report.integration,
    usage: store.state.usage.map((u) => ({
      provider: u.provider, model: u.model, purpose: u.purpose, taskId: u.taskId,
      inputTokens: u.inputTokens, outputTokens: u.outputTokens, usageStatus: u.usageStatus, costUsd: u.costUsd,
    })),
    workspaces: store.state.workspaces.map((ws) => ({ taskId: ws.taskId, path: ws.path, branch: ws.branch })),
    rawFinalPath: finalRecord?.rawResponsePath,
    reportPath: path.join(baseDir, 'report.json'),
  };
  fs.writeFileSync(path.join(baseDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(path.join(baseDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
  const cross = worker && worker.provider === expected.developer &&
    reviews.some((review) => review.reviewerProvider === expected.reviewer && review.reviewMode === 'cross_model');
  process.exitCode = fixerMode
    ? (report.ok ? 0 : 2)
    : negative
      ? (report.ok ? 2 : 0)
      : (report.ok && cross ? 0 : 2);
}

main().catch((error) => { console.error(JSON.stringify({ ok: false, error: String(error && error.stack || error) }, null, 2)); process.exit(1); });
