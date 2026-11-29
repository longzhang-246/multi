import {
  ApplicabilitySuggestion,
  EvidenceReviewReport,
  EvidenceReviewValidation,
  buildEvidenceReviewPrompt,
  buildEvidenceFormatRepairPrompt,
  parseEvidenceReview,
  suggestApplicability,
  validateEvidenceReview,
} from './review-l3';
import { ReviewEvidenceContext } from './review-evidence-resolver';
import { ReviewEvidencePacket } from './review-evidence-types';

export interface ReviewCallResult {
  text: string;
  provider?: string;
  model?: string;
  usage?: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number };
  timedOut?: boolean;
  error?: string;
}

export type ReviewCall = (prompt: string, reviewerId: string) => Promise<ReviewCallResult>;

export type ReviewRunStatus = 'COMPLETED' | 'TIMEOUT' | 'FORMAT_ERROR' | 'EMPTY' | 'ERROR';

export interface ReviewRun {
  reviewerId: string;
  provider: string;
  model: string;
  prompt: string;
  raw: string;
  status: ReviewRunStatus;
  durationMs: number;
  report?: EvidenceReviewReport;
  validation?: EvidenceReviewValidation;
  usage?: ReviewCallResult['usage'];
  error?: string;
  originalRaw?: string;
  repairPrompt?: string;
  repairRaw?: string;
  repairUsage?: ReviewCallResult['usage'];
  repaired?: boolean;
}

export interface IndependentReviewInput {
  requirement: string;
  packet: ReviewEvidencePacket;
  context: ReviewEvidenceContext;
  suggestions?: ApplicabilitySuggestion[];
}

export interface DualReviewResult {
  first: ReviewRun;
  second: ReviewRun;
  suggestions: ApplicabilitySuggestion[];
  conflicts: ReviewConflict[];
}

export interface ReviewConflict {
  item: string;
  firstStatus?: string;
  secondStatus?: string;
  firstEvidenceIds: string[];
  secondEvidenceIds: string[];
  reason: string;
}

export async function runIndependentReview(
  call: ReviewCall,
  input: IndependentReviewInput,
  reviewer: { id: string; provider: string; model: string },
): Promise<ReviewRun> {
  const suggestions = input.suggestions || suggestApplicability(input.packet, input.requirement);
  const prompt = buildEvidenceReviewPrompt(input.requirement, input.packet, suggestions);
  const started = Date.now();
  let result: ReviewCallResult;
  try {
    result = await call(prompt, reviewer.id);
  } catch (error) {
    return { reviewerId: reviewer.id, provider: reviewer.provider, model: reviewer.model, prompt, raw: '', status: 'ERROR', durationMs: Date.now() - started, error: String((error as Error).message || error) };
  }
  const raw = String(result.text || '');
  const base = { reviewerId: reviewer.id, provider: result.provider || reviewer.provider, model: result.model || reviewer.model, prompt, raw, usage: result.usage };
  if (result.timedOut) return { ...base, status: 'TIMEOUT', durationMs: Date.now() - started, error: result.error || 'timeout' };
  if (result.error) return { ...base, status: 'ERROR', durationMs: Date.now() - started, error: result.error };
  if (!raw.trim()) return { ...base, status: 'EMPTY', durationMs: Date.now() - started };
  try {
    const report = parseEvidenceReview(raw);
    const validation = validateEvidenceReview(report, input.packet, input.context, suggestions);
    return { ...base, status: 'COMPLETED', durationMs: Date.now() - started, report, validation };
  } catch (firstError) {
    // One bounded format repair only. It may not introduce new Evidence IDs.
    const repairPrompt = buildEvidenceFormatRepairPrompt(raw);
    let repair: ReviewCallResult;
    try {
      repair = await call(repairPrompt, reviewer.id);
    } catch (error) {
      return { ...base, status: 'FORMAT_ERROR', durationMs: Date.now() - started, error: `format repair call failed: ${String((error as Error).message || error)}`, originalRaw: raw, repairPrompt };
    }
    const repairRaw = String(repair.text || '');
    if (repair.timedOut) return { ...base, status: 'FORMAT_ERROR', durationMs: Date.now() - started, error: 'format repair timeout', originalRaw: raw, repairPrompt, repairRaw, repairUsage: repair.usage };
    if (repair.error) return { ...base, status: 'FORMAT_ERROR', durationMs: Date.now() - started, error: `format repair error: ${repair.error}`, originalRaw: raw, repairPrompt, repairRaw, repairUsage: repair.usage };
    const originalIds = new Set(raw.match(/ev_[a-f0-9]{32}/g) || []);
    try {
      const report = parseEvidenceReview(repairRaw);
      const repairedIds = report.checks.flatMap((check) => [...check.evidenceIds, ...check.applicabilityEvidenceIds]);
      const introduced = repairedIds.filter((id) => !originalIds.has(id));
      if (introduced.length) throw new Error(`format repair introduced evidence ids: ${introduced.join(',')}`);
      const validation = validateEvidenceReview(report, input.packet, input.context, suggestions);
      return {
        ...base, raw: repairRaw, status: 'COMPLETED', durationMs: Date.now() - started,
        report, validation, originalRaw: raw, repairPrompt, repairRaw, repairUsage: repair.usage, repaired: true,
      };
    } catch (repairError) {
      return {
        ...base, raw: repairRaw, status: 'FORMAT_ERROR', durationMs: Date.now() - started,
        error: `format repair failed: ${String((repairError as Error).message || repairError)}`,
        originalRaw: raw, repairPrompt, repairRaw, repairUsage: repair.usage, repaired: true,
      };
    }
  }
}

