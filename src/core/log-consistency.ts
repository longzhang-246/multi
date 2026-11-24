import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { ProjectLogStore, ProjectLogEvent } from './project-log';

export type TaskTruth = 'Completed' | 'Failed' | 'Blocked' | 'OUTCOME_UNKNOWN' | 'RECONCILIATION_REQUIRED';

export interface ReconcileInput {
  taskId: string;
  expectedCommit?: string;
  worktreePath?: string;
  expectedFiles?: string[];
  expectedFileHashes?: Record<string, string>;
  logFileHashes?: Record<string, string>;
  workerResult?: 'success' | 'failed' | 'unknown';
}

export interface ReconcileResult {
  taskId: string;
  truth: TaskTruth;
  evidence: string[];
  reason: string;
}

export function sha256Buffer(buffer: Buffer): string { return crypto.createHash('sha256').update(buffer).digest('hex'); }

export function hashWorkingFiles(worktreePath: string, files: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const file of files) result[file] = sha256Buffer(fs.readFileSync(path.join(worktreePath, file)));
  return result;
}

export function hashGitFiles(worktreePath: string, commit: string, files: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const file of files) result[file] = sha256Buffer(execFileSync('git', ['show', `${commit}:${file}`], { cwd: worktreePath, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }));
  return result;
}

export class LogPersistenceError extends Error {
  constructor(message: string) { super(message); this.name = 'LogPersistenceError'; }
}

/**
 * 关键状态守卫：
 * 1. 先写审计 intent；2. 写结果；3. 读回验证；4. 失败即未知。
 */
export class LogConsistencyGuard {
  constructor(private readonly logs: ProjectLogStore, private readonly runsDir: string) {}

  persistCritical(taskId: string, event: Omit<ProjectLogEvent, 'eventId' | 'timestamp' | 'projectId'> & { eventId?: string }): ProjectLogEvent {
    try {
      const written = this.logs.append({ ...event, taskId, eventId: event.eventId || `critical_${taskId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}` });
      const found = this.logs.readAll().some((item) => item.eventId === written.eventId);
      if (!found) throw new Error('audit event not readable after write');
      return written;
    } catch (error) {
      throw new LogPersistenceError(`critical audit write failed for ${taskId}: ${(error as Error).message}`);
    }
  }

  markUnknown(taskId: string, reason: string): ProjectLogEvent {
    return this.persistCritical(taskId, { type: 'outcome.unknown', status: 'OUTCOME_UNKNOWN', data: { reason } });
  }

  markBlocked(taskId: string, reason: string): ProjectLogEvent {
    return this.persistCritical(taskId, { type: 'task.blocked', status: 'Blocked', data: { reason } });
  }

  reconcile(input: ReconcileInput): ReconcileResult {
    const evidence: string[] = [];
    let events: ProjectLogEvent[] = [];
    try { events = this.logs.readAll(); }
    catch (error) { return { taskId: input.taskId, truth: 'OUTCOME_UNKNOWN', evidence, reason: `log unreadable: ${(error as Error).message}` }; }
    const related = events.filter((event) => event.taskId === input.taskId);
    const completed = related.some((event) => event.type === 'task.completed' && event.status !== 'OUTCOME_UNKNOWN');
    const failed = related.some((event) => event.type === 'task.failed');
    const unknown = related.some((event) => event.type === 'outcome.unknown' || event.status === 'OUTCOME_UNKNOWN');
    const loggedCommit = related.filter((event) => event.type === 'git.commit' || typeof event.data?.commit === 'string').map((event) => String(event.data?.commit || '')).filter(Boolean).at(-1);
    evidence.push(`events=${related.length}`, `completed=${completed}`, `failed=${failed}`, `unknown=${unknown}`, `loggedCommit=${loggedCommit || 'none'}`);

    let actualCommit = '';
    if (input.expectedCommit && input.worktreePath) {
      try { actualCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: input.worktreePath, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
      catch (error) { evidence.push(`gitError=${(error as Error).message}`); }
      evidence.push(`actualCommit=${actualCommit || 'unknown'}`);
    }
    const filesPresent = (input.expectedFiles || []).every((file) => !input.worktreePath || fs.existsSync(path.join(input.worktreePath, file)));
    if (input.expectedFiles?.length) evidence.push(`filesPresent=${filesPresent}`);
    let hashesMatch = true;
    if (input.expectedFileHashes && input.worktreePath) {
      for (const [file, expected] of Object.entries(input.expectedFileHashes)) {
        try {
          const actual = sha256Buffer(fs.readFileSync(path.join(input.worktreePath, file)));
          const logged = input.logFileHashes?.[file];
          if (actual !== expected || (logged && logged !== actual)) { hashesMatch = false; evidence.push(`hashMismatch=${file}`); }
        } catch (error) { hashesMatch = false; evidence.push(`hashError=${file}:${(error as Error).message}`); }
      }
    }

    if (unknown) return { taskId: input.taskId, truth: 'OUTCOME_UNKNOWN', evidence, reason: 'explicit unknown audit present' };
    if (failed) return { taskId: input.taskId, truth: 'Failed', evidence, reason: 'failed audit present' };
    if (!hashesMatch) return { taskId: input.taskId, truth: 'RECONCILIATION_REQUIRED', evidence, reason: 'file hash mismatch' };
    if (completed && loggedCommit && actualCommit && loggedCommit !== actualCommit) {
      return { taskId: input.taskId, truth: 'RECONCILIATION_REQUIRED', evidence, reason: 'logged commit differs from git HEAD' };
    }
    if (completed && (!input.expectedCommit || actualCommit === input.expectedCommit) && filesPresent) {
      return { taskId: input.taskId, truth: 'Completed', evidence, reason: 'log, git and files agree' };
    }
    if (completed && input.expectedCommit && actualCommit && actualCommit !== input.expectedCommit) {
      return { taskId: input.taskId, truth: 'RECONCILIATION_REQUIRED', evidence, reason: 'log commit differs from git HEAD' };
    }
    if (!completed && (actualCommit || loggedCommit)) {
      return { taskId: input.taskId, truth: 'OUTCOME_UNKNOWN', evidence, reason: 'git/worker evidence without completed audit' };
    }
    return { taskId: input.taskId, truth: 'OUTCOME_UNKNOWN', evidence, reason: 'insufficient evidence' };
  }

  private claimFile(taskKey: string): string {
    const safe = taskKey.replace(/[^a-zA-Z0-9_.-]/g, '_');
    const dir = path.join(this.runsDir, 'integration-claims');
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `${safe}.json`);
  }

