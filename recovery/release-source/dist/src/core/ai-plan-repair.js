"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AiPlanRepairer = exports.PlanAiRepairError = void 0;
exports.mergePlanRepair = mergePlanRepair;
const store_1 = require("./store");
const plan_validator_1 = require("./plan-validator");
class PlanAiRepairError extends plan_validator_1.PlanValidationError {
    attempts;
    originalPlan;
    lastPlan;
    constructor(originalPlan, lastPlan, issues, attempts) {
        super(issues, originalPlan.id);
        this.name = 'PlanAiRepairError';
        this.originalPlan = originalPlan;
        this.lastPlan = lastPlan;
        this.attempts = attempts;
    }
}
exports.PlanAiRepairError = PlanAiRepairError;
function taskKey(task) {
    return String(task.key || '');
}
function issueTaskKeys(issues) {
    return new Set(issues.map((issue) => issue.taskId).filter(Boolean));
}
function cloneTask(task) {
    return {
        ...task,
        dependsOn: [...(task.dependsOn || [])],
        fileClaims: [...(task.fileClaims || [])],
        acceptance: { ...(task.acceptance || {}) },
        payload: task.payload ? { ...task.payload } : task.payload,
    };
}
function clonePlan(plan) {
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
function mergePlanRepair(original, candidate, issues) {
    const merged = clonePlan(original);
    const applied = [];
    const candidateTasks = new Map((candidate?.tasks || []).map((task) => [taskKey(task), task]));
    const taskKeys = issueTaskKeys(issues);
    const originalKeys = new Set(merged.tasks.map(taskKey));
    for (const task of merged.tasks) {
        if (!taskKeys.size || !taskKeys.has(task.key))
            continue;
        const fix = candidateTasks.get(task.key);
        if (!fix)
            continue;
        if (!task.title && fix.title) {
            task.title = fix.title;
            applied.push(`补标题：${task.key}`);
        }
        if (!task.description && fix.description) {
            task.description = fix.description;
            applied.push(`补描述：${task.key}`);
        }
        if (!task.fileClaims?.length && fix.fileClaims?.length) {
            task.fileClaims = [...new Set(fix.fileClaims)];
            applied.push(`补交付文件：${task.key}`);
        }
        if (!task.acceptance || !task.acceptance.display) {
            task.acceptance = { ...fix.acceptance };
            applied.push(`补验收：${task.key}`);
        }
        if (task.role === 'worker' && fix.role && fix.role !== 'worker') {
            task.role = fix.role;
            applied.push(`补角色：${task.key}`);
        }
        if (!task.provider && fix.provider) {
            task.provider = fix.provider;
            applied.push(`补 Provider：${task.key}`);
        }
        if (fix.dependsOn && !task.dependsOn?.length) {
            task.dependsOn = [...fix.dependsOn];
            applied.push(`补依赖：${task.key}`);
        }
    }
    if (issues.some((issue) => issue.code === "requirement_coverage") && Array.isArray(candidate?.requirementCoverage)) {
        merged.requirementCoverage = candidate.requirementCoverage;
        applied.push("更新需求对应任务及验收方法");
    }
    // 只补 Planner 新增的任务；不删除原计划中的任何任务。
    for (const fix of candidate?.tasks || []) {
        if (issues.every((issue) => issue.code === "requirement_coverage") || !fix.key || originalKeys.has(fix.key))
            continue;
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
class AiPlanRepairer {
    planner;
    options;
    constructor(planner, options) {
        this.planner = planner;
        this.options = options;
    }
    async repair(plan, issues) {
        const maxAttempts = Math.max(0, Math.min(2, this.options.maxAttempts ?? 2));
        const attempts = [];
        if (!maxAttempts)
            throw new PlanAiRepairError(plan, plan, issues, attempts);
        if (!issues.length)
            return { plan, attempts };
        // 只把允许 AI 修复的问题发给 Planner；预算/权限/危险操作类问题不得交给 AI 绕过。
        const repairable = issues.filter((issue) => issue.autoRepairable !== false);
        if (!repairable.length)
            throw new plan_validator_1.PlanValidationError(issues, plan.id);
        let current = clonePlan(plan);
        let currentIssues = issues;
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            this.options.authorize?.();
            const prompt = this.buildPrompt(current, currentIssues);
            let candidate;
            try {
                candidate = await this.planner.plan({
                    project: this.options.project,
                    goal: prompt,
                    requirements: typeof current.requirementGoal === "string"
                        ? require("./delivery-contract").requirementClauses(current.requirementGoal) : undefined,
                    scan: this.options.scan || current.scan,
                });
                this.options.recordUsage?.(this.planner.lastUsage, attempt);
            }
            catch (error) {
                const record = {
                    attempt, at: (0, store_1.nowIso)(), plannerProvider: this.planner.provider, plannerModel: this.planner.model,
                    issuesBefore: currentIssues, issuesAfter: currentIssues, repairs: [], error: error.message,
                };
                attempts.push(record);
                this.options.onAttempt?.(record);
                continue;
            }
            const merged = mergePlanRepair(current, candidate, currentIssues);
            // 合并后仍然先跑确定性修复，再严格校验；不允许降低 Validator。
            const deterministic = (0, plan_validator_1.repairExecutionPlan)(merged.plan);
            const after = deterministic.issuesAfter;
            const record = {
                attempt, at: (0, store_1.nowIso)(), plannerProvider: this.planner.provider, plannerModel: this.planner.model,
                issuesBefore: currentIssues, issuesAfter: after, repairs: [...merged.applied, ...deterministic.repairs], rawPlanId: candidate.id,
            };
            attempts.push(record);
            this.options.onAttempt?.(record);
            current = deterministic.plan;
            currentIssues = after;
            if (!after.length)
                return { plan: current, attempts };
        }
        throw new PlanAiRepairError(plan, current, currentIssues, attempts);
    }
    buildPrompt(plan, issues) {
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
            typeof plan.requirementGoal === "string" ? "需求覆盖修复请返回完整 requirementCoverage 数组。每条 check 是具体的验收方法，taskKeys 必须是已有任务 key 的 JSON 数组。保留 tasks 及原始 key。不能把标题当 key。" : "",
            '修复建议：补任务标题/描述/交付文件/验收标准，或修正依赖；不要降低验收标准。',
        ].join('\n');
    }
}
exports.AiPlanRepairer = AiPlanRepairer;
