export const REVIEW_CHECKLIST = [
  'requirements_complete',
  'reference_pollution',
  'shallow_copy',
  'partial_update',
  'getter_repeat_read',
  'error_handling',
  'boundary_conditions',
  'async_concurrency',
  'tests_sufficient',
  'tests_match_implementation',
  'out_of_scope_side_effects',
  'security',
] as const;

export type ReviewChecklistItem = (typeof REVIEW_CHECKLIST)[number];
export type ReviewStatus = 'PASS' | 'FAIL' | 'N/A' | 'UNKNOWN';

export interface EvidenceRef {
  path: string;
  location?: string;
  detail?: string;
}

export interface ReviewCheck {
  item: ReviewChecklistItem;
  applicable: boolean;
  applicabilityReason: string;
  status: ReviewStatus;
  codeEvidence: EvidenceRef[];
  diffEvidence: EvidenceRef[];
  testEvidence: EvidenceRef[];
  testResult: string;
  issues: string[];
  unresolved: string[];
}

export interface StructuredReview {
  schemaVersion: 2;
  gitHead: string;
  approved: boolean;
  issues: string[];
  requirements_covered: string[];
  tests_valid: boolean;
  evidence: string[];
  unknowns: string[];
  confidence: 'low' | 'medium' | 'high';
  checks: ReviewCheck[];
  reviewState?: 'APPROVED' | 'REJECTED' | 'REVIEW_FORMAT_ERROR';
}

export interface ReviewEvidence {
  requirement: string;
  requirementBaseline: string;
  plan: unknown;
  diff: string;
  beforeCode: string;
  afterCode: string;
  testFile: string;
  testOutput: string;
  repositoryPath: string;
  gitHead: string;
}

const CHECK_LABELS: Record<ReviewChecklistItem, string> = {
  requirements_complete: '完整满足原始需求',
  reference_pollution: '数据引用污染',
  shallow_copy: '浅拷贝问题',
  partial_update: '部分修改后失败',
  getter_repeat_read: 'getter 重复读取',
  error_handling: '异常处理遗漏',
  boundary_conditions: '边界条件缺陷',
  async_concurrency: '异步及并发问题',
  tests_sufficient: '测试断言不足',
  tests_match_implementation: '测试与实际代码不匹配',
  out_of_scope_side_effects: '修改范围之外的副作用',
  security: '安全问题',
};

export function buildReviewPrompt(evidence: ReviewEvidence): string {
  const checks = REVIEW_CHECKLIST.map((item, index) => `${index + 1}. ${item}：${CHECK_LABELS[item]}`).join('\n');
  return [
    '你是独立代码审查者。必须逐项审查给定证据，不得相信开发者完成声明，不得因为测试通过就自动批准。',
    '需求符合性是硬门槛：核心功能缺失，或出现未要求的模块/页面/功能，approved 必须为 false。',
    '状态只能是 PASS、FAIL、N/A、UNKNOWN。',
    'PASS 必须有对应代码文件/位置、相关 Diff、测试文件/断言、实际测试结果。',
    'FAIL 必须有可复现或明确证据支持的缺陷描述。N/A 只适用于当前任务确实不适用的检查，必须写 applicabilityReason；N/A 不是 PASS。',
    'UNKNOWN 表示适用但信息不足，UNKNOWN 不得批准。任何 UNKNOWN 或 FAIL 都必须 approved=false。',
    '只能批准所有适用检查均为 PASS、且仅对规则允许的 N/A 做了充分说明的审查。',
    '每个检查项必须返回以下固定字段：item、applicable、applicabilityReason、status、codeEvidence、diffEvidence、testEvidence、testResult、issues、unresolved。',
    'codeEvidence/diffEvidence/testEvidence 是对象数组，每个对象至少包含 path；可带 location/detail。禁止编造文件、位置、行号或测试结果。',
    '',
    `原始需求（不可修改基准）：${evidence.requirement}`,
    `需求基准：${evidence.requirementBaseline}`,
    `GPT 计划：${JSON.stringify(evidence.plan)}`,
    `仓库路径：${evidence.repositoryPath}`,
    `Git HEAD（审查绑定）：${evidence.gitHead}`,
    '',
    '修改前代码：',
    evidence.beforeCode,
    '',
    '修改后代码：',
    evidence.afterCode,
    '',
    '实际 Diff：',
    evidence.diff,
    '',
    '自动化测试文件：',
    evidence.testFile,
    '',
    '测试原始输出：',
    evidence.testOutput,
    '',
    '强制审查清单：',
    checks,
    '',
    '只输出一个 JSON 对象，必须严格为：',
    JSON.stringify({
      schemaVersion: 2,
      gitHead: evidence.gitHead,
      approved: false,
      reviewState: 'REJECTED',
      issues: [],
      requirements_covered: [],
      tests_valid: false,
      evidence: [],
      unknowns: [],
      confidence: 'low',
      checks: REVIEW_CHECKLIST.map((item) => ({
        item,
        applicable: true,
        applicabilityReason: '',
        status: 'UNKNOWN',
        codeEvidence: [{ path: 'src/file.js', location: 'L1-L10', detail: '...' }],
        diffEvidence: [{ path: 'diff', location: '...' }],
        testEvidence: [{ path: 'tests/file.test.js', location: 'test name' }],
        testResult: 'actual command output/result',
        issues: [],
        unresolved: [],
      })),
    }, null, 2),
  ].join('\n');
}

