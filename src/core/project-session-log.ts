import fs from 'node:fs';
import path from 'node:path';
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
 * 每个项目独立会话日志：session-001.jsonl、session-002.jsonl ...
 * 同步追加、按 seq 去重、脱敏；写失败直接抛出，不静默丢失。
 */
export class ProjectSessionLog {
  private readonly indexPath: string;
  private readonly sessionPath: string;
  private readonly seen = new Set<number>();
  private readonly summary: ProjectSessionSummary;

  private constructor(
    private readonly dir: string,
    projectId: string,
    sessionId: string,
    previousSessionId?: string,
  ) {
    this.indexPath = path.join(dir, 'index.json');
    this.sessionPath = path.join(dir, `${sessionId}.jsonl`);
    this.summary = {
      sessionId, projectId,
      startedAt: new Date().toISOString(),
      previousSessionId,
      eventCount: 0,
    };
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(this.sessionPath, '', 'utf8');
    this.saveIndex();
  }

  static open(runsDir: string, projectId: string): ProjectSessionLog {
    const dir = path.join(runsDir, 'sessions', projectId);
    fs.mkdirSync(dir, { recursive: true });
    let sessions: ProjectSessionSummary[] = [];
    const indexPath = path.join(dir, 'index.json');
    if (fs.existsSync(indexPath)) {
      try { sessions = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as ProjectSessionSummary[]; } catch { sessions = []; }
    }
    const previous = sessions.at(-1)?.sessionId;
    const sessionId = `session-${String(sessions.length + 1).padStart(3, '0')}`;
    const log = new ProjectSessionLog(dir, projectId, sessionId, previous);
    return log;
  }

  get sessionId(): string { return this.summary.sessionId; }

  append(event: Record<string, unknown>): void {
    const seq = Number(event.seq);
    if (Number.isFinite(seq) && this.seen.has(seq)) return;
    const record = sanitize({ ...event, sessionId: this.summary.sessionId, loggedAt: new Date().toISOString() });
    fs.appendFileSync(this.sessionPath, `${redactSecrets(JSON.stringify(record))}\n`, 'utf8');
    if (Number.isFinite(seq)) { this.seen.add(seq); this.summary.lastEventSeq = seq; }
    this.summary.eventCount += 1;
    this.saveIndex();
  }

  close(): ProjectSessionSummary {
    this.summary.endedAt = new Date().toISOString();
    this.saveIndex();
    return { ...this.summary };
  }

  private saveIndex(): void {
    const indexPath = this.indexPath;
    let sessions: ProjectSessionSummary[] = [];
    if (fs.existsSync(indexPath)) {
      try { sessions = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as ProjectSessionSummary[]; } catch { sessions = []; }
    }
    const index = sessions.findIndex((item) => item.sessionId === this.summary.sessionId);
    if (index >= 0) sessions[index] = { ...this.summary };
    else sessions.push({ ...this.summary });
    const tmp = `${indexPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(sessions, null, 2), 'utf8');
    fs.renameSync(tmp, indexPath);
  }
}
