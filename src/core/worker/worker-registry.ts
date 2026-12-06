import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from '../security';
import type { Task } from '../types';

export type WorkerStatus = 'starting' | 'running' | 'paused' | 'success' | 'failed' | 'cancelled' | 'abnormal_exit';

export interface WorkerRecord {
  workerId: string;
  orchestrationId?: string;
  runId: string;
  taskId: string;
  projectId: string;
  provider: Task['provider'];
  model?: string;
  agentId?: string;
  agentProfileId?: string;
  agentName?: string;
  agentPermissions?: string[];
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
  logs?: string[];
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
    const registration = new WorkerRegistration(persisted, path.join(this.directory, persisted.workerId), (updated: WorkerRecord) => this.write(updated));
    return registration;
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
    if (['running', 'paused'].includes(record.status) && record.pid && !alive(record.pid)) {
      // A reader can race the owner recording the exit. Leave the owner's record intact.
      return { ...record, status: 'abnormal_exit', error: 'Worker PID no longer exists' };
    }
    if (['starting', 'running', 'paused'].includes(record.status) && !activeWorkers.has(path.join(this.directory, id))) {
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

  async control(id: string, action: 'pause' | 'resume' | 'cancel'): Promise<void> { const control = activeControls.get(path.join(this.directory, id)); if (!control) throw new Error('Worker control unavailable after service restart'); await control(action); }

  private write(record: WorkerRecord): void {
    const key = path.join(this.directory, record.workerId);
    fs.mkdirSync(this.directory, { recursive: true });
    const temporary = key + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(record), 'utf8');
    fs.renameSync(temporary, key + '.json');
    if (['starting', 'running', 'paused'].includes(record.status)) activeWorkers.add(key);
    else { activeWorkers.delete(key); activeControls.delete(key); }
  }
}

const activeWorkers = new Set<string>();
const activeControls = new Map<string, (action: 'pause' | 'resume' | 'cancel') => Promise<void>>();

export class WorkerRegistration {
  private controls: { pause?: () => Promise<void>; resume?: () => Promise<void>; cancel?: () => Promise<void> } = {};
  constructor(private record: WorkerRecord, private readonly key: string, private readonly write: (record: WorkerRecord) => void) {}
  bindControls(controls: { pause?: () => Promise<void>; resume?: () => Promise<void>; cancel?: () => Promise<void> }): void { this.controls = controls; activeControls.set(this.key, async (action) => { const fn = controls[action]; if (!fn) throw new Error('control unavailable'); await fn(); if (activeWorkers.has(this.key)) this.update({ status: action === 'pause' ? 'paused' : action === 'cancel' ? 'cancelled' : 'running' }); }); }
  async control(action: 'pause' | 'resume' | 'cancel'): Promise<void> {
    const fn = this.controls[action];
    if (!fn) throw new Error('Worker control unavailable after service restart');
    await fn();
  }

  update(fields: Partial<Pick<WorkerRecord, 'pid' | 'hostPid' | 'startedAt' | 'status' | 'exitCode' | 'error' | 'result'>>): void {
    const record = { ...this.record, ...fields };
    if (record.error) record.error = redactSecrets(record.error);
    if (record.result) record.result = { ...record.result, summary: redactSecrets(record.result.summary) };
    if (!['running', 'starting', 'paused'].includes(record.status)) record.endedAt ??= new Date().toISOString();
    this.write(record);
    this.record = record;
  }
}

