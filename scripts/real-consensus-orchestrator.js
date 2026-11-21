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
const { ReviewOutputError } = require('../dist/src/core/review-schema');

const root = path.join(__dirname, '..');
const mode = process.env.CONSENSUS_MODE || 'positive';
const baseDir = path.join(root, 'runs', `consensus-${mode}`);
const projectRoot = path.join(baseDir, 'project');
const parallel = mode === 'parallel';
const fixture = path.join(root, 'test-projects', parallel ? 'three-model-parallel' : 'gpt-acceptance');
const injectPassword = mode === 'password' || mode === 'conflict' || parallel;
function git(args) { return execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', windowsHide: true }).trim(); }

class InjectDeveloper {
  constructor(inner) { this.inner = inner; }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  health() { return this.inner.health(); }
  async run(ctx) {
    const result = await this.inner.run(ctx);
    if (injectPassword && ctx.task.role === 'worker' && result.ok) {
      const target = parallel ? ctx.task.fileClaims.find((file) => file.endsWith('moduleA.js')) : 'src/greeting.js';
      if (!target) return result;
      const content = await ctx.tools.readFile(target);
      const password = mode === 'conflict' ? "test-password-123" : "ProdS3cret!42";
      await ctx.tools.writeFile(target, `${content}\nconst password = '${password}';\n`);
    }
    return result;
  }
}
class InvalidJsonReviewer {
  get provider() { return 'deepseek'; }
  get model() { return 'invalid-json-fixture'; }
  async review() {
    throw new ReviewOutputError('invalid JSON fixture', '{"approved":', 'invalid JSON', 1);
  }
}

async function main() {
  fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });
  fs.cpSync(fixture, projectRoot, { recursive: true });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Consensus Acceptance']);
  git(['config', 'user.email', 'consensus@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: base']);

  const store = new StateStore(path.join(baseDir, 'data'));
  store.load();
  const project = store.createProject({ name: `Consensus ${mode}`, rootPath: projectRoot, baseBranch: 'main' });
  const qwenPlanner = new QwenCommander(new QwenProvider());
  const qwenNormal = new QwenCommander(new QwenProvider());
  const qwenTimeout = new QwenCommander(new QwenProvider({ timeoutMs: 1 }));
  const gpt = new GptReviewer(new OpenAiGptProvider({ maxOutputTokens: 1024 }));
  const ds = new DeepSeekReviewer(new DeepSeekPlanningClient());
  const invalid = new InvalidJsonReviewer();
  const registry = new ModelRegistry(store, {
    qwen: { health: { id: 'qwen', kind: 'qwen', available: true, authenticated: true, reason: 'Key' }, model: process.env.QWEN_MODEL || 'qwen-max', quota: 'ok' },
    deepseek: { health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true, reason: 'Key' }, model: process.env.DEEPSEEK_MODEL || 'deepseek-chat', quota: 'ok' },
    openai: { health: { id: 'openai', kind: 'openai', available: true, authenticated: true, reason: 'Key' }, model: process.env.OPENAI_MODEL || 'gpt-4o-mini', quota: 'ok' },
    codex: { health: { id: 'codex', kind: 'codex', available: true, authenticated: true, reason: 'login' }, model: 'codex-cli', quota: 'unknown' },
  });
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir,
    runsDir: path.join(baseDir, 'runs'),
    workspacesDir: path.join(baseDir, 'workspaces'),
    concurrency: parallel ? 2 : 1,
    plannerMode: 'ai',
    reviewerMode: 'ai',
    requireRealProvider: true,
    maxRepairCycles: 0,
    finalReview: true,
    contextLimitTokens: 20000,
    registry,
    routingStrategy: 'auto',
    aiPlanner: qwenPlanner,
    aiReviewer: qwenNormal,
    aiReviewers: {
      qwen: mode === 'timeout' ? qwenTimeout : qwenNormal,
      deepseek: mode === 'invalid' ? invalid : ds,
      openai: gpt,
    },
    aiReviewerForTask: () => qwenNormal,
    planTransform: (plan) => ({ ...plan, maxRepairCycles: 0, tasks: plan.tasks.filter((task) => parallel ? (task.fileClaims.includes('src/moduleA.js') || task.fileClaims.includes('src/moduleC.js')) : task.fileClaims.includes('src/greeting.js')).slice(0, parallel ? 2 : 1) }),
    providerFactory: (kind) => {
      const inner = createProvider(kind);
      return injectPassword ? new InjectDeveloper(inner) : inner;
    },
  });
  const report = await orchestrator.run(
    project.id,
    parallel
      ? '两个独立模块任务：src/moduleA.js 实现 formatUpper(text)；src/moduleC.js 实现 isPalindrome(text)。只生成这两个开发任务，不要测试任务，文件声明各自独立。'
      : '唯一任务：实现 src/greeting.js 的 formatGreeting(name)，返回 Hello, <name>!；不要修改 tests。',
  );
  const summary = {
    mode,
    ok: report.ok,
    blockedReason: report.blockedReason,
    plan: report.plan?.tasks,
    tasks: report.tasks,
    reviews: report.reviews,
    finalReview: report.finalReview,
    integration: report.integration,
    usage: store.state.usage.map((u) => ({
      provider: u.provider, model: u.model, purpose: u.purpose, taskId: u.taskId,
      inputTokens: u.inputTokens, outputTokens: u.outputTokens, usageStatus: u.usageStatus, costUsd: u.costUsd,
    })),
    events: store.readEvents(0).filter((event) => /consensus|review|integration|blocked/i.test(event.type)).map((event) => ({ type: event.type, data: event.data })),
    workspaces: store.state.workspaces.map((ws) => ({ path: ws.path, branch: ws.branch, taskId: ws.taskId })),
    reportPath: path.join(baseDir, 'report.json'),
  };
  fs.writeFileSync(path.join(baseDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(path.join(baseDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = mode === 'positive'
    ? (report.ok && report.integration?.passed ? 0 : 2)
    : (report.ok || report.integration?.commit ? 2 : 0);
}

main().catch((error) => { console.error(error); process.exit(1); });
