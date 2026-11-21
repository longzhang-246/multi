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
const baseDir = path.join(root, 'runs', process.env.MDC_GPT_ACCEPTANCE_DIR || 'real-gpt-orchestrator');
const projectRoot = path.join(baseDir, 'project');
const fixture = path.join(root, 'test-projects', 'gpt-acceptance');
const mode = process.env.QWEN_ACCEPTANCE_MODE || 'gpt';

if (!process.env.DASHSCOPE_API_KEY || !process.env.DEEPSEEK_API_KEY || !process.env.OPENAI_API_KEY) {
  console.error('DASHSCOPE_API_KEY, DEEPSEEK_API_KEY, OPENAI_API_KEY are required');
  process.exit(2);
}

function git(args) {
  return execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

let qwenBugInjected = false;
class FlakyQwen {
  constructor(inner) { this.inner = inner; }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  health() { return this.inner.health(); }
  async run(ctx) {
    const result = await this.inner.run(ctx);
    if (process.env.QWEN_FIXER_FAULT === '1' && !qwenBugInjected && ctx.task.role === 'worker' && result.ok) {
      qwenBugInjected = true;
      let content = await ctx.tools.readFile('src/greeting.js').catch(() => '');
      content += "\nconst password = 'gpt-fixer-proof';\n";
      await ctx.tools.writeFile('src/greeting.js', content);
    }
    return result;
  }
}
class FlakyGptFixer {
  constructor(inner) { this.inner = inner; }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  health() { return this.inner.health(); }
  async run(ctx) {
    const result = await this.inner.run(ctx);
    if (process.env.QWEN_FIXER_FAIL === '1' && ctx.task.role === 'fixer' && result.ok) {
      let content = await ctx.tools.readFile('src/greeting.js').catch(() => '');
      content += "\nconst password = 'gpt-fixer-still-present';\n";
      await ctx.tools.writeFile('src/greeting.js', content);
    }
    return result;
  }
}
class FlakyGptWorker {
  constructor(inner) { this.inner = inner; }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  health() { return this.inner.health(); }
  async run(ctx) {
    const result = await this.inner.run(ctx);
    if (process.env.GPT_WORKER_FAULT === '1' && ctx.task.role === 'worker' && result.ok) {
      let content = await ctx.tools.readFile('src/greeting.js').catch(() => '');
      content += "\nconst password = 'gpt-worker-proof';\n";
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
  git(['config', 'user.name', 'GPT Acceptance']);
  git(['config', 'user.email', 'gpt@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: base']);

  const store = new StateStore(path.join(baseDir, 'data'));
  store.load();
  const project = store.createProject({ name: 'GPT Orchestrator Acceptance', rootPath: projectRoot, baseBranch: 'main' });
  const qwenCommander = new QwenCommander(new QwenProvider());
  const deepseekClient = new DeepSeekPlanningClient();
  const gptProvider = new OpenAiGptProvider();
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
    concurrency: 2,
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
    aiReviewerForTask: process.env.QWEN_FORCE_GPT_REVIEW === '1'
      ? (_task, developerProvider) => (developerProvider === 'qwen' || developerProvider === 'deepseek' ? gptReviewer : qwenCommander)
      : undefined,
    fixerProvider: process.env.QWEN_FIXER_FAULT === '1' ? 'openai' : undefined,
    planTransform: process.env.SINGLE_TASK === '1'
      ? (plan) => ({
          ...plan,
          maxRepairCycles: 1,
          tasks: plan.tasks.filter((task) => task.fileClaims.includes('src/greeting.js')).slice(0, 1),
        })
      : undefined,
    providerFactory: (kind) => {
      const inner = createProvider(kind);
      if (process.env.QWEN_FIXER_FAULT === '1' && kind === 'qwen') return new FlakyQwen(inner);
      if (kind === 'openai') {
        let wrapped = inner;
        if (process.env.GPT_WORKER_FAULT === '1') wrapped = new FlakyGptWorker(wrapped);
        if (process.env.QWEN_FIXER_FAIL === '1') wrapped = new FlakyGptFixer(wrapped);
        return wrapped;
      }
      return inner;
    },
  });
  const report = await orchestrator.run(
    project.id,
    process.env.QWEN_GOAL || '这是 GPT 独立开发验收。唯一任务必须分配给 openai（GPT Developer），实现 src/greeting.js 的 formatGreeting(name)：去掉首尾空格并返回 Hello, <name>!；不要修改 tests。文件声明只能是 src/greeting.js。',
  );
  const summary = {
    ok: report.ok,
    realAi: report.realAi,
    commander: 'qwen',
    planner: report.plannerMode,
    plan: report.plan?.tasks,
    tasks: report.tasks,
    reviews: report.reviews.map((review) => ({
      taskId: review.taskId, reviewerProvider: review.reviewerProvider,
      reviewerModel: review.reviewerModel, reviewMode: review.reviewMode,
      final: review.final, approved: review.approved, findings: review.findings,
    })),
    finalReview: report.finalReview,
    integration: report.integration,
    usage: store.state.usage.map((usage) => ({
      provider: usage.provider, model: usage.model, purpose: usage.purpose,
      taskId: usage.taskId, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
      usageStatus: usage.usageStatus, costUsd: usage.costUsd,
    })),
    handoffs: store.state.handoffs.filter((handoff) => handoff.kind === 'failure'),
    reportPath: path.join(baseDir, 'report.json'),
  };
  fs.writeFileSync(path.join(baseDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(path.join(baseDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = report.ok ? 0 : 2;
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: String(error && error.stack || error) }, null, 2));
  process.exit(1);
});
