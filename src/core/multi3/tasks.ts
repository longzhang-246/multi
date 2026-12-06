import { verifyRunnerEvidence } from './runner-delivery';
import { writeTaskState } from './state';
import { recordObjectState, transitionRow } from './state-machine';
import { AgentProfileService } from './agent-profiles';
import { RuntimeSettingsService } from './settings3';
import { ROLE_PERMISSIONS } from './agents';
import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';

export class TaskScheduler {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  get database(): Multi3Db { return this.db; }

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
          writeTaskState(this.db, task.id, 'PENDING', 'READY');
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
      const credential = new AgentProfileService(this.db, this.audit).activeCredential(task.owner_agent_id);
      if (!credential || !ROLE_PERMISSIONS[credential.role]?.includes('task.execute')) throw new Error('OWNER_PERMISSION_DENIED:task.execute');
      if (!this.db.prepare('SELECT 1 FROM project_agents WHERE project_id=? AND agent_id=?').get(plan.project_id, task.owner_agent_id)) throw new Error('OWNER_NOT_PROJECT_MEMBER');
      const maxConcurrency = new RuntimeSettingsService(this.db).get().maxConcurrency;
      const running = Number((this.db.prepare("SELECT COUNT(*) AS n FROM plan_tasks WHERE status='RUNNING'").get() as any).n);
      if (running >= maxConcurrency) throw new Error(`CONCURRENCY_LIMIT:${maxConcurrency}`);
      const existing = this.db.prepare('SELECT * FROM task_runs WHERE idempotency_key=?').get(idempotencyKey) as any;
      if (existing) throw new Error('IDEMPOTENCY_KEY_ALREADY_USED');
      const fencing = Number((this.db.prepare('SELECT COALESCE(MAX(fencing_token),0)+1 AS n FROM task_runs WHERE task_id=?').get(taskId) as any).n);
      const runId = crypto.randomUUID();
      this.db.prepare('INSERT INTO task_runs (id,task_id,attempt,status,developer_agent_id,fencing_token,idempotency_key,started_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(runId, taskId, fencing, 'RUNNING', task.owner_agent_id, fencing, idempotencyKey, now());
      recordObjectState(this.db, 'Run', runId, 'RUNNING');
      this.db.prepare('INSERT INTO task_run_credentials (task_run_id,credential_id) VALUES (?,?)').run(runId, credential.credentialId);
      this.db.prepare('INSERT INTO task_leases (task_id,owner,fencing_token,lease_expires_at) VALUES (?,?,?,?) ON CONFLICT(task_id) DO UPDATE SET owner=excluded.owner,fencing_token=excluded.fencing_token,lease_expires_at=excluded.lease_expires_at')
        .run(taskId, owner, fencing, now() + leaseMs);
      writeTaskState(this.db, taskId, 'READY', 'RUNNING');
      this.audit.append({ projectId: this.projectOfTask(taskId), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', actorId: owner, action: 'TASK_CLAIMED', targetType: 'TASK', targetId: taskId, result: 'OK' });
      return { runId, fencingToken: fencing };
    });
  }

  complete(taskId: string, runId: string, fencingToken: number, evidence: unknown): void {
    transaction(this.db, () => {
      const lease = this.db.prepare('SELECT * FROM task_leases WHERE task_id=?').get(taskId) as any;
      if (!lease || lease.fencing_token !== fencingToken || lease.lease_expires_at <= now()) throw new Error('FENCING_TOKEN_STALE');
      const run = this.db.prepare('SELECT * FROM task_runs WHERE id=? AND task_id=?').get(runId, taskId) as any;
      if (!run || run.fencing_token !== fencingToken) throw new Error('RUN_FENCING_MISMATCH');
      if (run.status !== 'RUNNING') throw new Error('RUN_NOT_RUNNING');
      this.assertRunCredential(runId, run.developer_agent_id);
      verifyRunnerEvidence(this.db,this.audit,runId,evidence);
      transitionRow(this.db, 'Run', 'task_runs', runId, 'RUNNING', 'COMPLETED', 'ended_at=?', [now()]);
      writeTaskState(this.db, taskId, 'RUNNING', 'COMPLETED');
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
      if (!lease || lease.fencing_token !== fencingToken || lease.lease_expires_at <= now()) throw new Error('FENCING_TOKEN_STALE');
      const run = this.db.prepare("SELECT developer_agent_id FROM task_runs WHERE id=? AND task_id=? AND fencing_token=? AND status='RUNNING'").get(runId, taskId, fencingToken);
      if (!run) throw new Error('RUN_NOT_RUNNING');
      this.assertRunCredential(runId, run.developer_agent_id);
      transitionRow(this.db, 'Run', 'task_runs', runId, 'RUNNING', 'FAILED', 'ended_at=?', [now()]);
      writeTaskState(this.db, taskId, 'RUNNING', 'FAILED');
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
      writeTaskState(this.db, taskId, task.status, 'PAUSED');
      this.audit.append({ projectId: this.projectOfTask(taskId), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'TASK_PAUSED', targetType: 'TASK', targetId: taskId, result: 'OK' });
    });
  }