export async function runDualIndependentReviews(
  firstCall: ReviewCall,
  secondCall: ReviewCall,
  input: IndependentReviewInput,
): Promise<DualReviewResult> {
  const suggestions = input.suggestions || suggestApplicability(input.packet, input.requirement);
  const firstReviewer = { id: 'reviewer-a', provider: 'provider-a', model: 'model-a' };
  const secondReviewer = { id: 'reviewer-b', provider: 'provider-b', model: 'model-b' };
  const [first, second] = await Promise.all([
    runIndependentReview(firstCall, { ...input, suggestions }, firstReviewer),
    runIndependentReview(secondCall, { ...input, suggestions }, secondReviewer),
  ]);
  return { first, second, suggestions, conflicts: compareReviews(first, second) };
}

export function compareReviews(first: ReviewRun, second: ReviewRun): ReviewConflict[] {
  if (first.status !== 'COMPLETED' || second.status !== 'COMPLETED' || !first.report || !second.report) return [];
  const conflicts: ReviewConflict[] = [];
  for (const firstCheck of first.report.checks) {
    const secondCheck = second.report.checks.find((check) => check.item === firstCheck.item);
    if (!secondCheck) continue;
    if (firstCheck.status !== secondCheck.status) {
      conflicts.push({
        item: firstCheck.item, firstStatus: firstCheck.status, secondStatus: secondCheck.status,
        firstEvidenceIds: firstCheck.evidenceIds, secondEvidenceIds: secondCheck.evidenceIds,
        reason: 'independent reviewers disagree on status',
      });
    }
  }
  return conflicts;
}

export interface CrossReviewResult {
  status: 'COMPLETED' | 'ERROR' | 'TIMEOUT' | 'FORMAT_ERROR' | 'BLOCKED';
  prompt: string;
  raw: string;
  provider?: string;
  model?: string;
  usage?: ReviewCallResult['usage'];
  durationMs?: number;
  missedByFirst: string[];
  falseApprove: string[];
  falseReject: string[];
  evidenceErrors: string[];
  conflicts: string[];
  notes: string[];
  error?: string;
}