export function buildFormatRepairPrompt(invalidText: string): string {
  return [
    '你上一次的审查输出不符合 Q003-R2 固定 JSON Schema。现在只做格式修复，不得改变原始审查结论、不得新增或补造证据、不得改变任何检查的 status。',
    '必须保留同一 Git HEAD、同一 approved、同一 issues、同一检查结论与已有证据；只修正字段、类型、数组和 schemaVersion。',
    '固定结构：{schemaVersion:2,gitHead,approved,reviewState,issues[],requirements_covered[],tests_valid,evidence[],unknowns[],confidence,checks[12]}。',
    '每个 check：{item,applicable,applicabilityReason,status:PASS|FAIL|N/A|UNKNOWN,codeEvidence[],diffEvidence[],testEvidence[],testResult,issues[],unresolved[]}。',
    'evidence 数组项必须是对象，至少含 path。',
    '原始输出：',
    invalidText,
    '',
    '只输出修复后的 JSON。',
  ].join('\n');
}

function stringArray(value: unknown, label: string): string[] {
  if (value === undefined || value === null || value === '') return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.map((item) => String(item));
  throw new Error(`${label} must be a string or array`);
}

function evidenceArray(value: unknown, label: string): EvidenceRef[] {
  if (value === undefined || value === null || value === '') return [];
  if (typeof value === 'string') return [{ path: value }];
  if (!Array.isArray(value)) throw new Error(`${label} must be an object array`);
  return value.map((item, index) => {
    if (typeof item === 'string') return { path: item };
    if (!item || typeof item !== 'object' || typeof (item as EvidenceRef).path !== 'string' || !(item as EvidenceRef).path) {
      throw new Error(`${label}[${index}] must contain path`);
    }
    return {
      path: String((item as EvidenceRef).path),
      ...((item as EvidenceRef).location ? { location: String((item as EvidenceRef).location) } : {}),
      ...((item as EvidenceRef).detail ? { detail: String((item as EvidenceRef).detail) } : {}),
    };
  });
}

