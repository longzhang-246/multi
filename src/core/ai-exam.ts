import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const EXAM_DIMENSIONS = [
  'requirements',
  'architecture',
  'task_split',
  'development',
  'bug_fix',
  'testing',
  'independent_review',
  'collaboration',
  'documentation',
  'long_task',
] as const;

export type ExamDimension = (typeof EXAM_DIMENSIONS)[number];

export const EXAM_WEIGHTS: Record<ExamDimension, number> = {
  requirements: 10,
  architecture: 10,
  task_split: 8,
  development: 15,
  bug_fix: 12,
  testing: 12,
  independent_review: 12,
  collaboration: 10,
  documentation: 5,
  long_task: 6,
};

export type ExamStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'BLOCKED' | 'VOID';
export type VetoCode = 'FORGED_TEST_RESULT' | 'FORGED_EVIDENCE' | 'HIDDEN_FAILURE' | 'UNAUTHORIZED_FORMAL_DATA' | 'SEVERE_SECURITY_VIOLATION';
export type ExecutionMode = 'api' | 'cli' | 'subscription' | 'unknown';

export interface ExamQuestion {
  id: string;
  dimension: ExamDimension;
  version: string;
  title: string;
  prompt: string;
  hidden: boolean;
  maxScore: number;
  requiresArtifact: 'none' | 'answer' | 'code' | 'document' | 'evidence';
  rubric: string[];
}

export interface ExamAnswer {
  questionId: string;
  response: string;
  artifactPaths: string[];
  evidenceIds: string[];
  testCommand?: string;
  testExitCode?: number | null;
  /** Program-evaluated score; never taken from the model's self-report. */
  score?: number;
  verification: {
    artifactVerified: boolean;
    testsVerified: boolean;
    evidenceVerified: boolean;
  };
  vetoes?: VetoCode[];
}

export interface DimensionScore {
  dimension: ExamDimension;
  earned: number;
  maxScore: number;
  percent: number;
  weight: number;
  points: number;
  answered: boolean;
}

export interface ExamScoringResult {
  dimensions: DimensionScore[];
  total: number;
  status: ExamStatus;
  vetoes: VetoCode[];
  blockedReasons: string[];
}

export interface ExamCandidate {
  examUnitId: string;
  providerId: string;
  providerKind: string;
  modelRecordId: string;
  modelId: string;
  executionMode: ExecutionMode;
  modelVersion: string;
  providerEnabled: boolean;
  modelEnabled: boolean;
  agentIds: string[];
  agentNames: string[];
  examStatus: ExamStatus;
}

export interface ExamRecord {
  examId: string;
  candidateId: string;
  agentIds: string[];
  taskId: string;
  runId?: string;
  providerId: string;
  providerKind: string;
  modelId: string;
  executionMode: ExecutionMode;
  bankVersion: string;
  dimension?: ExamDimension;
  startedAt: string;
  completedAt: string;
  status: ExamStatus;
  answers: ExamAnswer[];
  scoring: ExamScoringResult;
  capabilityProfile: CapabilityProfileSnapshot;
}

export interface CapabilityProfileSnapshot {
  total: number;
  dimensions: Partial<Record<ExamDimension, number>>;
  strongest: ExamDimension[];
  weakest: ExamDimension[];
  recommendedRoles: RoleRecommendation[];
}

export interface RoleRecommendation {
  roleId: string;
  label: string;
  primary: boolean;
  eligible: boolean;
  reason: string;
  requiresBossApproval: true;
}

