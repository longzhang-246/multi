'use strict';
/**
 * Real cross-provider acceptance: DeepSeek plans/develops; OpenAI independently
 * reviews. The worker gets a small real code task; no scripted provider is used.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { StateStore } = require('../dist/src/core/store');
const { AutonomousOrchestrator } = require('../dist/src/core/orchestrator');
const { DeepSeekPlanningClient, DeepSeekPlanner } = require('../dist/src/core/ai-planner');
const { GptReviewer } = require('../dist/src/core/gpt-reviewer');

const root = path.join(__dirname, '..');
const baseDir = path.join(root, 'runs', 'real-multi-ai-acceptance');
const projectRoot = path.join(baseDir, 'project');
const fixture = path.join(root, 'test-projects', 'deepseek-acceptance');
const reportPath = path.join(baseDir, 'report.json');

if (!process.env.DEEPSEEK_API_KEY || !process.env.OPENAI_API_KEY) {
  console.error('DEEPSEEK_API_KEY and OPENAI_API_KEY are required');
  process.exit(2);
}
function git(args) {
  return execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
async function main() {
  fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });
  fs.cpSync(fixture, projectRoot, { recursive: true });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Real Multi AI']);
  git(['config', 'user.email', 'real@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: base']);
  const store = new StateStore(path.join(baseDir, 'data'));
  store.load();
  const project = store.createProject({ name: 'Real Multi AI Acceptance', rootPath: projectRoot, baseBranch: 'main' });
  const planner = new DeepSeekPlanner(new DeepSeekPlanningClient());
  const reviewer = new GptReviewer();
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir,
    runsDir: path.join(baseDir, 'runs'),
    workspacesDir: path.join(baseDir, 'workspaces'),
    concurrency: 1,
    plannerMode: 'ai',
    reviewerMode: 'ai',
    requireRealProvider: true,
    maxRepairCycles: 1,
    finalReview: true,
    contextLimitTokens: 20000,
    aiPlanner: planner,
    aiReviewer: reviewer,
    aiReviewers: { openai: reviewer },
  });
  const report = await orchestrator.run(project.id,
    '实现 src/slug.js 的 slugify(text)：trim、转小写、空格替换为 -；实现 src/math.js 的 add(a,b)：返回两数之和。不要修改测试。');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  const summary = {
    ok: report.ok, realAi: report.realAi, provider: report.provider, blockedReason: report.blockedReason,
    integration: report.integration,
    tasks: report.tasks.map((task) => ({ title: task.title, role: task.role, status: task.status })),
    reviews: report.reviews.map((review) => ({ taskId: review.taskId, provider: review.reviewerProvider, layer: review.reviewLayer, approved: review.approved })),
    usage: store.state.usage.map((usage) => ({ purpose: usage.purpose, provider: usage.provider, model: usage.model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costUsd: usage.costUsd, usageStatus: usage.usageStatus })),
    handoffs: report.handoffs,
    reportPath,
  };
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = report.ok ? 0 : 2;
}
main().catch((error) => { console.error(JSON.stringify({ ok: false, error: String(error?.stack || error) }, null, 2)); process.exit(1); });
