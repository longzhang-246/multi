import { ReviewFinding, ProviderKind } from './types';

export interface ReviewerOpinion {
  provider: ProviderKind;
  approved: boolean;
  findings: ReviewFinding[];
  error?: string;
}

export interface ReviewConsensus {
  approved: boolean;
  blocked: boolean;
  reason: string;
  findings: ReviewFinding[];
}

/**
 * 多 Reviewer 安全决议：
 * - 任一 Reviewer 超时/解析失败 -> Blocked，不能用其他模型票数覆盖；
 * - 任一 Critical/High -> Blocked；
 * - 全部批准才批准；
 * - 只要有一个 Reviewer 不批准，就 Blocked（不做简单多数投票）。
 */
export function resolveReviewerConsensus(opinions: ReviewerOpinion[]): ReviewConsensus {
  if (!opinions.length) {
    return { approved: false, blocked: true, reason: '没有可用 Reviewer', findings: [] };
  }
  const failed = opinions.filter((opinion) => opinion.error);
  if (failed.length) {
    return {
      approved: false,
      blocked: true,
      reason: `Reviewer 故障: ${failed.map((item) => `${item.provider}:${item.error}`).join('; ')}`,
      findings: opinions.flatMap((opinion) => opinion.findings || []),
    };
  }
  const findings = opinions.flatMap((opinion) => opinion.findings || []);
  const critical = findings.filter((finding) => finding.severity === 'Critical' || finding.severity === 'High');
  if (critical.length) {
    return {
      approved: false,
      blocked: true,
      reason: `Critical/High 阻止: ${critical.map((finding) => `${finding.severity}:${finding.explanation}`).join('; ')}`,
      findings,
    };
  }
  const rejected = opinions.filter((opinion) => !opinion.approved);
  if (rejected.length) {
    return {
      approved: false,
      blocked: true,
      reason: `存在未批准 Reviewer: ${rejected.map((item) => item.provider).join(', ')}`,
      findings,
    };
  }
  return { approved: true, blocked: false, reason: '全部 Reviewer 批准且无 Critical/High', findings };
}
