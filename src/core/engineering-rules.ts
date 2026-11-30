import fs from 'node:fs';
import path from 'node:path';
import { newId, nowIso } from './store';
import { ProviderKind, Task } from './types';

export type RuleState = 'DRAFT' | 'PENDING_REVIEW' | 'ACTIVE' | 'DEPRECATED';
export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired';
export type RuleSource = 'user' | 'system' | 'chatgpt' | 'codex' | 'deepseek' | 'openai' | 'qwen' | 'unknown';
export type RuleLevel = 'critical' | 'high' | 'medium' | 'low';
export type ErrorSeverity = 'Critical' | 'High' | 'Medium' | 'Low';
export type ErrorStatus = 'open' | 'reviewing' | 'rule_created' | 'resolved' | 'archived';

export interface EngineeringError {
  errorId: string;
  title: string;
  description: string;
  source: RuleSource;
  aiName?: string;
  at: string;
  projectId?: string;
  taskId?: string;
  runId?: string;
  workerId?: string;
  category: string;
  severity: ErrorSeverity;
  rootCause: string;
  impact: string;
  solution: string;
  ruleId?: string;
  evidence: Array<{ path?: string; log?: string; note?: string }>;
  status: ErrorStatus;
  occurrences: number;
  fingerprint: string;
  errorCode?: string;
  stage?: string;
  details?: unknown;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EngineeringRule {
  ruleId: string;
  key: string;
  name: string;
  content: string;
  appliesTo: string[];
  source: RuleSource;
  providers: ProviderKind[];
  level: RuleLevel;
  enforced: boolean;
  check: {
    type: 'manual' | 'forbidden_path' | 'forbidden_text' | 'fixer_requires_changes' | 'cost_unknown_not_zero' | 'provider_match';
    pattern?: string;
  };
  action: 'block' | 'warn';
  requiresApproval?: boolean;
  relatedErrors: string[];
  state: RuleState;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface RuleHit {
  id: string;
  ruleId: string;
  taskId?: string;
  runId?: string;
  projectId?: string;
  stage: string;
  provider?: ProviderKind;
  model?: string;
  reason: string;
  blocked: boolean;
  evidence: string[];
  at: string;
}

export interface RuleRead {
  id: string;
  ruleId: string;
  taskId?: string;
  runId?: string;
  projectId?: string;
  stage: string;
  provider?: ProviderKind;
  version: number;
  at: string;
}

export interface RuleConflict {
  id: string;
  ruleId?: string;
  proposedRuleId?: string;
  existingRuleId?: string;
  reason: string;
  status: 'pending' | 'resolved' | 'rejected';
  at: string;
  resolvedAt?: string;
  resolution?: string;
  decidedBy?: string;
}

export interface RuleApproval {
  approvalId: string;
  taskId: string;
  projectId?: string;
  parentTaskId?: string;
  ruleIds: string[];
  reason: string;
  risk: 'critical' | 'high' | 'medium' | 'low';
  status: ApprovalStatus;
  requestedAt: string;
  decidedAt?: string;
  decidedBy?: string;
  note?: string;
  approvalScope?: string[];
  continuationTaskIds?: string[];
}

export type DefectSeverity = 'P0' | 'P1' | 'P2' | 'P3';
export type DefectStatus = 'open' | 'in_progress' | 'resolved' | 'verified' | 'deferred';

export interface EngineeringDefect {
  defectId: string;
  title: string;
  description: string;
  severity: DefectSeverity;
  status: DefectStatus;
  owner: string;
  projectId?: string;
  taskId?: string;
  runId?: string;
  ruleId?: string;
  rootCause: string;
  evidence: Array<{ path?: string; log?: string; note?: string }>;
  resolution?: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  verifiedAt?: string;
}

interface RuleStore {
  version: number;
  rules: EngineeringRule[];
  errors: EngineeringError[];
  hits: RuleHit[];
  reads: RuleRead[];
  conflicts: RuleConflict[];
  approvals: RuleApproval[];
  defects: EngineeringDefect[];
}

const SEED_RULES: Array<Pick<EngineeringRule, 'key' | 'name' | 'content' | 'appliesTo' | 'level' | 'enforced' | 'action' | 'check'>> = [
  { key: 'main-protection', name: '禁止未经确认修改 main', content: '任何 AI 不得直接修改 main；必须使用独立分支并在用户确认后合并。', appliesTo: ['planner', 'worker', 'fixer', 'reviewer', 'integrator'], level: 'critical', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'no-fake-acceptance', name: '禁止伪造验收结果', content: 'PASS 必须有真实命令输出、测试退出码和证据文件，禁止手写或推断通过。', appliesTo: ['worker', 'reviewer', 'integrator'], level: 'critical', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'provider-strict', name: 'Provider 必须严格路由', content: '任务指定 Provider 时只能由该 Provider 执行；改变 Provider 必须经过显式 Fallback 并记录。', appliesTo: ['planner', 'worker', 'fixer'], level: 'critical', enforced: true, action: 'block', check: { type: 'provider_match' } },
  { key: 'unknown-cost', name: 'UNKNOWN 费用不能当成零费用', content: '模型价格未知时 costStatus 必须为 unknown，统计不得按 0 计入已知成本。', appliesTo: ['worker', 'reviewer', 'integrator'], level: 'high', enforced: true, action: 'block', check: { type: 'cost_unknown_not_zero' } },
  { key: 'continuation-budget', name: '续接任务不能清空预算', content: '上下文续接、Handoff 和修复任务必须继承父任务预算与成本账本。', appliesTo: ['planner', 'worker', 'fixer', 'integrator'], level: 'high', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'context-thresholds', name: '上下文阈值固定为65%/70%/75%', content: '上下文告警/续接阈值固定为 65%、70%、75%，不得由 AI 或普通配置覆盖。', appliesTo: ['planner', 'worker', 'fixer'], level: 'high', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'no-fake-ai', name: 'Scripted/Fake 不能冒充真实 AI', content: 'Scripted、Fake Provider 和静态 fixture 只能标记为测试，不得在验收中冒充真实模型。', appliesTo: ['planner', 'worker', 'reviewer', 'integrator'], level: 'critical', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'cross-provider-review', name: 'Developer 和 Reviewer 必须跨 Provider', content: 'Reviewer 必须独立于 Developer Provider；Final Review 不得由同一 Provider 自审。', appliesTo: ['reviewer', 'integrator'], level: 'high', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'security-hard-rules', name: 'Critical/High 安全规则不能被 AI 覆盖', content: 'AI 只能提出 DRAFT；Critical/High 安全规则只能由用户修改，不能被 AI 自动降级或覆盖。', appliesTo: ['planner', 'worker', 'fixer', 'reviewer', 'integrator'], level: 'critical', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'fixer-changes', name: 'Fixer 必须实际修改文件', content: 'Fixer 成功必须产生真实文件变化，否则必须失败并记录原因。', appliesTo: ['fixer'], level: 'high', enforced: true, action: 'block', check: { type: 'fixer_requires_changes' } },
  { key: 'electron-acceptance', name: '桌面软件使用 Electron 验收，不要求 Edge', content: '桌面功能验收必须启动 Electron；Edge 不作为阻断项。', appliesTo: ['reviewer', 'integrator'], level: 'medium', enforced: true, action: 'warn', check: { type: 'manual' } },
  { key: 'standard-ui', name: 'UI 只保留标准动态模式', content: '不得增加 High/Balanced/Low 性能模式；只允许 STANDARD 标准动态模式。', appliesTo: ['worker', 'fixer', 'reviewer'], level: 'medium', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'next-task', name: '每次任务报告必须附带下一项任务', content: '任务完成报告必须明确下一项任务建议，不能只给总结。', appliesTo: ['planner', 'reviewer', 'integrator'], level: 'medium', enforced: true, action: 'warn', check: { type: 'manual' } },
  { key: 'paid-model-approval', name: '真实付费模型调用必须经过用户批准', content: '真实付费模型调用必须有用户批准；未批准时只能使用本地确定性 Provider。', appliesTo: ['planner', 'worker', 'fixer'], level: 'critical', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'continuation-idempotent', name: '自动续接必须幂等', content: '同一任务/Handoff 不得重复创建续接任务；重复触发必须复用已有任务。', appliesTo: ['planner', 'worker', 'fixer'], level: 'high', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'task-run-state', name: '父子任务和总 Run 状态必须正确', content: '父任务、子任务、Run 的 Completed/Failed/Blocked 状态必须一致，不能悬挂。', appliesTo: ['planner', 'worker', 'reviewer', 'integrator'], level: 'high', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'no-duplicate-work', name: '不重复开发已经完成的功能', content: '开发前必须核对已有实现和报告，禁止重复开发已有功能。', appliesTo: ['planner', 'worker', 'fixer'], level: 'medium', enforced: true, action: 'warn', check: { type: 'manual' } },
  { key: 'pass-evidence', name: '每个 PASS 必须有真实证据', content: '每个 PASS 必须关联真实运行、测试输出、截图或文件证据，证据缺失不得标记 PASS。', appliesTo: ['worker', 'reviewer', 'integrator'], level: 'critical', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'scope-fidelity', name: '严格按用户需求交付，禁止夹带', content: '只实现用户明确要求的功能和本任务描述。禁止添加用户未要求的模块、页面、按钮、文案或功能。缺少核心功能、或者多出无关模块，均判为失败。', appliesTo: ['planner', 'worker', 'fixer', 'reviewer', 'integrator'], level: 'critical', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'group-isolation', name: '每个项目群必须独立', content: '每个项目群必须拥有自己的 Agent、方案、消息、任务、工作区和交付文件；新群不得复用旧群 Agent，也不得读取或夹带其他群的产物。', appliesTo: ['planner', 'worker', 'fixer', 'reviewer', 'integrator'], level: 'critical', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'functional-acceptance', name: '验收必须验证真实核心功能', content: '验收必须实际执行用户要求的功能并断言结果。只检查文件存在、页面能打开、测试命令退出码为 0，不能算通过。核心功能未实际运行或结果不正确，必须失败。', appliesTo: ['reviewer', 'integrator', 'worker'], level: 'critical', enforced: true, action: 'block', check: { type: 'manual' } },
  { key: 'no-cross-group-artifacts', name: '交付物不得来自其他群或历史项目', content: '交付文件只能来自当前项目群的任务工作区。禁止复制其他群、旧项目或模板中的页面、温度换算、计算器等无关产物。', appliesTo: ['worker', 'fixer', 'reviewer', 'integrator'], level: 'critical', enforced: true, action: 'block', check: { type: 'manual' } },
];

export class EngineeringRuleCenter {
  private data: RuleStore;
  constructor(private readonly filePath: string) {
    this.data = this.load();
    this.ensureSeedRules();
  }

  private ensureSeedRules(): void {
    const existing = new Set(this.data.rules.map((rule) => rule.key));
    let changed = false;
    SEED_RULES.forEach((seed, index) => {
      if (existing.has(seed.key)) return;
      this.data.rules.push(this.makeRule({ ...seed, source: 'user' }, 'system', 'ACTIVE', index));
      changed = true;
    });
    if (changed) this.save();
  }

  private empty(): RuleStore { return { version: 1, rules: [], errors: [], hits: [], reads: [], conflicts: [], approvals: [], defects: [] }; }
  private load(): RuleStore {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as RuleStore;
      if (parsed && Array.isArray(parsed.rules) && Array.isArray(parsed.errors)) return { ...this.empty(), ...parsed };
    } catch { /* seed below */ }
    const seeded = this.empty();
    seeded.rules = SEED_RULES.map((r, i) => this.makeRule({ ...r, source: 'user' }, 'system', 'ACTIVE', i));
    this.data = seeded;
    this.save();
    return seeded;
  }
  private save(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }
  private makeRule(input: Partial<EngineeringRule> & Pick<EngineeringRule, 'name' | 'content'>, source: RuleSource, state: RuleState, index = 0): EngineeringRule {
    const at = nowIso();
    const key = input.key || input.name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-|-$/g, '') || `rule-${index + 1}`;
    return {
      ruleId: input.ruleId || newId('rule'),
      key, name: input.name, content: input.content,
      appliesTo: input.appliesTo || ['planner', 'worker', 'fixer', 'reviewer', 'integrator'],
      source, providers: input.providers || [],
      level: input.level || 'medium', enforced: input.enforced !== false,
      check: input.check || { type: 'manual' }, action: input.action || 'warn',
      requiresApproval: input.requiresApproval === true,
      relatedErrors: input.relatedErrors || [], state, version: 1, createdAt: at, updatedAt: at,
    };
  }

