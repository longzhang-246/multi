import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';

export class TaskScheduler {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  refreshReady(planVersionId: string): number {
    return transaction(this.db, () => {
      const plan = this.db.prepare('SELECT status FROM plan_versions WHERE id=?').get(planVersionId) as any;
      if (!plan || plan.status !== 'ACTIVE') return 0;
      const tasks = this.db.prepare('SELECT id FROM plan_tasks WHERE plan_version_id=? AND status=?').all(planVersionId, 'PENDING') as Array<{ id: string }>;
      let changed = 0;
      for (const task of tasks) {
        const blocked = this.db.prepare(`SELECT 1 FROM task_dependencies d JOIN plan_tasks t ON t.id=d.depends_on_task_id
          WHERE d.task_id=? AND t.status<>'COMPLETED' LIMIT 1`).get(task.id);
        if (!blocked) {
          this.db.prepare("UPDATE plan_tasks SET status='READY' WHERE id=? AND status='PENDING'").run(task.id);
          changed++;
        }
      }
      return changed;
    });
  }

  claim(taskId: string, owner: string, idempotencyKey: string, leaseMs = 60000): { runId: string; fencingToken: number } {
    return transaction(this.db, () => {
      const task = this.db.prepare('SELECT * FROM plan_tasks WHERE id=?').get(taskId) as any;
      if (!task) throw new Error('TASK_NOT_FOUND');
      if (task.status !== 'READY') throw new Error(`TASK_NOT_READY:${task.status}`);
      const plan = this.db.prepare('SELECT v.status,v.plan_id,p.project_id FROM plan_versions v JOIN plans p ON p.id=v.plan_id WHERE v.id=?').get(task.plan_version_id) as any;
      if (!plan) throw new Error('PLAN_NOT_FOUND');
      if (plan.status !== 'ACTIVE') throw new Error(`PLAN_NOT_ACTIVE:${plan.status}`);
      const agent = this.db.prepare('SELECT * FROM agents WHERE id=?').get(task.owner_agent_id) as any;
      if (!agent || agent.exam_status !== 'PASSED') throw new Error('OWNER_NOT_QUALIFIED');
      const profile = this.db.prepare('SELECT permissions_json,exam_status FROM agent_profiles WHERE agent_id=?').get(task.owner_agent_id) as any;
      const permissions = JSON.parse(profile?.permissions_json || agent.permissions_json || '[]') as string[];
      if (profile && profile.exam_status !== 'PASSED') throw new Error('OWNER_PROFILE_NOT_EXAMINED');
      if (!permissions.includes('task.execute')) throw new Error('OWNER_PERMISSION_DENIED:task.execute');
      if (!this.db.prepare('SELECT 1 FROM project_agents WHERE project_id=? AND agent_id=?').get(plan.project_id, task.owner_agent_id)) throw new Error('OWNER_NOT_PROJECT_MEMBER');
      const existing = this.db.prepare('SELECT * FROM task_runs WHERE idempotency_key=?').get(idempotencyKey) as any;
      if (existing) return { runId: existing.id, fencingToken: existing.fencing_token };
      const fencing = Number((this.db.prepare('SELECT COALESCE(MAX(fencing_token),0)+1 AS n FROM task_runs WHERE task_id=?').get(taskId) as any).n);
      const runId = crypto.randomUUID();
      this.db.prepare('INSERT INTO task_runs (id,task_id,attempt,status,developer_agent_id,fencing_token,idempotency_key,started_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(runId, taskId, fencing, 'RUNNING', task.owner_agent_id, fencing, idempotencyKey, now());
      this.db.prepare('INSERT INTO task_leases (task_id,owner,fencing_token,lease_expires_at) VALUES (?,?,?,?) ON CONFLICT(task_id) DO UPDATE SET owner=excluded.owner,fencing_token=excluded.fencing_token,lease_expires_at=excluded.lease_expires_at')
        .run(taskId, owner, fencing, now() + leaseMs);
      this.db.prepare("UPDATE plan_tasks SET status='RUNNING' WHERE id=?").run(taskId);
      this.audit.append({ projectId: this.projectOfTask(taskId), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', actorId: owner, action: 'TASK_CLAIMED', targetType: 'TASK', targetId: taskId, result: 'OK' });
      return { runId, fencingToken: fencing };
    });
  }

  complete(taskId: string, runId: string, fencingToken: number, evidence: unknown): void {
    transaction(this.db, () => {
      const lease = this.db.prepare('SELECT * FROM task_leases WHERE task_id=?').get(taskId) as any;
      if (!lease || lease.fencing_token !== fencingToken) throw new Error('FENCING_TOKEN_STALE');
      const run = this.db.prepare('SELECT * FROM task_runs WHERE id=? AND task_id=?').get(runId, taskId) as any;
      if (!run || run.fencing_token !== fencingToken) throw new Error('RUN_FENCING_MISMATCH');
      if (run.status !== 'RUNNING') throw new Error('RUN_NOT_RUNNING');
      const owner = this.db.prepare('SELECT * FROM agents WHERE id=?').get(run.developer_agent_id) as any;
      const profile = this.db.prepare('SELECT permissions_json,exam_status FROM agent_profiles WHERE agent_id=?').get(run.developer_agent_id) as any;
      const permissions = JSON.parse(profile?.permissions_json || owner?.permissions_json || '[]') as string[];
      if (!owner || owner.exam_status !== 'PASSED' || (profile && profile.exam_status !== 'PASSED') || !permissions.includes('task.execute')) throw new Error('OWNER_PERMISSION_REVOKED');
      this.db.prepare("UPDATE task_runs SET status='COMPLETED',ended_at=? WHERE id=?").run(now(), runId);
      this.db.prepare("UPDATE plan_tasks SET status='COMPLETED' WHERE id=?").run(taskId);
      this.db.prepare('INSERT INTO task_evidence (id,task_run_id,kind,payload_json,created_at) VALUES (?,?,?,?,?)')
        .run(crypto.randomUUID(), runId, 'COMPLETION', JSON.stringify(evidence), now());
      this.db.prepare('INSERT INTO outbox (id,aggregate_type,aggregate_id,event_type,payload_json,created_at) VALUES (?,?,?,?,?,?)')
        .run(crypto.randomUUID(), 'TASK', taskId, 'TASK_COMPLETED', '{}', now());
      this.audit.append({ projectId: this.projectOfTask(taskId), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'TASK_COMPLETED', targetType: 'TASK', targetId: taskId, result: 'OK' });
    });
  }

  fail(taskId: string, runId: string, fencingToken: number, errorCode: string): void {
    transaction(this.db, () => {
      const lease = this.db.prepare('SELECT * FROM task_leases WHERE task_id=?').get(taskId) as any;
      if (!lease || lease.fencing_token !== fencingToken) throw new Error('FENCING_TOKEN_STALE');
      this.db.prepare("UPDATE task_runs SET status='FAILED',ended_at=? WHERE id=? AND task_id=?").run(now(), runId, taskId);
      this.db.prepare("UPDATE plan_tasks SET status='FAILED' WHERE id=?").run(taskId);
      this.db.prepare('DELETE FROM task_leases WHERE task_id=?').run(taskId);
      this.db.prepare('INSERT INTO outbox (id,aggregate_type,aggregate_id,event_type,payload_json,created_at) VALUES (?,?,?,?,?,?)')
        .run(crypto.randomUUID(), 'TASK', taskId, 'TASK_FAILED', JSON.stringify({ errorCode }), now());
      this.audit.append({ projectId: this.projectOfTask(taskId), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'TASK_FAILED', targetType: 'TASK', targetId: taskId, result: 'FAILED' });
    });
  }

  pause(taskId: string, reason: string): void {
    transaction(this.db, () => {
      const task = this.db.prepare('SELECT * FROM plan_tasks WHERE id=?').get(taskId) as any;
      if (!task) throw new Error('TASK_NOT_FOUND');
      if (!['READY', 'RUNNING'].includes(task.status)) throw new Error('TASK_NOT_PAUSABLE');
      this.db.prepare('DELETE FROM task_leases WHERE task_id=?').run(taskId);
      this.db.prepare("UPDATE plan_tasks SET status='PAUSED' WHERE id=?").run(taskId);
      this.audit.append({ projectId: this.projectOfTask(taskId), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'TASK_PAUSED', targetType: 'TASK', targetId: taskId, result: 'OK' });
    });
  }

  resume(taskId: string): void {
    transaction(this.db, () => {
      const task = this.db.prepare('SELECT * FROM plan_tasks WHERE id=?').get(taskId) as any;
      if (!task || task.status !== 'PAUSED') throw new Error('TASK_NOT_PAUSED');
      this.db.prepare("UPDATE plan_tasks SET status='READY' WHERE id=?").run(taskId);
      this.audit.append({ projectId: this.projectOfTask(taskId), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'TASK_RESUMED', targetType: 'TASK', targetId: taskId, result: 'OK' });
    });
  }

  retry(taskId: string): void {
    transaction(this.db, () => {
      const task = this.db.prepare('SELECT * FROM plan_tasks WHERE id=?').get(taskId) as any;
      if (!task || task.status !== 'FAILED') throw new Error('TASK_NOT_FAILED');
      this.db.prepare('DELETE FROM task_leases WHERE task_id=?').run(taskId);
      this.db.prepare("UPDATE plan_tasks SET status='READY' WHERE id=?").run(taskId);
      this.audit.append({ projectId: this.projectOfTask(taskId), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'TASK_RETRY_SCHEDULED', targetType: 'TASK', targetId: taskId, result: 'OK' });
    });
  }

  recoverExpired(): number {
    return transaction(this.db, () => {
      const expired = this.db.prepare('SELECT * FROM task_leases WHERE lease_expires_at < ?').all(now()) as any[];
      for (const lease of expired) {
        this.db.prepare("UPDATE plan_tasks SET status='READY' WHERE id=? AND status='RUNNING'").run(lease.task_id);
        this.db.prepare('DELETE FROM task_leases WHERE task_id=?').run(lease.task_id);
        this.audit.append({ projectId: this.projectOfTask(lease.task_id), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'LEASE_EXPIRED_RECOVERED', targetType: 'TASK', targetId: lease.task_id, result: 'OK' });
      }
      return expired.length;
    });
  }

  private projectOfTask(taskId: string): string | undefined {
    return (this.db.prepare('SELECT p.project_id FROM plan_tasks t JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE t.id=?').get(taskId) as any)?.project_id;
  }
}

export class ReviewService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  assign(planVersionId: string, taskId: string, reviewerAgentId: string): void {
    const task = this.db.prepare('SELECT * FROM plan_tasks WHERE id=? AND plan_version_id=?').get(taskId, planVersionId) as any;
    if (!task) throw new Error('TASK_NOT_FOUND');
    if (task.owner_agent_id === reviewerAgentId) throw new Error('REVIEWER_IS_DEVELOPER');
    const agent = this.db.prepare('SELECT * FROM agents WHERE id=?').get(reviewerAgentId) as any;
    if (!agent || agent.exam_status !== 'PASSED') throw new Error('REVIEWER_NOT_QUALIFIED');
    if (!JSON.parse(agent.permissions_json || '[]').includes('review.execute')) throw new Error('REVIEWER_PERMISSION_MISSING');
    this.db.prepare('INSERT INTO reviewer_assignments (id,plan_version_id,task_id,reviewer_agent_id,status) VALUES (?,?,?,?,?)')
      .run(crypto.randomUUID(), planVersionId, taskId, reviewerAgentId, 'ACTIVE');
  }

  submit(taskRunId: string, reviewerAgentId: string, decision: 'APPROVED' | 'CHANGES_REQUESTED', findings: unknown): void {
    const run = this.db.prepare('SELECT * FROM task_runs WHERE id=?').get(taskRunId) as any;
    if (!run) throw new Error('RUN_NOT_FOUND');
    if (run.developer_agent_id === reviewerAgentId) throw new Error('SELF_REVIEW_FORBIDDEN');
    const assignment = this.db.prepare("SELECT * FROM reviewer_assignments WHERE task_id=? AND reviewer_agent_id=? AND status='ACTIVE'").get(run.task_id, reviewerAgentId) as any;
    if (!assignment) throw new Error('REVIEW_ASSIGNMENT_REQUIRED');
    const agent = this.db.prepare('SELECT * FROM agents WHERE id=?').get(reviewerAgentId) as any;
    if (!agent || agent.exam_status !== 'PASSED' || !JSON.parse(agent.permissions_json || '[]').includes('review.execute')) throw new Error('REVIEWER_NOT_QUALIFIED');
    this.db.prepare('INSERT INTO reviews (id,task_run_id,reviewer_agent_id,developer_agent_id,independent,decision,findings_json,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(crypto.randomUUID(), taskRunId, reviewerAgentId, run.developer_agent_id, 1, decision, JSON.stringify(findings), now());
    this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'AI', actorId: reviewerAgentId, action: 'REVIEW_SUBMITTED', targetType: 'TASK_RUN', targetId: taskRunId, result: 'OK' });
  }
}