  resume(taskId: string): void {
    transaction(this.db, () => {
      const task = this.db.prepare('SELECT * FROM plan_tasks WHERE id=?').get(taskId) as any;
      if (!task || task.status !== 'PAUSED') throw new Error('TASK_NOT_PAUSED');
      writeTaskState(this.db, taskId, 'PAUSED', 'READY');
      this.audit.append({ projectId: this.projectOfTask(taskId), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'TASK_RESUMED', targetType: 'TASK', targetId: taskId, result: 'OK' });
    });
  }

  retry(taskId: string): void {
    transaction(this.db, () => {
      const task = this.db.prepare('SELECT * FROM plan_tasks WHERE id=?').get(taskId) as any;
      if (!task || task.status !== 'FAILED') throw new Error('TASK_NOT_FAILED');
      this.db.prepare('DELETE FROM task_leases WHERE task_id=?').run(taskId);
      writeTaskState(this.db, taskId, 'FAILED', 'READY');
      this.audit.append({ projectId: this.projectOfTask(taskId), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'TASK_RETRY_SCHEDULED', targetType: 'TASK', targetId: taskId, result: 'OK' });
    });
  }

  recoverExpired(autoRunnerOnly = false): number {
    return transaction(this.db, () => {
      const recoveredAt = now();
      const expired = this.db.prepare(`SELECT l.* FROM task_leases l WHERE l.lease_expires_at<=? AND (?=0 OR EXISTS (
        SELECT 1 FROM task_runs r WHERE r.task_id=l.task_id AND r.fencing_token=l.fencing_token AND r.idempotency_key LIKE 'auto:%'
      ))`).all(recoveredAt,+autoRunnerOnly) as any[];
      for (const lease of expired) {
        const run = this.db.prepare("SELECT id FROM task_runs WHERE task_id=? AND fencing_token=? AND status='RUNNING'").get(lease.task_id, lease.fencing_token);
        if (run) {
          const runtimeRun = this.db.prepare("SELECT id FROM runtime_runs WHERE task_run_id=? AND status='RUNNING'").get(run.id) as any;
          if (runtimeRun) transitionRow(this.db, 'RuntimeRun', 'runtime_runs', runtimeRun.id, 'RUNNING', 'FAILED', 'ended_at=?,error_code=?', [recoveredAt, 'LEASE_EXPIRED']);
          transitionRow(this.db, 'Run', 'task_runs', run.id, 'RUNNING', 'FAILED', 'ended_at=?', [recoveredAt]);
        }
        if (this.db.prepare("SELECT 1 FROM plan_tasks WHERE id=? AND status='RUNNING'").get(lease.task_id)) writeTaskState(this.db, lease.task_id, 'RUNNING', 'READY');
        this.db.prepare('DELETE FROM task_leases WHERE task_id=?').run(lease.task_id);
        this.audit.append({ projectId: this.projectOfTask(lease.task_id), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'LEASE_EXPIRED_RECOVERED', targetType: 'TASK', targetId: lease.task_id, result: 'OK' });
      }
      return expired.length;
    });
  }

  private assertRunCredential(runId: string, agentId: string): void {
    const bound = this.db.prepare('SELECT credential_id FROM task_run_credentials WHERE task_run_id=?').get(runId);
    const active = new AgentProfileService(this.db, this.audit).activeCredential(agentId);
    if (!bound || !active || active.credentialId !== bound.credential_id
      || !ROLE_PERMISSIONS[active.role]?.includes('task.execute')) throw new Error('OWNER_PERMISSION_REVOKED');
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
    this.assertReviewerMembership(taskId, reviewerAgentId);
    const agent = this.db.prepare('SELECT * FROM agents WHERE id=?').get(reviewerAgentId) as any;
    if (!agent || agent.exam_status !== 'PASSED') throw new Error('REVIEWER_NOT_QUALIFIED');
    if (!new AgentProfileService(this.db, this.audit).can(reviewerAgentId, 'review.execute')) throw new Error('REVIEWER_PERMISSION_MISSING');
    const run = this.db.prepare("SELECT id FROM task_runs WHERE task_id=? AND status='COMPLETED' ORDER BY started_at DESC LIMIT 1").get(taskId) as any;
    if (!run) throw new Error('REVIEW_RUN_NOT_COMPLETED');
    verifyRunnerEvidence(this.db,this.audit,run.id);
    const assignmentId = crypto.randomUUID();
    this.db.prepare('INSERT INTO reviewer_assignments (id,plan_version_id,task_id,reviewer_agent_id,status,task_run_id) VALUES (?,?,?,?,?,?)')
      .run(assignmentId, planVersionId, taskId, reviewerAgentId, 'ASSIGNED', run.id);
    recordObjectState(this.db, 'Review', assignmentId, 'ASSIGNED');
  }

