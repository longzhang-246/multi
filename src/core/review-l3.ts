import {
  REVIEW_CHECKLIST,
  ReviewChecklistItem,
  ReviewStatus,
} from './independent-review';

export { REVIEW_CHECKLIST };
import {
  ReviewEvidencePacket,
  ReviewEvidenceRecord,
} from './review-evidence-types';
import {
  ReviewEvidenceContext,
  resolveReviewEvidence,
} from './review-evidence-resolver';

export interface ApplicabilitySuggestion {
  item: ReviewChecklistItem;
  suggested: 'APPLICABLE' | 'N/A';
  reason: string;
  evidenceIds: string[];
  source: 'program';
}

export interface EvidenceReviewCheck {
  item: ReviewChecklistItem;
  applicable: boolean;
  status: ReviewStatus;
  evidenceIds: string[];
  applicabilityEvidenceIds: string[];
  issues: string[];
  reasoning: string;
}

export interface EvidenceReviewReport {
  schemaVersion: 3;
  gitHead: string;
  reviewer: { id: string; provider: string; model: string };
  approved: boolean;
  checks: EvidenceReviewCheck[];
  issues: string[];
  unknowns: string[];
  confidence: 'low' | 'medium' | 'high';
}

export const EVIDENCE_REVIEW_JSON_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'gitHead', 'reviewer', 'approved', 'checks', 'issues', 'unknowns', 'confidence'],
  properties: {
    schemaVersion: { const: 3 },
    gitHead: { type: 'string', minLength: 1 },
    reviewer: {
      type: 'object', additionalProperties: false, required: ['id', 'provider', 'model'],
      properties: { id: { type: 'string', minLength: 1 }, provider: { type: 'string' }, model: { type: 'string' } },
    },
    approved: { type: 'boolean' },
    confidence: { enum: ['low', 'medium', 'high'] },
    issues: { type: 'array', items: { type: 'string' } },
    unknowns: { type: 'array', items: { type: 'string' } },
    checks: {
      type: 'array', minItems: 12, maxItems: 12,
      items: {
        type: 'object', additionalProperties: false,
        required: ['item', 'applicable', 'status', 'evidenceIds', 'applicabilityEvidenceIds', 'issues', 'reasoning'],
        properties: {
          item: { enum: [...REVIEW_CHECKLIST] },
          applicable: { type: 'boolean' },
          status: { enum: ['PASS', 'FAIL', 'N/A', 'UNKNOWN'] },
          evidenceIds: { type: 'array', items: { type: 'string', pattern: '^ev_[a-f0-9]{32}$' } },
          applicabilityEvidenceIds: { type: 'array', items: { type: 'string', pattern: '^ev_[a-f0-9]{32}$' } },
          issues: { type: 'array', items: { type: 'string' } },
          reasoning: { type: 'string' },
        },
      },
    },
  },
} as const;

export interface EvidenceReviewValidation {
  admissible: boolean;
  aiApproved: boolean;
  evidenceValid: boolean;
  blockedReasons: string[];
  failedChecks: ReviewChecklistItem[];
  unknownChecks: ReviewChecklistItem[];
  resolvedEvidenceIds: string[];
  notes: string[];
}

function evidenceText(packet: ReviewEvidencePacket): string {
  return packet.evidence
    .filter((record) => ['code_slice', 'test_file', 'test_case', 'test_output', 'build_output', 'acceptance', 'git_diff'].includes(record.kind))
    .map((record) => record.content || '')
    .join('\n');
}

