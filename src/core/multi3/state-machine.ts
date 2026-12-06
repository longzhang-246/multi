import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { canonicalJson, Multi3Db, now, sha256, transaction } from './db';

export type ObjectType = 'Requirement' | 'Plan' | 'Task' | 'Run' | 'Review' | 'Delivery' | 'RuntimeRun';
export type StateStatus = string;

const TABLE_BY_TYPE: Record<ObjectType, string> = {
  Requirement: 'requirement_versions', Plan: 'plan_versions', Task: 'plan_tasks',
  Run: 'task_runs', Review: 'reviewer_assignments', Delivery: 'deliveries', RuntimeRun: 'runtime_runs',
};
const EXTRA_SET: Record<ObjectType, string[]> = {
  Requirement: [''], Plan: [''], Task: [''], Run: ['ended_at=?'], Review: [''],
  Delivery: ['accepted_by=?,accepted_at=?,accepted_approval_id=?'],
  RuntimeRun: ['ended_at=?,result_json=?', 'ended_at=?,error_code=?'],
};

export function transitionRow(db: Multi3Db, type: ObjectType, table: string, id: string, from: string, to: string, extraSet = '', extraParams: any[] = []): void {
  if (TABLE_BY_TYPE[type] !== table) throw new Error(`STATE_TABLE_NOT_ALLOWED:${type}:${table}`);
  if (!EXTRA_SET[type].includes(extraSet)) throw new Error('STATE_EXTRA_SET_NOT_ALLOWED');
  const sql = `UPDATE ${table} SET status=?${extraSet ? ',' + extraSet : ''} WHERE id=? AND status=?`;
  const result = db.prepare(sql).run(to, ...extraParams, id, from);
  if (result.changes !== 1) throw new Error(`STATE_CONFLICT:${type}:${from}->${to}`);
  recordObjectState(db, type, id, to);
}

function projectOf(db: Multi3Db, type: ObjectType, id: string): string | null {
  const queries: Record<ObjectType, string> = {
    Requirement: `SELECT r.project_id AS p FROM requirement_versions v JOIN requirements r ON r.id=v.requirement_id WHERE v.id=?`,
    Plan: `SELECT p.project_id AS p FROM plan_versions v JOIN plans p ON p.id=v.plan_id WHERE v.id=?`,
    Task: `SELECT p.project_id AS p FROM plan_tasks t JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE t.id=?`,
    Run: `SELECT p.project_id AS p FROM task_runs r JOIN plan_tasks t ON t.id=r.task_id JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE r.id=?`,
    Review: `SELECT p.project_id AS p FROM reviewer_assignments a JOIN plan_versions v ON v.id=a.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE a.id=?`,
    Delivery: `SELECT project_id AS p FROM deliveries WHERE id=?`,
    RuntimeRun: `SELECT p.project_id AS p FROM runtime_runs r JOIN task_runs tr ON tr.id=r.task_run_id JOIN plan_tasks t ON t.id=tr.task_id JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE r.id=?`,
  };
  return (db.prepare(queries[type]).get(id) as any)?.p ?? null;
}