  start(assignmentId: string, reviewerAgentId: string): void {
    transaction(this.db, () => {
      const assignment = this.db.prepare('SELECT * FROM reviewer_assignments WHERE id=?').get(assignmentId) as any;
      if (!assignment || assignment.reviewer_agent_id !== reviewerAgentId) throw new Error('REVIEW_ASSIGNMENT_NOT_FOUND');
      verifyRunnerEvidence(this.db,this.audit,assignment.task_run_id);
      transitionRow(this.db, 'Review', 'reviewer_assignments', assignmentId, 'ASSIGNED', 'IN_PROGRESS');
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'AI', actorId: reviewerAgentId, action: 'REVIEW_STARTED', targetType: 'REVIEW', targetId: assignmentId, result: 'OK' });
    });
  }

  cancel(assignmentId: string): void {
    transaction(this.db, () => {
      const assignment = this.db.prepare('SELECT * FROM reviewer_assignments WHERE id=?').get(assignmentId) as any;
      if (!assignment) throw new Error('REVIEW_ASSIGNMENT_NOT_FOUND');
      transitionRow(this.db, 'Review', 'reviewer_assignments', assignmentId, assignment.status, 'CANCELLED');
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'REVIEW_CANCELLED', targetType: 'REVIEW', targetId: assignmentId, result: 'OK' });
    });
  }

  submit(taskRunId: string, reviewerAgentId: string, decision: 'APPROVED' | 'CHANGES_REQUESTED', findings: unknown): void {
    transaction(this.db, () => {
      const run = this.db.prepare('SELECT * FROM task_runs WHERE id=?').get(taskRunId) as any;
      if (!run) throw new Error('RUN_NOT_FOUND');
      if (run.status !== 'COMPLETED') throw new Error('REVIEW_RUN_NOT_COMPLETED');
      verifyRunnerEvidence(this.db,this.audit,taskRunId);
      if (run.developer_agent_id === reviewerAgentId) throw new Error('SELF_REVIEW_FORBIDDEN');
      let assignment = this.db.prepare("SELECT * FROM reviewer_assignments WHERE task_id=? AND reviewer_agent_id=? AND status IN ('ASSIGNED','IN_PROGRESS') ORDER BY rowid DESC LIMIT 1").get(run.task_id, reviewerAgentId) as any;
      if (!assignment) throw new Error('REVIEW_ASSIGNMENT_REQUIRED');
      if (assignment.task_run_id !== taskRunId) throw new Error('REVIEW_RUN_MISMATCH');
      const taskPlan = this.db.prepare('SELECT plan_version_id FROM plan_tasks WHERE id=?').get(run.task_id) as any;
      if (!taskPlan || taskPlan.plan_version_id !== assignment.plan_version_id) throw new Error('REVIEW_PLAN_MISMATCH');
      if (assignment.status === 'ASSIGNED') {
        transitionRow(this.db, 'Review', 'reviewer_assignments', assignment.id, 'ASSIGNED', 'IN_PROGRESS');
        assignment = { ...assignment, status: 'IN_PROGRESS' };
      }
      this.assertReviewerMembership(run.task_id, reviewerAgentId);
      const agent = this.db.prepare('SELECT * FROM agents WHERE id=?').get(reviewerAgentId) as any;
      if (!agent || agent.exam_status !== 'PASSED' || !new AgentProfileService(this.db, this.audit).can(reviewerAgentId, 'review.execute')) throw new Error('REVIEWER_NOT_QUALIFIED');
      const reviewId = crypto.randomUUID();
      this.db.prepare('INSERT INTO reviews (id,task_run_id,reviewer_agent_id,developer_agent_id,independent,decision,findings_json,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(reviewId, taskRunId, reviewerAgentId, run.developer_agent_id, 1, decision, JSON.stringify(findings), now());
      transitionRow(this.db, 'Review', 'reviewer_assignments', assignment.id, 'IN_PROGRESS', decision);
      if (decision === 'CHANGES_REQUESTED') this.db.prepare("INSERT INTO rework_requests (id,task_id,task_run_id,review_id,findings_json,status,created_at) VALUES (?,?,?,?,?,'OPEN',?)").run(crypto.randomUUID(), run.task_id, taskRunId, reviewId, JSON.stringify(findings), now());
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'AI', actorId: reviewerAgentId, action: 'REVIEW_SUBMITTED', targetType: 'TASK_RUN', targetId: taskRunId, result: 'OK' });
    });
  }

  private assertReviewerMembership(taskId: string, reviewerAgentId: string): void {
    const member = this.db.prepare(`SELECT 1 FROM plan_tasks t JOIN plan_versions v ON v.id=t.plan_version_id
      JOIN plans p ON p.id=v.plan_id JOIN project_agents a ON a.project_id=p.project_id
      WHERE t.id=? AND a.agent_id=?`).get(taskId, reviewerAgentId);
    if (!member) throw new Error('REVIEWER_NOT_PROJECT_MEMBER');
  }
}