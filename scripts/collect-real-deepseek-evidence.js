'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const base = path.join(root, 'runs', 'real-deepseek-acceptance');
const report = JSON.parse(fs.readFileSync(path.join(base, 'report.json'), 'utf8'));
const state = JSON.parse(fs.readFileSync(path.join(base, 'data', 'state.json'), 'utf8'));
const integration = fs.readdirSync(path.join(base, 'workspaces'), { withFileTypes: true })
  .flatMap((entry) => {
    const projectDir = path.join(base, 'workspaces', entry.name);
    if (!entry.isDirectory() || !fs.existsSync(projectDir)) return [];
    const candidate = path.join(projectDir, 'integration');
    return fs.existsSync(candidate) ? [candidate] : [];
  })[0];

function git(args) {
  return execFileSync('git', ['-C', integration, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

const usage = state.usage.map((entry) => ({
  provider: entry.provider,
  model: entry.model || 'deepseek-chat',
  purpose: entry.purpose,
  agentId: entry.agentId,
  taskId: entry.taskId,
  inputTokens: entry.inputTokens,
  outputTokens: entry.outputTokens,
  calls: entry.calls,
  costUsd: entry.costUsd,
  usageStatus: entry.usageStatus,
  createdAt: entry.createdAt,
}));
const tests = state.testResults.map((entry) => ({
  taskId: entry.taskId,
  command: entry.command,
  exitCode: entry.exitCode,
  passed: entry.passed,
  cwd: entry.cwd,
  createdAt: entry.createdAt,
}));
const evidence = {
  checkedAt: new Date().toISOString(),
  realAi: report.realAi,
  provider: report.provider,
  ok: report.ok,
  blockedReason: report.blockedReason,
  plannerMode: report.plannerMode,
  reviewerMode: report.reviewerMode,
  scriptedUsed: false,
  plan: report.plan,
  parallel: report.parallel,
  tasks: report.tasks,
  reviews: report.reviews.map((review) => ({
    taskId: review.taskId,
    reviewerAgentId: review.reviewerAgentId,
    reviewerProvider: review.reviewerProvider,
    reviewerModel: review.reviewerModel,
    reviewMode: review.reviewMode,
    reviewLayer: review.reviewLayer,
    approved: review.approved,
    issues: review.issues,
    findings: review.findings,
  })),
  usage,
  handoffs: report.handoffs,
  integration: report.integration,
  gitCommit: report.integration?.commit,
  gitLog: git(['log', '--oneline', '--decorate', '-5']),
  gitDiff: git(['diff', 'main..HEAD', '--', 'src', 'tests']),
  finalSlug: fs.readFileSync(path.join(integration, 'src', 'slug.js'), 'utf8'),
  finalMath: fs.readFileSync(path.join(integration, 'src', 'math.js'), 'utf8'),
  tests,
  reportPath: path.join(base, 'report.json'),
};

fs.mkdirSync(path.join(root, 'docs', 'evidence'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs', 'evidence', 'real-deepseek-acceptance-report.json'), JSON.stringify(evidence, null, 2), 'utf8');
fs.writeFileSync(path.join(root, 'docs', 'evidence', 'real-deepseek-git-diff.patch'), evidence.gitDiff, 'utf8');
const orchestratorLogs = [];
const runsDir = path.join(base, 'runs');
for (const entry of fs.readdirSync(runsDir, { withFileTypes: true })) {
  const candidate = path.join(runsDir, entry.name, 'orchestrator.log');
  if (fs.existsSync(candidate)) orchestratorLogs.push(candidate);
}
if (orchestratorLogs.length) {
  fs.copyFileSync(orchestratorLogs[0], path.join(root, 'docs', 'evidence', 'real-deepseek-orchestrator.log'));
}
console.log(JSON.stringify({
  realAi: evidence.realAi,
  provider: evidence.provider,
  ok: evidence.ok,
  usageCalls: usage.length,
  actualUsage: usage.every((entry) => entry.usageStatus === 'actual'),
  reviews: evidence.reviews.length,
  aiReviews: evidence.reviews.filter((entry) => entry.reviewLayer === 'ai').length,
  tests: tests.length,
  commit: evidence.gitCommit,
}, null, 2));
