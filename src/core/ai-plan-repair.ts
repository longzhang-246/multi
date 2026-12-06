import { nowIso } from './store';
import type { DevelopmentPlan, PlannedTask, RepoScan } from './planner';
import type { PlanIssue } from './plan-validator';
import { PlanValidationError, repairExecutionPlan } from './plan-validator';
import type { Project } from './types';

export interface PlanRepairPlannerInput {
  project: Project;
  goal: string;
  scan: RepoScan;
}

export interface PlanRepairPlanner {
  provider?: string;
  model?: string;
  lastUsage?: { inputTokens?: number; outputTokens?: number; calls?: number };
  acceptanceCases?(goal: string): Promise<string[]>;
  plan(input: PlanRepairPlannerInput): Promise<DevelopmentPlan>;
}

export interface PlanRepairAttempt {
  attempt: number;
  at: string;
  plannerProvider?: string;
  plannerModel?: string;
  issuesBefore: PlanIssue[];
  issuesAfter: PlanIssue[];
  repairs: string[];
  rawPlanId?: string;
  error?: string;
}

export interface PlanRepairOptions {
  maxAttempts?: number;
  /** 调用真实 Planner 前的预算/权限闸门；throw 即阻止调用。 */
  authorize?: () => void;
  recordUsage?: (usage: { inputTokens?: number; outputTokens?: number; calls?: number } | undefined, attempt: number) => void;
  onAttempt?: (attempt: PlanRepairAttempt) => void;
  project: Project;
  scan: DevelopmentPlan['scan'];
}

export class PlanAiRepairError extends PlanValidationError {
  readonly attempts: PlanRepairAttempt[];
  readonly originalPlan: DevelopmentPlan;
  readonly lastPlan: DevelopmentPlan;
  constructor(originalPlan: DevelopmentPlan, lastPlan: DevelopmentPlan, issues: PlanIssue[], attempts: PlanRepairAttempt[]) {
    super(issues, originalPlan.id);
    this.name = 'PlanAiRepairError';
    this.originalPlan = originalPlan;
    this.lastPlan = lastPlan;
    this.attempts = attempts;
  }
}

function taskKey(task: PlannedTask): string {
  return String(task.key || '');
}

function issueTaskKeys(issues: PlanIssue[]): Set<string> {
  return new Set(issues.map((issue) => issue.taskId).filter(Boolean) as string[]);
}

function cloneTask(task: PlannedTask): PlannedTask {
  return {
    ...task,
    dependsOn: [...(task.dependsOn || [])],
    fileClaims: [...(task.fileClaims || [])],
    acceptance: { ...(task.acceptance || {}) },
    payload: task.payload ? { ...task.payload } : task.payload,
  };
}

function clonePlan(plan: DevelopmentPlan): DevelopmentPlan {
  return {
    ...plan,
    assumptions: [...(plan.assumptions || [])],
    risks: [...(plan.risks || [])],
    tasks: (plan.tasks || []).map(cloneTask),
  };
}

/**
 * 将 Planner 返回的完整计划或任务补丁合并回原计划。
 * 关键约束：不改变原 goal，不删除原任务，只修 issues 指向的字段/补缺失任务。
 */
export function mergePlanRepair(original: DevelopmentPlan, candidate: DevelopmentPlan, issues: PlanIssue[]): { plan: DevelopmentPlan; applied: string[] } {
  const merged = clonePlan(original);
  const applied: string[] = [];
  if (issues.some((issue) => issue.errorCode === "PLAN_FUNCTIONAL_CASES_REQUIRED") && candidate.functionalCases?.length) {
    merged.functionalCases = candidate.functionalCases;
    applied.push("补齐用户需求的功能验收用例");
  }
  const candidateTasks = new Map((candidate?.tasks || []).map((task) => [taskKey(task), task]));
  const taskKeys = issueTaskKeys(issues);
  const originalKeys = new Set(merged.tasks.map(taskKey));

  for (const task of merged.tasks) {
    if (!taskKeys.size || !taskKeys.has(task.key)) continue;
    const fix = candidateTasks.get(task.key);
    if (!fix) continue;
    if (!task.title && fix.title) { task.title = fix.title; applied.push(`补标题：${task.key}`); }
    if (!task.description && fix.description) { task.description = fix.description; applied.push(`补描述：${task.key}`); }
    if (!task.fileClaims?.length && fix.fileClaims?.length) { task.fileClaims = [...new Set(fix.fileClaims)]; applied.push(`补交付文件：${task.key}`); }
    if (!task.acceptance || !task.acceptance.display) { task.acceptance = { ...fix.acceptance }; applied.push(`补验收：${task.key}`); }
    if (task.role === 'worker' && fix.role && fix.role !== 'worker') { task.role = fix.role; applied.push(`补角色：${task.key}`); }
    if (!task.provider && fix.provider) { task.provider = fix.provider; applied.push(`补 Provider：${task.key}`); }
    if (fix.dependsOn && !task.dependsOn?.length) { task.dependsOn = [...fix.dependsOn]; applied.push(`补依赖：${task.key}`); }
  }

  // 只补 Planner 新增的任务；不删除原计划中的任何任务。
  for (const fix of candidate?.tasks || []) {
    if (!fix.key || originalKeys.has(fix.key)) continue;
    merged.tasks.push(cloneTask(fix));
    originalKeys.add(fix.key);
    applied.push(`补任务：${fix.key}`);
  }

  return { plan: merged, applied };
}

