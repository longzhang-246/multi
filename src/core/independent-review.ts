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
export type ReviewStatus = 'PASS' | 'FAIL' | 'UNKNOWN';

export interface ReviewCheck {
  item: ReviewChecklistItem;
  status: ReviewStatus;
  codeEvidence: string[];
  testEvidence: string[];
  issues: string[];
  unknowns: string[];
}

export interface StructuredReview {
  approved: boolean;
  issues: string[];
  requirements_covered: string[];
  tests_valid: boolean;
  evidence: string[];
  unknowns: string[];
  confidence: 'low' | 'medium' | 'high';
  checks: ReviewCheck[];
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
    '你是独立代码审查者。你必须审查证据，不得相信开发者完成声明，不得因为测试通过就自动批准。',
    '每项检查必须给出 status=PASS|FAIL|UNKNOWN、codeEvidence、testEvidence、issues、unknowns。',
    '没有有效代码/测试证据的项目必须是 UNKNOWN；任何 UNKNOWN 或 FAIL 都禁止 approved=true。',
    '如果发现数据污染、浅拷贝、部分更新、getter 重复读取、异常/边界遗漏、测试不足或测试与实现不匹配，必须 FAIL。',
    '',
    `原始需求（不可修改基准）：${evidence.requirement}`,
    `需求基准：${evidence.requirementBaseline}`,
    `GPT 计划：${JSON.stringify(evidence.plan)}`,
    `仓库路径：${evidence.repositoryPath}`,
    `Git HEAD：${evidence.gitHead}`,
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
    '只输出一个 JSON 对象，结构必须为：',
    '{"approved":false,"issues":[],"requirements_covered":[],"tests_valid":false,"evidence":[],"unknowns":[],"confidence":"low|medium|high","checks":[{"item":"requirements_complete","status":"PASS|FAIL|UNKNOWN","codeEvidence":[],"testEvidence":[],"issues":[],"unknowns":[]}]}',
    `checks 必须包含且只能包含这 12 个 item：${REVIEW_CHECKLIST.join(',')}`,
  ].join('\n');
}

function stringArray(value: unknown, label: string): string[] {
  if (value === undefined || value === null || value === '') return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.map((item) => String(item));
  throw new Error(`${label} must be a string or array`);
}

export function parseStructuredReview(text: string): StructuredReview {
  const clean = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const raw = JSON.parse(clean) as Partial<StructuredReview>;
  if (typeof raw.approved !== 'boolean') throw new Error('review.approved must be boolean');
  if (!Array.isArray(raw.issues) || !Array.isArray(raw.requirements_covered) || !Array.isArray(raw.evidence) || !Array.isArray(raw.unknowns)) {
    throw new Error('review arrays missing');
  }
  if (typeof raw.tests_valid !== 'boolean') throw new Error('review.tests_valid must be boolean');
  if (!['low', 'medium', 'high'].includes(String(raw.confidence))) throw new Error('review.confidence invalid');
  if (!Array.isArray(raw.checks)) throw new Error('review.checks missing');
  const checks: ReviewCheck[] = raw.checks.map((check) => {
    const item = String(check.item) as ReviewChecklistItem;
    if (!REVIEW_CHECKLIST.includes(item)) throw new Error(`unknown checklist item: ${item}`);
    const status = String(check.status) as ReviewStatus;
    if (!['PASS', 'FAIL', 'UNKNOWN'].includes(status)) throw new Error(`invalid status for ${item}`);
    return {
      item,
      status,
      codeEvidence: stringArray(check.codeEvidence, `${item}.codeEvidence`),
      testEvidence: stringArray(check.testEvidence, `${item}.testEvidence`),
      issues: stringArray(check.issues, `${item}.issues`),
      unknowns: stringArray(check.unknowns, `${item}.unknowns`),
    };
  });
  if (new Set(checks.map((check) => check.item)).size !== checks.length) throw new Error('duplicate checklist item');
  const missing = REVIEW_CHECKLIST.filter((item) => !checks.some((check) => check.item === item));
  const extra = checks.filter((check) => !REVIEW_CHECKLIST.includes(check.item));
  if (missing.length || extra.length) throw new Error('review checklist is incomplete');
  return {
    approved: raw.approved,
    issues: raw.issues.map(String),
    requirements_covered: raw.requirements_covered.map(String),
    tests_valid: raw.tests_valid,
    evidence: raw.evidence.map(String),
    unknowns: raw.unknowns.map(String),
    confidence: raw.confidence as StructuredReview['confidence'],
    checks,
  };
}

export function reviewGate(review: StructuredReview): { accepted: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!review.approved) reasons.push('reviewer did not approve');
  if (!review.tests_valid) reasons.push('tests_valid=false');
  if (review.confidence === 'low') reasons.push('confidence=low');
  if (review.issues.length) reasons.push('issues non-empty');
  if (review.unknowns.length) reasons.push('unknowns non-empty');
  for (const check of review.checks) {
    if (check.status !== 'PASS') reasons.push(`${check.item}:${check.status}`);
    if (!check.codeEvidence.length) reasons.push(`${check.item}:no-code-evidence`);
    if (!check.testEvidence.length && check.item !== 'async_concurrency') reasons.push(`${check.item}:no-test-evidence`);
    if (check.issues.length) reasons.push(`${check.item}:issues`);
    if (check.unknowns.length) reasons.push(`${check.item}:unknowns`);
  }
  return { accepted: reasons.length === 0, reasons };
}
