import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AiPlanRepairer, PlanAiRepairError, mergePlanRepair } from '../src/core/ai-plan-repair';
import { PlanValidationError, repairExecutionPlan, validateExecutionPlan } from '../src/core/plan-validator';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { tempDir } from './helpers';
import type { DevelopmentPlan } from '../src/core/planner';
import type { Project } from '../src/core/types';

function project(): Project {
  return {
    id: 'prj_repair',
    name: 'repair test',
    description: '',
    rootPath: process.cwd(),
    baseBranch: 'main',
    teamId: '',
    leadAgentId: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    archived: false,
  } as Project;
}

function plan(overrides: Partial<DevelopmentPlan> = {}): DevelopmentPlan {
  return {
    id: 'plan_repair',
    projectId: 'prj_repair',
    goal: '开发离线百分比换算器',
    summary: 'repair fixture',
    assumptions: [],
    risks: [],
    scan: { rootPath: process.cwd(), branch: 'main', files: [], languages: [], packageScripts: {}, hasTests: false },
    tasks: [{
      key: 'work-1',
      title: '实现页面',
      description: '实现离线页面',
      role: 'worker',
      provider: undefined as never,
      dependsOn: [],
      fileClaims: ['index.html'],
      acceptance: { file: process.execPath, args: ['--test'], display: 'node --test' },
    }],
    createdAt: new Date().toISOString(),
    aiBacked: true,
    maxRepairCycles: 1,
    ...overrides,
  };
}

function repairOptions(overrides: Record<string, unknown> = {}) {
  return { project: project(), scan: plan().scan, maxAttempts: 2, ...overrides };
}

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

test('AI 定向修复：Planner 只补缺失 Provider，保留目标与原任务', async () => {
  const original = plan();
  const issues = validateExecutionPlan(original);
  assert.ok(issues.some((issue) => issue.errorCode === 'TASK_MISSING_PROVIDER'));
  const planner = {
    provider: 'scripted',
    model: 'mock',
    calls: 0,
    async plan() {
      this.calls += 1;
      const candidate = plan();
      candidate.goal = '被篡改的目标';
      candidate.tasks[0].provider = 'scripted';
      return candidate;
    },
  };
  const repairer = new AiPlanRepairer(planner, repairOptions());
  const result = await repairer.repair(original, issues);
  assert.equal(planner.calls, 1);
  assert.equal(result.attempts.length, 1);
  assert.equal(result.plan.goal, original.goal, 'goal must not change');
  assert.equal(result.plan.tasks[0].provider, 'scripted');
});

test('AI 定向修复：第一次失败，第二次成功', async () => {
  let calls = 0;
  const planner = {
    async plan() {
      calls += 1;
      const candidate = plan();
      if (calls === 1) return candidate; // 仍缺 provider
      candidate.tasks[0].provider = 'scripted';
      return candidate;
    },
  };
  const original = plan();
  const repairer = new AiPlanRepairer(planner, repairOptions());
  const result = await repairer.repair(original, validateExecutionPlan(original));
  assert.equal(calls, 2);
  assert.equal(result.attempts.length, 2);
  assert.equal(result.plan.tasks[0].provider, 'scripted');
});

test('AI 定向修复：连续两次失败保留原始计划并暴露尝试记录', async () => {
  const planner = { async plan() { return plan(); } };
  const original = plan();
  const repairer = new AiPlanRepairer(planner, repairOptions());
  await assert.rejects(
    () => repairer.repair(original, validateExecutionPlan(original)),
    (error: unknown) => error instanceof PlanAiRepairError && error.attempts.length === 2 && error.originalPlan.goal === original.goal,
  );
});

test('Planner 意外删除任务不会删除原任务', () => {
  const original = plan();
  const candidate = plan({ tasks: [] as never });
  const result = mergePlanRepair(original, candidate, validateExecutionPlan(original));
  assert.equal(result.plan.tasks.length, 1);
  assert.equal(result.plan.tasks[0].key, 'work-1');
});

test('预算/权限闸门在调用 Planner 前阻止', async () => {
  let called = false;
  const planner = { async plan() { called = true; return plan(); } };
  const repairer = new AiPlanRepairer(planner, repairOptions({ authorize: () => { throw new Error('budget blocked'); } }));
  await assert.rejects(() => repairer.repair(plan(), validateExecutionPlan(plan())), /budget blocked/);
  assert.equal(called, false);
});

test('非自动修复问题不会交给 Planner 绕过', async () => {
  let called = false;
  const planner = { async plan() { called = true; return plan(); } };
  const repairer = new AiPlanRepairer(planner, repairOptions());
  const issues = [{ errorCode: 'PERMISSION_DENIED', severity: 'error' as const, fieldPath: 'task', taskId: 'work-1', description: '权限不足', expected: '授权', actual: 'denied', repairHint: '人工审批', autoRepairable: false }];
  await assert.rejects(() => repairer.repair(plan(), issues), PlanValidationError);
  assert.equal(called, false);
});

