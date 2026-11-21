'use strict';

/** 真实 Provider usage 触发 80% 上下文 Handoff/续接验收。 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { StateStore } = require('../dist/src/core/store');
const { AutonomousOrchestrator } = require('../dist/src/core/orchestrator');
const { DeepSeekPlanningClient, DeepSeekPlanner } = require('../dist/src/core/ai-planner');

const root = path.join(__dirname, '..');
const baseDir = path.join(root, 'runs', 'real-context-continuation');
const projectRoot = path.join(baseDir, 'project');
const fixture = path.join(root, 'test-projects', 'deepseek-acceptance');
if (!process.env.DEEPSEEK_API_KEY) { console.error('DEEPSEEK_API_KEY missing'); process.exit(2); }

function git(args) {
  return execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

async function main() {
  fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });
  fs.cpSync(fixture, projectRoot, { recursive: true });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Context Acceptance']);
  git(['config', 'user.email', 'context@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: base']);
  const store = new StateStore(path.join(baseDir, 'data'));
  store.load();
  const project = store.createProject({ name: 'Context Continuation', rootPath: projectRoot, baseBranch: 'main' });
  const client = new DeepSeekPlanningClient();
  if (!client.available) throw new Error('DeepSeek unavailable');
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir,
    runsDir: path.join(baseDir, 'runs'),
    workspacesDir: path.join(baseDir, 'workspaces'),
    concurrency: 2,
    plannerMode: 'ai',
    reviewerMode: 'deterministic',
    requireRealProvider: true,
    maxRepairCycles: 1,
    contextLimitTokens: 250,
    aiPlanner: new DeepSeekPlanner(client),
  });
  const report = await orchestrator.run(
    project.id,
    '实现 src/slug.js 的 slugify(text) 和 src/math.js 的 add(a,b)，不要修改测试。',
  );
  const summary = {
    ok: report.ok,
    realAi: report.realAi,
    provider: report.provider,
    integration: report.integration,
    tasks: report.tasks,
    handoffs: report.handoffs,
    usage: store.state.usage.map((usage) => ({
      provider: usage.provider, model: usage.model, purpose: usage.purpose,
      taskId: usage.taskId, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
      usageStatus: usage.usageStatus,
    })),
    reportPath: path.join(baseDir, 'report.json'),
  };
  fs.writeFileSync(path.join(baseDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(path.join(baseDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
  const continuation = report.handoffs.some((handoff) =>
    handoff.contextUsage?.status === 'actual' &&
    typeof handoff.contextUsage?.percent === 'number' &&
    handoff.contextUsage.percent >= 80 &&
    handoff.continuationTaskId,
  );
  process.exitCode = report.ok && continuation ? 0 : 2;
}

main().catch((error) => { console.error(String(error?.stack || error)); process.exit(1); });
