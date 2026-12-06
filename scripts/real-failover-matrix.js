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
const from = process.env.FAIL_FROM;
const to = process.env.FAIL_TO;
const allowed = ['qwen', 'deepseek', 'openai'];
if (!allowed.includes(from) || !allowed.includes(to) || from === to) throw new Error('FAIL_FROM/FAIL_TO must be distinct qwen|deepseek|openai');
const mode = `${from}-to-${to}`;
const exceptionMode = process.env.EXCEPTION_MODE || 'timeout';
const baseDir = path.join(root, 'runs', `failover-${mode}-${exceptionMode}`);
const projectRoot = path.join(baseDir, 'project');
const fixture = path.join(root, 'test-projects', 'gpt-acceptance');
function git(args) { return execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', windowsHide: true }).trim(); }

class FailOnce {
  constructor(inner, provider) { this.inner = inner; this.provider = provider; this.failed = false; }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  health() { return this.inner.health(); }
  async run(ctx) {
    if (!this.failed && ctx.task.role === 'worker') {
      this.failed = true;
      const summary = {
        timeout: 'injected timeout',
        empty: 'injected empty response',
        refusal: 'injected model refusal',
        http429: 'injected HTTP 429 rate limit',
        http500: 'injected HTTP 500',
        http502: 'injected HTTP 502',
        http503: 'injected HTTP 503',
        offline: 'injected provider offline',
        invalid_json: 'injected invalid JSON',
        truncated: 'injected truncated response',
      }[exceptionMode] || 'injected provider failure';
      const errorCode = exceptionMode === 'timeout' ? 'timeout'
        : exceptionMode === 'offline' ? 'network'
          : exceptionMode === 'refusal' ? 'policy'
            : 'provider_error';
      return {
        ok: false,
        summary,
        errorCode,
        retryable: !['refusal'].includes(exceptionMode),
        blocked: exceptionMode === 'refusal',
      };
    }
    return this.inner.run(ctx);
  }
}
class AlwaysFail {
  constructor(inner) { this.inner = inner; }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  health() { return this.inner.health(); }
  async run() { return { ok: false, summary: 'all candidate providers failed', errorCode: 'provider_error', retryable: false, blocked: true }; }
}
class RetryValidation {
  constructor(inner) { this.inner = inner; }
  get id() { return this.inner.id; }
  get kind() { return this.inner.kind; }
  health() { return this.inner.health(); }
  async run(ctx) {
    let result = await this.inner.run(ctx);
    if (!result.ok && result.errorCode === 'file_validation') {
      ctx.log({ type: 'file_validation_retry', message: result.summary, at: new Date().toISOString() });
      result = await this.inner.run(ctx);
    }
    return result;
  }
}

async function main() {
  fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });
  fs.cpSync(fixture, projectRoot, { recursive: true });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Failover Acceptance']);
  git(['config', 'user.email', 'failover@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: base']);

  const store = new StateStore(path.join(baseDir, 'data'));
  store.load();
  const project = store.createProject({ name: `Failover ${mode}`, rootPath: projectRoot, baseBranch: 'main' });
  const qwen = new QwenCommander(new QwenProvider());
  const ds = new DeepSeekReviewer(new DeepSeekPlanningClient());
  const gpt = new GptReviewer(new OpenAiGptProvider({ maxOutputTokens: 1024 }));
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
    concurrency: 1,
    plannerMode: 'ai',
    reviewerMode: 'ai',
    requireRealProvider: true,
    maxRepairCycles: 0,
    finalReview: true,
    contextLimitTokens: 20000,
    registry,
    routingStrategy: 'auto',
    takeoverPreference: [to],
    aiPlanner: qwen,
    aiReviewer: qwen,
    aiReviewers: { qwen, deepseek: ds, openai: gpt },
    aiReviewerForTask: (_task, developerProvider) => developerProvider === 'qwen' ? gpt : qwen,
    planTransform: (plan) => {
      const selected = plan.tasks.find((task) => task.fileClaims.some((file) => /greeting\.js$/.test(file)))
        || plan.tasks[0];
      return {
        ...plan,
        maxRepairCycles: 0,
        tasks: selected ? [{ ...selected, provider: from, providerLocked: true }] : [],
      };
    },
    providerFactory: (kind) => {
      const inner = createProvider(kind);
      if (exceptionMode === 'all_fail') return new AlwaysFail(inner);
      if (kind === from) return new FailOnce(inner, from);
      if (kind === 'openai') return new RetryValidation(inner);
      return inner;
    },
  });
  const report = await orchestrator.run(
    project.id,
    `唯一任务 executor=${from}：实现 src/greeting.js 的 formatGreeting(name)，返回 Hello, <name>!；不要修改 tests。`,
  );
  const summary = {
    mode,
    from,
    to,
    ok: report.ok,
    blockedReason: report.blockedReason,
    plan: report.plan?.tasks,
    tasks: report.tasks,
    takeovers: report.takeovers,
    handoffs: store.state.handoffs.filter((handoff) => handoff.kind === 'failure'),
    checkpoints: store.state.checkpoints,
    reviews: report.reviews,
    finalReview: report.finalReview,
    integration: report.integration,
    usage: store.state.usage.map((u) => ({ provider: u.provider, purpose: u.purpose, taskId: u.taskId, inputTokens: u.inputTokens, outputTokens: u.outputTokens, usageStatus: u.usageStatus })),
    workspaces: store.state.workspaces.map((ws) => ({ taskId: ws.taskId, path: ws.path, branch: ws.branch })),
    reportPath: path.join(baseDir, 'report.json'),
  };
  fs.writeFileSync(path.join(baseDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(path.join(baseDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
  const takeover = (report.takeovers || []).some((item) => item.from === from && item.to === to);
  const finalProvider = report.tasks.find((task) => task.role === 'worker')?.provider;
  process.exitCode = report.ok && takeover && finalProvider === to && report.integration?.passed ? 0 : 2;
}

main().catch((error) => { console.error(error); process.exit(1); });
