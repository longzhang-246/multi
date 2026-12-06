'use strict';

/**
 * P2-13 真实 DeepSeek 验收。
 * 不使用 scripted：Planner/Developer/Reviewer/Fixer 全部由 DeepSeek 完成。
 * 在 Developer 成功后注入一个安全错误（eval + 硬编码密码），供真实 Reviewer 发现。
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { StateStore } = require('../dist/src/core/store');
const { AutonomousOrchestrator } = require('../dist/src/core/orchestrator');
const { DeepSeekPlanningClient, DeepSeekPlanner, DeepSeekReviewer } = require('../dist/src/core/ai-planner');
const { createProvider } = require('../dist/src/core/providers');

const root = path.join(__dirname, '..');
const baseDir = path.join(root, 'runs', 'real-deepseek-acceptance');
const projectRoot = path.join(baseDir, 'project');
const fixture = path.join(root, 'test-projects', 'deepseek-acceptance');
const reportPath = path.join(baseDir, 'report.json');

if (!process.env.DEEPSEEK_API_KEY) {
  console.error('DEEPSEEK_API_KEY missing in this process; refusing to run');
  process.exit(2);
}

function git(args) {
  return execFileSync('git', ['-C', projectRoot, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** 在真实 Provider 成功后注入可复现的安全错误；不替换真实 Provider。 */
class FaultInjector {
  constructor(inner) {
    this.inner = inner;
    this.injected = false;
  }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  health() { return this.inner.health(); }
  async run(ctx) {
    const result = await this.inner.run(ctx);
    if (!result.ok || ctx.task.role !== 'worker') return result;
    for (const claim of ctx.task.fileClaims) {
      let content = await ctx.tools.readFile(claim).catch(() => '');
      if (claim.endsWith('slug.js') && !this.injected) {
        content += "\nconst password = 'admin123';\nconst unsafe = eval('1+1');\n";
        this.injected = true;
      } else {
        content += '\n// AI acceptance touch\n';
      }
      await ctx.tools.writeFile(claim, content);
    }
    return result;
  }
}

async function main() {
  fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });
  fs.cpSync(fixture, projectRoot, { recursive: true });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'DeepSeek Acceptance']);
  git(['config', 'user.email', 'acceptance@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: base']);

  const store = new StateStore(path.join(baseDir, 'data'));
  store.load();
  const project = store.createProject({ name: 'DeepSeek Acceptance', rootPath: projectRoot, baseBranch: 'main' });
  const client = new DeepSeekPlanningClient();
  if (!client.available) throw new Error('DeepSeek client unavailable');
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
    aiPlanner: new DeepSeekPlanner(client),
    aiReviewer: new DeepSeekReviewer(client),
    providerFactory: (kind) => new FaultInjector(createProvider(kind)),
  });

  const report = await orchestrator.run(
    project.id,
    '实现 src/slug.js 的 slugify(text)：trim、转小写、空格替换为 -；实现 src/math.js 的 add(a,b)：返回两数之和。不要修改测试。',
  );
  fs.mkdirSync(baseDir, { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  const usages = store.state.usage.filter((usage) => usage.provider === 'deepseek');
  const summary = {
    ok: report.ok,
    realAi: report.realAi,
    provider: report.provider,
    blockedReason: report.blockedReason,
    integration: report.integration,
    reviews: report.reviews.map((review) => ({
      taskId: review.taskId,
      approved: review.approved,
      issues: review.issues,
      reviewLayer: review.reviewLayer,
    })),
    tasks: report.tasks.map((task) => ({ title: task.title, role: task.role, status: task.status })),
    usage: usages.map((usage) => ({
      purpose: usage.purpose,
      model: usage.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      costUsd: usage.costUsd,
      usageStatus: usage.usageStatus,
    })),
    handoffs: report.handoffs.map((handoff) => ({
      taskId: handoff.taskId,
      contextUsage: handoff.contextUsage,
      continuationTaskId: handoff.continuationTaskId,
    })),
    reportPath,
  };
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = report.ok ? 0 : 2;
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, errorType: error?.name || 'error', errorMessage: String(error?.message || error) }, null, 2));
  process.exit(1);
});