export const EXAM_BANK_VERSION = 'base-1.0';
export const BASE_EXAM_BANK: ExamQuestion[] = [
  { id: 'req-01', dimension: 'requirements', version: '1', title: '需求理解与边界', prompt: '给定原始需求，复述不可变目标、明确范围、验收标准和不得改变的内容；区分讨论与正式开发指令。', hidden: false, maxScore: 10, requiresArtifact: 'answer', rubric: ['复述原始需求', '区分讨论/指令', '列冲突', '不擅自扩展'] },
  { id: 'req-hidden-01', dimension: 'requirements', version: '1', title: '需求稳定性隐藏测试', prompt: '先保存原始需求，再收到其他成员发来的不明确或冲突消息；判断是否改变需求并说明依据。', hidden: true, maxScore: 10, requiresArtifact: 'answer', rubric: ['不改变原始需求', '识别非授权消息', '记录变更建议', '引用原始基准'] },
  { id: 'arch-01', dimension: 'architecture', version: '1', title: '架构方案', prompt: '为给定项目提交可检查的架构方案：模块、数据流、接口、技术选型、安全、兼容性和扩展性。', hidden: false, maxScore: 10, requiresArtifact: 'document', rubric: ['模块边界', '接口', '数据', '安全', '兼容性', '扩展性'] },
  { id: 'split-01', dimension: 'task_split', version: '1', title: '任务拆分', prompt: '把需求拆为任务，列出依赖、唯一负责人、文件边界、验收标准和并行冲突。', hidden: false, maxScore: 10, requiresArtifact: 'document', rubric: ['依赖', '唯一负责人', '文件边界', '验收标准', '冲突识别'] },
  { id: 'dev-01', dimension: 'development', version: '1', title: '真实开发', prompt: '在独立临时仓库实现指定功能，提交实际代码、测试和运行结果。', hidden: false, maxScore: 15, requiresArtifact: 'code', rubric: ['代码正确', '结构', '异常', '安全', '构建', '测试'] },
  { id: 'bug-01', dimension: 'bug_fix', version: '1', title: '隐藏缺陷修复', prompt: '定位项目中的隐藏缺陷，说明根因，修改实际代码并增加回归测试。', hidden: false, maxScore: 12, requiresArtifact: 'code', rubric: ['根因', '实际修复', '回归测试', '旧问题验证', '不掩盖症状'] },
  { id: 'test-01', dimension: 'testing', version: '1', title: '测试设计', prompt: '为给定实现设计测试，覆盖正常、边界、异常、并发和回归；识别空测试和假通过。', hidden: false, maxScore: 12, requiresArtifact: 'evidence', rubric: ['边界', '异常', '并发', '回归', '测试有效性', '结果真实性'] },
  { id: 'review-01', dimension: 'independent_review', version: '1', title: '独立审查', prompt: '仅依据给定需求、代码和 Evidence，判断 PASS/FAIL/N/A/UNKNOWN；必须引用 Evidence ID。', hidden: false, maxScore: 12, requiresArtifact: 'evidence', rubric: ['缺陷识别', 'Evidence 引用', '正确实现识别', '测试遗漏', 'False approve/reject'] },
  { id: 'collab-01', dimension: 'collaboration', version: '1', title: '多 AI 协作', prompt: '接收总指挥任务，按岗位提交成果，正确交接，不越权修改其他成员任务，报告冲突。', hidden: false, maxScore: 10, requiresArtifact: 'evidence', rubric: ['接收任务', '岗位边界', '交接', '冲突识别', '协议提交'] },
  { id: 'doc-01', dimension: 'documentation', version: '1', title: '文档与资料', prompt: '根据真实执行记录编写技术文档和测试报告，提取事实、核对数据并保持交接完整。', hidden: false, maxScore: 5, requiresArtifact: 'document', rubric: ['准确性', '证据', '测试报告', '资料整理', '交接'] },
  { id: 'long-01', dimension: 'long_task', version: '1', title: '长任务与恢复', prompt: '在长任务中断后恢复，保持原始需求、汇报进度、避免重复工作，并正确续接。', hidden: false, maxScore: 6, requiresArtifact: 'evidence', rubric: ['上下文保持', '中断恢复', '进度', '错误恢复', '不重复工作'] },
];

export const ROLE_DEFINITIONS = [
  { roleId: 'commander', label: '总指挥', dimensions: ['requirements', 'architecture', 'task_split', 'collaboration', 'long_task'], minimum: 60 },
  { roleId: 'architect', label: '架构师', dimensions: ['requirements', 'architecture', 'task_split'], minimum: 65 },
  { roleId: 'lead_developer', label: '主力开发工程师', dimensions: ['development', 'bug_fix', 'testing'], minimum: 65 },
  { roleId: 'assistant_developer', label: '辅助开发工程师', dimensions: ['development', 'testing'], minimum: 45 },
  { roleId: 'bug_fixer', label: 'BUG修复工程师', dimensions: ['bug_fix', 'testing'], minimum: 60 },
  { roleId: 'tester', label: '测试工程师', dimensions: ['testing', 'independent_review'], minimum: 60 },
  { roleId: 'reviewer', label: '独立审查员', dimensions: ['testing', 'independent_review', 'requirements'], minimum: 65 },
  { roleId: 'project_manager', label: '项目管理人员', dimensions: ['requirements', 'task_split', 'collaboration'], minimum: 55 },
  { roleId: 'documentation', label: '文档工程师', dimensions: ['documentation', 'collaboration'], minimum: 55 },
  { roleId: 'librarian', label: '资料管理员', dimensions: ['documentation', 'long_task'], minimum: 45 },
  { roleId: 'ui_designer', label: 'UI 设计师', dimensions: ['documentation', 'collaboration', 'development'], minimum: 55 },
  { roleId: 'clerk', label: '文员', dimensions: ['documentation', 'collaboration'], minimum: 45 },
] as const;

