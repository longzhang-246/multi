'use strict';

/**
 * 自动编排框架的真实执行演示。
 * 注意：没有真实 AI Provider 时使用 scripted Provider，报告明确 realAi=false；
 * 这不是 AI 成功统计，只用来说明 DAG、并行、Review、Fixer、Tester、Integrator 链路。
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { StateStore } = require('../dist/src/core/store');
const { AutonomousOrchestrator } = require('../dist/src/core/orchestrator');

const root = path.join(__dirname, '..');
const baseDir = path.join(root, 'runs', 'autonomous-demo');
const projectRoot = path.join(baseDir, 'project');
const fixture = path.join(root, 'test-projects', 'autonomous-calc');

function git(args) {
  return execFileSync('git', ['-C', projectRoot, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

async function main() {
  fs.rmSync(baseDir, { recursive: true, force: true });
  fs.mkdirSync(baseDir, { recursive: true });
  fs.cpSync(fixture, projectRoot, { recursive: true });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Autonomous Demo']);
  git(['config', 'user.email', 'demo@local']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture: calculator base']);

  const store = new StateStore(path.join(baseDir, 'data'));
  store.load();
  const project = store.createProject({ name: 'Autonomous Calculator', rootPath: projectRoot, baseBranch: 'main' });
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir,
    runsDir: path.join(baseDir, 'runs'),
    workspacesDir: path.join(baseDir, 'workspaces'),
    concurrency: 2,
    plannerMode: 'rules',
    reviewerMode: 'deterministic',
    requireRealProvider: false,
    allowScriptedForTests: true,
    providerOverride: 'scripted',
    maxRepairCycles: 2,
    payloads: {
      'src/add.js': "'use strict';\nfunction add(a, b) {\n  const password = 'admin123';\n  return eval(`${a}+${b}`);\n}\nmodule.exports = { add };\n",
      'src/multiply.js': "'use strict';\nfunction multiply(a, b) { return a * b; }\nmodule.exports = { multiply };\n",
    },
    fixPayloads: {
      'src/add.js': "'use strict';\nfunction add(a, b) { return a + b; }\nmodule.exports = { add };\n",
    },
  });
  const report = await orchestrator.run(project.id, '实现 src/add.js 的 add(a,b)\n实现 src/multiply.js 的 multiply(a,b)');
  fs.writeFileSync(path.join(baseDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify({
    ok: report.ok,
    realAi: report.realAi,
    provider: report.provider,
    blockedReason: report.blockedReason,
    tasks: report.tasks.map((task) => ({ title: task.title, role: task.role, status: task.status })),
    reviews: report.reviews.map((review) => ({ approved: review.approved, issues: review.issues })),
    integration: report.integration,
    reportPath: path.join(baseDir, 'report.json'),
  }, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
