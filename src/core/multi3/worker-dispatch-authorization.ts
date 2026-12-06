import { AuthorizedExecution } from '../isolated-executor';
import type { Multi3Context } from './bootstrap';
import { AgentProfileService } from './agent-profiles';
import { ROLE_PERMISSIONS } from './agents';
import { canonicalJson, sha256, transaction } from './db';
import { BudgetService } from './budget';

/** Invoked by the authenticated controller transport before dispatch to a node. */
export class WorkerDispatchAuthorization {
  constructor(private readonly context: Pick<Multi3Context, 'db' | 'audit' | 'approvals' | 'executionNodes'>) {
    context.db.exec(`CREATE TABLE IF NOT EXISTS worker_dispatch_authorizations (
      run_id TEXT PRIMARY KEY REFERENCES task_runs(id),
      approval_id TEXT NOT NULL UNIQUE REFERENCES boss_approvals(approval_id),
      node_id TEXT NOT NULL REFERENCES execution_nodes(id),
      grant_hash TEXT NOT NULL,
      reservation_id TEXT NOT NULL,
      authorized_at INTEGER NOT NULL
    )`);
  }

  authorize(grant: AuthorizedExecution, peerFingerprint: string): { grantHash: string } {
    const { db, audit, approvals } = this.context;
    return transaction(db, () => {
      this.assertCurrent(grant, peerFingerprint, grant.timeoutMs);
      if (db.prepare('SELECT 1 FROM worker_dispatch_authorizations WHERE run_id=?').get(grant.runId)) {
        throw new Error('WORKER_RUN_ALREADY_AUTHORIZED');
      }
      const grantHash = sha256(canonicalJson(grant));
      const reservation = new BudgetService(db, audit).reserve(
        grant.projectId, 'worker-dispatch:' + grant.runId, grant.budgetCents / 100,
      );
      approvals.consume(grant.approvalId, {
        targetType: 'WORKER_RUN', targetId: grant.runId,
        targetHash: grantHash, purpose: this.purpose(grant),
      }, () => {
        db.prepare('INSERT INTO worker_dispatch_authorizations VALUES (?,?,?,?,?,?)')
          .run(grant.runId, grant.approvalId, grant.nodeId, grantHash, reservation.reservationId, Date.now());
      });
      return { grantHash };
    });
  }

  /** Recheck an existing authorization without consuming it again or reserving a second budget. */
  verifyAuthorized(grant: AuthorizedExecution, peerFingerprint: string, minimumLeaseRemainingMs = 0): void {
    const {db, approvals} = this.context;
    this.assertCurrent(grant, peerFingerprint, minimumLeaseRemainingMs);
    const hash = sha256(canonicalJson(grant));
    const row = db.prepare('SELECT * FROM worker_dispatch_authorizations WHERE run_id=?').get(grant.runId);
    if (!row || row.node_id !== grant.nodeId || row.approval_id !== grant.approvalId || row.grant_hash !== hash) {
      throw new Error('WORKER_AUTHORIZATION_NOT_FOUND');
    }
    approvals.verify(grant.approvalId, {
      targetType:'WORKER_RUN', targetId:grant.runId, targetHash:hash, purpose:this.purpose(grant),
    });
    const reservation = db.prepare('SELECT status FROM budget_reservations WHERE id=?').get(row.reservation_id);
    if (reservation?.status !== 'RESERVED') throw new Error('WORKER_BUDGET_RESERVATION_NOT_ACTIVE');
  }

  verifyPending(grant: AuthorizedExecution, peerFingerprint: string): void {
    this.assertCurrent(grant, peerFingerprint, grant.timeoutMs);
    const row = this.context.approvals.verify(grant.approvalId, {
      targetType:'WORKER_RUN', targetId:grant.runId, targetHash:sha256(canonicalJson(grant)), purpose:this.purpose(grant),
    });
    if (row.consumed_at) throw new Error('APPROVAL_CONSUMED');
  }

