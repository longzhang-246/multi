"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PlanValidationError = void 0;
exports.validateExecutionPlan = validateExecutionPlan;
exports.repairExecutionPlan = repairExecutionPlan;
exports.repairAndValidatePlan = repairAndValidatePlan;
class PlanValidationError extends Error {
    issues;
    planId;
    constructor(issues, planId) {
        super(`计划校验失败：${issues.map((issue) => issue.description).join('；').slice(0, 800)}`);
        this.name = 'PlanValidationError';
        this.issues = issues;
        this.planId = planId;
    }
}
exports.PlanValidationError = PlanValidationError;
function looksHtml(goal) {
    return /(?:html|网页|离线打开|离线页面|单页|百分比换算器)/i.test(goal);
}
function inferredFile(goal, task) {
    const text = `${goal} ${task?.title || ''} ${task?.description || ''}`;
    const match = text.match(/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:html?|js|ts|tsx|jsx|css|py|md|json)\b/i);
    if (match)
        return match[0].replace(/\\/g, '/').replace(/^\.\//, '');
    if (looksHtml(goal))
        return 'index.html';
    return 'src/work-1.js';
}
function verificationCommand(files) {
    return {
        file: process.execPath,
        args: ['--test'],
        display: `node --test（校验交付文件 ${files.join(', ')}）`,
        expectedFiles: files,
        timeoutMs: 120_000,
    };
}
function validAcceptance(value) {
    if (!value || typeof value !== 'object')
        return false;
    const acceptance = value;
    return typeof acceptance.file === 'string'
        && Array.isArray(acceptance.args)
        && acceptance.args.every((arg) => typeof arg === 'string')
        && typeof acceptance.display === 'string'
        && acceptance.display.trim().length > 0;
}
function normalizeKey(raw, index, used) {
    let key = String(raw || `work-${index + 1}`).trim() || `work-${index + 1}`;
    key = key.replace(/[^A-Za-z0-9_.:-]+/g, '-');
    let candidate = key;
    let suffix = 2;
    while (used.has(candidate))
        candidate = `${key}-${suffix++}`;
    used.add(candidate);
    return candidate;
}
function hasCycle(tasks) {
    const byKey = new Map(tasks.map((task) => [task.key, task]));
    const visiting = new Set();
    const visited = new Set();
    const visit = (key) => {
        if (visited.has(key))
            return undefined;
        if (visiting.has(key))
            return key;
        visiting.add(key);
        const task = byKey.get(key);
        for (const dependency of task?.dependsOn || []) {
            if (!byKey.has(dependency))
                continue;
            const found = visit(dependency);
            if (found)
                return found;
        }
        visiting.delete(key);
        visited.add(key);
        return undefined;
    };
    for (const task of tasks) {
        const found = visit(task.key);
        if (found)
            return found;
    }
    return undefined;
}
function validateExecutionPlan(plan, options = {}) {
    const issues = [];
    if (typeof plan?.requirementGoal === "string") {
        try {
            require("./delivery-contract").validateRequirementCoverage(plan.requirementGoal, plan.requirementCoverage, plan.tasks || []);
        } catch (error) {
            issues.push({ severity: "error", code: "requirement_coverage", description: error.message, autoRepairable: true });
        }
    }
    const add = (issue) => {
        issues.push({ severity: 'error', ...issue });
    };
    if (!plan || typeof plan !== 'object') {
        add({ errorCode: 'PLAN_INVALID', fieldPath: '$', description: '计划对象无效', expected: 'DevelopmentPlan', actual: plan, repairHint: '重新生成计划对象', autoRepairable: false });
        return issues;
    }
    if (!String(plan.goal || '').trim()) {
        add({ errorCode: 'PLAN_MISSING_GOAL', fieldPath: 'goal', description: '计划缺少原始需求 goal', expected: '非空字符串', actual: plan.goal, repairHint: '把用户目标写入 plan.goal', autoRepairable: false });
    }
    if (!Array.isArray(plan.tasks) || !plan.tasks.length) {
        add({ errorCode: 'PLAN_MISSING_TASKS', fieldPath: 'tasks', description: '计划没有实施任务', expected: '至少一个任务', actual: plan.tasks, repairHint: '根据目标生成可执行任务', autoRepairable: true });
        return issues;
    }
    const used = new Set();
    const keys = new Set();
    for (const [index, task] of plan.tasks.entries()) {
        const taskId = String(task.key || `tasks[${index}]`);
        if (!String(task.key || '').trim()) {
            add({ errorCode: 'TASK_MISSING_KEY', fieldPath: `tasks[${index}].key`, taskId, description: '任务缺少 key', expected: '唯一任务 ID', actual: task.key, repairHint: '生成唯一 key', autoRepairable: true });
        }
        else if (keys.has(task.key)) {
            add({ errorCode: 'TASK_DUPLICATE_KEY', fieldPath: `tasks[${index}].key`, taskId, description: `任务 key 重复：${task.key}`, expected: '唯一 key', actual: task.key, repairHint: '改为唯一 key', autoRepairable: true });
        }
        keys.add(String(task.key || ''));
        if (!String(task.title || '').trim()) {
            add({ errorCode: 'TASK_MISSING_TITLE', fieldPath: `tasks[${index}].title`, taskId, description: `任务 ${taskId} 缺少标题`, expected: '任务标题', actual: task.title, repairHint: '根据目标补标题', autoRepairable: true });
        }
        if (!Array.isArray(task.fileClaims) || !task.fileClaims.length) {
            add({ errorCode: 'TASK_MISSING_DELIVERABLE', fieldPath: `tasks[${index}].fileClaims`, taskId, description: `任务 ${taskId} 没有交付文件`, expected: '至少一个具体文件', actual: task.fileClaims, repairHint: '从目标/任务推断交付文件', autoRepairable: true });
        }
        if (!task.provider) {
            add({ errorCode: 'TASK_MISSING_PROVIDER', fieldPath: `tasks[${index}].provider`, taskId, description: `任务 ${taskId} 没有执行 Provider`, expected: '真实可用 Provider', actual: task.provider, repairHint: '由 Planner 按能力补 Provider，不得用 scripted 冒充真实执行', autoRepairable: true });
        }
        if (!validAcceptance(task.acceptance)) {
            add({ errorCode: 'TASK_MISSING_ACCEPTANCE', fieldPath: `tasks[${index}].acceptance`, taskId, description: `任务 ${taskId} 缺少可执行的验收标准`, expected: ' AcceptanceSpec 含 file/args/display', actual: task.acceptance, repairHint: '补一个可运行的文件存在性/测试命令', autoRepairable: true });
        }
        else {
            const expected = Array.isArray(task.acceptance.expectedFiles) ? task.acceptance.expectedFiles : [];
            const claims = Array.isArray(task.fileClaims) ? task.fileClaims : [];
            if (expected.length && claims.length && (expected.length !== claims.length || expected.some((file) => !claims.includes(file)))) {
                add({ errorCode: 'TASK_ACCEPTANCE_MISMATCH', fieldPath: `tasks[${index}].acceptance.expectedFiles`, taskId, description: `任务 ${taskId} 的验收文件与交付文件不一致`, expected: claims.join(', '), actual: expected.join(', '), repairHint: '按交付文件重建验收命令', autoRepairable: true });
            }
        }
        for (const dependency of task.dependsOn || []) {
            if (!keys.has(dependency) && !plan.tasks.some((entry) => entry.key === dependency)) {
                add({ errorCode: 'TASK_INVALID_DEPENDENCY', fieldPath: `tasks[${index}].dependsOn`, taskId, description: `任务 ${taskId} 依赖不存在：${dependency}`, expected: '存在的任务 key', actual: dependency, repairHint: '删除或修正依赖', autoRepairable: true });
            }
        }
    }
    const cycle = hasCycle(plan.tasks);
    if (cycle) {
        add({ errorCode: 'TASK_DEPENDENCY_CYCLE', fieldPath: 'tasks', taskId: cycle, description: `任务依赖存在循环：${cycle}`, expected: '无环 DAG', actual: cycle, repairHint: '删除形成环的依赖', autoRepairable: true });
    }
    return issues;
}
/**
 * 确定性修复：只补齐格式、关联和可推导内容，不降低后续安全校验。
 * 不可确定修复的问题继续保留，交给后续 Planner 定向修复/人工。
 */
