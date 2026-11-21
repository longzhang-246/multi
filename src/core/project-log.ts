import fs from 'node:fs';
import path from 'node:path';

export interface ProjectLogEvent {
  eventId: string;
  timestamp: string;
  projectId: string;
  orchestrationId?: string;
  sessionId?: string;
  runId?: string;
  taskId?: string;
  workerId?: string;
  provider?: string;
  instanceId?: string;
  generation?: number;
  type: string;
  status?: string;
  data?: Record<string, unknown>;
}

export interface ProjectIndex {
  projectId: string;
  eventCount: number;
  lastTimestamp?: string;
  sessions: string[];
  tasks: {
    completed: string[];
    failed: string[];
    current: string[];
    blocked: string[];
  };
  commits: string[];
  checkpoints: string[];
  files: string[];
  tests: Array<{ taskId?: string; command?: string; passed?: boolean }>;
  tokenUsage: Array<{ provider?: string; totalTokens?: number }>;
  failures: Array<{ eventId: string; type: string; taskId?: string }>;
}

const LOCK_RETRY_MS = 5;
const LOCK_TIMEOUT_MS = 5000;

/**
 * 项目统一日志：单文件 JSONL；跨进程用 lock 文件串行追加。
 * eventId 去重；写失败抛错；索引可重建。
 */
export class ProjectLogStore {
  private readonly dir: string;
  private readonly file: string;
  private readonly lock: string;
  private readonly indexPath: string;

  constructor(runsDir: string, projectId: string) {
    this.dir = path.join(runsDir, 'projects', projectId);
    this.file = path.join(this.dir, 'events.jsonl');
    this.lock = path.join(this.dir, 'events.lock');
    this.indexPath = path.join(this.dir, 'index.json');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  append(event: Omit<ProjectLogEvent, 'eventId' | 'timestamp' | 'projectId'> & Partial<Pick<ProjectLogEvent, 'eventId' | 'timestamp' | 'projectId'>>): ProjectLogEvent {
    const record: ProjectLogEvent = {
      ...event,
      eventId: event.eventId || `plog_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      timestamp: event.timestamp || new Date().toISOString(),
      projectId: event.projectId || path.basename(this.dir),
    };
    const lock = this.acquire();
    try {
      fs.appendFileSync(this.file, `${JSON.stringify(record)}\n`, 'utf8');
    } finally {
      fs.closeSync(lock);
      try { fs.unlinkSync(this.lock); } catch { /* lock already removed */ }
    }
    return record;
  }

  readAll(): ProjectLogEvent[] {
    if (!fs.existsSync(this.file)) return [];
    const events: ProjectLogEvent[] = [];
    for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { events.push(JSON.parse(line) as ProjectLogEvent); }
      catch { throw new Error(`corrupt project jsonl line: ${line.slice(0, 120)}`); }
    }
    return events;
  }

  rebuildIndex(): ProjectIndex {
    const events = this.readAll();
    const seen = new Set<string>();
    const unique: ProjectLogEvent[] = [];
    for (const event of events) {
      if (seen.has(event.eventId)) continue;
      seen.add(event.eventId);
      unique.push(event);
    }
    const index: ProjectIndex = {
      projectId: path.basename(this.dir), eventCount: unique.length,
      lastTimestamp: unique.at(-1)?.timestamp, sessions: [], tasks: { completed: [], failed: [], current: [], blocked: [] },
      commits: [], checkpoints: [], files: [], tests: [], tokenUsage: [], failures: [],
    };
    for (const event of unique) {
      if (event.sessionId && !index.sessions.includes(event.sessionId)) index.sessions.push(event.sessionId);
      const taskId = event.taskId;
      if (event.type === 'task.completed' && taskId && !index.tasks.completed.includes(taskId)) index.tasks.completed.push(taskId);
      if (event.type === 'task.failed' && taskId && !index.tasks.failed.includes(taskId)) index.tasks.failed.push(taskId);
      if (event.type === 'task.blocked' && taskId && !index.tasks.blocked.includes(taskId)) index.tasks.blocked.push(taskId);
      if (event.type === 'task.started' && taskId && !index.tasks.current.includes(taskId)) index.tasks.current.push(taskId);
      if (event.type === 'git.commit' && typeof event.data?.commit === 'string') index.commits.push(event.data.commit);
      if (event.type === 'git.checkpoint' && typeof event.data?.commit === 'string') index.checkpoints.push(event.data.commit);
      if (event.type === 'file.modified' && typeof event.data?.path === 'string') index.files.push(event.data.path);
      if (event.type === 'test.result') index.tests.push({ taskId, command: event.data?.command as string, passed: Boolean(event.data?.passed) });
      if (event.type === 'token.usage') index.tokenUsage.push({ provider: event.provider, totalTokens: Number(event.data?.totalTokens || 0) });
      if (['task.failed', 'task.blocked', 'worker.crashed', 'outcome.unknown'].includes(event.type)) {
        index.failures.push({ eventId: event.eventId, type: event.type, taskId });
      }
    }
    const tmp = `${this.indexPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(index, null, 2), 'utf8');
    fs.renameSync(tmp, this.indexPath);
    return index;
  }

  readIndex(): ProjectIndex | undefined {
    if (!fs.existsSync(this.indexPath)) return undefined;
    return JSON.parse(fs.readFileSync(this.indexPath, 'utf8')) as ProjectIndex;
  }

  private acquire(): number {
    const started = Date.now();
    while (true) {
      try {
        const fd = fs.openSync(this.lock, 'wx');
        try { fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }), 'utf8'); } catch { /* lock still held */ }
        return fd;
      } catch (error) {
        if (Date.now() - started > LOCK_TIMEOUT_MS) throw new Error(`project log lock timeout: ${String(error)}`);
        this.reclaimStaleLock();
        const until = Date.now() + LOCK_RETRY_MS;
        while (Date.now() < until) { /* bounded retry */ }
      }
    }
  }

  private reclaimStaleLock(): void {
    try {
      const stat = fs.statSync(this.lock);
      if (Date.now() - stat.mtimeMs < 10_000) return;
      let ownerPid = 0;
      try { ownerPid = Number((JSON.parse(fs.readFileSync(this.lock, 'utf8')) as { pid?: number }).pid || 0); } catch { ownerPid = 0; }
      if (ownerPid > 0) {
        try { process.kill(ownerPid, 0); return; } catch { /* dead owner */ }
      }
      fs.unlinkSync(this.lock);
    } catch { /* lock changed or vanished */ }
  }
}
