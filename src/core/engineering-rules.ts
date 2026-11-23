import fs from 'node:fs';
import path from 'node:path';
import { newId, nowIso } from './store';
import { ProviderKind, Task } from './types';

export type RuleState = 'DRAFT' | 'PENDING_REVIEW' | 'ACTIVE' | 'DEPRECATED';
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
}

interface RuleStore {
  version: number;
  rules: EngineeringRule[];
  errors: EngineeringError[];
  hits: RuleHit[];
  reads: RuleRead[];
  conflicts: RuleConflict[];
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
];

export class EngineeringRuleCenter {
  private data: RuleStore;
  constructor(private readonly filePath: string) {
    this.data = this.load();
  }

  private empty(): RuleStore { return { version: 1, rules: [], errors: [], hits: [], reads: [], conflicts: [] }; }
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
      relatedErrors: input.relatedErrors || [], state, version: 1, createdAt: at, updatedAt: at,
    };
  }

  listRules(state?: RuleState): EngineeringRule[] { return this.data.rules.filter((r) => !state || r.state === state).slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); }
  listErrors(includeArchived = false): EngineeringError[] { return this.data.errors.filter((e) => includeArchived || !e.archived).slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); }
  listHits(limit = 100): RuleHit[] { return this.data.hits.slice(-limit).reverse(); }
  listReads(limit = 100): RuleRead[] { return this.data.reads.slice(-limit).reverse(); }
  listConflicts(): RuleConflict[] { return this.data.conflicts.slice().reverse(); }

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
          this.addError({ title: `规则违规：${rule.name}`, description: reason, source: input.task.provider as RuleSource, projectId: input.task.projectId, taskId: input.task.id, runId: input.runId, category: 'rule_violation', severity: rule.level === 'critical' ? 'Critical' : 'High', rootCause: `执行结果命中 ACTIVE 规则 ${rule.name}`, impact: `${input.stage} 被阻断`, solution: '修复违规后重新执行，并保留证据', ruleId: rule.ruleId, evidence: evidence.map((e) => ({ note: e })) }, input.task.provider as RuleSource);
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
    };
  }
}
