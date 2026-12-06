import {
  ApplicabilitySuggestion,
  EvidenceReviewValidation,
  validateEvidenceReview,
} from './review-l3';
import { CrossReviewResult, DualReviewResult } from './review-l4';
import { ReviewEvidenceContext, resolveReviewEvidence } from './review-evidence-resolver';
import { ReviewEvidencePacket } from './review-evidence-types';
import { reviewNodeTestFailure, TestEvidenceAssessment } from './review-test-evidence';

export type GateDecision = 'PASS' | 'BLOCKED' | 'REJECTED';

export interface ReviewGateInput {
  packet: ReviewEvidencePacket;
  context: ReviewEvidenceContext;
  dual: DualReviewResult;
  crossReview: CrossReviewResult;
  suggestions?: ApplicabilitySuggestion[];
  testExitCode?: number | null;
  testEvidence?: TestEvidenceAssessment;
}

export interface ReviewGateResult {
  decision: GateDecision;
  reasons: string[];
  evidenceValid: boolean;
  firstValidation?: EvidenceReviewValidation;
  secondValidation?: EvidenceReviewValidation;
  failedChecks: string[];
  unknownChecks: string[];
  conflictCount: number;
  testEvidence?: TestEvidenceAssessment;
}

function validateRun(
  run: { status: string; report?: any; validation?: EvidenceReviewValidation },
  packet: ReviewEvidencePacket,
  context: ReviewEvidenceContext,
  suggestions: ApplicabilitySuggestion[],
): EvidenceReviewValidation | undefined {
  if (!run.report) return undefined;
  // Revalidate at gate time, not at review-request time.
  return validateEvidenceReview(run.report, packet, context, suggestions);
}

export function evaluateProgrammaticGate(input: ReviewGateInput): ReviewGateResult {
  const reasons: string[] = [];
  const suggestions = input.suggestions || input.dual.suggestions;
  const resolution = resolveReviewEvidence(input.packet, input.context);
  if (!resolution.valid) {
    reasons.push(...resolution.errors.map((error) => `${error.code}: ${error.message}`));
    return { decision: 'BLOCKED', reasons: [...new Set(reasons)], evidenceValid: false, failedChecks: [], unknownChecks: [], conflictCount: input.dual.conflicts.length };
  }

  const runs = [
    { name: 'first', run: input.dual.first },
    { name: 'second', run: input.dual.second },
  ];
  const validations: EvidenceReviewValidation[] = [];
  for (const { name, run } of runs) {
    if (run.status !== 'COMPLETED') {
      reasons.push(`${name} review ${run.status}`);
      continue;
    }
    const validation = validateRun(run, input.packet, input.context, suggestions);
    if (!validation) {
      reasons.push(`${name} review report missing`);
      continue;
    }
    validations.push(validation);
    if (!validation.admissible) reasons.push(...validation.blockedReasons.map((reason) => `${name}: ${reason}`));
    if (validation.unknownChecks.length) reasons.push(`${name}: UNKNOWN ${validation.unknownChecks.join(',')}`);
    if (validation.aiApproved && validation.failedChecks.length) reasons.push(`${name}: AI approved despite FAIL checks`);
  }

  if (input.crossReview.status !== 'COMPLETED') reasons.push(`cross review ${input.crossReview.status}`);
  if (input.crossReview.missedByFirst.length) reasons.push('cross review reports missed findings');
  if (input.crossReview.falseApprove.length) reasons.push('cross review reports false approve');
  if (input.crossReview.falseReject.length) reasons.push('cross review reports false reject');
  if (input.crossReview.evidenceErrors.length) reasons.push('cross review reports evidence errors');
  if (input.crossReview.conflicts.length) reasons.push('cross review reports conflicts');
  if (input.dual.conflicts.length) reasons.push(`independent reviews conflict: ${input.dual.conflicts.map((conflict) => conflict.item).join(',')}`);

  if (input.testExitCode === null || input.testExitCode === undefined) reasons.push('test exit code missing');
  else if (input.testExitCode !== 0) {
    return {
      decision: 'REJECTED', reasons: [...new Set([...reasons, `test command failed with exit code ${input.testExitCode}`])],
      evidenceValid: true, firstValidation: validations[0], secondValidation: validations[1],
      failedChecks: [...new Set(validations.flatMap((validation) => validation.failedChecks))],
      unknownChecks: [...new Set(validations.flatMap((validation) => validation.unknownChecks))],
      conflictCount: input.dual.conflicts.length, testEvidence: input.testEvidence,
    };
  }

  const nodeTestFailure = reviewNodeTestFailure(input.packet);
  if (nodeTestFailure) reasons.push('test evidence: ' + nodeTestFailure);

  if (input.testEvidence) {
    if (!input.testEvidence.executed) reasons.push('test evidence: not executed');
    if (input.testEvidence.executed && !input.testEvidence.passed) {
      return {
        decision: 'REJECTED', reasons: [...new Set([...reasons, 'test evidence: command failed'])],
        evidenceValid: true, firstValidation: validations[0], secondValidation: validations[1],
        failedChecks: [...new Set(validations.flatMap((validation) => validation.failedChecks))],
        unknownChecks: [...new Set(validations.flatMap((validation) => validation.unknownChecks))],
        conflictCount: input.dual.conflicts.length, testEvidence: input.testEvidence,
      };
    }
    if (!input.testEvidence.coversChangedFiles) reasons.push('test evidence: changed files not covered by tests');
  }

  const failedChecks = [...new Set(validations.flatMap((validation) => validation.failedChecks))];
  const unknownChecks = [...new Set(validations.flatMap((validation) => validation.unknownChecks))];
  if (unknownChecks.length) reasons.push(`UNKNOWN checks: ${unknownChecks.join(',')}`);
  if (reasons.length) {
    return {
      decision: 'BLOCKED', reasons: [...new Set(reasons)], evidenceValid: true,
      firstValidation: validations[0], secondValidation: validations[1], failedChecks, unknownChecks,
      conflictCount: input.dual.conflicts.length,
    };
  }
  if (failedChecks.length) {
    return {
      decision: 'REJECTED', reasons: [`confirmed defects: ${failedChecks.join(',')}`], evidenceValid: true,
      firstValidation: validations[0], secondValidation: validations[1], failedChecks, unknownChecks,
      conflictCount: input.dual.conflicts.length,
    };
  }
  for (const { name, run } of runs) {
    if (run.report && !run.report.approved) reasons.push(`${name} reviewer did not approve`);
  }
  if (reasons.length) {
    return {
      decision: 'BLOCKED', reasons: [...new Set(reasons)], evidenceValid: true,
      firstValidation: validations[0], secondValidation: validations[1], failedChecks, unknownChecks,
      conflictCount: input.dual.conflicts.length,
    };
  }
  return {
    decision: 'PASS', reasons: [], evidenceValid: true,
    firstValidation: validations[0], secondValidation: validations[1], failedChecks, unknownChecks,
    conflictCount: input.dual.conflicts.length,
  };
}