test('修复后再次校验仍缺验收标准则拒绝进入 Task', () => {
  const original = plan();
  original.tasks[0].acceptance = undefined as never;
  const repaired = repairExecutionPlan(original);
  assert.equal(repaired.issuesAfter.some((issue) => issue.errorCode === 'TASK_MISSING_ACCEPTANCE'), false);
  // 该 fixture 仍缺 Provider，必须继续被 Validator 拦住，不能因为补验收就强行通过。
  assert.equal(repaired.issuesAfter.some((issue) => issue.errorCode === 'TASK_MISSING_PROVIDER'), true);
});

test('端到端离线：AI Planner 定向补 Provider → 再次校验 → Worker 交付 HTML', async () => {
  const dir = tempDir();
  const root = path.join(dir, 'ai-repair-percentage');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'README.md'), '# fixture\n', 'utf8');
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.name', 'AI Plan Repair Test']);
  git(root, ['config', 'user.email', 'ai-repair@local']);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'fixture: base']);

  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'AI 定向修复离线验收', rootPath: root, baseBranch: 'main' });
  const html = '<!doctype html><html lang="zh-CN"><title>百分比换算器</title><script>function calc(a,b){return a/100*b}</script></html>';
  let aiCalls = 0;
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
    planTransform: async (plan) => {
      const base = repairExecutionPlan(plan);
      // 规则无法决定 Provider，留给 AI Planner；这是本次唯一要补的缺口。
      base.plan.tasks[0].provider = undefined as never;
      const issues = validateExecutionPlan(base.plan);
      assert.ok(issues.some((issue) => issue.errorCode === 'TASK_MISSING_PROVIDER'));
      const fakePlanner = {
        provider: 'scripted',
        model: 'mock-planner',
        async plan() {
          aiCalls += 1;
          const candidate = { ...base.plan, tasks: [{ ...base.plan.tasks[0], provider: 'scripted' as const }] };
          return candidate;
        },
      };
      const result = await new AiPlanRepairer(fakePlanner, {
        project: project as Project,
        scan: base.plan.scan,
        maxAttempts: 2,
      }).repair(base.plan, issues);
      assert.equal(aiCalls, 1, 'AI Planner must be called exactly once');
      return result.plan;
    },
  });
  const report = await orchestrator.run(project.id, '开发一个可以离线打开的 HTML 百分比换算器。');
  assert.equal(aiCalls, 1);
  const delivered = path.join(root, 'index.html');
  if (!fs.existsSync(delivered)) console.error('AI_E2E_DEBUG', JSON.stringify({ report, tasks: store.state.tasks, runs: store.state.runs }, null, 2));
  assert.ok(fs.existsSync(delivered), 'worker must deliver index.html');
  assert.match(fs.readFileSync(delivered, 'utf8'), /百分比换算器/);
  assert.ok(report.ok === true, report.blockedReason || JSON.stringify(report.integration));
  assert.equal(report.realAi, false, 'offline scripted must not claim real AI');
  if (process.env.MDC_EVIDENCE_DIR) {
    const evidence = path.resolve(process.env.MDC_EVIDENCE_DIR);
    fs.mkdirSync(evidence, { recursive: true });
    fs.writeFileSync(path.join(evidence, 'ai-plan-repair-report.json'), JSON.stringify({ aiCalls, report }, null, 2), 'utf8');
    fs.copyFileSync(delivered, path.join(evidence, 'index.html'));
  }
});

test('单文件网页缺用例时只请求验收补丁，保留执行方案', async () => {
  const original = plan({ goal: '制作单文件 HTML 换算器' });
  original.tasks[0].provider = 'deepseek';
  const initial = repairExecutionPlan(original);
  assert.deepEqual(initial.issuesAfter.map((issue) => issue.errorCode), ['PLAN_FUNCTIONAL_CASES_REQUIRED']);
  let calls = 0;
  const repairer = new AiPlanRepairer({
    async plan() { throw new Error('不得重做完整方案'); },
    async acceptanceCases(goal) {
      assert.equal(goal, original.goal);
      calls++;
      return ['输入 2 公里，显示 2000 米'];
    },
  }, repairOptions());
  const fixed = await repairer.repair(initial.plan, initial.issuesAfter);
  assert.equal(calls, 1);
  assert.deepEqual(fixed.plan.functionalCases, ['输入 2 公里，显示 2000 米']);
  assert.deepEqual(fixed.plan.tasks.map((task) => task.key), initial.plan.tasks.map((task) => task.key));
});
