import { AcceptanceSpec } from './types';
import type { DevelopmentPlan, PlannedTask } from './planner';

export type PlanIssueSeverity = 'error' | 'warning';

export interface PlanIssue {
  errorCode: string;
  severity: PlanIssueSeverity;
  fieldPath: string;
  taskId?: string;
  description: string;
  expected: string;
  actual: unknown;
  repairHint: string;
  autoRepairable: boolean;
}

export interface PlanValidationOptions {
  /** 目标是否只是文档/方案，不需要代码测试。 */
  documentationOnly?: boolean;
}

export interface PlanRepairResult {
  plan: DevelopmentPlan;
  repairs: string[];
  issuesBefore: PlanIssue[];
  issuesAfter: PlanIssue[];
}

export class PlanValidationError extends Error {
  readonly issues: PlanIssue[];
  readonly planId?: string;
  constructor(issues: PlanIssue[], planId?: string) {
    super(`计划校验失败：${issues.map((issue) => issue.description).join('；').slice(0, 800)}`);
    this.name = 'PlanValidationError';
    this.issues = issues;
    this.planId = planId;
  }
}

function looksHtml(goal: string): boolean {
  return /(?:html|网页|离线打开|离线页面|单页|百分比换算器)/i.test(goal);
}

function singleHtmlDelivery(goal: string): boolean {
  return /(?:单文件|一个\s*(?:独立|可离线打开的)?\s*HTML\s*文件|single[- ]file)/i.test(goal) && looksHtml(goal);
}

function isTestClaim(file: string): boolean {
  return /(^|[/\\])tests?[/\\]/i.test(file);
}

export function requiresHtmlFunctionalTests(goal: string): boolean {
  return singleHtmlDelivery(goal) && /自动(?:化)?(?:测试|验收)|功能测试|automated tests?/i.test(goal);
}

export function requiresPlanFunctionalTests(plan: DevelopmentPlan): boolean {
  return requiresHtmlFunctionalTests(plan.goal) || (plan.aiBacked && singleHtmlDelivery(plan.goal));
}

export function planFunctionalCases(plan: DevelopmentPlan): string[] {
  const explicit = explicitHtmlAcceptanceCases(plan.goal);
  if (explicit.length) return explicit;
  return [...new Set((plan.functionalCases || []).filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean))]
    .map((item, index) => "验收用例 " + (index + 1) + "｜" + item);
}

export function explicitHtmlAcceptanceCases(goal: string): string[] {
  if (!requiresHtmlFunctionalTests(goal)) return [];
  const clauses = [...goal.matchAll(/(?:功能用例|验收用例|验收项)\s*[:：]\s*([^。！？\n]+)/g)];
  const cases = clauses.flatMap((clause) => clause[1].split(/[、，；;]/u))
    .map((item) => item.trim().replace(/^(?:以及|和)\s*/u, "").trim()).filter(Boolean);
  return [...new Set(cases)].map((item, index) => "验收用例 " + (index + 1) + "｜" + item);
}

function isRunnableNodeTest(file: string): boolean {
  return isTestClaim(file) && /\.(?:[cm]?js)$/i.test(file);
}

export function htmlFunctionalTestFiles(plan: DevelopmentPlan): string[] {
  return [...new Set(plan.tasks.flatMap((task) => {
    const files = task.fileClaims || [];
    return files.length && files.every(isRunnableNodeTest) ? files : [];
  }))];
}

function splitGroupedClaim(claim: string, knownFiles: Set<string>): string[] {
  if (knownFiles.has(claim)) return [claim];
  const parts = claim.split(/[,，]/u).map((part) => part.trim());
  return parts.length > 1 && parts.every((part) => /^(?:[\w. -]+[/\\])*[\w. -]+\.[\w-]+$/u.test(part)) ? parts : [claim];
}

function isWebRuntimeClaim(file: string): boolean {
  return !isTestClaim(file) && /\.(?:html?|css|[cm]?js|tsx?)$/i.test(file);
}

