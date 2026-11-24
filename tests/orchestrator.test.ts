import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { tempDir } from './helpers';

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

test('Autonomous Orchestrator：并行开发 → 独立 Review 发现错误 → Fixer → 集成', async () => {
  const dir = tempDir();
  const projectRoot = path.join(dir, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), projectRoot, { recursive: true });
  git(projectRoot, ['init', '-q', '-b', 'main']);
  git(projectRoot, ['config', 'user.name', 'Orchestrator Test']);
  git(projectRoot, ['config', 'user.email', 'orchestrator@local']);
  git(projectRoot, ['add', '-A']);
  git(projectRoot, ['commit', '-q', '-m', 'fixture: base calculator']);

  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'Autonomous Calculator', rootPath: projectRoot, baseBranch: 'main' });
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir,
    concurrency: 2,
    plannerMode: 'rules',
    reviewerMode: 'deterministic',
    providerOverride: 'scripted',
    requireRealProvider: false,
    allowScriptedForTests: true,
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
  assert.equal(report.realAi, false, 'scripted test must be labeled non-AI');
  assert.equal(report.provider, 'scripted');
  assert.equal(report.ok, true, report.blockedReason || JSON.stringify(report.integration));
  assert.ok(report.plan);
  assert.equal(report.tasks.filter((task) => task.role === 'worker').length >= 2, true);
  const developers = report.agents.filter((agent) => agent.role === 'worker');
  assert.ok(developers.length >= 2);
  assert.equal(new Set(developers.map((agent) => agent.id)).size >= 2, true);

  // 两个 Developer 真实并行：scripted 每个 1.2s，窗口应重叠。
  const runs = store.state.runs
    .filter((run) => report.tasks.some((task) => task.id === run.taskId && task.role === 'worker'))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  assert.ok(runs.length >= 2);
  const delta = Math.abs(new Date(runs[0].startedAt).getTime() - new Date(runs[1].startedAt).getTime());
  assert.ok(delta < 800, `parallel start delta too large: ${delta}`);

  // 确定性 Reviewer 发现开发者代码中的 eval/硬编码密码，并创建 Fixer。
  const rejected = report.reviews.find((review) => review.approved === false);
  assert.ok(rejected, 'reviewer should reject the preset bug');
  assert.match(JSON.stringify(rejected?.issues), /eval|密码/);
  const fixerTasks = report.tasks.filter((task) => task.role === 'fixer');
  assert.ok(fixerTasks.length >= 1);
  assert.ok(report.reviews.some((review) => review.approved === true));
  assert.equal(report.integration?.attempted, true);
  assert.equal(report.integration?.passed, true, report.integration?.reason);
  assert.ok(report.integration?.commit, 'integration commit missing');

  // 真实日志、测试结果、Git 分支/提交存在。
  assert.ok(fs.existsSync(report.logPath));
  const reportFile = report.reportPath as string;
  assert.ok(fs.existsSync(reportFile));
  const tests = store.state.testResults.filter((result) => result.passed);
  assert.ok(tests.length >= 3, `expected worker + fixer + integration tests, got ${tests.length}`);
  const branches = git(projectRoot, ['branch', '--list']);
  assert.match(branches, /agent\/|task\//);
  assert.ok(git(projectRoot, ['log', '--oneline', '-1']).length > 0);
  const projectLog = path.join(dir, 'runs', 'projects', project.id, 'events.jsonl');
  assert.ok(fs.existsSync(projectLog), 'project unified log missing');
  const projectEvents = fs.readFileSync(projectLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.ok(projectEvents.some((event) => event.type === 'task.completed'));
  assert.ok(fs.readdirSync(path.join(dir, 'runs', 'sessions', project.id)).some((file) => file.startsWith('session-') && file.endsWith('.jsonl')), 'project session log missing');
  assert.ok(fs.readdirSync(path.join(dir, 'runs', 'integration-claims')).some((file) => file.endsWith('.json')), 'integration claim missing');
  assert.equal((store as unknown as { statusGuard?: unknown }).statusGuard, undefined, 'store guard must be cleared after finish');

  fs.rmSync(dir, { recursive: true, force: true });
});
