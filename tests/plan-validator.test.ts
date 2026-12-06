import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repairAndValidatePlan, validateExecutionPlan } from '../src/core/plan-validator';
import type { DevelopmentPlan } from '../src/core/planner';

// These tests intentionally exercise the deterministic planner/validator only.
// Host execution is disabled by policy; worker/isolated execution is covered by
// the dedicated worker tests instead of this legacy suite.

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
      acceptance: { file: process.execPath, args: ['--test'], display: 'node --test' },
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

test('计划校验：无法修复的空任务错误会被结构化返回并补齐', () => {
  const plan = basePlan({ tasks: [] });
  const issues = validateExecutionPlan(plan);
  assert.ok(issues.some((issue) => issue.errorCode === 'PLAN_MISSING_TASKS'));
  const repaired = repairAndValidatePlan(plan);
  assert.equal(repaired.plan.tasks.length, 1);
  assert.equal(repaired.issuesAfter.length, 0);
});

test('计划校验：HTML 计划会要求测试文件并保持实现依赖', () => {
  const plan = basePlan({
    goal: '制作单文件 HTML 计时器，自动验收。功能用例：开始计时、暂停计时。',
  });
  plan.tasks[0].fileClaims = ['index.html', 'tests/delivery-test.test.cjs'];
  plan.tasks[0].acceptance = { file: process.execPath, args: ['--test', 'tests/delivery-test.test.cjs'], display: 'node --test tests/delivery-test.test.cjs' };
  const repaired = repairAndValidatePlan(plan);
  const implementation = repaired.plan.tasks.find((task) => task.fileClaims.includes('index.html'));
  const tests = repaired.plan.tasks.find((task) => task.fileClaims.some((file) => file.includes('test')));
  assert.ok(implementation);
  assert.ok(tests);
  assert.equal(tests.fileClaims.some((file) => file.includes('test')), true);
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
