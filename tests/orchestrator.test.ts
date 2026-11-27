import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { WorkspaceManager } from '../src/core/workspace';
import { repairAndValidatePlan } from '../src/core/plan-validator';
import { StateStore } from '../src/core/store';
import { startServer } from '../src/server';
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
  const stale = new WorkspaceManager(path.join(dir, 'workspaces')).createIntegrationWorktree(project);
  fs.writeFileSync(path.join(stale.path, 'src', 'add.js'), 'throw new Error("old failed integration");\n');
  git(stale.path, ['add', 'src/add.js']);
  git(stale.path, ['commit', '-qm', 'stale conflicting candidate']);
  store.addWorkspace(stale);
  const timestamp = new Date().toISOString();
  store.createTask({
    id: 'old-task', inputHash: 'old-task', priority: 1, timeoutMs: 1000, projectId: project.id, taskKey: 'old:work-1', title: '上轮失败任务', description: '',
    role: 'worker', status: 'Failed', provider: 'scripted', fileClaims: ['src/add.js'], dependsOn: [],
    acceptance: { file: process.execPath, args: ['--test'], display: 'node --test' },
    attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 0,
    createdAt: timestamp, updatedAt: timestamp, orchestrationId: 'old-run',
  });
  let repairedIssues = 0;
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir,
    concurrency: 2,
    plannerMode: 'rules',
    reviewerMode: 'deterministic',
    providerOverride: 'scripted',
    requireRealProvider: false,
    allowScriptedForTests: true,
    maxRepairCycles: 2,
    planTransform: (plan) => {
      plan.tasks.find((task) => task.role === 'worker')!.acceptance = undefined as never;
      const repaired = repairAndValidatePlan(plan);
      repairedIssues = repaired.issuesBefore.length;
      return repaired.plan;
    },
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
  assert.equal(report.tasks.some((task) => task.id === 'old-task'), false);
  assert.equal(store.getTask('old-task')?.status, 'Failed');
  assert.ok(repairedIssues > 0, 'the plan must be repaired before task creation');
  assert.match(fs.readFileSync(path.join(projectRoot, 'src', 'add.js'), 'utf8'), /return a \+ b/);
  assert.match(fs.readFileSync(path.join(stale.path, 'src', 'add.js'), 'utf8'), /old failed integration/);
  assert.equal(report.tasks.filter((task) => task.role === 'worker').length >= 2, true);
  const developers = report.agents.filter((agent) => agent.role === 'worker');
  assert.ok(developers.length >= 2);
  assert.equal(new Set(developers.map((agent) => agent.id)).size >= 2, true);

  // 两个 Developer 真实并行：scripted 每个 1.2s，窗口应重叠。
  const runs = store.state.runs
    .filter((run) => report.tasks.some((task) => task.id === run.taskId && task.role === 'worker'))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  assert.equal(runs.length, 2, 'successful independent work must not execute again');
  assert.ok(runs[0].endedAt && runs[1].endedAt);
  assert.ok(Date.parse(runs[1].startedAt) < Date.parse(runs[0].endedAt), 'worker execution windows must overlap');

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

test('群聊任务入口：只接受一份执行请求并交付项目文件', async () => {
  const dir = tempDir();
  const root = path.join(dir, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), root, { recursive: true });
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.name', 'Group Dispatch Test']);
  git(root, ['config', 'user.email', 'dispatch@local']);
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'fixture']);
  const token = 'group-dispatch-offline-test-token';
  const app = await startServer({ port: 0, baseDir: dir, authToken: token, scriptedOnly: { payloads: {
    'src/add.js': "'use strict';\nfunction add(a, b) { return a + b; }\nmodule.exports = { add };\n",
    'src/multiply.js': "'use strict';\nfunction multiply(a, b) { return a * b; }\nmodule.exports = { multiply };\n",
  } } });
  try {
    const project = app.store.createProject({ name: '离线群聊派发', rootPath: root, baseBranch: 'main' });
    const goal = '实现 src/add.js 的 add(a,b)\n实现 src/multiply.js 的 multiply(a,b)';
    const submit = () => fetch(app.url + '/api/autonomous/run', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: project.id, goal }),
    });
    const results = await Promise.all([submit(), submit()]);
    assert.deepEqual(results.map((response) => response.status).sort(), [202, 409]);
    const accepted = await results.find((response) => response.ok)!.json() as { runId: string; run: { status: string } };
    assert.equal(accepted.run.status, "queued");
    const deadline = Date.now() + 25000;
    for (;;) {
      const result = await fetch(app.url + "/api/orchestrator/runs/" + accepted.runId, { headers: { authorization: "Bearer " + token } });
      const { run } = await result.json() as { run: { status: string; realAi: boolean; error?: string } };
      if (!["queued", "running"].includes(run.status)) {
        assert.equal(run.status, "completed", run.error);
        assert.equal(run.realAi, false);
        break;
      }
      assert.ok(Date.now() < deadline, "background run did not finish");
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const rejected = await results.find((response) => !response.ok)!.json() as { code: string };
    assert.equal(rejected.code, 'project_run_active');
    assert.match(git(root, ['show', 'HEAD:src/multiply.js']), /return a \* b/);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
