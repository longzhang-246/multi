import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { repairAndValidatePlan, validateExecutionPlan } from '../src/core/plan-validator';
import { tempDir } from './helpers';
import type { DevelopmentPlan } from '../src/core/planner';

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function basePlan(overrides: Partial<DevelopmentPlan> = {}): DevelopmentPlan {
  return {
    id: 'plan_test',
    projectId: 'prj_test',
    goal: '开发一个可以离线打开的 HTML 百分比换算器。',
    summary: 'test',
    assumptions: [],
    risks: [],
    scan: { rootPath: '.', branch: 'main', files: [], languages: [], packageScripts: {}, hasTests: false },
    tasks: [{
      key: 'work-1',
      title: '实现百分比换算器页面',
      description: '生成离线 HTML',
      role: 'worker',
      provider: 'scripted',
      dependsOn: [],
      fileClaims: ['index.html'],
      acceptance: { file: process.execPath, args: ['-e', '0'], display: 'node -e 0' },
    }],
    createdAt: new Date().toISOString(),
    aiBacked: false,
    maxRepairCycles: 1,
    ...overrides,
  };
}

test('计划校验：缺验收标准能被确定性补齐并通过复检', () => {
  const plan = basePlan();
  plan.tasks[0].acceptance = undefined as never;
  const before = validateExecutionPlan(plan);
  assert.ok(before.some((issue) => issue.errorCode === 'TASK_MISSING_ACCEPTANCE'));
  const repaired = repairAndValidatePlan(plan);
  assert.equal(repaired.issuesAfter.length, 0);
  assert.ok(repaired.repairs.some((item) => item.includes('补验收标准')));
  assert.ok(repaired.plan.tasks[0].acceptance.args.includes('--test'));
});

test('计划校验：缺交付文件会被补齐，缺依赖/循环会被断开', () => {
  const plan = basePlan();
  plan.tasks[0].fileClaims = [];
  plan.tasks[0].dependsOn = ['missing'];
  const result = repairAndValidatePlan(plan);
  assert.equal(result.plan.tasks[0].fileClaims.length > 0, true);
  assert.deepEqual(result.plan.tasks[0].dependsOn, []);
  assert.equal(result.issuesAfter.length, 0);
  const original = basePlan();
  const a = original.tasks[0];
  original.tasks = [
    { ...a, key: 'a', fileClaims: ['a.html'], dependsOn: ['b'] },
    { ...a, key: 'b', fileClaims: ['b.html'], dependsOn: ['a', 'c'] },
    { ...a, key: 'c', fileClaims: ['c.html'], dependsOn: [] },
  ];
  const acyclic = repairAndValidatePlan(original).plan;
  assert.deepEqual(acyclic.tasks.find((task) => task.key === 'b')?.dependsOn, ['c']);
});

test('计划校验：无法修复的空任务错误会被结构化返回', () => {
  const plan = basePlan({ tasks: [] });
  const issues = validateExecutionPlan(plan);
  assert.ok(issues.some((issue) => issue.errorCode === 'PLAN_MISSING_TASKS'));
  const repaired = repairAndValidatePlan(plan);
  assert.equal(repaired.plan.tasks.length, 1);
  assert.equal(repaired.issuesAfter.length, 0);
});