export function recordObjectState(db: Multi3Db, type: ObjectType, id: string, status: StateStatus): void {
  const before = db.prepare('SELECT status,project_id FROM state_registry WHERE object_type=? AND object_id=?').get(type, id) as any;
  const projectId = projectOf(db, type, id) ?? before?.project_id ?? null;
  db.prepare(`INSERT INTO state_registry (object_type,object_id,status,version,project_id,updated_at)
    VALUES (?,?,?,1,?,?) ON CONFLICT(object_type,object_id) DO UPDATE
    SET status=excluded.status,version=state_registry.version+1,project_id=excluded.project_id,updated_at=excluded.updated_at`).run(type, id, status, projectId, now());
  const version = (db.prepare('SELECT version FROM state_registry WHERE object_type=? AND object_id=?').get(type, id) as any).version;
  const prev = db.prepare('SELECT entry_hash FROM state_registry_history WHERE object_type=? AND object_id=? ORDER BY version DESC,rowid DESC LIMIT 1').get(type, id) as any;
  const recordedAt = now();
  const payload = { objectType: type, objectId: id, status, fromStatus: before?.status ?? null, version, projectId, prevHash: prev?.entry_hash ?? null, recordedAt };
  const entryHash = sha256(canonicalJson(payload));
  db.prepare('INSERT INTO state_registry_history (id,object_type,object_id,status,from_status,version,project_id,prev_hash,entry_hash,recorded_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), type, id, status, before?.status ?? null, version, projectId, prev?.entry_hash ?? null, entryHash, recordedAt);
}

const INITIAL: Record<ObjectType, StateStatus> = {
  Requirement: 'DRAFT', Plan: 'DRAFT', Task: 'PENDING', Run: 'QUEUED', Review: 'PENDING', Delivery: 'NOT_READY', RuntimeRun: 'QUEUED',
};

export const STATE_TRANSITIONS: Record<ObjectType, Record<string, string[]>> = {
  Requirement: { DRAFT: ['FROZEN'], FROZEN: ['SUPERSEDED'], SUPERSEDED: [] },
  Plan: { DRAFT: ['PROPOSED'], PROPOSED: ['APPROVED', 'REJECTED'], APPROVED: ['ACTIVE'], ACTIVE: ['COMPLETED', 'SUPERSEDED'], COMPLETED: [], REJECTED: [], SUPERSEDED: [] },
  Task: { PENDING: ['READY', 'CANCELLED'], READY: ['RUNNING', 'BLOCKED', 'CANCELLED'], RUNNING: ['REVIEW', 'FAILED', 'BLOCKED', 'CANCELLED', 'PAUSED'], REVIEW: ['TESTING', 'FAILED'], TESTING: ['COMPLETED', 'FAILED'], BLOCKED: ['READY', 'CANCELLED'], FAILED: ['READY', 'CANCELLED'], PAUSED: ['READY', 'CANCELLED'], COMPLETED: [], CANCELLED: [] },
  Run: { QUEUED: ['RUNNING', 'CANCELLED'], RUNNING: ['PAUSED', 'COMPLETED', 'FAILED', 'CANCELLED'], PAUSED: ['RUNNING', 'CANCELLED'], COMPLETED: [], FAILED: [], CANCELLED: [] },
  Review: { PENDING: ['ASSIGNED'], ASSIGNED: ['IN_PROGRESS', 'CANCELLED'], IN_PROGRESS: ['APPROVED', 'CHANGES_REQUESTED', 'CANCELLED'], APPROVED: [], CHANGES_REQUESTED: [], FAILED: [], CANCELLED: [] },
  Delivery: { NOT_READY: ['VERIFYING'], VERIFYING: ['PASSED', 'BLOCKED'], PASSED: ['DELIVERED'], BLOCKED: ['VERIFYING'], DELIVERED: [] },
  RuntimeRun: { QUEUED: ['RUNNING', 'CANCELLED'], RUNNING: ['COMPLETED', 'FAILED', 'CANCELLED'], COMPLETED: [], FAILED: [], CANCELLED: [] },
};

export class UnifiedStateMachine {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  get(objectType: ObjectType, objectId: string): { status: string; version: number } {
    const row = this.db.prepare('SELECT status,version FROM state_registry WHERE object_type=? AND object_id=?').get(objectType, objectId) as any;
    return row ? { status: row.status, version: row.version } : { status: INITIAL[objectType], version: 0 };
  }

  transition(objectType: ObjectType, objectId: string, to: string, options: { expectedVersion?: number; actorId?: string; reason?: string } = {}): { status: string; version: number } {
    return transaction(this.db, () => {
      const current = this.get(objectType, objectId);
      if (options.expectedVersion !== undefined && options.expectedVersion !== current.version) throw new Error('STATE_VERSION_CONFLICT');
      if (current.status === to) throw new Error('STATE_UNCHANGED');
      const allowed = STATE_TRANSITIONS[objectType]?.[current.status] || [];
      if (!allowed.includes(to)) throw new Error(`ILLEGAL_STATE_TRANSITION:${objectType}:${current.status}->${to}`);
      recordObjectState(this.db, objectType, objectId, to);
      const version = (this.db.prepare('SELECT version FROM state_registry WHERE object_type=? AND object_id=?').get(objectType, objectId) as any).version;
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: options.actorId ? 'AI' : 'SYSTEM', actorId: options.actorId, action: 'STATE_TRANSITION', targetType: objectType, targetId: objectId, beforeHash: current.status, afterHash: to, result: 'OK' });
      return { status: to, version };
    });
  }
}
