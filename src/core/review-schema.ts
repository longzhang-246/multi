import { ReviewFinding } from './types';

export const REVIEW_SEVERITIES = ['Critical', 'High', 'Medium', 'Low'] as const;

export interface ParsedReviewerResponse {
  approved: boolean;
  issues: string[];
  findings: ReviewFinding[];
  raw: string;
}

export class ReviewOutputError extends Error {
  readonly rawResponse: string;
  readonly parseError: string;
  readonly repairAttempts: number;

  constructor(message: string, rawResponse: string, parseError: string, repairAttempts: number) {
    super(message);
    this.name = 'ReviewOutputError';
    this.rawResponse = rawResponse;
    this.parseError = parseError;
    this.repairAttempts = repairAttempts;
  }
}

function stripFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (fenced) return fenced[1].trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  return start >= 0 && end > start ? trimmed.slice(start, end + 1) : trimmed;
}

/** 仅修复 JSON 字符串内部未转义的控制字符，不改变文本内容。 */
function tolerateControlChars(text: string): string {
  let output = '';
  let inString = false;
  let escaped = false;
  for (const char of text) {
    if (escaped) { output += char; escaped = false; continue; }
    if (char === '\\') { output += char; escaped = true; continue; }
    if (char === '"') { inString = !inString; output += char; continue; }
    if (inString && char === '\n') { output += '\\n'; continue; }
    if (inString && char === '\r') { output += '\\r'; continue; }
    if (inString && char === '\t') { output += '\\t'; continue; }
    output += char;
  }
  return output;
}

function parseJson(raw: string): unknown {
  const text = stripFence(raw);
  try {
    return JSON.parse(text);
  } catch {
    return JSON.parse(tolerateControlChars(text));
  }
}

function normalizeIssueType(value: unknown): string {
  const text = typeof value === 'string' ? value.toLowerCase() : 'quality';
  if (/security|安全|注入|凭据|密码/.test(text)) return 'security';
  if (/test|测试/.test(text)) return 'test';
  if (/scope|范围|未声明/.test(text)) return 'scope';
  if (/logic|逻辑|回归|bug/.test(text)) return 'logic';
  return 'quality';
}

/** 风格/文档类问题不得因为模型措辞被无限升级为 High。 */
export function calibrateFinding(finding: ReviewFinding): ReviewFinding {
  const text = `${finding.issueType} ${finding.explanation}`;
  const lowRisk = /todo|bom|格式|命名|注释|文档|documentation|format|naming|readability|可读性|换行符/i.test(text);
  if (lowRisk && finding.severity !== 'Critical') {
    return { ...finding, severity: 'Low', suggestedFix: finding.suggestedFix || '记录即可，不阻止合并' };
  }
  return finding;
}

function parseFinding(value: unknown, index: number): ReviewFinding {
  if (!value || typeof value !== 'object') {
    throw new Error(`findings[${index}] 不是对象`);
  }
  const item = value as Record<string, unknown>;
  const severityRaw = String(item.severity || '');
  if (!(REVIEW_SEVERITIES as readonly string[]).includes(severityRaw)) {
    throw new Error(`findings[${index}].severity 非法: ${severityRaw}`);
  }
  const explanation = typeof item.explanation === 'string' ? item.explanation.trim() : '';
  if (!explanation) throw new Error(`findings[${index}].explanation 为空`);
  const file = typeof item.file === 'string' ? item.file : undefined;
  const line = typeof item.line === 'number' ? item.line : undefined;
  const finding: ReviewFinding = {
    severity: severityRaw as ReviewFinding['severity'],
    file,
    line,
    issueType: normalizeIssueType(item.issueType),
    explanation,
    suggestedFix: typeof item.suggestedFix === 'string' ? item.suggestedFix : undefined,
  };
  return calibrateFinding(finding);
}

/**
 * 严格校验 Reviewer 结构化输出。
 * 兼容 issues-only 旧格式；findings/approved 类型错误会抛出，由调用方有限重试。
 */
export function parseReviewerResponse(raw: string): ParsedReviewerResponse {
  const parsed = parseJson(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Reviewer 输出不是 JSON 对象');
  }
  const value = parsed as Record<string, unknown>;
  if (typeof value.approved !== 'boolean') {
    throw new Error('Reviewer 输出缺少 boolean approved');
  }
  if (value.findings !== undefined && !Array.isArray(value.findings)) {
    throw new Error('Reviewer findings 不是数组');
  }
  if (value.issues !== undefined && !Array.isArray(value.issues)) {
    throw new Error('Reviewer issues 不是数组');
  }
  const findings = Array.isArray(value.findings)
    ? value.findings.map((item, index) => parseFinding(item, index))
    : [];
  const issues = Array.isArray(value.issues) ? value.issues.map(String) : [];
  return { approved: value.approved, issues, findings, raw };
}

/** 核心合并策略：只有 Critical/High 阻止；Medium/Low 记录。 */
export function approvalFromFindings(
  approvedByModel: boolean,
  findings: ReviewFinding[],
  issues: string[] = [],
): boolean {
  const blocking = findings.some((finding) => finding.severity === 'Critical' || finding.severity === 'High');
  if (blocking) return false;
  if (findings.length > 0) return true;
  // 没有结构化 findings 时不能把 false 默认改成 true。
  return approvedByModel === true && issues.length === 0;
}

export function formatFinding(finding: ReviewFinding): string {
  return `${finding.file || ''}${finding.line ? `:${finding.line}` : ''}: ${finding.explanation}`;
}