export function suggestApplicability(packet: ReviewEvidencePacket, requirement: string): ApplicabilitySuggestion[] {
  const text = evidenceText(packet);
  const codeEvidence = packet.evidence.filter((record) => record.kind === 'code_slice' || record.kind === 'test_file');
  const ids = codeEvidence.map((record) => record.evidenceId).slice(0, 4);
  const hasAsync = /\b(async|await|Promise|setTimeout|setInterval|queueMicrotask|Worker|EventEmitter|concurrency|并发|异步)\b/i.test(text);
  const requirementHasConcurrency = /并发|异步|concurrency|parallel|async/i.test(requirement);
  return REVIEW_CHECKLIST.map((item) => {
    if (item === 'async_concurrency' && !hasAsync && !requirementHasConcurrency) {
      return {
        item,
        suggested: 'N/A' as const,
        reason: '源码和测试未发现 async/await/Promise/定时器/并发 API，原始需求也未要求并发；该项不适用',
        evidenceIds: ids,
        source: 'program' as const,
      };
    }
    return {
      item,
      suggested: 'APPLICABLE' as const,
      reason: item === 'async_concurrency' ? '检测到异步/并发相关代码或需求' : '原始需求要求该项目必须审查',
      evidenceIds: [],
      source: 'program' as const,
    };
  });
}

const FORBIDDEN_CHECK_FIELDS = ['path', 'file', 'startLine', 'endLine', 'line', 'codeEvidence', 'diffEvidence', 'testEvidence', 'testResult'];

export function buildEvidenceReviewPrompt(
  requirement: string,
  packet: ReviewEvidencePacket,
  suggestions: ApplicabilitySuggestion[],
): string {
  const evidenceLines = packet.evidence.map((record) => {
    const content = (record.content || '').slice(0, 2400);
    const location = record.path ? ` ${record.path}${record.startLine ? `:${record.startLine}-${record.endLine}` : ''}` : '';
    const test = record.testName ? ` test="${record.testName}"` : '';
    return `[${record.evidenceId}] kind=${record.kind}${location}${test}\n${content}`;
  }).join('\n---\n');
  const applicability = suggestions.map((suggestion) => JSON.stringify(suggestion)).join('\n');
  return [
    '你是独立代码审查员。你只能引用下面提供的 Evidence ID，不得编造或引用未提供的文件、行号、测试名称或测试结果。',
    '状态只能是 PASS、FAIL、N/A、UNKNOWN。UNKNOWN 永远不能批准。',
    'PASS 必须引用可解析的 Evidence ID；FAIL 必须使用真实 Evidence ID 证明具体缺陷；N/A 必须有程序提供的 applicability 依据。',
    '证据不足时必须标记 UNKNOWN 或 BLOCKED，不得当作有效缺陷检出。',
    '不得因为测试通过就自动批准，也不得因为其他审查员结论而改变自己的结论。',
    '',
    `原始需求：${requirement}`,
    `Git HEAD：${packet.commitHash}`,
    `仓库：${packet.repositoryPath}`,
    '',
    '程序给出的适用性建议（只能确认或反驳，不能自行增加 N/A）：',
    applicability,
    '',
    '证据索引：',
    evidenceLines,
    '',
    '审查结果必须符合以下固定 JSON Schema（不要输出 Schema 本身）：',
    JSON.stringify(EVIDENCE_REVIEW_JSON_SCHEMA, null, 2),
    '',
    '审查输出示例（只示意结构，必须替换为真实结论和真实 Evidence ID；不要返回 Schema 定义）：',
    JSON.stringify({
      schemaVersion: 3,
      gitHead: packet.commitHash,
      reviewer: { id: 'reviewer-id', provider: 'provider', model: 'model' },
      approved: false,
      confidence: 'low',
      issues: [],
      unknowns: [],
      checks: REVIEW_CHECKLIST.map((item) => ({
        item,
        applicable: true,
        status: 'UNKNOWN',
        evidenceIds: [],
        applicabilityEvidenceIds: [],
        issues: [],
        reasoning: '',
      })),
    }, null, 2),
    '',
    '证据索引：',
    '每项只能使用 evidenceIds 和 applicabilityEvidenceIds；不得返回 path、file、startLine、endLine、codeEvidence、testEvidence 或 testResult 字段。',
    '所有 12 个 item 必须且只能出现一次。',
  ].join('\n');
}

