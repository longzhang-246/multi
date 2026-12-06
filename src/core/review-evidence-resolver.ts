import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  ReviewEvidencePacket,
  ReviewEvidenceRecord,
  computeEvidenceId,
} from './review-evidence-types';

export interface ReviewEvidenceContext {
  taskId: string;
  repositoryId: string;
  reviewId: string;
  gitHead: string;
  repositoryPath: string;
  maxAgeMs?: number;
}

export type EvidenceErrorCode =
  | 'UNKNOWN_EVIDENCE'
  | 'DUPLICATE_EVIDENCE'
  | 'FORGED_EVIDENCE_ID'
  | 'TASK_MISMATCH'
  | 'REPOSITORY_MISMATCH'
  | 'REVIEW_MISMATCH'
  | 'STALE_HEAD'
  | 'STALE_AGE'
  | 'PATH_NOT_ALLOWED'
  | 'PATH_ESCAPES_REPOSITORY'
  | 'FILE_MISSING'
  | 'LINE_RANGE_INVALID'
  | 'CONTENT_HASH_MISMATCH'
  | 'FILE_HASH_MISMATCH'
  | 'TEST_FILE_MISMATCH'
  | 'TEST_NAME_NOT_FOUND'
  | 'TEST_EXIT_CODE_MISMATCH'
  | 'TEST_OUTPUT_MISMATCH'
  | 'BUILD_OUTPUT_MISMATCH'
  | 'DIFF_MISMATCH'
  | 'STATUS_MISMATCH'
  | 'ACCEPTANCE_MISMATCH';

export interface EvidenceValidationError {
  code: EvidenceErrorCode;
  message: string;
  evidenceId?: string;
}

export interface EvidenceResolution {
  valid: boolean;
  errors: EvidenceValidationError[];
  resolved: ReviewEvidenceRecord[];
  missingEvidenceIds: string[];
  checkedEvidenceIds: string[];
}

