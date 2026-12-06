import { createHash } from 'node:crypto';

export type EvidenceKind =
  | 'repository'
  | 'git_status'
  | 'git_diff'
  | 'changed_file'
  | 'code_slice'
  | 'test_file'
  | 'test_case'
  | 'test_output'
  | 'build_output'
  | 'acceptance';

export interface ReviewEvidenceRecord {
  evidenceId: string;
  kind: EvidenceKind;
  taskId: string;
  repositoryId: string;
  reviewId: string;
  commitHash: string;
  path?: string;
  startLine?: number;
  endLine?: number;
  sha256?: string;
  content?: string;
  testName?: string;
  exitCode?: number | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ReviewEvidencePacket {
  schemaVersion: 1;
  taskId: string;
  repositoryId: string;
  reviewId: string;
  commitHash: string;
  repositoryPath: string;
  requirement: string;
  acceptance: string;
  gitStatus: string;
  gitDiff: string;
  changedFiles: string[];
  testFiles: string[];
  testCommand: string;
  testExitCode: number | null;
  testOutput: string;
  buildCommand: string;
  buildExitCode: number | null;
  buildOutput: string;
  buildStatus: 'passed' | 'failed' | 'not_configured';
  evidence: ReviewEvidenceRecord[];
  createdAt: string;
  collector?: CollectorIdentity;
  manifest?: EvidenceManifest;
  manifestSignature?: string;
}

export interface CollectorIdentity {
  collectorId: string;
  version: string;
  host: string;
  pid: number;
  startedAt: string;
}

export interface EvidenceManifest {
  schemaVersion: 1;
  taskId: string;
  repositoryId: string;
  reviewId: string;
  commitHash: string;
  createdAt: string;
  collector: CollectorIdentity;
  evidenceIds: string[];
  evidenceHashes: Array<{ evidenceId: string; sha256: string }>;
  packetHash: string;
  previousManifestHash?: string;
  manifestHash: string;
}

export interface EvidenceCommand {
  file: string;
  args: string[];
}

export interface CollectReviewEvidenceInput {
  taskId: string;
  repositoryId: string;
  reviewId: string;
  repositoryPath: string;
  requirement: string;
  acceptance: string;
  testCommand: EvidenceCommand;
  buildCommand?: EvidenceCommand;
  baseRef?: string;
  testFiles?: string[];
  timeoutMs?: number;
  collectorIdentity?: CollectorIdentity;
}

export function computeEvidenceId(input: {
  kind: string;
  taskId: string;
  repositoryId: string;
  reviewId: string;
  commitHash: string;
  path?: string;
  startLine?: number;
  endLine?: number;
  contentHash?: string;
  testName?: string;
  exitCode?: number | null;
}): string {
  return `ev_${createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 32)}`;
}

export interface EvidenceIndex {
  byId: Map<string, ReviewEvidenceRecord>;
  ids: string[];
}

export function indexEvidence(packet: ReviewEvidencePacket): EvidenceIndex {
  const byId = new Map<string, ReviewEvidenceRecord>();
  for (const record of packet.evidence) {
    if (byId.has(record.evidenceId)) throw new Error(`duplicate evidence id: ${record.evidenceId}`);
    byId.set(record.evidenceId, record);
  }
  return { byId, ids: [...byId.keys()] };
}