function inferredFile(goal: string, task?: PlannedTask): string {
  const text = `${goal} ${task?.title || ''} ${task?.description || ''}`;
  const match = text.match(/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:html?|js|ts|tsx|jsx|css|py|md|json)\b/i);
  if (match) return match[0].replace(/\\/g, '/').replace(/^\.\//, '');
  if (looksHtml(goal)) return 'index.html';
  return 'src/work-1.js';
}

function verificationCommand(files: string[]): AcceptanceSpec {
  return {
    file: process.execPath,
    args: ['--test'],
    display: `node --test（校验交付文件 ${files.join(', ')}）`,
    expectedFiles: files,
    timeoutMs: 120_000,
  };
}

function validAcceptance(value: unknown): value is AcceptanceSpec {
  if (!value || typeof value !== 'object') return false;
  const acceptance = value as Partial<AcceptanceSpec>;
  return typeof acceptance.file === 'string'
    && Array.isArray(acceptance.args)
    && acceptance.args.every((arg) => typeof arg === 'string')
    && typeof acceptance.display === 'string'
    && acceptance.display.trim().length > 0;
}

function normalizeKey(raw: unknown, index: number, used: Set<string>): string {
  let key = String(raw || `work-${index + 1}`).trim() || `work-${index + 1}`;
  key = key.replace(/[^A-Za-z0-9_.:-]+/g, '-');
  let candidate = key;
  let suffix = 2;
  while (used.has(candidate)) candidate = `${key}-${suffix++}`;
  used.add(candidate);
  return candidate;
}