function repairExecutionPlan(plan, options = {}) {
    const repairs = [];
    const issuesBefore = validateExecutionPlan(plan, options);
    const repaired = {
        ...plan,
        goal: String(plan?.goal || '').trim(),
        tasks: Array.isArray(plan?.tasks) ? plan.tasks.map((task) => ({ ...task })) : [],
        assumptions: Array.isArray(plan?.assumptions) ? [...plan.assumptions] : [],
        risks: Array.isArray(plan?.risks) ? [...plan.risks] : [],
    };
    if (!repaired.tasks.length) {
        const file = inferredFile(repaired.goal);
        repaired.tasks.push({
            key: 'work-1',
            title: repaired.goal.slice(0, 80) || '实现目标',
            description: repaired.goal,
            role: 'worker',
            provider: 'scripted',
            providerLocked: false,
            dependsOn: [],
            fileClaims: [file],
            acceptance: verificationCommand([file]),
            payload: {},
        });
        repairs.push('补建缺失的实施任务');
    }
    const used = new Set();
    for (const [index, task] of repaired.tasks.entries()) {
        const oldKey = task.key;
        task.key = normalizeKey(task.key, index, used);
        if (oldKey !== task.key)
            repairs.push(`规范化任务 key：${oldKey || '(空)'} → ${task.key}`);
        task.title = String(task.title || task.description || repaired.goal || `任务 ${index + 1}`).trim();
        task.description = String(task.description || task.title);
        task.dependsOn = Array.isArray(task.dependsOn) ? [...new Set(task.dependsOn.map(String).filter(Boolean))] : [];
        task.fileClaims = Array.isArray(task.fileClaims) ? [...new Set(task.fileClaims.map(String).filter(Boolean))] : [];
        if (!task.fileClaims.length) {
            task.fileClaims = [inferredFile(repaired.goal, task)];
            repairs.push(`补交付文件：${task.key} → ${task.fileClaims[0]}`);
        }
        else if (looksHtml(repaired.goal) && !task.fileClaims.some((file) => /\.html?$/i.test(file))
            && task.fileClaims.every((file) => /^src\/(?:planned|work)-/i.test(file))) {
            task.fileClaims = ['index.html'];
            repairs.push(`将默认 JS 交付修正为 HTML：${task.key}`);
        }
        if (!validAcceptance(task.acceptance)) {
            task.acceptance = verificationCommand(task.fileClaims);
            repairs.push(`补验收标准：${task.key}`);
        }
        else {
            const expected = Array.isArray(task.acceptance.expectedFiles) ? task.acceptance.expectedFiles : [];
            if (expected.length && (expected.length !== task.fileClaims.length || expected.some((file) => !task.fileClaims.includes(file)))) {
                task.acceptance = verificationCommand(task.fileClaims);
                repairs.push(`重建验收文件映射：${task.key}`);
            }
        }
        if (!task.role)
            task.role = 'worker';
    }
    // 同一文件、无依赖关系的任务按顺序加依赖，避免调度器文件冲突。
    for (let i = 0; i < repaired.tasks.length; i += 1) {
        for (let j = i + 1; j < repaired.tasks.length; j += 1) {
            const a = repaired.tasks[i];
            const b = repaired.tasks[j];
            const overlap = a.fileClaims.some((file) => b.fileClaims.includes(file));
            if (overlap && !a.dependsOn.includes(b.key) && !b.dependsOn.includes(a.key)) {
                b.dependsOn.push(a.key);
                repairs.push(`补文件依赖：${b.key} → ${a.key}`);
            }
        }
    }
    // 删除不存在依赖和环，保留正确内容。
    const keys = new Set(repaired.tasks.map((task) => task.key));
    for (const task of repaired.tasks) {
        const before = task.dependsOn.length;
        task.dependsOn = task.dependsOn.filter((dependency) => keys.has(dependency) && dependency !== task.key);
        if (task.dependsOn.length !== before)
            repairs.push(`删除无效依赖：${task.key}`);
    }
    let cycle = hasCycle(repaired.tasks);
    let guard = 0;
    while (cycle && guard++ < repaired.tasks.length) {
        const task = repaired.tasks.find((entry) => entry.key === cycle);
        if (task && task.dependsOn.length)
            task.dependsOn.pop();
        repairs.push(`断开循环依赖：${cycle}`);
        cycle = hasCycle(repaired.tasks);
    }
    if (Array.isArray(repaired.requirementCoverage)) {
        repaired.requirementCoverage = repaired.requirementCoverage.map((row) => {
            if (!row || row.taskKeys == null) return row;
            const refs = Array.isArray(row.taskKeys) ? row.taskKeys : [row.taskKeys];
            const taskKeys = refs.map((ref) => {
                if (typeof ref !== 'string' && typeof ref !== 'number') return ref;
                const value = String(ref).trim();
                if (repaired.tasks.some((task) => task.key === value)) return value;
                const matches = repaired.tasks.filter((task) => task.title === value ||
                    (/^\d+$/.test(value) && task.key === 'work-' + value));
                return matches.length === 1 ? matches[0].key : ref;
            });
            if (!taskKeys.every((key) => repaired.tasks.some((task) => task.key === key))) return row;
            if (Array.isArray(row.taskKeys) && taskKeys.every((key, index) => key === row.taskKeys[index])) return row;
            repairs.push('统一需求任务引用格式：' + row.requirement);
            return { ...row, taskKeys };
        });
    }
    const issuesAfter = validateExecutionPlan(repaired, options);
    return { plan: repaired, repairs, issuesBefore, issuesAfter };
}
function repairAndValidatePlan(plan, options = {}) {
    const result = repairExecutionPlan(plan, options);
    if (result.issuesAfter.length)
        throw new PlanValidationError(result.issuesAfter, plan?.id);
    return result;
}