export function buildCrossReviewPrompt(
  requirement: string,
  packet: ReviewEvidencePacket,
  first: ReviewRun,
  second: ReviewRun,
): string {
  const evidence = packet.evidence.map((record) => {
    const content = (record.content || '').slice(0, 2400);
    const location = record.path ? ` ${record.path}${record.startLine ? `:${record.startLine}-${record.endLine}` : ''}` : '';
    const test = record.testName ? ` test="${record.testName}"` : '';
    return `[${record.evidenceId}] kind=${record.kind}${location}${test}\n${content}`;
  }).join('\n---\n');
  return [
    '你是独立交叉复核员。第一位和第二位审查员已经分别独立完成审查；你不能直接复制任何一方结论，也不能改变原始报告。',
    '你的任务是检查第一位是否漏检、是否错误批准、是否错误拒绝、是否引用错误证据；同时检查第二位是否与第一位冲突。',
    '你必须查看下面的证据正文，不能只看证据 ID 列表；只可引用已提供的 Evidence ID，不得编造。',
    `原始需求：${requirement}`,
    `Git HEAD：${packet.commitHash}`,
    '证据索引与正文：',
    evidence,
    '第一位独立审查（不得覆盖）：',
    JSON.stringify(first.report || { status: first.status, error: first.error }),
    '第二位独立审查（不得覆盖）：',
    JSON.stringify(second.report || { status: second.status, error: second.error }),
    '输出固定 JSON：',
    '{"status":"COMPLETED","missedByFirst":[],"falseApprove":[],"falseReject":[],"evidenceErrors":[],"conflicts":[],"notes":[]}',
    '如果证据不足或无法完成，status=BLOCKED，并说明原因。',
  ].join('\n');
}

export async function runCrossReview(
  call: ReviewCall,
  input: IndependentReviewInput,
  dual: DualReviewResult,
): Promise<CrossReviewResult> {
  const prompt = buildCrossReviewPrompt(input.requirement, input.packet, dual.first, dual.second);
  const started = Date.now();
  let result: ReviewCallResult;
  try { result = await call(prompt, 'cross-reviewer'); }
  catch (error) { return { status: 'ERROR', prompt, raw: '', missedByFirst: [], falseApprove: [], falseReject: [], evidenceErrors: [], conflicts: [], notes: [], error: String((error as Error).message || error), durationMs: Date.now() - started }; }
  const metadata = { prompt, provider: result.provider, model: result.model, usage: result.usage, durationMs: Date.now() - started };
  if (result.timedOut) return { status: 'TIMEOUT', ...metadata, raw: result.text || '', missedByFirst: [], falseApprove: [], falseReject: [], evidenceErrors: [], conflicts: [], notes: [], error: 'timeout' };
  if (result.error) return { status: 'ERROR', ...metadata, raw: result.text || '', missedByFirst: [], falseApprove: [], falseReject: [], evidenceErrors: [], conflicts: [], notes: [], error: result.error };
  const raw = String(result.text || '').trim();
  if (!raw) return { status: 'ERROR', ...metadata, raw: '', missedByFirst: [], falseApprove: [], falseReject: [], evidenceErrors: [], conflicts: [], notes: [], error: 'empty cross review' };
  try {
    const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim());
    const array = (value: unknown): string[] => Array.isArray(value) ? value.map(String) : [];
    const status = ['COMPLETED', 'BLOCKED'].includes(String(parsed.status)) ? parsed.status : 'FORMAT_ERROR';
    return {
      status, ...metadata, raw,
      missedByFirst: array(parsed.missedByFirst),
      falseApprove: array(parsed.falseApprove),
      falseReject: array(parsed.falseReject),
      evidenceErrors: array(parsed.evidenceErrors),
      conflicts: array(parsed.conflicts),
      notes: array(parsed.notes),
    };
  } catch (error) {
    return { status: 'FORMAT_ERROR', ...metadata, raw, missedByFirst: [], falseApprove: [], falseReject: [], evidenceErrors: [], conflicts: [], notes: [], error: String((error as Error).message || error) };
  }
}

export function assertUtf8Prompt(prompt: string): void {
  if (!prompt || Buffer.from(prompt, 'utf8').toString('utf8') !== prompt) throw new Error('prompt is not valid UTF-8');
  if (prompt.includes('\uFFFD')) throw new Error('prompt contains Unicode replacement characters');
  if (!/[\u4e00-\u9fff]/.test(prompt)) throw new Error('prompt is missing actual Chinese instructions');
}