  listRules(state?: RuleState): EngineeringRule[] { return this.data.rules.filter((r) => !state || r.state === state).slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); }
  listErrors(includeArchived = false): EngineeringError[] { return this.data.errors.filter((e) => includeArchived || !e.archived).slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); }
  listHits(limit = 100): RuleHit[] { return this.data.hits.slice(-limit).reverse(); }
  listReads(limit = 100): RuleRead[] { return this.data.reads.slice(-limit).reverse(); }
  listConflicts(): RuleConflict[] { return this.data.conflicts.slice().reverse(); }
  listApprovals(): RuleApproval[] { return this.data.approvals.slice().reverse(); }
  listDefects(includeClosed = false): EngineeringDefect[] {
    return this.data.defects.filter((d) => includeClosed || !['verified'].includes(d.status)).slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  addDefect(input: Partial<EngineeringDefect> & Pick<EngineeringDefect, 'title' | 'description' | 'severity'>, owner = 'DeepSeek'): EngineeringDefect {
    const at = nowIso();
    const defect: EngineeringDefect = {
      defectId: input.defectId || newId('defect'), title: input.title, description: input.description,
      severity: input.severity, status: input.status || 'open', owner: input.owner || owner,
      projectId: input.projectId, taskId: input.taskId, runId: input.runId, ruleId: input.ruleId,
      rootCause: input.rootCause || '待分析', evidence: input.evidence || [], resolution: input.resolution,
      createdAt: at, updatedAt: at,
    };
    this.data.defects.push(defect); this.save(); return defect;
  }

  updateDefect(id: string, patch: Partial<EngineeringDefect>, actor = 'user'): EngineeringDefect | undefined {
    const defect = this.data.defects.find((d) => d.defectId === id);
    if (!defect) return undefined;
    if (patch.status === 'verified' && (defect.severity === 'P0' || defect.severity === 'P1') && !patch.resolution && !defect.resolution) {
      throw new Error('P0/P1 缺陷验证必须提供修复方案/验证证据');
    }
    Object.assign(defect, patch, { updatedAt: nowIso() });
    if (patch.status === 'resolved') defect.resolvedAt = nowIso();
    if (patch.status === 'verified') { defect.resolvedAt = defect.resolvedAt || nowIso(); defect.verifiedAt = nowIso(); }
    this.save(); return defect;
  }

  /** P0/P1 未验证缺陷是强制门禁；不能带病启动新 Run。 */
  defectGate(projectId?: string): { blocked: boolean; defects: EngineeringDefect[]; reason?: string } {
    const defects = this.data.defects.filter((d) =>
      (d.severity === 'P0' || d.severity === 'P1') &&
      !['verified', 'deferred'].includes(d.status) &&
      (!projectId || !d.projectId || d.projectId === projectId));
    return { blocked: defects.length > 0, defects, reason: defects.length ? `存在未关闭 ${defects.map((d) => d.severity).join('/')} 缺陷` : undefined };
  }

  /** 自动把任务中的问题与解决思路沉淀为可供后续 Agent 选用的经验规则。 */
  recordRunExperience(report: any): EngineeringRule[] {
    if (!report || !Array.isArray(report.tasks)) return [];
    const lessons: EngineeringRule[] = [];
    for (const task of report.tasks) {
      const role = String(task.role || 'worker');
      const status = String(task.status || '');
      const reviewIssues = Array.isArray(task.reviewIssues) ? task.reviewIssues : [];
      const failed = ['Failed', 'Blocked'].includes(status);
      const fixed = status === 'Completed' && ['fixer'].includes(role);
      if (!failed && !fixed && !reviewIssues.length) continue;
      const problem = String(
        reviewIssues[0] || task.lastError || report.blockedReason ||
        (fixed ? '此前任务失败，后续修复完成' : `任务 ${status}`)
      ).slice(0, 500);
      const solution = fixed
        ? '保留失败检查点，按根因修复；修复后重新测试并通过 Review。'
        : failed
          ? '先读取失败日志与检查点，缩小改动范围，补充测试后重试；不要重复已完成工作。'
          : '按审查问题补测试/修正边界；重新测试后再交付。';
      const normalized = problem.toLowerCase().replace(/\s+/g, ' ').trim();
      let hash = 0;
      for (let i = 0; i < normalized.length; i += 1) hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
      const key = `experience:${role}:${task.provider || 'unknown'}:${hash}`;
      const content = `角色：${role}；模型：${task.provider || 'unknown'}；问题：${problem}；解决：${solution}`;
      const existing = this.data.rules.find((rule) => rule.key === key);
      if (existing) {
        existing.content = content;
        existing.updatedAt = nowIso();
        existing.version += 1;
        this.save();
        lessons.push(existing);
        continue;
      }
      const rule = this.addRule({
        key,
        name: `经验：${String(task.title || task.key || role).slice(0, 100)}`,
        content,
        appliesTo: [role],
        providers: task.provider ? [task.provider] : [],
        level: 'low', state: 'ACTIVE', enforced: true,
        check: { type: 'manual' }, action: 'warn', relatedErrors: [],
      }, 'system').rule;
      lessons.push(rule);
    }
    return lessons;
  }

  addRule(input: Partial<EngineeringRule> & Pick<EngineeringRule, 'name' | 'content'>, actor: RuleSource = 'unknown'): { rule: EngineeringRule; conflict?: RuleConflict } {
    const ai = !['user', 'system'].includes(actor);
    const state: RuleState = input.state || (ai ? 'DRAFT' : (input.enforced === true ? 'ACTIVE' : 'PENDING_REVIEW'));
    const existing = this.data.rules.find((r) => r.key === (input.key || '') && r.state === 'ACTIVE');
    let conflict: RuleConflict | undefined;
    if (existing && existing.content !== input.content) {
      conflict = { id: newId('conflict'), existingRuleId: existing.ruleId, reason: `规则冲突：${existing.name} 已为 ACTIVE，AI/新提案不得静默覆盖`, status: 'pending', at: nowIso() };
      this.data.conflicts.push(conflict);
    }
    const rule = this.makeRule({ ...input, state: ai ? 'DRAFT' : state }, actor, ai ? 'DRAFT' : state, this.data.rules.length);
    if (conflict) { rule.state = 'PENDING_REVIEW'; conflict.proposedRuleId = rule.ruleId; }
    this.data.rules.push(rule);
    this.save();
    return { rule, conflict };
  }

  addError(input: Partial<EngineeringError> & Pick<EngineeringError, 'title' | 'description'>, source: RuleSource = 'unknown'): EngineeringError {
    const fingerprint = input.fingerprint || `${input.title}|${input.rootCause || ''}|${input.ruleId || ''}`.toLowerCase();
    const existing = this.data.errors.find((e) => e.fingerprint === fingerprint);
    if (existing) {
      existing.occurrences += 1; existing.updatedAt = nowIso(); existing.at = input.at || nowIso();
      if (input.evidence) existing.evidence.push(...input.evidence);
      this.save(); return existing;
    }
    const at = nowIso();
    const error: EngineeringError = {
      errorId: newId('err'), title: input.title, description: input.description, source: input.source || source,
      aiName: input.aiName, at: input.at || at, projectId: input.projectId, taskId: input.taskId, runId: input.runId, workerId: input.workerId,
      category: input.category || 'engineering', severity: input.severity || 'Medium', rootCause: input.rootCause || '待分析',
      impact: input.impact || '待评估', solution: input.solution || '待制定', ruleId: input.ruleId,
      evidence: input.evidence || [], status: input.status || 'open', occurrences: 1, fingerprint, archived: false, createdAt: at, updatedAt: at,
      errorCode: input.errorCode, stage: input.stage, details: input.details,
    };
    this.data.errors.push(error); this.save(); return error;
  }

  updateError(id: string, patch: Partial<EngineeringError>): EngineeringError | undefined {
    const error = this.data.errors.find((e) => e.errorId === id);
    if (!error) return undefined;
    Object.assign(error, patch, { updatedAt: nowIso() });
    if (patch.archived) error.status = 'archived';
    this.save(); return error;
  }

  importErrors(items: Array<Partial<EngineeringError> & Pick<EngineeringError, 'title' | 'description'>>, source: RuleSource = 'unknown'): EngineeringError[] {
    return items.map((item) => this.addError(item, item.source || source));
  }

  resolveConflict(id: string, decision: 'approve' | 'reject', actor = 'user', resolution = ''): RuleConflict | undefined {
    const conflict = this.data.conflicts.find((c) => c.id === id);
    if (!conflict) return undefined;
    conflict.status = decision === 'approve' ? 'resolved' : 'rejected';
    conflict.resolvedAt = nowIso();
    conflict.decidedBy = actor;
    conflict.resolution = resolution || (decision === 'approve' ? '用户批准 AI 提案' : '用户拒绝 AI 提案');
    if (conflict.proposedRuleId) {
      const proposed = this.data.rules.find((r) => r.ruleId === conflict.proposedRuleId);
      if (proposed) {
        if (decision === 'approve') {
          proposed.state = 'ACTIVE'; proposed.version += 1; proposed.updatedAt = nowIso();
        } else {
          proposed.state = 'DEPRECATED'; proposed.version += 1; proposed.updatedAt = nowIso();
        }
      }
    }
    this.save(); return conflict;
  }

  decideApproval(id: string, decision: 'approve' | 'deny', actor = 'user', note = ''): RuleApproval | undefined {
    const approval = this.data.approvals.find((a) => a.approvalId === id);
    if (!approval || approval.status !== 'pending') return undefined;
    approval.status = decision === 'approve' ? 'approved' : 'denied';
    approval.decidedAt = nowIso(); approval.decidedBy = actor; approval.note = note;
    this.save(); return approval;
  }

  private manualRulesForTask(task: Task): EngineeringRule[] {
    return this.data.rules.filter((r) => r.state === 'ACTIVE' && r.enforced && r.requiresApproval && (!r.appliesTo.length || r.appliesTo.includes(task.role)));
  }

  private approvalFor(task: Task): RuleApproval | undefined {
    const rules = this.manualRulesForTask(task);
    if (!rules.length) return undefined;
    const ids = rules.map((r) => r.ruleId).sort().join(',');
    const own = this.data.approvals.find((a) => a.taskId === task.id && a.ruleIds.slice().sort().join(',') === ids && (a.status === 'approved' || a.status === 'pending'));
    if (own) return own;
    if (!task.parentTaskId) return undefined;
    // 父审批必须 scope 完全一致；pending/approved 可继承，denied 不得放行，expired 必须重新申请。
    const parent = this.data.approvals.find((a) => a.taskId === task.parentTaskId && a.ruleIds.slice().sort().join(',') === ids);
    if (!parent) return undefined;
    if (parent.status === 'expired') return undefined;
    if (parent.status === 'denied') return parent;
    if (parent.status === 'approved' || parent.status === 'pending') {
      if (!parent.continuationTaskIds?.includes(task.id)) {
        parent.continuationTaskIds = [...(parent.continuationTaskIds || []), task.id];
        this.save();
      }
      return parent;
    }
    return undefined;
  }

  /** 前置人工审批门：未批准/拒绝/超时都阻断；不会默认批准。 */
  async awaitManualApproval(task: Task, signal?: AbortSignal, timeoutMs = 60_000, reviewRepair = false): Promise<{ approved: boolean; approval?: RuleApproval; reason?: string }> {
    const rules = this.manualRulesForTask(task);
    if (!rules.length && !reviewRepair) return { approved: true };
    const ruleIds = [...rules.map((rule) => rule.ruleId), ...(reviewRepair ? ['manual-review-repair'] : [])];
    let approval = reviewRepair ? this.data.approvals.find((item) => item.taskId === task.id && item.ruleIds.includes('manual-review-repair')) : this.approvalFor(task);
    if (approval && ['denied', 'expired'].includes(approval.status)) return { approved: false, approval, reason: approval.note || '修复未获审批' };
    if (approval?.status === 'approved') return { approved: true, approval };
    if (approval?.status === 'denied') return { approved: false, approval, reason: approval.note || '父任务审批已拒绝' };
    if (approval?.status === 'pending') {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (signal?.aborted) return { approved: false, approval, reason: '审批等待被取消' };
        const current = this.data.approvals.find((a) => a.approvalId === approval!.approvalId);
        if (current?.status === 'approved') return { approved: true, approval: current };
        if (current?.status === 'denied') return { approved: false, approval: current, reason: current.note || '用户拒绝人工审批' };
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      approval.status = 'expired'; approval.decidedAt = nowIso(); approval.decidedBy = 'system'; approval.note = '审批超时，未默认批准';
      this.save();
      return { approved: false, approval, reason: '人工审批超时，不得默认放行' };
    }
    const parentApproved = task.parentTaskId && !reviewRepair
      ? this.data.approvals.find((a) => a.taskId === task.parentTaskId && a.status === 'approved' && a.ruleIds.slice().sort().join(',') === rules.map((r) => r.ruleId).sort().join(','))
      : undefined;
    if (parentApproved) return { approved: true, approval: parentApproved };
    approval = {
      approvalId: newId('approval'), taskId: task.id, projectId: task.projectId, parentTaskId: task.parentTaskId,
      ruleIds, reason: [...rules.map((r) => `${r.name}: ${r.content}`), ...(reviewRepair ? ['Review 拒绝后生成的修复需要单独批准'] : [])].join('\n'),
      risk: rules.some((r) => r.level === 'critical') ? 'critical' : rules.some((r) => r.level === 'high') ? 'high' : 'medium',
      status: 'pending', requestedAt: nowIso(), approvalScope: rules.map((r) => r.ruleId),
    };
    this.data.approvals.push(approval); this.save();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (signal?.aborted) return { approved: false, approval, reason: '审批等待被取消' };
      const current = this.data.approvals.find((a) => a.approvalId === approval!.approvalId);
      if (current?.status === 'approved') return { approved: true, approval: current };
      if (current?.status === 'denied') return { approved: false, approval: current, reason: current.note || '用户拒绝人工审批' };
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    approval.status = 'expired'; approval.decidedAt = nowIso(); approval.decidedBy = 'system'; approval.note = '审批超时，未默认批准'; this.save();
    return { approved: false, approval, reason: '人工审批超时，不得默认放行' };
  }

  /** 将失败 Run 的关键失败事实自动转为错误草稿；同一事实去重。 */
  recordRunFailure(report: any): EngineeringError[] {
    if (!report || report.ok) return [];
    const recorded: EngineeringError[] = [];
    const reason = String(report.blockedReason || 'Run failed');
    const failedTasks = Array.isArray(report.tasks) ? report.tasks.filter((task: any) => ['Failed', 'Blocked'].includes(task.status)) : [];
    for (const task of failedTasks) {
      recorded.push(this.addError({
        title: `任务失败：${task.title || task.id}`,
        description: String(task.status === 'Blocked' ? report.blockedReason : (task.lastError || reason)),
        source: (task.provider || 'unknown') as RuleSource,
        projectId: report.projectId, taskId: task.id, runId: report.id, category: 'worker_failure',
        severity: task.status === 'Blocked' ? 'High' : 'Medium',
        rootCause: 'Worker 未能完成任务；请检查执行日志与 Provider 返回',
        impact: `Task ${task.status}`, solution: '修复代码/配置并重新执行', evidence: [{ log: report.reportPath }, { note: reason }],
        fingerprint: `run:${report.id}:task:${task.id}:worker_failure`,
        errorCode: 'worker_failure', stage: 'worker',
      }, (task.provider || 'unknown') as RuleSource));
    }
    if (Array.isArray(report.reviews) && report.reviews.some((r: any) => r.approved === false)) {
      recorded.push(this.addError({ title: `Reviewer 拒绝：${report.goal}`, description: reason, source: 'unknown', projectId: report.projectId, runId: report.id, category: 'reviewer_rejection', severity: 'High', rootCause: 'Review 发现未解决问题', impact: '阻止集成', solution: '修复 review findings', evidence: [{ log: report.reportPath }], fingerprint: `run:${report.id}:reviewer_rejection`, errorCode: 'reviewer_rejection', stage: 'reviewer' }, 'unknown'));
    }
    if (report.integration?.attempted && !report.integration.passed) {
      recorded.push(this.addError({ title: `Integrator 失败：${report.goal}`, description: report.integration.reason || reason, source: 'unknown', projectId: report.projectId, runId: report.id, category: 'integrator_failure', severity: 'High', rootCause: '集成/测试未通过', impact: '未合并', solution: '修复集成失败并重跑', evidence: [{ log: report.reportPath }], fingerprint: `run:${report.id}:integrator_failure`, errorCode: 'integrator_failure', stage: 'integrator' }, 'unknown'));
    }
    const testFailure = /test|测试|build|构建/i.test(reason);
    recorded.push(this.addError({ title: `Run 失败：${report.goal}`, description: reason, source: 'unknown', projectId: report.projectId, runId: report.id, category: testFailure ? 'test_failure' : 'run_failure', severity: 'High', rootCause: testFailure ? '自动测试/构建失败' : '执行链失败', impact: 'Run 未完成', solution: '按日志修复后重跑', evidence: [{ log: report.reportPath }], fingerprint: `run:${report.id}:${testFailure ? 'test_failure' : 'run_failure'}`, errorCode: testFailure ? 'test_failure' : 'run_failure', stage: 'finish' }, 'unknown'));
    return recorded;
  }

  submitRuleReview(ruleId: string): EngineeringRule | undefined {
    const rule = this.data.rules.find((r) => r.ruleId === ruleId);
    if (!rule || rule.state !== 'DRAFT') return undefined;
    rule.state = 'PENDING_REVIEW'; rule.updatedAt = nowIso(); this.save(); return rule;
  }

  rejectRule(ruleId: string, actor: RuleSource = 'user'): EngineeringRule | undefined {
    const rule = this.data.rules.find((r) => r.ruleId === ruleId);
    if (!rule) return undefined;
    if (!['user', 'system'].includes(actor) && (rule.level === 'critical' || rule.level === 'high')) return undefined;
    rule.state = 'DEPRECATED'; rule.version += 1; rule.updatedAt = nowIso(); this.save(); return rule;
  }

  approveRule(ruleId: string, actor: RuleSource = 'user'): EngineeringRule | undefined {
    const rule = this.data.rules.find((r) => r.ruleId === ruleId);
    if (!rule) return undefined;
    rule.state = 'ACTIVE'; rule.source = actor; rule.version += 1; rule.updatedAt = nowIso();
    this.data.conflicts.forEach((c) => { if (c.proposedRuleId === ruleId) { c.status = 'resolved'; c.resolvedAt = nowIso(); c.resolution = `approved by ${actor}`; } });
    this.save(); return rule;
  }

  deprecateRule(ruleId: string, actor: RuleSource = 'user'): EngineeringRule | undefined {
    const rule = this.data.rules.find((r) => r.ruleId === ruleId);
    if (!rule) return undefined;
    if (!['user', 'system'].includes(actor) && (rule.level === 'critical' || rule.level === 'high')) return undefined;
    rule.state = 'DEPRECATED'; rule.version += 1; rule.updatedAt = nowIso(); this.save(); return rule;
  }

  selectRules(input: { text: string; provider?: ProviderKind; role?: string; taskId?: string; runId?: string; projectId?: string; stage?: string; limit?: number }): EngineeringRule[] {
    const text = input.text.toLowerCase();
    const relevant = this.data.rules.filter((r) => r.state === 'ACTIVE' && r.enforced)
      .filter((r) => !r.appliesTo.length || !input.role || r.appliesTo.includes(input.role))
      .filter((r) => !r.providers.length || !input.provider || r.providers.includes(input.provider))
      .map((r) => ({ r, score: [r.name, r.content, r.key].filter((v) => v && text.includes(v.toLowerCase().slice(0, 12))).length }))
      .sort((a, b) => b.score - a.score || a.r.key.localeCompare(b.r.key))
      .slice(0, Math.max(1, input.limit || 8)).map((x) => x.r);
    // 经验区是全局大脑：不按当前项目/角色过滤，所有模型都读取最近的高价值经验。
    const sharedExperience = this.data.rules
      .filter((r) => r.state === 'ACTIVE' && r.enforced && r.key.startsWith('experience:'))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 5);
    for (const rule of sharedExperience) {
      if (!relevant.some((item) => item.ruleId === rule.ruleId)) relevant.push(rule);
    }
    for (const rule of relevant) {
      this.data.reads.push({ id: newId('read'), ruleId: rule.ruleId, taskId: input.taskId, runId: input.runId, projectId: input.projectId, stage: input.stage || 'planner', provider: input.provider, version: rule.version, at: nowIso() });
    }
    if (relevant.length) { this.save(); }
    return relevant;
  }

  check(input: { task: Task; stage: string; changedFiles?: string[]; workspacePath?: string; runId?: string; evidence?: string[] }): { blocked: boolean; violations: Array<{ rule: EngineeringRule; reason: string; evidence: string[] }> } {
    const files = input.changedFiles || [];
    const violations: Array<{ rule: EngineeringRule; reason: string; evidence: string[] }> = [];
    for (const rule of this.data.rules.filter((r) => r.state === 'ACTIVE' && r.enforced && (!r.appliesTo.length || r.appliesTo.includes(input.task.role)))) {
      let reason: string | undefined;
      if (rule.check.type === 'forbidden_path' && rule.check.pattern) {
        const re = new RegExp(rule.check.pattern);
        const file = files.find((f) => re.test(f));
        if (file) reason = `禁止路径被修改：${file}`;
      } else if (rule.check.type === 'fixer_requires_changes' && input.task.role === 'fixer' && files.length === 0) {
        reason = 'Fixer 没有产生文件变化';
      } else if (rule.check.type === 'forbidden_text' && rule.check.pattern && input.workspacePath) {
        const re = new RegExp(rule.check.pattern);
        for (const file of files) {
          try { if (re.test(fs.readFileSync(path.join(input.workspacePath, file), 'utf8'))) { reason = `禁止内容命中：${file}`; break; } } catch { /* ignore */ }
        }
      }
      if (reason) {
        const evidence = [`rule:${rule.ruleId}`, ...(input.evidence || []), ...(files.length ? files : [])];
        violations.push({ rule, reason, evidence });
        this.data.hits.push({ id: newId('hit'), ruleId: rule.ruleId, taskId: input.task.id, runId: input.runId, projectId: input.task.projectId, stage: input.stage, provider: input.task.provider, model: input.task.model, reason, blocked: rule.action === 'block', evidence, at: nowIso() });
        if (rule.action === 'block') {
          this.addError({ title: `规则违规：${rule.name}`, description: reason, source: input.task.provider as RuleSource, projectId: input.task.projectId, taskId: input.task.id, runId: input.runId, category: 'rule_violation', severity: rule.level === 'critical' ? 'Critical' : 'High', rootCause: `执行结果命中 ACTIVE 规则 ${rule.name}`, impact: `${input.stage} 被阻断`, solution: '修复违规后重新执行，并保留证据', ruleId: rule.ruleId, evidence: evidence.map((e) => ({ note: e })), errorCode: 'rule_violation', stage: input.stage, details: { violation: reason } } as any, input.task.provider as RuleSource);
          if ((rule.level === 'critical' || rule.level === 'high') && !this.data.defects.some((d) => d.ruleId === rule.ruleId && d.taskId === input.task.id && !['verified', 'deferred'].includes(d.status))) {
            this.addDefect({ title: `规则违规：${rule.name}`, description: reason, severity: rule.level === 'critical' ? 'P1' : 'P2', projectId: input.task.projectId, taskId: input.task.id, runId: input.runId, ruleId: rule.ruleId, rootCause: `ACTIVE ${rule.level} 规则被违反`, evidence: evidence.map((e) => ({ note: e })) });
          }
        }
      }
    }
    if (violations.some((v) => v.rule.action === 'block')) this.save();
    return { blocked: violations.some((v) => v.rule.action === 'block'), violations };
  }

  stats() {
    const rules = this.data.rules;
    return {
      errors: this.data.errors.length,
      openErrors: this.data.errors.filter((e) => e.status !== 'resolved' && e.status !== 'archived').length,
      occurrences: this.data.errors.reduce((n, e) => n + e.occurrences, 0),
      rules: rules.length,
      active: rules.filter((r) => r.state === 'ACTIVE').length,
      draft: rules.filter((r) => r.state === 'DRAFT').length,
      pending: rules.filter((r) => r.state === 'PENDING_REVIEW').length,
      deprecated: rules.filter((r) => r.state === 'DEPRECATED').length,
      hits: this.data.hits.length,
      blocked: this.data.hits.filter((h) => h.blocked).length,
      reads: this.data.reads.length,
      conflicts: this.data.conflicts.filter((c) => c.status === 'pending').length,
      approvals: this.data.approvals.filter((a) => a.status === 'pending').length,
      defects: this.data.defects.length,
      openDefects: this.data.defects.filter((d) => !['verified', 'deferred'].includes(d.status)).length,
      blockingDefects: this.data.defects.filter((d) => (d.severity === 'P0' || d.severity === 'P1') && !['verified', 'deferred'].includes(d.status)).length,
    };
  }
}
