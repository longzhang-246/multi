import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  CollectReviewEvidenceInput,
  EvidenceCommand,
  ReviewEvidencePacket,
  ReviewEvidenceRecord,
  CollectorIdentity,
  computeEvidenceId,
} from './review-evidence-types';

const MAX_FILE_BYTES = 400_000;
const MAX_OUTPUT_CHARS = 200_000;

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function safeText(value: unknown, limit = MAX_OUTPUT_CHARS): string {
  return String(value ?? '').slice(0, limit);
}

function requireNonEmpty(value: string, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} must be non-empty`);
  return value.trim();
}

function runCommand(command: EvidenceCommand, cwd: string, timeoutMs: number): { exitCode: number | null; output: string } {
  if (!command || typeof command.file !== 'string' || !command.file) throw new Error('evidence command.file required');
  if (!Array.isArray(command.args) || command.args.some((arg) => typeof arg !== 'string')) throw new Error('evidence command.args must be strings');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(command.file, command.args, {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
    shell: false,
    env,
  });
  const output = [result.stdout || '', result.stderr || '', result.error ? String(result.error.message || result.error) : ''].filter(Boolean).join('\n');
  return { exitCode: typeof result.status === 'number' ? result.status : null, output: safeText(output) };
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function resolveRepoFile(repo: string, relative: string): string {
  const target = path.resolve(repo, relative);
  const root = path.resolve(repo) + path.sep;
  if (target !== path.resolve(repo) && !target.startsWith(root)) throw new Error(`evidence path escapes repository: ${relative}`);
  return target;
}

function normalizeRelative(repo: string, relative: string): string {
  const absolute = resolveRepoFile(repo, relative);
  return path.relative(repo, absolute).replace(/\\/g, '/');
}

function addRecord(
  packet: ReviewEvidencePacket,
  input: Omit<ReviewEvidenceRecord, 'evidenceId' | 'taskId' | 'repositoryId' | 'reviewId' | 'commitHash'>,
): ReviewEvidenceRecord {
  const record: ReviewEvidenceRecord = {
    ...input,
    evidenceId: computeEvidenceId({
      kind: input.kind, taskId: packet.taskId, repositoryId: packet.repositoryId, reviewId: packet.reviewId,
      commitHash: packet.commitHash, path: input.path, startLine: input.startLine, endLine: input.endLine,
      contentHash: input.sha256, testName: input.testName, exitCode: input.exitCode,
    }),
    taskId: packet.taskId,
    repositoryId: packet.repositoryId,
    reviewId: packet.reviewId,
    commitHash: packet.commitHash,
  };
  packet.evidence.push(record);
  return record;
}

function readSlice(repo: string, relative: string, startLine: number, endLine: number): { content: string; sha256: string; fileSha256: string } {
  const absolute = resolveRepoFile(repo, relative);
  const stat = fs.statSync(absolute);
  if (!stat.isFile()) throw new Error(`evidence path is not a file: ${relative}`);
  if (stat.size > MAX_FILE_BYTES) throw new Error(`evidence file too large: ${relative}`);
  const raw = fs.readFileSync(absolute);
  const text = raw.toString('utf8');
  const lines = text.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  if (startLine < 1 || endLine < startLine || endLine > lines.length) throw new Error(`invalid evidence line range ${relative}:${startLine}-${endLine}`);
  const content = lines.slice(startLine - 1, endLine).join('\n');
  return { content, sha256: sha256(content), fileSha256: sha256(raw) };
}

function discoverTestFiles(repositoryPath: string): string[] {
  const found: string[] = [];
  const walk = (relative: string, depth: number) => {
    if (depth > 3 || found.length >= 100) return;
    const absolute = path.join(repositoryPath, relative);
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(absolute, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const next = path.posix.join(relative.replace(/\\/g, '/'), entry.name);
      if (entry.isDirectory()) walk(next, depth + 1);
      else if (entry.isFile() && /\.(test|spec)\.[^.]+$/i.test(entry.name)) found.push(next);
    }
  };
  walk('tests', 0);
  walk('test', 0);
  return found;
}

function discoverTestCases(content: string): Array<{ name: string; line: number }> {
  const cases: Array<{ name: string; line: number }> = [];
  const lines = content.split(/\r?\n/);
  const pattern = /\b(?:test|it)\s*\(\s*(['"`])((?:\\.|(?!\1).)*)\1/;
  lines.forEach((line, index) => {
    const match = pattern.exec(line);
    if (match) cases.push({ name: match[2].replace(/\\(['"`\\])/g, '$1'), line: index + 1 });
  });
  return cases;
}

/**
 * Programmatic evidence collection. AI never supplies file paths, line numbers,
 * git hashes or test results; all are read/executed here.
 */
export function collectReviewEvidence(input: CollectReviewEvidenceInput): ReviewEvidencePacket {
  const repositoryPath = path.resolve(requireNonEmpty(input.repositoryPath, 'repositoryPath'));
  if (!fs.existsSync(repositoryPath) || !fs.statSync(repositoryPath).isDirectory()) throw new Error('repositoryPath is not a directory');
  const taskId = requireNonEmpty(input.taskId, 'taskId');
  const repositoryId = requireNonEmpty(input.repositoryId, 'repositoryId');
  const reviewId = requireNonEmpty(input.reviewId, 'reviewId');
  const requirement = requireNonEmpty(input.requirement, 'requirement');
  const acceptance = requireNonEmpty(input.acceptance, 'acceptance');
  const timeoutMs = Math.max(1000, Math.min(10 * 60 * 1000, Number(input.timeoutMs || 120000)));
  const collector: CollectorIdentity = input.collectorIdentity ? {
    collectorId: requireNonEmpty(input.collectorIdentity.collectorId, 'collectorIdentity.collectorId'),
    version: requireNonEmpty(input.collectorIdentity.version, 'collectorIdentity.version'),
    host: requireNonEmpty(input.collectorIdentity.host, 'collectorIdentity.host'),
    pid: Number(input.collectorIdentity.pid),
    startedAt: requireNonEmpty(input.collectorIdentity.startedAt, 'collectorIdentity.startedAt'),
  } : { collectorId: 'q003-r3-local-collector', version: '1', host: os.hostname(), pid: process.pid, startedAt: new Date().toISOString() };

  let toplevel: string;
  let commitHash: string;
  try {
    toplevel = git(repositoryPath, ['rev-parse', '--show-toplevel']);
    commitHash = git(repositoryPath, ['rev-parse', 'HEAD']);
  } catch (error) {
    throw new Error(`repository is not a readable Git worktree: ${String(error)}`);
  }
  if (path.resolve(toplevel) !== repositoryPath) throw new Error('repositoryPath must be the Git worktree root');

  const baseRef = input.baseRef ? requireNonEmpty(input.baseRef, 'baseRef') : 'HEAD';
  const gitStatus = git(repositoryPath, ['status', '--short']);
  const gitDiff = safeText(git(repositoryPath, ['diff', '--no-ext-diff', baseRef === 'HEAD' ? 'HEAD' : `${baseRef}..HEAD`]));
  const changed = git(repositoryPath, ['diff', '--name-only', baseRef === 'HEAD' ? 'HEAD' : `${baseRef}..HEAD`])
    .split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const untracked = git(repositoryPath, ['ls-files', '--others', '--exclude-standard']).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const changedFiles = [...new Set([...changed, ...untracked])]
    .map((file) => normalizeRelative(repositoryPath, file))
    .filter((file) => fs.existsSync(path.join(repositoryPath, file)));

  const packet: ReviewEvidencePacket = {
    schemaVersion: 1,
    taskId,
    repositoryId,
    reviewId,
    commitHash,
    repositoryPath,
    requirement,
    acceptance,
    gitStatus: safeText(gitStatus),
    gitDiff,
    changedFiles,
    testFiles: [],
    testCommand: `${input.testCommand.file} ${input.testCommand.args.join(' ')}`,
    testExitCode: null,
    testOutput: '',
    buildCommand: input.buildCommand ? `${input.buildCommand.file} ${input.buildCommand.args.join(' ')}` : '',
    buildExitCode: null,
    buildOutput: '',
    buildStatus: 'not_configured',
    evidence: [],
    createdAt: new Date().toISOString(),
    collector,
  };

  addRecord(packet, { kind: 'repository', path: '.', sha256: commitHash, content: repositoryPath, metadata: { head: commitHash } });
  addRecord(packet, { kind: 'git_status', path: '.git', content: packet.gitStatus, sha256: sha256(packet.gitStatus) });
  addRecord(packet, { kind: 'git_diff', path: '.git', content: gitDiff, sha256: sha256(gitDiff) });
  addRecord(packet, { kind: 'acceptance', path: '.acceptance', content: acceptance, sha256: sha256(acceptance) });
  for (const file of changedFiles) {
    addRecord(packet, { kind: 'changed_file', path: file, sha256: sha256(file) });
  }

  const inferredTests = changedFiles.filter((file) => /(^|[/\\])(test|tests|spec|specs)([/\\]|$)|\.(test|spec)\.[^.]+$/i.test(file));
  const requestedTests = (input.testFiles || []).map((file) => normalizeRelative(repositoryPath, file));
  const discoveredTests = discoverTestFiles(repositoryPath);
  const testFiles = [...new Set([...requestedTests, ...inferredTests, ...discoveredTests])].filter((file) => fs.existsSync(path.join(repositoryPath, file)));
  packet.testFiles = testFiles;
  const evidenceFiles = [...new Set([...changedFiles, ...testFiles])];
  for (const file of evidenceFiles) {
    const absolute = resolveRepoFile(repositoryPath, file);
    const raw = fs.readFileSync(absolute);
    const fileText = raw.toString('utf8');
    const fileLines = fileText.split(/\r?\n/);
    if (fileLines.length > 1 && fileLines[fileLines.length - 1] === '') fileLines.pop();
    const lineCount = fileLines.length;
    const slice = readSlice(repositoryPath, file, 1, lineCount);
    addRecord(packet, {
      kind: 'code_slice', path: file, startLine: 1, endLine: lineCount,
      sha256: slice.sha256, content: slice.content,
      metadata: { fileSha256: slice.fileSha256 },
    });
    if (testFiles.includes(file)) {
      addRecord(packet, { kind: 'test_file', path: file, sha256: slice.fileSha256 });
      for (const testCase of discoverTestCases(slice.content)) {
        addRecord(packet, {
          kind: 'test_case', path: file, startLine: testCase.line, endLine: testCase.line,
          testName: testCase.name, content: testCase.name, sha256: sha256(testCase.name),
        });
      }
    }
  }

  const test = runCommand(input.testCommand, repositoryPath, timeoutMs);
  packet.testExitCode = test.exitCode;
  packet.testOutput = test.output;
  addRecord(packet, {
    kind: 'test_output', path: '.test-output', exitCode: test.exitCode,
    content: test.output, sha256: sha256(test.output), metadata: { command: packet.testCommand },
  });

  if (input.buildCommand) {
    const build = runCommand(input.buildCommand, repositoryPath, timeoutMs);
    packet.buildExitCode = build.exitCode;
    packet.buildOutput = build.output;
    packet.buildStatus = build.exitCode === 0 ? 'passed' : 'failed';
    addRecord(packet, {
      kind: 'build_output', path: '.build-output', exitCode: build.exitCode,
      content: build.output, sha256: sha256(build.output), metadata: { command: packet.buildCommand },
    });
  }

  return packet;
}