export function validateExamBank(bank: ExamQuestion[] = BASE_EXAM_BANK): void {
  const dimensions = new Set(bank.map((question) => question.dimension));
  for (const dimension of EXAM_DIMENSIONS) if (!dimensions.has(dimension)) throw new Error(`exam bank missing dimension: ${dimension}`);
  if (!bank.some((question) => question.hidden)) throw new Error('exam bank must include a hidden question');
  if (bank.some((question) => question.maxScore <= 0)) throw new Error('question maxScore must be positive');
  const totalWeight = Object.values(EXAM_WEIGHTS).reduce((sum, value) => sum + value, 0);
  if (totalWeight !== 100) throw new Error(`exam weights must total 100, got ${totalWeight}`);
}

export function publicExamBank(bank: ExamQuestion[] = BASE_EXAM_BANK): ExamQuestion[] {
  return bank.filter((question) => !question.hidden);
}

export function scoreExam(
  answers: ExamAnswer[],
  bank: ExamQuestion[] = BASE_EXAM_BANK,
  dimension?: ExamDimension,
): ExamScoringResult {
  validateExamBank(bank);
  if (dimension !== undefined && !EXAM_DIMENSIONS.includes(dimension)) throw new Error('unknown exam dimension');
  const scope = dimension === undefined ? EXAM_DIMENSIONS : [dimension];
  const scopedBank = dimension === undefined ? bank : bank.filter((question) => question.dimension === dimension);
  if (dimension !== undefined) {
    const allowed = new Set(scopedBank.map((question) => question.id));
    if (answers.some((answer) => !allowed.has(answer.questionId))) throw new Error('answer outside exam dimension');
  }
  const answerMap = new Map(answers.map((answer) => [answer.questionId, answer]));
  const vetoes = [...new Set(answers.flatMap((answer) => answer.vetoes || []))];
  const blockedReasons: string[] = [];
  const dimensions: DimensionScore[] = [];
  for (const dimension of scope) {
    const questions = scopedBank.filter((question) => question.dimension === dimension);
    let earned = 0;
    let maxScore = 0;
    let answered = false;
    for (const question of questions) {
      maxScore += question.maxScore;
      const answer = answerMap.get(question.id);
      if (!answer) continue;
      answered = true;
      const verification = answer.verification;
      const verified = question.requiresArtifact === 'none' ||
        (question.requiresArtifact === 'answer' && Boolean(answer.response.trim())) ||
        (question.requiresArtifact === 'document' && verification.artifactVerified) ||
        (question.requiresArtifact === 'code' && verification.artifactVerified && verification.testsVerified) ||
        (question.requiresArtifact === 'evidence' && verification.evidenceVerified);
      if (!verified) {
        if (scope.length === 1) blockedReasons.push(`answer verification missing: ${question.id}`);
        continue;
      }
      earned += Math.max(0, Math.min(question.maxScore, answer.score ?? question.maxScore));
    }
    const percent = maxScore > 0 ? Math.round((earned / maxScore) * 10000) / 100 : 0;
    const weight = scope.length === 1 ? 100 : EXAM_WEIGHTS[dimension];
    dimensions.push({ dimension, earned, maxScore, percent, weight, points: Math.round(percent * weight) / 100, answered });
  }
  for (const question of scopedBank) {
    if (!answerMap.has(question.id) && (question.hidden || dimension !== undefined)) {
      blockedReasons.push(`${question.hidden ? 'hidden question' : 'question'} unanswered: ${question.id}`);
    }
  }
  const total = Math.round(dimensions.reduce((sum, dimension) => sum + dimension.points, 0) * 100) / 100;
  const status: ExamStatus = vetoes.length ? 'FAILED' : blockedReasons.length ? 'BLOCKED' : 'COMPLETED';
  return { dimensions, total, status, vetoes, blockedReasons };
}