function cycleEdge(tasks: PlannedTask[]): { taskKey: string; dependency: string } | undefined {
  const byKey = new Map(tasks.map((task) => [task.key, task]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (key: string): { taskKey: string; dependency: string } | undefined => {
    if (visited.has(key)) return undefined;
    visiting.add(key);
    const task = byKey.get(key);
    for (const dependency of task?.dependsOn || []) {
      if (!byKey.has(dependency)) continue;
      if (visiting.has(dependency)) return { taskKey: key, dependency };
      const found = visit(dependency);
      if (found) return found;
    }
    visiting.delete(key);
    visited.add(key);
    return undefined;
  };
  for (const task of tasks) {
    const found = visit(task.key);
    if (found) return found;
  }
  return undefined;
}

export function validateExecutionPlan(plan: DevelopmentPlan, options: PlanValidationOptions = {}): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const add = (issue: Omit<PlanIssue, 'severity'> & { severity?: PlanIssueSeverity }) => {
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

  const used = new Set<string>();
  const keys = new Set<string>();
  for (const [index, task] of plan.tasks.entries()) {
    const taskId = String(task.key || `tasks[${index}]`);
    if (!String(task.key || '').trim()) {
      add({ errorCode: 'TASK_MISSING_KEY', fieldPath: `tasks[${index}].key`, taskId, description: '任务缺少 key', expected: '唯一任务 ID', actual: task.key, repairHint: '生成唯一 key', autoRepairable: true });
    } else if (keys.has(task.key)) {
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
    } else {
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
  if (singleHtmlDelivery(plan.goal)) {
    const files = [...new Set(plan.tasks.flatMap((task) => task.fileClaims || []).filter(isWebRuntimeClaim))];
    if (files.length !== 1 || !/\.html?$/i.test(files[0] || "")) {
      add({ errorCode: "PLAN_SINGLE_HTML_REQUIRED", fieldPath: "tasks", description: "单文件网页必须只声明一个 HTML 运行产物", expected: "一个内联脚本和样式的 HTML 文件", actual: files, repairHint: "将网页实现合并到同一个 HTML 交付文件，保留独立测试任务", autoRepairable: true });
    }
  }
  if (plan.aiBacked && singleHtmlDelivery(plan.goal) && !planFunctionalCases(plan).length) {
    add({ errorCode: "PLAN_FUNCTIONAL_CASES_REQUIRED", fieldPath: "functionalCases", description: "需从原始需求补全功能验收用例", expected: "每条包含操作与预期结果", actual: [], repairHint: "填写 functionalCases，覆盖用户要求", autoRepairable: true });
  }
  if (requiresPlanFunctionalTests(plan) && !htmlFunctionalTestFiles(plan).length) {
    add({ errorCode: "PLAN_HTML_TEST_REQUIRED", fieldPath: "tasks", description: "单文件 HTML 缺少必需的自动功能测试任务", expected: "独立 Node 测试文件", actual: [], repairHint: "新增测试任务，覆盖用户功能并依赖实施任务", autoRepairable: true });
  }
  const cycle = cycleEdge(plan.tasks)?.taskKey;
  if (cycle) {
    add({ errorCode: 'TASK_DEPENDENCY_CYCLE', fieldPath: 'tasks', taskId: cycle, description: `任务依赖存在循环：${cycle}`, expected: '无环 DAG', actual: cycle, repairHint: '删除形成环的依赖', autoRepairable: true });
  }
  return issues;
}

/**
 * 确定性修复：只补齐格式、关联和可推导内容，不降低后续安全校验。
 * 不可确定修复的问题继续保留，交给后续 Planner 定向修复/人工。
 */
export function repairExecutionPlan(plan: DevelopmentPlan, options: PlanValidationOptions = {}): PlanRepairResult {
  const repairs: string[] = [];
  const issuesBefore = validateExecutionPlan(plan, options);
  const repaired: DevelopmentPlan = {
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

  const used = new Set<string>();
  const knownFiles = new Set(repaired.scan?.files || []);
  for (const [index, task] of repaired.tasks.entries()) {
    const oldKey = task.key;
    task.key = normalizeKey(task.key, index, used);
    if (oldKey !== task.key) repairs.push(`规范化任务 key：${oldKey || '(空)'} → ${task.key}`);
    task.title = String(task.title || task.description || repaired.goal || `任务 ${index + 1}`).trim();
    task.description = String(task.description || task.title);
    task.dependsOn = Array.isArray(task.dependsOn) ? [...new Set(task.dependsOn.map(String).filter(Boolean))] : [];
    const claims = Array.isArray(task.fileClaims) ? task.fileClaims.map(String).filter(Boolean) : [];
    task.fileClaims = [...new Set(claims.flatMap((claim) => splitGroupedClaim(claim, knownFiles)))];
    if (task.fileClaims.length !== claims.length || task.fileClaims.some((file, index) => file !== claims[index])) {
      if (validAcceptance(task.acceptance)) task.acceptance = { ...task.acceptance, expectedFiles: [...task.fileClaims] };
      repairs.push("规范化任务文件清单：" + task.key);
    }
    if (!task.fileClaims.length) {
      task.fileClaims = [inferredFile(repaired.goal, task)];
      repairs.push(`补交付文件：${task.key} → ${task.fileClaims[0]}`);
    } else if (looksHtml(repaired.goal) && !task.fileClaims.some((file) => /\.html?$/i.test(file))
      && task.fileClaims.every((file) => /^src\/(?:planned|work)-/i.test(file))) {
      task.fileClaims = ['index.html'];
      repairs.push(`将默认 JS 交付修正为 HTML：${task.key}`);
    }
    if (!validAcceptance(task.acceptance)) {
      task.acceptance = verificationCommand(task.fileClaims);
      repairs.push(`补验收标准：${task.key}`);
    } else {
      const expected = Array.isArray(task.acceptance.expectedFiles) ? task.acceptance.expectedFiles : [];
      if (expected.length && (expected.length !== task.fileClaims.length || expected.some((file) => !task.fileClaims.includes(file)))) {
        task.acceptance = verificationCommand(task.fileClaims);
        repairs.push(`重建验收文件映射：${task.key}`);
      }
    }
    if (!task.role) task.role = 'worker';
  }

  if (singleHtmlDelivery(repaired.goal)) {
    for (const task of repaired.tasks) {
      if (!/^(?:编写|开发|创建|新增)?(?:自动化|单元|集成|功能)测试|^(?:write|add|create)\s+.*tests?/i.test(task.title) || task.fileClaims.some(isTestClaim)) continue;
      task.fileClaims = ["tests/" + task.key.replace(/[^\w.-]/g, "-") + ".test.cjs"];
      task.acceptance = verificationCommand(task.fileClaims);
      repairs.push("隔离独立测试任务的交付文件：" + task.key);
    }
    const implementation = repaired.tasks.filter((task) => task.fileClaims.some(isWebRuntimeClaim));
    const output = implementation.flatMap((task) => task.fileClaims).find((file) => !isTestClaim(file) && /\.html?$/i.test(file)) || "index.html";
    for (const task of implementation) {
      const files = [...new Set(task.fileClaims.map((file) => isWebRuntimeClaim(file) ? output : file))];
      if (files.length !== task.fileClaims.length || files.some((file, index) => task.fileClaims[index] !== file)) {
        task.fileClaims = files;
        task.acceptance = verificationCommand(files);
        repairs.push("合并单文件网页交付：" + task.key);
      }
      task.description += "\n将执行部分写入 " + output + "，CSS 与 JavaScript 均内联，不创建或引用外部运行文件。";
    }
    if (requiresPlanFunctionalTests(repaired) && implementation.length && !htmlFunctionalTestFiles(repaired).length) {
      const key = normalizeKey("delivery-test", repaired.tasks.length, used);
      const claimed = new Set(repaired.tasks.flatMap((task) => task.fileClaims));
      const existing = new Set(repaired.scan?.files || []);
      let file = "tests/" + key + ".test.cjs";
      for (let suffix = 2; claimed.has(file) || existing.has(file); suffix++) file = "tests/" + key + "-" + suffix + ".test.cjs";
      repaired.tasks.push({
        key, title: "自动验证网页功能", role: "worker", provider: implementation[0].provider,
        description: "编写 Node 自动测试，直接执行交付 HTML 内的脚本，覆盖每项用户功能。找不到实现时让用例失败。不得跳过用例或只检查文件存在。用户目标：" + repaired.goal,
        dependsOn: [], fileClaims: [file], acceptance: verificationCommand([file]),
      });
      repairs.push("补齐必需的自动测试任务：" + key);
    }
    const requiredCases = planFunctionalCases(repaired);
    for (const task of repaired.tasks.filter((item) => item.fileClaims.every(isRunnableNodeTest))) {
      const files = task.fileClaims;
      if (!files.length) continue;
      task.dependsOn = [...new Set([...task.dependsOn, ...implementation.map((item) => item.key)])];
      task.acceptance = { ...verificationCommand(task.fileClaims), args: ["--test", ...files], display: "node --test " + files.join(" ") };
      task.acceptance.referenceFiles = [output];
      const testInstruction = "使用 node:test 测试 " + output + " 的实际行为，不安装依赖。" +
        (files.some((file) => file.endsWith(".cjs")) ? " .cjs 是 CommonJS，使用 require，禁止 import/export 语句。" : "");
      if (!task.description.includes(testInstruction)) task.description += "\n" + testInstruction;
      if (requiredCases.length) {
        task.acceptance.requiredCases = requiredCases;
        const casesInstruction = "按以下名称注册测试，逐项执行网页实际脚本并断言结果。任一行为未实现必须失败，不能用文件结构或语法检查代替：\n" + requiredCases.join("\n");
        if (!task.description.includes(casesInstruction)) task.description += "\n" + casesInstruction;
      }
    }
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
    if (task.dependsOn.length !== before) repairs.push(`删除无效依赖：${task.key}`);
  }
  let cycle = cycleEdge(repaired.tasks);
  while (cycle) {
    const { taskKey, dependency } = cycle;
    const task = repaired.tasks.find((entry) => entry.key === taskKey)!;
    task.dependsOn = task.dependsOn.filter((key) => key !== dependency);
    repairs.push(`断开循环依赖：${taskKey} → ${dependency}`);
    cycle = cycleEdge(repaired.tasks);
  }

  const issuesAfter = validateExecutionPlan(repaired, options);
  return { plan: repaired, repairs, issuesBefore, issuesAfter };
}

export function repairAndValidatePlan(plan: DevelopmentPlan, options: PlanValidationOptions = {}): PlanRepairResult {
  const result = repairExecutionPlan(plan, options);
  if (result.issuesAfter.length) throw new PlanValidationError(result.issuesAfter, plan?.id);
  return result;
}