export function buildEvidenceFormatRepairPrompt(raw: string): string {
  return [
    '你上一次的 Evidence Review 输出不符合 Q003-R3 严格 JSON Schema。现在只做一次格式修复。',
    '不得改变原始审查结论 approved，不得改变任何 check 的 status，不得新增或删除 Evidence ID，不得补造证据或理由。',
    '只允许修正字段类型、数组结构、schemaVersion、gitHead、reviewer 和固定结构。',
    '必须返回审查对象，不要返回 JSON Schema 定义本身。',
    'evidenceIds 和 applicabilityEvidenceIds 必须是字符串数组，禁止逗号分隔字符串。',
    '固定 Schema：',
    JSON.stringify(EVIDENCE_REVIEW_JSON_SCHEMA, null, 2),
    '原始输出：',
    raw,
    '只输出修复后的 JSON 对象。',
  ].join('\n');
}

export function parseEvidenceReview(text: string): EvidenceReviewReport {
  const clean = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const raw = JSON.parse(clean) as Partial<EvidenceReviewReport>;
  if (raw.schemaVersion !== 3) throw new Error('review.schemaVersion must be 3');
  if (typeof raw.gitHead !== 'string' || !raw.gitHead.trim()) throw new Error('review.gitHead missing');
  if (!raw.reviewer || typeof raw.reviewer.id !== 'string' || !raw.reviewer.id || typeof raw.reviewer.provider !== 'string' || typeof raw.reviewer.model !== 'string') {
    throw new Error('review.reviewer missing');
  }
  if (typeof raw.approved !== 'boolean') throw new Error('review.approved missing');
  if (!Array.isArray(raw.issues) || !Array.isArray(raw.unknowns)) throw new Error('review arrays missing');
  if (!['low', 'medium', 'high'].includes(String(raw.confidence))) throw new Error('review.confidence invalid');
  if (!Array.isArray(raw.checks)) throw new Error('review.checks missing');
  const checks: EvidenceReviewCheck[] = raw.checks.map((check) => {
    const item = String(check.item) as ReviewChecklistItem;
    if (!REVIEW_CHECKLIST.includes(item)) throw new Error(`unknown checklist item: ${item}`);
    if (!['PASS', 'FAIL', 'N/A', 'UNKNOWN'].includes(String(check.status))) throw new Error(`invalid status for ${item}`);
    for (const field of FORBIDDEN_CHECK_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(check, field)) throw new Error(`${item} contains forbidden evidence field: ${field}`);
    }
    if (typeof check.applicable !== 'boolean') throw new Error(`${item}.applicable missing`);
    if (!Array.isArray(check.evidenceIds) || !Array.isArray(check.applicabilityEvidenceIds) || !Array.isArray(check.issues) || typeof check.reasoning !== 'string') {
      throw new Error(`${item} evidence fields invalid`);
    }
    return {
      item,
      applicable: check.applicable,
      status: String(check.status) as EvidenceReviewCheck['status'],
      evidenceIds: check.evidenceIds.map(String),
      applicabilityEvidenceIds: check.applicabilityEvidenceIds.map(String),
      issues: check.issues.map(String),
      reasoning: check.reasoning,
    };
  });
  if (new Set(checks.map((check) => check.item)).size !== checks.length) throw new Error('duplicate checklist item');
  if (checks.length !== REVIEW_CHECKLIST.length || REVIEW_CHECKLIST.some((item) => !checks.some((check) => check.item === item))) {
    throw new Error('review checklist incomplete');
  }
  return {
    schemaVersion: 3,
    gitHead: raw.gitHead,
    reviewer: { id: raw.reviewer.id, provider: raw.reviewer.provider, model: raw.reviewer.model },
    approved: raw.approved,
    checks,
    issues: raw.issues.map(String),
    unknowns: raw.unknowns.map(String),
    confidence: raw.confidence as EvidenceReviewReport['confidence'],
  };
}

