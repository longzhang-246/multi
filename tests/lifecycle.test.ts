import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LifecycleManager, classifyComplexity } from '../src/core/lifecycle';
import { DevelopmentPlan } from '../src/core/planner';
import { makeTask, tempDir } from './helpers';

function basePlan(overrides: Partial<DevelopmentPlan> = {}): DevelopmentPlan {
  return {
    id: 'plan_test',
    projectId: 'prj_test',
    goal: '做一个单页时钟',
    summary: '时钟',
    assumptions: [],
    risks: [],
    requirements: [
      { id: 'R1', text: '显示当前时间', verify: '打开页面看到时间' },
      { id: 'R2', text: '不得添加天气模块', verify: '检查页面无天气' },
    ],
    scan: { rootPath: '/tmp', branch: 'main', files: [], languages: [], packageScripts: {}, hasTests: false },
    tasks: [],
    createdAt: new Date().toISOString(),
    aiBacked: true,
    maxRepairCycles: 1,
    ...overrides,
  } as DevelopmentPlan;
}

test('复杂度分级：简单工具 L1，库存/数据库 L3', () => {
  assert.equal(classifyComplexity('做一个计算器', 2, 2), 'L1');
  assert.equal(classifyComplexity('做一个多功能离线工具箱', 3, 1), 'L2');
  assert.equal(classifyComplexity('库存管理系统，带数据库和登录接口', 5, 12), 'L5');
});

test('需求基线冻结：版本递增且保留历史', () => {
  const manager = new LifecycleManager(tempDir());
  const first = manager.freeze({ projectId: 'prj_a', goal: '时钟', plan: basePlan(), runId: 'run_1' });
  const second = manager.freeze({ projectId: 'prj_a', goal: '时钟', plan: basePlan(), runId: 'run_2' });
  assert.equal(first.version, 1);
  assert.equal(second.version, 1);
  assert.equal(first.baselineId, second.baselineId);
  const changed = manager.freeze({ projectId: 'prj_a', goal: '时钟（增加秒表）', plan: basePlan({ goal: '时钟（增加秒表）' }), runId: 'run_3' });
  assert.equal(changed.version, 2);
  assert.notEqual(first.baselineId, changed.baselineId);
  const confirmed = manager.confirmBaseline('prj_a', first.baselineId);
  assert.equal(confirmed.confirmedBy, 'BOSS');
  assert.ok(confirmed.confirmedAt);
  assert.equal(first.frozenBy, 'BOSS');
  assert.ok(first.requirements.length >= 1);
});

test('设计门禁：任务契约完整才通过', () => {
  const manager = new LifecycleManager(tempDir());
  const baseline = manager.freeze({ projectId: 'prj_a', goal: '时钟', plan: basePlan(), runId: 'run_1' });
  const goodTask = makeTask('prj_a', {
    title: '实现时钟 UI',
    description: 'R1 显示当前时间；R2 不得添加天气模块',
    fileClaims: ['index.html'],
    dependsOn: [],
  });
  const good = manager.assessDesign({ projectId: 'prj_a', baseline, plan: basePlan(), tasks: [goodTask] });
  assert.equal(good.status, 'PASS', good.issues.join('; '));

  const missing = makeTask('prj_a', {
    title: '实现时钟',
    description: '做一个页面',
    fileClaims: [],
    acceptance: { file: process.execPath, args: [], display: '' },
  });
  const blocked = manager.assessDesign({ projectId: 'prj_a', baseline, plan: basePlan(), tasks: [missing] });
  assert.equal(blocked.status, 'BLOCKED');
  assert.ok(blocked.issues.some((issue) => /范围|验收|需求未映射/.test(issue)));
});

test('L3 项目缺少架构/数据/接口/异常/安全/测试设计时阻断实施', () => {
  const manager = new LifecycleManager(tempDir());
  const goal = '库存管理系统，带数据库、登录、接口和审计';
  const plan = basePlan({ goal });
  const baseline = manager.freeze({ projectId: 'prj_l3', goal, plan, runId: 'run_l3' });
  const task = makeTask('prj_l3', {
    title: '库存入库',
    description: 'R1 显示当前时间；R2 不得添加天气模块',
    fileClaims: ['src/inventory.ts'],
  });
  const design = manager.assessDesign({ projectId: 'prj_l3', baseline, plan, tasks: [task] });
  assert.equal(design.complexity, 'L3');
  assert.equal(design.status, 'BLOCKED');
  assert.ok(design.missingSections.includes('architecture'));
});

