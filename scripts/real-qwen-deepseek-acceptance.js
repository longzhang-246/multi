'use strict';

/**
 * P3-06 真实 Qwen Commander + DeepSeek/Qwen 跨模型接管验收。
 * 不注入 scripted：所有执行调用使用真实 Qwen/DeepSeek API。
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { StateStore } = require('../dist/src/core/store');
const { AutonomousOrchestrator } = require('../dist/src/core/orchestrator');
const { QwenProvider } = require('../dist/src/core/providers/qwen-provider');
const { DeepSeekPlanningClient, DeepSeekReviewer } = require('../dist/src/core/ai-planner');
const { QwenCommander } = require('../dist/src/core/supervisor/qwen-commander');
const { createProvider } = require('../dist/src/core/providers');
const { ModelRegistry } = require('../dist/src/core/model-registry');

const root = path.join(__dirname, '..');
const baseDir = path.join(root, 'runs', 'real-qwen-deepseek');
const projectRoot = path.join(baseDir, 'project');
const fixture = path.join(root, 'test-projects', 'deepseek-acceptance');

if (!process.env.DASHSCOPE_API_KEY || !process.env.DEEPSEEK_API_KEY) {
  console.error('DASHSCOPE_API_KEY and DEEPSEEK_API_KEY are required');
  process.exit(2);
}

function git(args) {
  return execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

let faultInjected = false;
let qwenFaultInjected = false;
const mode = process.env.QWEN_ACCEPTANCE_MODE || 'takeover';
class FlakyQwen {
  constructor(inner) { this.inner = inner; }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  health() { return this.inner.health(); }
  async run(ctx) {
    const result = await this.inner.run(ctx);
    if (!qwenFaultInjected && ctx.task.role === 'worker' && result.ok) {
      qwenFaultInjected = true;
      let content = await ctx.tools.readFile(ctx.task.fileClaims[0]).catch(() => '');
      content += "\nconst qwenFailureMarker = true;\n";
      await ctx.tools.writeFile(ctx.task.fileClaims[0], content);
      return {
        ...result,
        ok: false,
        summary: 'injected Qwen timeout for reverse cross-model takeover',
        errorCode: 'timeout',
        retryable: true,
      };
    }
    return result;
  }
}
class FlakyDeepSeek {
  constructor(inner) { this.inner = inner; }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  health() { return this.inner.health(); }
  async run(ctx) {
    const result = await this.inner.run(ctx);
    if (!faultInjected && ctx.task.role === 'worker' && result.ok && ctx.task.fileClaims.includes('src/slug.js')) {
      faultInjected = true;
      let content = await ctx.tools.readFile('src/slug.js').catch(() => '');
      content += "\nconst password = 'takeover-proof';\n";
      await ctx.tools.writeFile('src/slug.js', content);
      if (mode === 'review') {
        return result;
      }
      return {
        ...result,
        ok: false,
        summary: 'injected DeepSeek timeout for cross-model takeover',
        errorCode: 'timeout',
        retryable: true,
      };
    }
    return result;
  }
}

async function main() {
  fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });
  fs.cpSync(fixture, projectRoot, { recursive: true });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Qwen Acceptance']);
  git(['config', 'user.email', 'qwen@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: base']);

  const store = new StateStore(path.join(baseDir, 'data'));
  store.load();
  const project = store.createProject({ name: 'Qwen Commander Acceptance', rootPath: projectRoot, baseBranch: 'main' });
  const qwenProvider = new QwenProvider();
  const qwenCommander = new QwenCommander(qwenProvider);
  const deepseekClient = new DeepSeekPlanningClient();
  if (!deepseekClient.available) throw new Error('DeepSeek unavailable');
  const registry = new ModelRegistry(store, {
    qwen: {
      health: { id: 'qwen', kind: 'qwen', available: true, authenticated: true, reason: 'Key' },
      model: process.env.QWEN_MODEL || 'qwen-max', quota: 'ok',
    },
    deepseek: {
      health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true, reason: 'Key' },
      model: process.env.DEEPSEEK_MODEL || 'deepseek-chat', quota: 'ok',
    },
    codex: {
      health: { id: 'codex', kind: 'codex', available: true, authenticated: true, reason: 'login' },
      model: 'codex-cli', quota: 'unknown',
    },
    openai: {
      health: { id: 'openai', kind: 'openai', available: false, authenticated: false, reason: '未配置' },
      model: 'gpt-4o-mini', quota: 'unknown',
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
    maxRepairCycles: 2,
    finalReview: true,
    contextLimitTokens: 20000,
    registry,
    routingStrategy: 'auto',
    aiPlanner: qwenCommander,
    aiReviewer: qwenCommander,
    aiReviewers: { qwen: qwenCommander, deepseek: new DeepSeekReviewer(deepseekClient) },
    providerFactory: (kind) => mode === 'parallel'
      ? createProvider(kind)
      : mode === 'takeover-qwen'
        ? (kind === 'qwen' ? new FlakyQwen(createProvider(kind)) : createProvider(kind))
        : (kind === 'deepseek' ? new FlakyDeepSeek(createProvider(kind)) : createProvider(kind)),
  });
  const report = await orchestrator.run(
    project.id,
    '实现 src/slug.js 的 slugify(text) 和 src/math.js 的 add(a,b)，不要修改测试。',
  );
  const summary = {
    ok: report.ok,
    realAi: report.realAi,
    provider: report.provider,
    commander: 'qwen',
    planner: report.plannerMode,
    integration: report.integration,
    finalReview: report.finalReview,
    takeovers: report.takeovers,
    tasks: report.tasks,
    parallel: report.parallel,
    reviews: report.reviews.map((review) => ({
      taskId: review.taskId, reviewerProvider: review.reviewerProvider, reviewerModel: review.reviewerModel,
      reviewMode: review.reviewMode, approved: review.approved, issues: review.issues,
      findings: review.findings,
    })),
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
  const providers = [...new Set(report.tasks.map((task) => task.provider).filter(Boolean))];
  const parallelOk = report.parallel?.overlapping === true &&
    providers.includes('qwen') && providers.includes('deepseek');
  process.exitCode = report.ok && (
    mode === 'parallel' ? parallelOk :
    mode === 'review' ? true :
    summary.takeovers.some((takeover) => takeover.mode === 'cross_model')
  ) ? 0 : 2;
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: String(error?.stack || error) }, null, 2));
  process.exit(1);
});