  reserveIntegration(taskKey: string, fingerprint = ''): { claimed: boolean; commit?: string; state?: string; conflict?: boolean } {
    const file = this.claimFile(taskKey);
    if (fs.existsSync(file)) {
      try {
        const existing = JSON.parse(fs.readFileSync(file, 'utf8')) as { commit?: string; state?: string; fingerprint?: string };
        return { claimed: false, commit: existing.commit, state: existing.state, conflict: Boolean(fingerprint && existing.fingerprint && existing.fingerprint !== fingerprint) };
      } catch {
        return { claimed: false, state: 'CORRUPT' };
      }
    }
    try {
      const fd = fs.openSync(file, 'wx');
      try {
        fs.writeFileSync(fd, JSON.stringify({ taskKey, fingerprint, state: 'RESERVED', ownerPid: process.pid, createdAt: new Date().toISOString() }), 'utf8');
      } finally { fs.closeSync(fd); }
      return { claimed: true, state: 'RESERVED' };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        try {
          const existing = JSON.parse(fs.readFileSync(file, 'utf8')) as { commit?: string; state?: string; fingerprint?: string };
          return { claimed: false, commit: existing.commit, state: existing.state, conflict: Boolean(fingerprint && existing.fingerprint && existing.fingerprint !== fingerprint) };
        } catch { return { claimed: false, state: 'CORRUPT' }; }
      }
      throw error;
    }
  }

  completeIntegration(taskKey: string, commit: string, fingerprint = ''): void {
    const file = this.claimFile(taskKey);
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ taskKey, fingerprint, commit, state: 'COMPLETED', ownerPid: process.pid, completedAt: new Date().toISOString() }), 'utf8');
    fs.renameSync(tmp, file);
  }

  markIntegrationUnknown(taskKey: string, reason: string): void {
    const file = this.claimFile(taskKey);
    fs.writeFileSync(file, JSON.stringify({ taskKey, state: 'OUTCOME_UNKNOWN', reason, at: new Date().toISOString() }), 'utf8');
  }

  releaseIntegration(taskKey: string): void {
    try { fs.unlinkSync(this.claimFile(taskKey)); } catch { /* already released */ }
  }

  /**
   * 集成幂等：同一 task+commit 只允许一次；第二次返回 alreadyIntegrated，不执行 Git。
   */
  claimIntegration(taskId: string, commit: string): { claimed: boolean; path: string } {
    const dir = path.join(this.runsDir, 'integration-claims');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${taskId}.json`);
    if (fs.existsSync(file)) {
      const existing = JSON.parse(fs.readFileSync(file, 'utf8')) as { commit?: string };
      if (existing.commit === commit) return { claimed: false, path: file };
      throw new Error(`task ${taskId} already integrated with different commit ${existing.commit || 'unknown'}`);
    }
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ taskId, commit, at: new Date().toISOString() }), 'utf8');
    fs.renameSync(tmp, file);
    return { claimed: true, path: file };
  }
}
