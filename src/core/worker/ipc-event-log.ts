import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from '../security';

export interface IpcLogEvent {
  eventId?: string;
  type?: string;
  at?: string;
  projectId?: string;
  runId?: string;
  taskId?: string;
  workerId?: string;
  workerPid?: number;
  instanceId?: string;
  generation?: number;
  requestId?: string;
  [key: string]: unknown;
}

let sequence = 0;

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
 * 单进程内同步追加写入器：多 Worker 共用同一 path 时由一个 writer 串行写。
 * 写入失败抛出，由调用方告警；绝不静默吞掉。
 */
export class IpcEventLog {
  private static readonly writers = new Map<string, IpcEventLog>();
  private readonly seen = new Set<string>();

  private constructor(private readonly filePath: string) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }

  static forPath(filePath: string): IpcEventLog {
    const existing = IpcEventLog.writers.get(filePath);
    if (existing) return existing;
    const writer = new IpcEventLog(filePath);
    IpcEventLog.writers.set(filePath, writer);
    return writer;
  }

  append(event: IpcLogEvent): string {
    const eventId = event.eventId || `ipc_${process.pid}_${Date.now()}_${++sequence}`;
    if (this.seen.has(eventId)) return eventId;
    this.seen.add(eventId);
    const record = sanitize({ ...event, eventId, at: event.at || new Date().toISOString() });
    const line = `${redactSecrets(JSON.stringify(record))}\n`;
    fs.appendFileSync(this.filePath, line, 'utf8');
    return eventId;
  }

  read(): IpcLogEvent[] {
    if (!fs.existsSync(this.filePath)) return [];
    return fs.readFileSync(this.filePath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as IpcLogEvent);
  }
}