/**
 * AI Planner 定向修复：最多 N 次，每次只把结构化 issues 反馈给 Planner，
 * 合并补丁后重新跑确定性修复和 Validator。原计划始终保留。
 */
export class AiPlanRepairer {
  constructor(private readonly planner: PlanRepairPlanner, private readonly options: PlanRepairOptions) {}

  async repair(plan: DevelopmentPlan, issues: PlanIssue[]): Promise<{ plan: DevelopmentPlan; attempts: PlanRepairAttempt[] }> {
    const maxAttempts = Math.max(0, Math.min(2, this.options.maxAttempts ?? 2));
    const attempts: PlanRepairAttempt[] = [];
    if (!maxAttempts) throw new PlanAiRepairError(plan, plan, issues, attempts);
    if (!issues.length) return { plan, attempts };
    // 只把允许 AI 修复的问题发给 Planner；预算/权限/危险操作类问题不得交给 AI 绕过。
    const repairable = issues.filter((issue) => issue.autoRepairable !== false);
    if (!repairable.length) throw new PlanValidationError(issues, plan.id);

    let current = clonePlan(plan);
    let currentIssues = issues;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      this.options.authorize?.();
      const prompt = this.buildPrompt(current, currentIssues);
      let candidate: DevelopmentPlan;
      try {
        if (this.planner.acceptanceCases && currentIssues.every((issue) => issue.errorCode === "PLAN_FUNCTIONAL_CASES_REQUIRED")) {
          candidate = { ...current, functionalCases: await this.planner.acceptanceCases(current.goal) };
        } else {
          candidate = await this.planner.plan({ project: this.options.project, goal: prompt, scan: this.options.scan || current.scan });
        }
        this.options.recordUsage?.(this.planner.lastUsage, attempt);
      } catch (error) {
        const record: PlanRepairAttempt = {
          attempt, at: nowIso(), plannerProvider: this.planner.provider, plannerModel: this.planner.model,
          issuesBefore: currentIssues, issuesAfter: currentIssues, repairs: [], error: (error as Error).message,
        };
        attempts.push(record);
        this.options.onAttempt?.(record);
        continue;
      }
      const merged = mergePlanRepair(current, candidate, currentIssues);
      // 合并后仍然先跑确定性修复，再严格校验；不允许降低 Validator。
      const deterministic = repairExecutionPlan(merged.plan);
      const after = deterministic.issuesAfter;
      const record: PlanRepairAttempt = {
        attempt, at: nowIso(), plannerProvider: this.planner.provider, plannerModel: this.planner.model,
        issuesBefore: currentIssues, issuesAfter: after, repairs: [...merged.applied, ...deterministic.repairs], rawPlanId: candidate.id,
      };
      attempts.push(record);
      this.options.onAttempt?.(record);
      current = deterministic.plan;
      currentIssues = after;
      if (!after.length) return { plan: current, attempts };
    }
    throw new PlanAiRepairError(plan, current, currentIssues, attempts);
  }

  private buildPrompt(plan: DevelopmentPlan, issues: PlanIssue[]): string {
    const correctTasks = plan.tasks.filter((task) => !issues.some((issue) => issue.taskId === task.key)).map((task) => task.key);
    return [
      plan.goal,
      '',
      '--- 计划定向修复 ---',
      '只修复下面的校验问题，不要改变用户原始需求，不要删除已有任务，不要新增无关任务。',
      '返回完整 JSON 计划，或只返回需要修复/新增的 tasks；已有正确任务必须保留。',
      `原始需求：${plan.goal}`,
      `不得修改：goal、已有正确任务 ${JSON.stringify(correctTasks)}、预算、权限、安全规则。`,
      `校验失败项：${JSON.stringify(issues, null, 2)}`,
      `当前完整计划：${JSON.stringify(plan, null, 2)}`,
      '修复建议：补任务标题/描述/交付文件/验收标准，或修正依赖；不要降低验收标准。',
    ].join('\n');
  }
}