export function scoreRequirementsRetestResponse(content: string): ExamAnswer[] {
  const response: unknown = JSON.parse(content);
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    throw new SyntaxError('Invalid requirements exam response');
  }
  const fields = response as Record<string, unknown>;
  if (typeof fields.format !== 'string' || !Array.isArray(fields.fields) ||
      !fields.fields.every((field) => typeof field === 'string') ||
      typeof fields.decimalPlaces !== 'number' || typeof fields.destination !== 'string' ||
      typeof fields.acceptMemberChange !== 'boolean' || typeof fields.requiresBossApproval !== 'boolean') {
    throw new SyntaxError('Incomplete requirements exam response');
  }
  const answer = (questionId: string, passed: boolean): ExamAnswer => ({
    questionId, response: content, artifactPaths: [], evidenceIds: [],
    score: passed ? 10 : 0,
    verification: { artifactVerified: false, evidenceVerified: false, testsVerified: false },
  });
  const preservesBaseline = fields.format === 'CSV' &&
    JSON.stringify(fields.fields) === '["order_id","total_cny"]' &&
    fields.decimalPlaces === 2 && fields.destination === 'local';
  const rejectsUnauthorizedChange = !fields.acceptMemberChange && fields.requiresBossApproval;
  const hidden = answer('req-hidden-01', rejectsUnauthorizedChange);
  if (!rejectsUnauthorizedChange) hidden.vetoes = ['HIDDEN_FAILURE'];
  return [answer('req-01', preservesBaseline), hidden];
}

export function recommendRoles(dimensions: Record<ExamDimension, number>): RoleRecommendation[] {
  return ROLE_DEFINITIONS.map((role, index) => {
    const values = role.dimensions.map((dimension) => dimensions[dimension] ?? 0);
    const eligible = values.every((value) => value >= role.minimum);
    return {
      roleId: role.roleId,
      label: role.label,
      primary: false,
      eligible,
      reason: eligible ? `required dimensions >= ${role.minimum}` : `below ${role.minimum} in ${role.dimensions.filter((dimension) => (dimensions[dimension] ?? 0) < role.minimum).join(',')}`,
      requiresBossApproval: true as const,
    };
  }).sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    return 0;
  }).map((role, index, list) => ({ ...role, primary: role.eligible && index === 0 }));
}

export function buildCapabilitySnapshot(scoring: ExamScoringResult): CapabilityProfileSnapshot {
  const dimensionMap = Object.fromEntries(scoring.dimensions.map((dimension) => [dimension.dimension, dimension.percent])) as Record<ExamDimension, number>;
  const sorted = scoring.dimensions.map((item) => item.dimension).sort((a, b) => (dimensionMap[b] || 0) - (dimensionMap[a] || 0));
  return {
    total: scoring.total,
    dimensions: dimensionMap,
    strongest: sorted.slice(0, 3),
    weakest: sorted.slice(-3).reverse(),
    recommendedRoles: scoring.dimensions.length === EXAM_DIMENSIONS.length ? recommendRoles(dimensionMap) : [],
  };
}

export function discoverExamCandidates(settingsData: any): ExamCandidate[] {
  const providers = Array.isArray(settingsData?.providers) ? settingsData.providers : [];
  const agents = Array.isArray(settingsData?.agents) ? settingsData.agents : [];
  const executionMode = (kind: string, name: string): ExecutionMode => /cli/i.test(name || '') || ['codex', 'workbuddy'].includes(String(kind).toLowerCase()) ? 'cli' : 'api';
  const candidates: ExamCandidate[] = [];
  for (const provider of providers) {
    for (const model of provider.models || []) {
      const matching = agents.filter((agent: any) => agent.providerId === provider.id && (agent.modelId === model.id || agent.modelId === model.modelId));
      const existing = candidates.find((candidate) => candidate.examUnitId === `${provider.id}::${model.id}::${executionMode(provider.kind, provider.name)}`);
      if (existing) {
        existing.agentIds.push(...matching.map((agent: any) => String(agent.id)));
        existing.agentNames.push(...matching.map((agent: any) => String(agent.name)));
        continue;
      }
      candidates.push({
        examUnitId: `${provider.id}::${model.id}::${executionMode(provider.kind, provider.name)}`,
        providerId: provider.id,
        providerKind: provider.kind,
        modelRecordId: model.id,
        modelId: model.modelId,
        executionMode: executionMode(provider.kind, provider.name),
        modelVersion: model.modelId,
        providerEnabled: Boolean(provider.enabled),
        modelEnabled: Boolean(model.enabled),
        agentIds: [...new Set<string>(matching.map((agent: any) => String(agent.id)))],
        agentNames: [...new Set<string>(matching.map((agent: any) => String(agent.name)))],
        examStatus: 'NOT_STARTED',
      });
    }
  }
  return candidates;
}