  private assertCurrent(grant: AuthorizedExecution, peerFingerprint: string, remainingMs: number): void {
      const {db, audit, executionNodes} = this.context;
      const node = executionNodes.requireOnline(grant.nodeId);
      if (node.certificateFingerprint !== peerFingerprint) throw new Error('WORKER_NODE_IDENTITY_MISMATCH');
      if (grant.operation!==undefined && !['execute','receive-only'].includes(grant.operation)) throw new Error('WORKER_GRANT_INVALID');
      const copyOnly=grant.operation==='receive-only';
      if (!node.capabilities.includes(copyOnly?'snapshot.receive':'execution.windows-vm')) throw new Error('WORKER_EXECUTION_CAPABILITY_REQUIRED');
      if (node.projectId !== grant.projectId) throw new Error('WORKER_NODE_PROJECT_MISMATCH');
      if (!Number.isSafeInteger(grant.timeoutMs) || grant.timeoutMs <= 0 || grant.timeoutMs > 86400000 ||
          !Number.isSafeInteger(grant.budgetCents) || grant.budgetCents < 0 ||
          !/^[0-9a-f]{64}$/.test(grant.snapshotSha256) ||
          !['deny', 'approved-only'].includes(grant.network) ||
          !Array.isArray(grant.allowedPaths) || !grant.allowedPaths.length ||
          !grant.allowedPaths.every(value => typeof value === 'string' && value.length > 0) ||
          typeof grant.executable !== 'string' || (!copyOnly && !grant.executable) ||
          !Array.isArray(grant.args) || !grant.args.every(value => typeof value === 'string')) {
        throw new Error('WORKER_GRANT_INVALID');
      }
      if(copyOnly && (grant.executable!=='' || grant.args.length!==0 || grant.budgetCents!==0 || grant.network!=='deny')) {
        throw new Error('WORKER_COPY_ONLY_COMMAND_DENIED');
      }
      const run = db.prepare(`SELECT r.*,t.plan_version_id,t.owner_agent_id,t.status AS task_status,
        v.status AS plan_status,p.project_id,l.fencing_token AS lease_token,l.lease_expires_at,l.owner AS lease_owner,
        c.credential_id,a.exam_status AS agent_exam_status FROM task_runs r JOIN plan_tasks t ON t.id=r.task_id
        JOIN agents a ON a.id=r.developer_agent_id
        JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id
        JOIN task_leases l ON l.task_id=t.id JOIN task_run_credentials c ON c.task_run_id=r.id
        WHERE r.id=? AND r.task_id=?`).get(grant.runId, grant.taskId);
      if (!run || run.project_id !== grant.projectId || run.plan_version_id !== grant.planVersion ||
          run.developer_agent_id !== grant.agentId || run.owner_agent_id !== grant.agentId ||
          run.status !== 'RUNNING' || run.task_status !== 'RUNNING' || run.plan_status !== 'ACTIVE' || run.agent_exam_status !== 'PASSED' ||
          run.lease_owner !== grant.nodeId ||
          String(run.fencing_token) !== grant.fencingToken || run.lease_token !== run.fencing_token ||
          run.lease_expires_at <= Date.now() + remainingMs) {
        throw new Error('WORKER_RUN_BINDING_INVALID');
      }
      const credential = new AgentProfileService(db, audit).activeCredential(grant.agentId);
      if (!credential || credential.credentialId !== run.credential_id ||
          !ROLE_PERMISSIONS[credential.role]?.includes('task.execute') ||
          !db.prepare('SELECT 1 FROM project_agents WHERE project_id=? AND agent_id=?')
            .get(grant.projectId, grant.agentId)) {
        throw new Error('WORKER_AGENT_AUTHORIZATION_INVALID');
      }
  }

  private purpose(grant:AuthorizedExecution):string {
    return grant.operation==='receive-only' ? 'RECEIVE_PROJECT_COPY' : 'EXECUTE_ISOLATED_TASK';
  }
}
