'use strict';

/**
 * 真实 DeepSeek 同模型故障恢复验收。
 * 第一次真实 DeepSeek 调用写入部分文件后返回 timeout；协调器生成 Handoff/checkpoint；
 * DeepSeek 读取 Handoff 续接。明确标记 same_model，不冒充跨模型。
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { StateStore } = require('../dist/src/core/store');
const { AutonomousOrchestrator } = require('../dist/src/core/orchestrator');
const { DeepSeekPlanningClient, DeepSeekPlanner, DeepSeekReviewer } = require('../dist/src/core/ai-planner');
const { createProvider } = require('../dist/src/core/providers');
const { ModelRegistry } = require('../dist/src/core/model-registry');

const root = path.join(__dirname, '..');
const baseDir = path.join(root, 'runs', 'real-deepseek-takeover');
const projectRoot = path.join(baseDir, 'project');
const fixture = path.join(root, 'test-projects', 'deepseek-acceptance');

if (!process.env.DEEPSEEK_API_KEY) {
  console.error('DEEPSEEK_API_KEY missing');
  process.exit(2);
}

function git(args) {
  return execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', windowsHide: true }).trim();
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
      return {
        ...result,
        ok: false,
        summary: 'injected DeepSeek timeout after partial work',
        errorCode: 'timeout',
        retryable: true,
      };
    }
    return result;
  }
}

let faultInjected = false;

async function main() {
  fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });
  fs.cpSync(fixture, projectRoot, { recursive: true });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'DeepSeek Takeover']);
  git(['config', 'user.email', 'takeover@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: base']);

  const store = new StateStore(path.join(baseDir, 'data'));
  store.load();
  const project = store.createProject({ name: 'DeepSeek Takeover', rootPath: projectRoot, baseBranch: 'main' });
  const client = new DeepSeekPlanningClient();
  if (!client.available) throw new Error('DeepSeek unavailable');
  const registry = new ModelRegistry(store, {
    deepseek: {
      health: { id: 'deepseek', kind: 'deepseek', available: true, authenticated: true, reason: 'Key' },
      model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
      quota: 'ok',
    },
    codex: {
      health: { id: 'codex', kind: 'codex', available: true, authenticated: true, reason: 'login' },
      model: 'codex-cli',
      quota: 'unknown',
    },
    openai: {
      health: { id: 'openai', kind: 'openai', available: false, authenticated: false, reason: '未配置' },
      model: 'gpt-4o-mini',
      quota: 'unknown',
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
    contextLimitTokens: 20000,
    registry,
    aiPlanner: new DeepSeekPlanner(client),
    aiReviewer: new DeepSeekReviewer(client),
    providerFactory: (kind) => new FlakyDeepSeek(createProvider(kind)),
  });
  const report = await orchestrator.run(
    project.id,
    '实现 src/slug.js 的 slugify(text) 和 src/math.js 的 add(a,b)，不要修改测试。',
  );
  const handoffs = store.state.handoffs.filter((handoff) => handoff.kind === 'failure');
  const takeovers = report.takeovers || [];
  const summary = {
    ok: report.ok,
    realAi: report.realAi,
    provider: report.provider,
    integration: report.integration,
    takeovers,
    handoffs,
    tasks: report.tasks,
    usage: store.state.usage.map((usage) => ({
      provider: usage.provider, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
      purpose: usage.purpose, taskId: usage.taskId, usageStatus: usage.usageStatus,
    })),
  };
  fs.writeFileSync(path.join(baseDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(path.join(baseDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = report.ok && takeovers.length > 0 ? 0 : 2;
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: String(error?.stack || error) }, null, 2));
  process.exit(1);
});