export function validateEvidenceReview(
  report: EvidenceReviewReport,
  packet: ReviewEvidencePacket,
  context: ReviewEvidenceContext,
  suggestions: ApplicabilitySuggestion[],
): EvidenceReviewValidation {
  const blockedReasons: string[] = [];
  const failedChecks: ReviewChecklistItem[] = [];
  const unknownChecks: ReviewChecklistItem[] = [];
  const notes: string[] = [];
  const suggestionMap = new Map(suggestions.map((suggestion) => [suggestion.item, suggestion]));
  const evidenceIds = new Set<string>();
  for (const check of report.checks) {
    for (const id of [...check.evidenceIds, ...check.applicabilityEvidenceIds]) evidenceIds.add(id);
  }
  const resolution = resolveReviewEvidence(packet, context, [...evidenceIds]);
  if (!resolution.valid) {
    blockedReasons.push(...resolution.errors.map((error) => `${error.code}: ${error.message}`));
  }
  if (report.gitHead !== context.gitHead) blockedReasons.push('review HEAD does not match expected HEAD');
  for (const check of report.checks) {
    const suggestion = suggestionMap.get(check.item);
    if (!suggestion) {
      blockedReasons.push(`${check.item}: no program applicability suggestion`);
      continue;
    }
    if (check.status === 'UNKNOWN') {
      unknownChecks.push(check.item);
      continue;
    }
    if (check.status === 'N/A') {
      if (check.applicable) blockedReasons.push(`${check.item}: N/A with applicable=true`);
      if (suggestion.suggested !== 'N/A') blockedReasons.push(`${check.item}: N/A not provided by program`);
      if (!check.applicabilityEvidenceIds.length) blockedReasons.push(`${check.item}: N/A without applicability evidence`);
      for (const id of check.applicabilityEvidenceIds) {
        if (!resolution.resolved.some((record) => record.evidenceId === id)) blockedReasons.push(`${check.item}: N/A evidence invalid ${id}`);
      }
      if (check.issues.length) blockedReasons.push(`${check.item}: N/A contains issues`);
      continue;
    }
    if (check.status === 'PASS') {
      if (!check.applicable) blockedReasons.push(`${check.item}: PASS with applicable=false`);
      if (!check.evidenceIds.length) blockedReasons.push(`${check.item}: PASS without evidenceIds`);
      if (!check.reasoning.trim()) blockedReasons.push(`${check.item}: PASS without reasoning`);
      if (check.issues.length) blockedReasons.push(`${check.item}: PASS contains issues`);
      for (const id of check.evidenceIds) {
        if (!resolution.resolved.some((record) => record.evidenceId === id)) blockedReasons.push(`${check.item}: PASS evidence invalid ${id}`);
      }
      continue;
    }
    if (check.status === 'FAIL') {
      if (!check.applicable) blockedReasons.push(`${check.item}: FAIL with applicable=false`);
      if (!check.issues.length) blockedReasons.push(`${check.item}: FAIL without issue`);
      if (!check.evidenceIds.length) blockedReasons.push(`${check.item}: FAIL without evidenceIds`);
      for (const id of check.evidenceIds) {
        if (!resolution.resolved.some((record) => record.evidenceId === id)) blockedReasons.push(`${check.item}: FAIL evidence invalid ${id}`);
      }
      if (resolution.valid && check.issues.length && check.evidenceIds.length) failedChecks.push(check.item);
    }
  }
  if (report.approved && (unknownChecks.length || failedChecks.length || blockedReasons.length)) notes.push('AI approved=true is ignored by the programmatic gate');
  return {
    admissible: blockedReasons.length === 0,
    aiApproved: report.approved,
    evidenceValid: resolution.valid,
    blockedReasons: [...new Set(blockedReasons)],
    failedChecks: [...new Set(failedChecks)],
    unknownChecks: [...new Set(unknownChecks)],
    resolvedEvidenceIds: resolution.resolved.map((record) => record.evidenceId),
    notes,
  };
}

export function evidenceIdsFromReport(report: EvidenceReviewReport): string[] {
  return [...new Set(report.checks.flatMap((check) => [...check.evidenceIds, ...check.applicabilityEvidenceIds]))];
}

export function evidenceRecordForId(packet: ReviewEvidencePacket, id: string): ReviewEvidenceRecord | undefined {
  return packet.evidence.find((record) => record.evidenceId === id);
}
