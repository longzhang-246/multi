import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from '../security';
import type { Task } from '../types';

export type WorkerStatus = 'starting' | 'running' | 'success' | 'failed' | 'cancelled' | 'abnormal_exit';

export interface WorkerRecord {
  workerId: string;
  orchestrationId?: string;
  runId: string;
  taskId: string;
  projectId: string;
  provider: Task['provider'];
  model?: string;
  pid?: number;
  jobId?: string;
  hostPid?: number;
  workspacePath: string;
  artifactDir: string;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  status: WorkerStatus;
  exitCode?: number | null;
  error?: string;
  result?: { ok: boolean; summary: string };
  usage: { requestId: string; attemptId: string };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

export class WorkerRegistry {
  private readonly directory: string;

  constructor(runsDir: string) {
    this.directory = path.join(runsDir, '.workers');
  }

  create(record: Omit<WorkerRecord, 'createdAt' | 'status'>): WorkerRegistration {
    const persisted = { ...record, createdAt: new Date().toISOString(), status: 'starting' as const };
    this.write(persisted);
    return new WorkerRegistration(persisted, (updated) => this.write(updated));
  }

  get(id: string): WorkerRecord | undefined {
    if (!/^worker-run_[a-zA-Z0-9_-]+$/.test(id)) return undefined;
    let record: WorkerRecord;
    try {
      record = JSON.parse(fs.readFileSync(path.join(this.directory, id + '.json'), 'utf8')) as WorkerRecord;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    if (record.status === 'running' && record.pid && !alive(record.pid)) {
      // A reader can race the owner recording the exit. Leave the owner's record intact.
      return { ...record, status: 'abnormal_exit', error: 'Worker PID no longer exists' };
    }
    if ((record.status === 'starting' || record.status === 'running') && !activeWorkers.has(path.join(this.directory, id))) {
      return { ...record, status: 'abnormal_exit', error: 'Worker is no longer owned by this service' };
    }
    return record;
  }

  list(): WorkerRecord[] {
    let names: string[];
    try {
      names = fs.readdirSync(this.directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    return names.filter((name) => name.endsWith('.json'))
      .map((name) => this.get(name.slice(0, -5)))
      .filter((entry): entry is WorkerRecord => entry !== undefined)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  private write(record: WorkerRecord): void {
    const key = path.join(this.directory, record.workerId);
    fs.mkdirSync(this.directory, { recursive: true });
    const temporary = key + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(record), 'utf8');
    fs.renameSync(temporary, key + '.json');
    if (record.status === 'starting' || record.status === 'running') activeWorkers.add(key);
    else activeWorkers.delete(key);
  }
}

const activeWorkers = new Set<string>();

export class WorkerRegistration {
  constructor(private record: WorkerRecord, private readonly write: (record: WorkerRecord) => void) {}

  update(fields: Partial<Pick<WorkerRecord, 'pid' | 'hostPid' | 'startedAt' | 'status' | 'exitCode' | 'error' | 'result'>>): void {
    const record = { ...this.record, ...fields };
    if (record.error) record.error = redactSecrets(record.error);
    if (record.result) record.result = { ...record.result, summary: redactSecrets(record.result.summary) };
    if (record.status !== 'running' && record.status !== 'starting') record.endedAt ??= new Date().toISOString();
    this.write(record);
    this.record = record;
  }
}
