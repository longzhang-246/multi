import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { runProcess } from './exec';
import { StateStore, newId, nowIso } from './store';
import { WorkspaceManager } from './workspace';
import { normalizeClaimPath } from './security';
import { TestResult, Workspace } from './types';

export interface AcceptanceOutcome {
  result: TestResult;
  changedFiles: string[];
  violation?: string;
}

/** 检查 Agent 是否修改了未声明文件/验收测试。 */
export function verifyChangedFiles(
  workspace: Workspace,
  workspaces: WorkspaceManager,
  allowTestEdits = false,
): { changedFiles: string[]; violation?: string } {
  const changedRaw = workspaces.changedFiles(workspace.path);
  const changed = changedRaw.map((file) => file.replace(/\\/g, '/'));
  const allowed = new Set(workspace.fileClaims.map(normalizeClaimPath));
  const violations: string[] = [];
  for (const file of changed) {
    if (file.startsWith('.git/')) continue;
    if (!allowed.has(file)) violations.push(`未声明文件: ${file}`);
    if (!allowTestEdits && /(^|\/)tests?\//i.test(file) &&
      (!allowed.has(file) || workspaces.isTrackedAtHead(workspace.path, file))) {
      violations.push(`验收测试被修改: ${file}`);
    }
  }
  return { changedFiles: changed, violation: violations.length ? violations.join('; ') : undefined };
}

export async function runAcceptance(
  taskId: string,
  workspace: Workspace,
  runId: string,
  store: StateStore,
  workspaces: WorkspaceManager,
  artifactDir: string,
  signal: AbortSignal,
  taskAcceptance: {
    file: string;
    args: string[];
    display: string;
    timeoutMs?: number;
    expectedFiles?: string[];
    allowTestEdits?: boolean;
  },
): Promise<AcceptanceOutcome> {
  fs.mkdirSync(artifactDir, { recursive: true });
  const stamp = Date.now();
  const stdoutPath = path.join(artifactDir, `test-${stamp}.stdout.log`);
  const stderrPath = path.join(artifactDir, `test-${stamp}.stderr.log`);

  const processResult = await runProcess(
    { file: taskAcceptance.file, args: taskAcceptance.args, display: taskAcceptance.display },
    {
      cwd: workspace.path,
      timeoutMs: taskAcceptance.timeoutMs ?? 120000,
      signal,
      maxOutputBytes: 2 * 1024 * 1024,
    },
  );

  fs.writeFileSync(stdoutPath, processResult.stdout, 'utf8');
  fs.writeFileSync(stderrPath, processResult.stderr, 'utf8');

  const missing = (taskAcceptance.expectedFiles || []).filter((file) => {
    try {
      return !fs.existsSync(path.join(workspace.path, normalizeClaimPath(file)));
    } catch {
      return true;
    }
  });
  const passed = processResult.exitCode === 0 && !processResult.timedOut && missing.length === 0;
  const digest = createHash('sha256')
    .update(processResult.stdout)
    .update(processResult.stderr)
    .digest('hex');

  const result: TestResult = {
    id: newId('tr'),
    taskId,
    runId,
    command: `${taskAcceptance.display} (${taskAcceptance.file} ${taskAcceptance.args.join(' ')})`,
    cwd: workspace.path,
    exitCode: processResult.exitCode,
    passed,
    durationMs: processResult.durationMs,
    stdoutPath,
    stderrPath,
    outputDigest: digest,
    createdAt: nowIso(),
  };
  store.addTestResult(result);

  const changed = verifyChangedFiles(workspace, workspaces, taskAcceptance.allowTestEdits === true);
  return {
    result,
    changedFiles: changed.changedFiles,
    violation: missing.length ? `缺少预期文件: ${missing.join(', ')}` : changed.violation,
  };
}
