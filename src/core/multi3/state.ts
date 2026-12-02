import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';

export type TaskState = 'PENDING' | 'READY' | 'RUNNING' | 'REVIEW' | 'TESTING' | 'BLOCKED' | 'FAILED' | 'COMPLETED' | 'CANCELLED' | 'PAUSED';

export const TASK_TRANSITIONS: Record<TaskState, TaskState[]> = {
  PENDING: ['READY', 'CANCELLED'],
  READY: ['RUNNING', 'BLOCKED', 'CANCELLED'],
  RUNNING: ['REVIEW', 'FAILED', 'BLOCKED', 'CANCELLED'],
  REVIEW: ['TESTING', 'FAILED'],
  TESTING: ['COMPLETED', 'FAILED'],
  BLOCKED: ['READY', 'CANCELLED'],
  FAILED: ['READY', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  PAUSED: ['READY', 'CANCELLED'],
};

// Call in the same transaction as the operation-specific checks and audit.
export function writeTaskState(db: Multi3Db, taskId: string, from: TaskState, to: TaskState): void {
  const updated = db.prepare('UPDATE plan_tasks SET status=? WHERE id=? AND status=?').run(to, taskId, from);
  if (updated.changes !== 1) throw new Error('TASK_STATE_CONFLICT');
  db.prepare(`INSERT INTO state_registry (object_type,object_id,status,version,updated_at)
    VALUES ('Task',?,?,1,?) ON CONFLICT(object_type,object_id) DO UPDATE
    SET status=excluded.status,version=state_registry.version+1,updated_at=excluded.updated_at`).run(taskId, to, now());
}

export class TaskStateMachine {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  transition(taskId: string, to: TaskState, reason: string, evidence?: unknown): void {
    if (!reason.trim()) throw new Error('TRANSITION_REASON_REQUIRED');
    transaction(this.db, () => {
      const task = this.db.prepare('SELECT * FROM plan_tasks WHERE id=?').get(taskId) as any;
      if (!task) throw new Error('TASK_NOT_FOUND');
      const from = task.status as TaskState;
      if (!TASK_TRANSITIONS[from]?.includes(to)) throw new Error(`ILLEGAL_TASK_TRANSITION:${from}->${to}`);
      if (to === 'COMPLETED' && !evidence) throw new Error('COMPLETION_EVIDENCE_REQUIRED');
      writeTaskState(this.db, taskId, from, to);
      if (evidence) {
        const run = this.db.prepare('SELECT id FROM task_runs WHERE task_id=? ORDER BY started_at DESC LIMIT 1').get(taskId) as any;
        if (run) this.db.prepare('INSERT INTO task_evidence (id,task_run_id,kind,payload_json,created_at) VALUES (?,?,?,?,?)')
          .run(crypto.randomUUID(), run.id, 'STATE_TRANSITION', JSON.stringify({ from, to, reason, evidence }), now());
      }
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'TASK_STATE_CHANGED', targetType: 'TASK', targetId: taskId, beforeHash: from, afterHash: to, result: 'OK' });
    });
  }
}