test('端到端离线：目标 → 计划 → 故意缺验收 → 自动补齐 → Scripted Worker → HTML 文件', async () => {
  const dir = tempDir();
  const projectRoot = path.join(dir, 'percentage-converter');
  fs.mkdirSync(projectRoot, { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'README.md'), '# fixture\n', 'utf8');
  git(projectRoot, ['init', '-q', '-b', 'main']);
  git(projectRoot, ['config', 'user.name', 'Plan Validator Test']);
  git(projectRoot, ['config', 'user.email', 'plan@local']);
  git(projectRoot, ['add', '-A']);
  git(projectRoot, ['commit', '-q', '-m', 'fixture: base']);

  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: '百分比换算器 E2E', rootPath: projectRoot, baseBranch: 'main' });
  const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>百分比换算器</title><input id="a"><input id="b"><output id="o"></output><script>function calc(a,b){return (Number(a)/100)*Number(b)};document.addEventListener("input",()=>{document.querySelector("#o").textContent=String(calc(document.querySelector("#a").value,document.querySelector("#b").value))})</script></html>';
  let repairedIssues = -1;
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir,
    concurrency: 1,
    plannerMode: 'rules',
    reviewerMode: 'deterministic',
    providerOverride: 'scripted',
    requireRealProvider: false,
    allowScriptedForTests: true,
    maxRepairCycles: 0,
    finalReview: false,
    payloads: { 'index.html': html },
    planTransform: (plan) => {
      // 故意制造一次计划缺项，验证集成路径会自动补齐。
      plan.tasks[0].acceptance = undefined as never;
      const repaired = repairAndValidatePlan(plan);
      repairedIssues = repaired.issuesBefore.length;
      return repaired.plan;
    },
  });

  const report = await orchestrator.run(project.id, '开发一个可以离线打开的 HTML 百分比换算器。');
  assert.ok(report.tasks.length >= 1);
  const deliveredTask = store.getTask(report.tasks[0].id);
  assert.equal(deliveredTask?.fileClaims.includes('index.html'), true);
  assert.equal(repairedIssues > 0, true, 'should have detected a plan issue');
  const delivered = path.join(projectRoot, 'index.html');
  if (!fs.existsSync(delivered)) {
    console.error('E2E_DEBUG', JSON.stringify({ report, tasks: store.state.tasks, runs: store.state.runs, plan: report.plan, files: fs.readdirSync(projectRoot, { recursive: true }) }, null, 2));
  }
  assert.ok(fs.existsSync(delivered), 'worker must create index.html');
  assert.match(fs.readFileSync(delivered, 'utf8'), /百分比换算器|calc/);
  assert.equal(report.realAi, false, 'scripted offline run must be labeled non-AI');
  assert.ok(store.state.runs.some((run) => run.taskId === report.tasks[0].id), 'run must be persisted');
  assert.ok(report.ok === true, report.blockedReason || JSON.stringify(report.integration));
});

test('单文件网页合并 CSS 声明，测试依赖最终实现', () => {
  const plan = basePlan({ goal: '交付一份单文件 HTML 计时器' });
  const original = plan.tasks[0];
  plan.tasks = [
    { ...original, key: 'page', fileClaims: ['src/timer.html'] },
    { ...original, key: 'style', fileClaims: ['src/timer.css'], dependsOn: ['page'] },
    { ...original, key: 'test', fileClaims: ['test/timer.test.js'] },
  ];
  const repaired = repairAndValidatePlan(plan);
  assert.ok(repaired.issuesBefore.some((issue) => issue.errorCode === 'PLAN_SINGLE_HTML_REQUIRED'));
  assert.deepEqual(repaired.plan.tasks[1].fileClaims, ['src/timer.html']);
  assert.deepEqual(repaired.plan.tasks[2].dependsOn, ['page', 'style']);
  assert.deepEqual(repaired.plan.tasks[2].acceptance.args, ['--test', 'test/timer.test.js']);
});