export function parseStructuredReview(text: string): StructuredReview {
  const clean = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const raw = JSON.parse(clean) as Partial<StructuredReview>;
  if (raw.schemaVersion !== 2) throw new Error('review.schemaVersion must be 2');
  if (typeof raw.gitHead !== 'string' || !raw.gitHead.trim()) throw new Error('review.gitHead must be non-empty');
  if (typeof raw.approved !== 'boolean') throw new Error('review.approved must be boolean');
  if (!Array.isArray(raw.issues) || !Array.isArray(raw.requirements_covered) || !Array.isArray(raw.evidence) || !Array.isArray(raw.unknowns)) {
    throw new Error('review arrays missing');
  }
  if (typeof raw.tests_valid !== 'boolean') throw new Error('review.tests_valid must be boolean');
  if (!['low', 'medium', 'high'].includes(String(raw.confidence))) throw new Error('review.confidence invalid');
  if (raw.reviewState !== undefined && !['APPROVED', 'REJECTED', 'REVIEW_FORMAT_ERROR'].includes(String(raw.reviewState))) throw new Error('review.reviewState invalid');
  if (!Array.isArray(raw.checks)) throw new Error('review.checks missing');
  const checks: ReviewCheck[] = raw.checks.map((check) => {
    const item = String(check.item) as ReviewChecklistItem;
    if (!REVIEW_CHECKLIST.includes(item)) throw new Error(`unknown checklist item: ${item}`);
    const status = String(check.status) as ReviewStatus;
    if (!['PASS', 'FAIL', 'N/A', 'UNKNOWN'].includes(status)) throw new Error(`invalid status for ${item}`);
    if (typeof check.applicable !== 'boolean') throw new Error(`${item}.applicable must be boolean`);
    return {
      item,
      applicable: check.applicable,
      applicabilityReason: String(check.applicabilityReason || ''),
      status,
      codeEvidence: evidenceArray(check.codeEvidence, `${item}.codeEvidence`),
      diffEvidence: evidenceArray(check.diffEvidence, `${item}.diffEvidence`),
      testEvidence: evidenceArray(check.testEvidence, `${item}.testEvidence`),
      testResult: String(check.testResult || ''),
      issues: stringArray(check.issues, `${item}.issues`),
      unresolved: stringArray(check.unresolved, `${item}.unresolved`),
    };
  });
  if (new Set(checks.map((check) => check.item)).size !== checks.length) throw new Error('duplicate checklist item');
  const missing = REVIEW_CHECKLIST.filter((item) => !checks.some((check) => check.item === item));
  const extra = checks.filter((check) => !REVIEW_CHECKLIST.includes(check.item));
  if (missing.length || extra.length) throw new Error('review checklist is incomplete');
  return {
    schemaVersion: 2,
    gitHead: raw.gitHead,
    approved: raw.approved,
    reviewState: raw.reviewState as StructuredReview['reviewState'],
    issues: raw.issues.map(String),
    requirements_covered: raw.requirements_covered.map(String),
    tests_valid: raw.tests_valid,
    evidence: raw.evidence.map(String),
    unknowns: raw.unknowns.map(String),
    confidence: raw.confidence as StructuredReview['confidence'],
    checks,
  };
}

export function reviewGate(review: StructuredReview, expectedGitHead: string): { accepted: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!review.approved) reasons.push('reviewer did not approve');
  if (review.gitHead !== expectedGitHead) reasons.push('review.gitHead does not match reviewed HEAD');
  if (!review.tests_valid) reasons.push('tests_valid=false');
  if (review.confidence === 'low') reasons.push('confidence=low');
  if (review.issues.length) reasons.push('issues non-empty');
  if (review.unknowns.length) reasons.push('unknowns non-empty');
  for (const check of review.checks) {
    if (check.status === 'UNKNOWN') reasons.push(`${check.item}:UNKNOWN`);
    if (check.status === 'FAIL') reasons.push(`${check.item}:FAIL`);
    if (check.issues.length) reasons.push(`${check.item}:issues`);
    if (check.unresolved.length) reasons.push(`${check.item}:unresolved`);
    if (check.status === 'PASS') {
      if (!check.applicable) reasons.push(`${check.item}:PASS-but-not-applicable`);
      if (!check.codeEvidence.length) reasons.push(`${check.item}:no-code-evidence`);
      if (!check.diffEvidence.length) reasons.push(`${check.item}:no-diff-evidence`);
      if (!check.testEvidence.length) reasons.push(`${check.item}:no-test-evidence`);
      if (!check.testResult.trim()) reasons.push(`${check.item}:no-test-result`);
    }
    if (check.status === 'N/A') {
      if (check.applicable) reasons.push(`${check.item}:N/A-with-applicable=true`);
      if (!check.applicabilityReason.trim()) reasons.push(`${check.item}:N/A-without-reason`);
      // Only explicitly allowed non-applicable checks may be accepted as N/A.
      if (check.item !== 'async_concurrency') reasons.push(`${check.item}:N/A-not-recognized`);
    }
  }
  return { accepted: reasons.length === 0, reasons };
}

export function evidenceCompleteness(review: StructuredReview, expectedGitHead: string): number {
  const applicable = review.checks.filter((check) => check.status !== 'N/A');
  if (!applicable.length) return 0;
  const complete = applicable.filter((check) =>
    check.status === 'PASS' &&
    check.codeEvidence.length > 0 &&
    check.diffEvidence.length > 0 &&
    check.testEvidence.length > 0 &&
    check.testResult.trim().length > 0 &&
    check.issues.length === 0 &&
    check.unresolved.length === 0,
  ).length;
  return review.gitHead === expectedGitHead ? complete / applicable.length : 0;
}