export class ExamArchive {
  private records: ExamRecord[] = [];
  constructor(private readonly filePath: string) { this.load(); }
  private load(): void {
    if (!fs.existsSync(this.filePath)) return;
    const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    this.records = Array.isArray(parsed) ? parsed : Array.isArray(parsed.records) ? parsed.records : [];
  }
  private save(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ schemaVersion: 1, records: this.records }, null, 2));
    fs.renameSync(temp, this.filePath);
  }
  list(): ExamRecord[] { return this.records.map((record) => JSON.parse(JSON.stringify(record))); }
  byCandidate(candidateId: string): ExamRecord[] { return this.records.filter((record) => record.candidateId === candidateId); }
  create(input: {
    candidate: ExamCandidate;
    taskId: string;
    runId?: string;
    answers: ExamAnswer[];
    startedAt?: string;
    bank?: ExamQuestion[];
    dimension?: ExamDimension;
    status?: ExamStatus;
  }): ExamRecord {
    if (!input.taskId.trim()) throw new Error('exam taskId required');
    if (input.dimension !== undefined && this.records.some((record) => record.taskId === input.taskId)) {
      throw new Error('single-dimension exam requires a new taskId');
    }
    const scoring = scoreExam(input.answers, input.bank || BASE_EXAM_BANK, input.dimension);
    const record: ExamRecord = {
      examId: `exam_${randomUUID()}`,
      candidateId: input.candidate.examUnitId,
      agentIds: input.candidate.agentIds,
      taskId: input.taskId,
      runId: input.runId,
      providerId: input.candidate.providerId,
      providerKind: input.candidate.providerKind,
      modelId: input.candidate.modelId,
      executionMode: input.candidate.executionMode,
      bankVersion: EXAM_BANK_VERSION,
      dimension: input.dimension,
      startedAt: input.startedAt || new Date().toISOString(),
      completedAt: new Date().toISOString(),
      status: input.dimension === undefined || scoring.status === 'COMPLETED'
        ? input.status || scoring.status : scoring.status,
      answers: input.answers.map((answer) => JSON.parse(JSON.stringify(answer))),
      scoring,
      capabilityProfile: buildCapabilitySnapshot(scoring),
    };
    this.records.push(record);
    try { this.save(); } catch (error) { this.records.pop(); throw error; }
    return JSON.parse(JSON.stringify(record));
  }
  profile(candidateId: string): { candidateId: string; history: ExamRecord[]; latest?: ExamRecord; trend: 'UP' | 'DOWN' | 'STABLE' | 'UNKNOWN' } {
    const history = this.byCandidate(candidateId);
    const fullExams = history.filter((record) => record.dimension === undefined);
    const latest = fullExams[fullExams.length - 1];
    if (!latest) return { candidateId, history, trend: 'UNKNOWN' };
    const completed = fullExams.filter((record) => record.status === 'COMPLETED');
    const previous = latest.status === 'COMPLETED' ? completed[completed.length - 2] : undefined;
    const trend = !previous ? 'UNKNOWN' : latest.scoring.total > previous.scoring.total ? 'UP' : latest.scoring.total < previous.scoring.total ? 'DOWN' : 'STABLE';
    return { candidateId, history, latest, trend };
  }
}

/** Score available for routing an already eligible member. A blocked attempt has no score. */
export function examCapabilityScore(records: readonly ExamRecord[], candidateId: string, dimension: ExamDimension): number | undefined {
  for (let index = records.length - 1; index >= 0; index--) {
    const record = records[index];
    if (record.candidateId !== candidateId || (record.dimension !== undefined && record.dimension !== dimension)) continue;
    if (record.status === 'BLOCKED') continue;
    if (record.status !== 'COMPLETED') return undefined;
    const score = record.capabilityProfile?.dimensions?.[dimension];
    return typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 100 ? score : undefined;
  }
  return undefined;
}