test('必需的功能测试会自动补齐，只有实际通过后才合入主分支', async (t) => {
  const goal = '制作单文件 HTML 计时器，自动验收。功能用例：开始计时、以及暂停计时。';
  const testFile = 'tests/delivery-test.test.cjs';
  const scripts = {
    empty: '// no test registered',
    dependency: 'require("jsdom");',
    skipped: 'require("node:test").skip("required case", () => {});',
    superficial: 'require("node:test")("HTML exists", () => require("node:assert/strict").ok(require("node:fs").existsSync("index.html")));',
    passed: 'const test = require("node:test"); const a = require("node:assert/strict"); const code = require("node:fs").readFileSync("index.html", "utf8").split("<script>")[1].split("</script>")[0]; const timer = require("node:vm").runInNewContext(code); test("验收用例 1｜开始计时", () => a.equal(timer.start(), true)); test("验收用例 2｜暂停计时", () => a.equal(timer.pause(), false));',
  };
  const page = '<html><title>timer</title><script>let running = false; ({ start() { running = true; return running; }, pause() { running = false; return running; } })</script></html>';
  for (const [mode, script] of Object.entries({ ...scripts, behavior: scripts.passed })) {
    await t.test(mode, async () => {
      const dir = tempDir();
      const root = path.join(dir, 'project');
      fs.mkdirSync(root);
      git(root, ['init', '-q', '-b', 'main']);
      git(root, ['config', 'user.name', 'Test']);
      git(root, ['config', 'user.email', 'test@local']);
      git(root, ['commit', '-qm', 'fixture', '--allow-empty']);
      const store = new StateStore(path.join(dir, 'data'));
      store.load();
      const project = store.createProject({ name: 'Test', rootPath: root, baseBranch: 'main' });
      const shouldRepair = mode === "superficial" || mode === "dependency";
      const shouldPass = mode === "passed" || shouldRepair || mode === "behavior";
      const orchestrator = new AutonomousOrchestrator(store, {
        baseDir: dir, plannerMode: 'rules', reviewerMode: 'deterministic', finalReview: false,
        providerOverride: 'scripted', requireRealProvider: false, allowScriptedForTests: true,
        payloads: { 'index.html': mode === "behavior" ? page.replace("pause() { running = false", "pause() { running = true").replace("<script>", "<script>const password = 'admin123'; ") : page, [testFile]: script },
        fixPayloads: mode === "behavior" ? { "index.html": page } : shouldRepair ? { [testFile]: scripts.passed } : undefined,
        planTransform: (plan) => {
          if (mode === "superficial") {
            plan.goal = "制作单文件 HTML 计时器";
            plan.aiBacked = true;
            plan.functionalCases = ["开始计时", "暂停计时"];
          }
          const repaired = repairAndValidatePlan(plan);
          assert.ok(repaired.issuesBefore.some((issue) => issue.errorCode === 'PLAN_HTML_TEST_REQUIRED'));
          assert.ok(repaired.plan.tasks.some((task) => task.fileClaims.includes(testFile) && task.dependsOn.length));
          return repaired.plan;
        },
      });
      try {
        const report = await orchestrator.run(project.id, goal);
        assert.equal(report.ok, shouldPass, report.blockedReason);
        assert.equal(fs.existsSync(path.join(root, 'index.html')), shouldPass);
        const errors = store.state.runs.map((run) => run.errorMessage).join(' ');
        if (mode === 'behavior') {
          const fixer = report.tasks.find((task) => task.role === 'fixer');
          assert.ok(fixer && fixer.status === 'Completed');
          assert.deepEqual(store.getTask(fixer.id)?.fileClaims, ['index.html']);
          assert.equal(report.tasks.filter((task) => task.role === 'fixer').length, 1);
          assert.equal(store.getTask(fixer.id)?.repairCoversTaskIds?.length, 1);
          assert.equal(fs.readFileSync(path.join(root, testFile), 'utf8').trim(), script);
          assert.match(errors, /页面功能断言失败.*暂停计时/);
        }
        if (mode === 'empty') assert.match(errors, /没有注册用例/);
        if (mode === 'dependency') {
          assert.match(errors, /不可用的依赖 jsdom/);
          assert.equal(report.tasks.filter((task) => task.role === 'fixer' && task.status === 'Completed').length, 1);
        }
        if (mode === 'skipped') assert.match(errors, /1 项跳过/);
        if (mode === 'superficial') {
          assert.match(errors, /缺少功能用例通过记录.*开始计时.*暂停计时/);
          assert.equal(report.tasks.filter((task) => task.role === 'fixer' && task.status === 'Completed').length, 1);
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});

test('逗号合写的规划清单拆开，原仓库真实文件名保留', () => {
  const plan = basePlan({ goal: '制作离线计算器' });
  const task = plan.tasks[0];
  task.fileClaims = ['index.html, style.css，src/app.js', 'docs/a,b.md'];
  task.acceptance.expectedFiles = task.fileClaims;
  plan.scan.files = ['docs/a,b.md'];
  const { plan: fixed } = repairAndValidatePlan(plan);
  assert.deepEqual(fixed.tasks[0].fileClaims, ['index.html', 'style.css', 'src/app.js', 'docs/a,b.md']);
  assert.deepEqual(fixed.tasks[0].acceptance.expectedFiles, fixed.tasks[0].fileClaims);
});
