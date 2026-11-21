import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { redactSecrets } from './security';

export interface ProjectSessionSummary {
  sessionId: string;
  projectId: string;
  startedAt: string;
  endedAt?: string;
  previousSessionId?: string;
  eventCount: number;
  lastEventSeq?: number;
}

function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (/password|passwd|secret|api[_-]?key|token|authorization/i.test(key)) output[key] = '[REDACTED]';
      else output[key] = sanitize(item);
    }
    return output;
  }
  return value;
}

/**
 * 每个项目独立会话日志：JSONL 是事实来源，index 是可重建摘要。
 * Session ID 使用 UUID；index 更新有跨进程 O_EXCL 锁和原子替换。
 */
export class ProjectSessionLog {
  private readonly indexPath: string;
  private readonly sessionPath: string;
  private readonly lockPath: string;
  private readonly seen = new Set<string>();
  private readonly seenSeq = new Set<number>();
  private readonly summary: ProjectSessionSummary;

  private constructor(
    private readonly dir: string,
    projectId: string,
    sessionId: string,
    previousSessionId?: string,
  ) {
    this.indexPath = path.join(dir, 'index.json');
    this.sessionPath = path.join(dir, `${sessionId}.jsonl`);
    this.lockPath = path.join(dir, 'index.lock');
    this.summary = {
      sessionId, projectId,
      startedAt: new Date().toISOString(),
      previousSessionId,
      eventCount: 0,
    };
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(this.sessionPath, '', 'utf8');
  }

  static open(runsDir: string, projectId: string): ProjectSessionLog {
    const dir = path.join(runsDir, 'sessions', projectId);
    fs.mkdirSync(dir, { recursive: true });
    const lock = acquireLock(path.join(dir, 'index.lock'));
    try {
      const indexPath = path.join(dir, 'index.json');
      const sessions = readIndex(indexPath);
      const previous = sessions.at(-1)?.sessionId;
      const sessionId = `session-${crypto.randomUUID()}`;
      const log = new ProjectSessionLog(dir, projectId, sessionId, previous);
      writeIndex(indexPath, [...sessions, log.summary]);
      return log;
    } finally {
      releaseLock(lock);
    }
  }

  get sessionId(): string { return this.summary.sessionId; }

  append(event: Record<string, unknown>): void {
    const eventId = String(event.eventId || '');
    const seq = Number(event.seq);
    if (eventId && this.seen.has(eventId)) return;
    if (!eventId && Number.isFinite(seq) && this.seenSeq.has(seq)) return;
    const record = sanitize({ ...event, sessionId: this.summary.sessionId, loggedAt: new Date().toISOString() });
    fs.appendFileSync(this.sessionPath, `${redactSecrets(JSON.stringify(record))}\n`, 'utf8');
    if (eventId) this.seen.add(eventId);
    if (Number.isFinite(seq)) { this.seenSeq.add(seq); this.summary.lastEventSeq = seq; }
    this.summary.eventCount += 1;
    this.saveIndex();
  }

  close(): ProjectSessionSummary {
    this.summary.endedAt = new Date().toISOString();
    this.saveIndex();
    return { ...this.summary };
  }

  private saveIndex(): void {
    const lock = acquireLock(this.lockPath);
    try {
      const sessions = readIndex(this.indexPath);
      const index = sessions.findIndex((item) => item.sessionId === this.summary.sessionId);
      if (index >= 0) sessions[index] = { ...this.summary };
      else sessions.push({ ...this.summary });
      writeIndex(this.indexPath, sessions);
    } finally {
      releaseLock(lock);
    }
  }
}

function readIndex(indexPath: string): ProjectSessionSummary[] {
  if (!fs.existsSync(indexPath)) return [];
  try { return JSON.parse(fs.readFileSync(indexPath, 'utf8')) as ProjectSessionSummary[]; }
  catch { return []; }
}

function writeIndex(indexPath: string, sessions: ProjectSessionSummary[]): void {
  const tmp = `${indexPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(sessions, null, 2), 'utf8');
  fs.renameSync(tmp, indexPath);
}

function acquireLock(lockPath: string): { path: string; token: string } {
  const token = `${process.pid}-${crypto.randomUUID()}`;
  const started = Date.now();
  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try { fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, createdAt: new Date().toISOString() }), 'utf8'); } finally { fs.closeSync(fd); }
      return { path: lockPath, token };
    } catch (error) {
      if (Date.now() - started > 5000) throw new Error(`session index lock timeout: ${String(error)}`);
      reclaim(lockPath);
      const until = Date.now() + 5;
      while (Date.now() < until) { /* retry */ }
    }
  }
}

function reclaim(lockPath: string): void {
  try {
    const stat = fs.statSync(lockPath);
    if (Date.now() - stat.mtimeMs < 10_000) return;
    let pid = 0;
    try { pid = Number((JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid?: number }).pid || 0); } catch { pid = 0; }
    if (pid > 0) { try { process.kill(pid, 0); return; } catch { /* dead */ } }
    fs.unlinkSync(lockPath);
  } catch { /* lock changed */ }
}

function releaseLock(lock: { path: string; token: string }): void {
  try {
    const current = JSON.parse(fs.readFileSync(lock.path, 'utf8')) as { token?: string };
    if (current.token === lock.token) fs.unlinkSync(lock.path);
  } catch { /* lock changed or already released */ }
}