test('提交 L3 设计资料后，设计门禁可放行', () => {
  const manager = new LifecycleManager(tempDir());
  const goal = '库存管理系统，带数据库、登录、接口和审计';
  const plan = basePlan({ goal });
  const baseline = manager.freeze({ projectId: 'prj_l3d', goal, plan, runId: 'run_l3d' });
  const submission = manager.submitDesign({
    projectId: 'prj_l3d', baselineId: baseline.baselineId, submittedBy: 'BOSS',
    sections: { architecture: '模块', data: '数据', interfaces: '接口', exceptions: '异常', security: '安全', ui_design: 'UI', prototype: '原型', business_flow: '流程', test_plan: '测试', acceptance_map: '验收' },
  });
  assert.ok(submission.submissionId);
  const task = makeTask('prj_l3d', {
    title: '库存入库',
    description: 'R1 显示当前时间；R2 不得添加天气模块',
    fileClaims: ['src/inventory.ts'],
  });
  const design = manager.assessDesign({ projectId: 'prj_l3d', baseline, plan, tasks: [task] });
  assert.equal(design.status, 'PASS', design.issues.join('; '));
});

test('变更审批：登记不修改基线，BOSS 批准才生成新版本', () => {
  const manager = new LifecycleManager(tempDir());
  const plan = basePlan();
  const baseline = manager.freeze({ projectId: 'prj_change', goal: plan.goal, plan, runId: 'run_c1' });
  const request = manager.requestChange({ projectId: 'prj_change', baselineId: baseline.baselineId, goal: '时钟（增加秒表）', reason: 'BOSS 新需求', impact: ['时钟 UI'], regressionScope: ['时钟显示'] });
  assert.deepEqual(request.impact, ['时钟 UI']);
  assert.deepEqual(request.regressionScope, ['时钟显示']);
  assert.equal(request.status, 'PENDING');
  assert.equal(manager.snapshot('prj_change').baselines.length, 1);
  const approved = manager.decideChange({ projectId: 'prj_change', requestId: request.requestId, approve: true });
  assert.equal(approved.request.status, 'APPROVED');
  assert.equal(approved.baseline?.version, 2);
  assert.equal(manager.snapshot('prj_change').baselines.length, 2);
  const request2 = manager.requestChange({ projectId: 'prj_change', goal: '时钟（再改）', reason: '再改' });
  const rejected = manager.decideChange({ projectId: 'prj_change', requestId: request2.requestId, approve: false });
  assert.equal(rejected.request.status, 'REJECTED');
  assert.equal(manager.snapshot('prj_change').baselines.length, 2);
});

test('交付文件门禁：目标声明的验收记录缺失时阻断', () => {
  const manager = new LifecycleManager(tempDir());
  const goal = '做一个工具箱，交付 index.html 和 验收记录.md';
  const plan = basePlan({ goal });
  const baseline = manager.freeze({ projectId: 'prj_files', goal, plan, runId: 'run_files' });
  assert.ok(baseline.requiredArtifacts.includes('index.html'));
  assert.ok(baseline.requiredArtifacts.includes('验收记录.md'));
  assert.equal(baseline.requiredArtifacts.includes('和验收记录.md'), false);
  const task = makeTask('prj_files', { title: '工具箱', description: 'R1 显示当前时间；R2 不得添加天气模块', status: 'Completed', fileClaims: ['index.html'] });
  const missing = manager.assessDelivery({ projectId: 'prj_files', baseline, tasks: [task], integrationPassed: true, finalReviewPassed: true, deliveredFiles: ['index.html'] });
  assert.equal(missing.status, 'BLOCKED');
  assert.ok(missing.issues.some((issue) => issue.includes('验收记录.md')));
  assert.ok(missing.trace.length >= 2);
  const passed = manager.assessDelivery({ projectId: 'prj_files', baseline, tasks: [task], integrationPassed: true, finalReviewPassed: true, deliveredFiles: ['index.html', '验收记录.md'] });
  assert.equal(passed.status, 'PASS', passed.issues.join('; '));
});

test('交付门禁：需求覆盖、任务完成和集成审查缺一不可', () => {
  const manager = new LifecycleManager(tempDir());
  const plan = basePlan();
  const baseline = manager.freeze({ projectId: 'prj_d', goal: plan.goal, plan, runId: 'run_d' });
  const done = makeTask('prj_d', {
    title: '实现时钟',
    description: 'R1 显示当前时间；R2 不得添加天气模块',
    status: 'Completed',
    fileClaims: ['index.html'],
  });
  const passed = manager.assessDelivery({ projectId: 'prj_d', baseline, tasks: [done], integrationPassed: true, finalReviewPassed: true });
  assert.equal(passed.status, 'PASS', passed.issues.join('; '));

  const failed = manager.assessDelivery({ projectId: 'prj_d', baseline, tasks: [done], integrationPassed: false, finalReviewPassed: true });
  assert.equal(failed.status, 'BLOCKED');
  assert.ok(failed.issues.includes('集成测试未通过'));
});