const VIRTUAL_PATHS = new Set(['.', '.git', '.acceptance', '.test-output', '.build-output']);

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function normalizedLines(content: string): string[] {
  const lines = content.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function currentHead(repositoryPath: string): string {
  return execFileSync('git', ['-C', repositoryPath, 'rev-parse', 'HEAD'], {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function realRepositoryRoot(repositoryPath: string): string {
  const resolved = path.resolve(repositoryPath);
  const real = fs.realpathSync(resolved);
  const actual = execFileSync('git', ['-C', resolved, 'rev-parse', '--show-toplevel'], {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  if (path.resolve(actual) !== resolved) throw new Error('repositoryPath is not the git worktree root');
  return real;
}

function safeFilePath(root: string, relative: string): { absolute: string; relative: string } {
  if (typeof relative !== 'string' || !relative) throw new Error('evidence path is empty');
  if (path.isAbsolute(relative)) throw new Error('evidence path must be relative');
  const absolute = path.resolve(root, relative);
  const rootWithSep = root + path.sep;
  if (absolute !== root && !absolute.startsWith(rootWithSep)) throw new Error('evidence path escapes repository');
  if (!fs.existsSync(absolute)) throw new Error('evidence file does not exist');
  const real = fs.realpathSync(absolute);
  if (real !== root && !real.startsWith(rootWithSep)) throw new Error('evidence symlink escapes repository');
  return { absolute: real, relative: path.relative(root, real).replace(/\\/g, '/') };
}

function addError(errors: EvidenceValidationError[], code: EvidenceErrorCode, message: string, evidenceId?: string) {
  errors.push({ code, message, ...(evidenceId ? { evidenceId } : {}) });
}

function verifyRecord(
  packet: ReviewEvidencePacket,
  context: ReviewEvidenceContext,
  record: ReviewEvidenceRecord,
  root: string,
  actualHead: string,
  errors: EvidenceValidationError[],
): void {
  const id = record.evidenceId;
  if (record.taskId !== packet.taskId || record.taskId !== context.taskId) addError(errors, 'TASK_MISMATCH', 'evidence taskId does not match', id);
  if (record.repositoryId !== packet.repositoryId || record.repositoryId !== context.repositoryId) addError(errors, 'REPOSITORY_MISMATCH', 'evidence repositoryId does not match', id);
  if (record.reviewId !== packet.reviewId || record.reviewId !== context.reviewId) addError(errors, 'REVIEW_MISMATCH', 'evidence reviewId does not match', id);
  if (record.commitHash !== packet.commitHash || record.commitHash !== context.gitHead || actualHead !== context.gitHead) {
    addError(errors, 'STALE_HEAD', `evidence HEAD mismatch: record=${record.commitHash} packet=${packet.commitHash} expected=${context.gitHead} actual=${actualHead}`, id);
  }
  const recomputed = computeEvidenceId({
    kind: record.kind, taskId: record.taskId, repositoryId: record.repositoryId, reviewId: record.reviewId,
    commitHash: record.commitHash, path: record.path, startLine: record.startLine, endLine: record.endLine,
    contentHash: record.sha256, testName: record.testName, exitCode: record.exitCode,
  });
  if (recomputed !== record.evidenceId) addError(errors, 'FORGED_EVIDENCE_ID', 'evidenceId does not match evidence payload', id);

  const allowedPath = (() => {
    if (record.kind === 'repository') return record.path === '.';
    if (record.kind === 'git_status' || record.kind === 'git_diff') return record.path === '.git';
    if (record.kind === 'test_output') return record.path === '.test-output';
    if (record.kind === 'build_output') return record.path === '.build-output';
    if (record.kind === 'acceptance') return record.path === '.acceptance';
    if (record.kind === 'changed_file') return Boolean(record.path && packet.changedFiles.includes(record.path));
    if (record.kind === 'code_slice') return Boolean(record.path && (packet.changedFiles.includes(record.path) || packet.testFiles.includes(record.path)));
    if (record.kind === 'test_file' || record.kind === 'test_case') return Boolean(record.path && packet.testFiles.includes(record.path));
    return false;
  })();
  if (!allowedPath) addError(errors, 'PATH_NOT_ALLOWED', `path not allowed for ${record.kind}: ${record.path || '(empty)'}`, id);

  if (record.kind === 'repository') {
    if (record.content !== packet.repositoryPath) addError(errors, 'PATH_NOT_ALLOWED', 'repository evidence path mismatch', id);
    if (record.sha256 !== packet.commitHash) addError(errors, 'CONTENT_HASH_MISMATCH', 'repository evidence commit mismatch', id);
    return;
  }
  if (record.kind === 'git_status') {
    if (record.content !== packet.gitStatus || record.sha256 !== sha256(packet.gitStatus)) addError(errors, 'STATUS_MISMATCH', 'git status evidence mismatch', id);
    return;
  }
  if (record.kind === 'git_diff') {
    if (record.content !== packet.gitDiff || record.sha256 !== sha256(packet.gitDiff)) addError(errors, 'DIFF_MISMATCH', 'git diff evidence mismatch', id);
    return;
  }
  if (record.kind === 'acceptance') {
    if (record.content !== packet.acceptance || record.sha256 !== sha256(packet.acceptance)) addError(errors, 'ACCEPTANCE_MISMATCH', 'acceptance evidence mismatch', id);
    return;
  }
  if (record.kind === 'test_output') {
    if (record.exitCode !== packet.testExitCode) addError(errors, 'TEST_EXIT_CODE_MISMATCH', 'test output exit code mismatch', id);
    if (record.content !== packet.testOutput || record.sha256 !== sha256(packet.testOutput)) addError(errors, 'TEST_OUTPUT_MISMATCH', 'test output evidence mismatch', id);
    return;
  }
  if (record.kind === 'build_output') {
    if (record.exitCode !== packet.buildExitCode) addError(errors, 'TEST_EXIT_CODE_MISMATCH', 'build output exit code mismatch', id);
    if (record.content !== packet.buildOutput || record.sha256 !== sha256(packet.buildOutput)) addError(errors, 'BUILD_OUTPUT_MISMATCH', 'build output evidence mismatch', id);
    return;
  }
  if (record.kind === 'changed_file') {
    if (record.sha256 !== sha256(record.path || '')) addError(errors, 'CONTENT_HASH_MISMATCH', 'changed file path hash mismatch', id);
    return;
  }

  if (!record.path || VIRTUAL_PATHS.has(record.path)) return;
  let file: { absolute: string; relative: string };
  try { file = safeFilePath(root, record.path); }
  catch (error) {
    addError(errors, 'PATH_ESCAPES_REPOSITORY', String((error as Error).message || error), id);
    return;
  }
  if (file.relative !== record.path) addError(errors, 'PATH_NOT_ALLOWED', 'evidence path normalization mismatch', id);
  const raw = fs.readFileSync(file.absolute);
  const text = raw.toString('utf8');
  const lines = normalizedLines(text);
  if (record.kind === 'test_file') {
    if (record.sha256 !== sha256(raw)) addError(errors, 'TEST_FILE_MISMATCH', `test file hash mismatch for ${record.path}`, id);
    return;
  }
  if (record.kind === 'test_case') {
    if (!packet.testFiles.includes(record.path)) addError(errors, 'TEST_FILE_MISMATCH', 'test case is not in testFiles', id);
    if (record.startLine === undefined || record.endLine === undefined || record.startLine < 1 || record.endLine < record.startLine || record.endLine > lines.length) {
      addError(errors, 'LINE_RANGE_INVALID', `test case line range invalid for ${record.path}: ${record.startLine}-${record.endLine}`, id);
      return;
    }
    const testContent = lines.slice(record.startLine - 1, record.endLine).join('\n');
    if (!record.testName || !testContent.includes(record.testName)) addError(errors, 'TEST_NAME_NOT_FOUND', `test name not found at ${record.path}:${record.startLine}`, id);
    if (record.sha256 !== sha256(record.testName || '')) addError(errors, 'CONTENT_HASH_MISMATCH', 'test case name hash mismatch', id);
    return;
  }
  if (record.startLine === undefined || record.endLine === undefined || record.startLine < 1 || record.endLine < record.startLine || record.endLine > lines.length) {
    addError(errors, 'LINE_RANGE_INVALID', `line range invalid for ${record.path}: ${record.startLine}-${record.endLine}`, id);
    return;
  }
  const content = lines.slice(record.startLine - 1, record.endLine).join('\n');
  if (record.sha256 !== sha256(content)) addError(errors, 'CONTENT_HASH_MISMATCH', `slice hash mismatch for ${record.path}:${record.startLine}-${record.endLine}`, id);
  if (record.kind === 'code_slice') {
    const fileSha = record.metadata?.fileSha256;
    if (typeof fileSha !== 'string' || fileSha !== sha256(raw)) addError(errors, 'FILE_HASH_MISMATCH', `file hash mismatch for ${record.path}`, id);
  }
}

export function resolveReviewEvidence(
  packet: ReviewEvidencePacket,
  context: ReviewEvidenceContext,
  evidenceIds?: string[],
): EvidenceResolution {
  const errors: EvidenceValidationError[] = [];
  const ids = evidenceIds ? [...evidenceIds] : packet.evidence.map((record) => record.evidenceId);
  const checkedEvidenceIds = [...new Set(ids)];
  const missingEvidenceIds: string[] = [];
  const resolved: ReviewEvidenceRecord[] = [];

  if (packet.taskId !== context.taskId) addError(errors, 'TASK_MISMATCH', 'packet taskId does not match context');
  if (packet.repositoryId !== context.repositoryId) addError(errors, 'REPOSITORY_MISMATCH', 'packet repositoryId does not match context');
  if (packet.reviewId !== context.reviewId) addError(errors, 'REVIEW_MISMATCH', 'packet reviewId does not match context');
  if (packet.commitHash !== context.gitHead) addError(errors, 'STALE_HEAD', 'packet commitHash does not match context HEAD');
  if (path.resolve(packet.repositoryPath) !== path.resolve(context.repositoryPath)) addError(errors, 'REPOSITORY_MISMATCH', 'packet repositoryPath does not match context');
  if (context.maxAgeMs !== undefined) {
    const age = Date.now() - Date.parse(packet.createdAt);
    if (!Number.isFinite(age) || age < 0 || age > context.maxAgeMs) addError(errors, 'STALE_AGE', 'evidence packet is older than maxAgeMs');
  }

  let root = '';
  let actualHead = '';
  try {
    root = realRepositoryRoot(context.repositoryPath);
    actualHead = currentHead(context.repositoryPath);
  } catch (error) {
    addError(errors, 'REPOSITORY_MISMATCH', `repository is not readable: ${String((error as Error).message || error)}`);
  }
  if (actualHead && actualHead !== context.gitHead) addError(errors, 'STALE_HEAD', `actual HEAD ${actualHead} does not match expected ${context.gitHead}`);

  const index = new Map<string, ReviewEvidenceRecord>();
  for (const record of packet.evidence) {
    if (index.has(record.evidenceId)) {
      addError(errors, 'DUPLICATE_EVIDENCE', `duplicate evidence id: ${record.evidenceId}`, record.evidenceId);
      continue;
    }
    index.set(record.evidenceId, record);
  }
  for (const evidenceId of checkedEvidenceIds) {
    const record = index.get(evidenceId);
    if (!record) {
      missingEvidenceIds.push(evidenceId);
      addError(errors, 'UNKNOWN_EVIDENCE', `unknown evidence id: ${evidenceId}`, evidenceId);
      continue;
    }
    resolved.push(record);
    if (root && actualHead) verifyRecord(packet, context, record, root, actualHead, errors);
  }
  return {
    valid: errors.length === 0,
    errors,
    resolved,
    missingEvidenceIds,
    checkedEvidenceIds,
  };
}

export function assertEvidenceValid(resolution: EvidenceResolution): void {
  if (!resolution.valid) {
    const messages = resolution.errors.map((error) => `${error.code}: ${error.message}`).join('; ');
    throw new Error(`review evidence rejected: ${messages}`);
  }
}
