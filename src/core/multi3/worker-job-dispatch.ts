import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Multi3Context } from './bootstrap';
import type { AuthorizedExecution } from '../isolated-executor';
import type { WorkerSnapshotFile } from '../../worker/snapshot-transfer';
import { canonicalJson, sha256 } from './json-hash';
import { filesUnder, safePath } from './plugin-resources';
import { resolveJobTemplate } from './job-templates';

export interface PrepareWorkerJobInput {
  projectId: string;
  taskId: string;
  runId: string;
  nodeId: string;
  executable: string;
  args: string[];
  allowedPaths: string[];
  timeoutMs: number;
  network: 'deny' | 'approved-only';
  budgetCents: number;
  templateId?: string;
  bossId: string;
  sessionId: string;
}

export interface PreparedWorkerJob {
  grant: AuthorizedExecution;
  grantHash: string;
  approvalPayload: Record<string, unknown>;
  approvalCanonical: string;
  files: WorkerSnapshotFile[];
}

export class WorkerJobDispatch {
  constructor(private readonly ctx: Multi3Context) {}

  prepare(input: PrepareWorkerJobInput): PreparedWorkerJob {
    const template = input.templateId ? resolveJobTemplate(input.templateId, { allowedPaths: input.allowedPaths, timeoutMs: input.timeoutMs }) : null;
    const executable = template?.executable ?? input.executable;
    const args = template ? template.args : input.args;
    const allowedPaths = template ? template.allowedPaths : input.allowedPaths;
    const timeoutMs = template ? template.timeoutMs : input.timeoutMs;
    const network = template ? template.network : input.network;
    const run = this.ctx.db.prepare(`SELECT r.status AS runStatus,r.fencing_token AS fencingToken,
        r.developer_agent_id AS agentId,t.id AS taskId,t.owner_agent_id AS ownerAgentId,t.plan_version_id AS planVersion,
        p.project_id AS projectId,pr.root_path AS rootPath,v.status AS planStatus,
        l.owner AS leaseOwner,l.fencing_token AS leaseToken,l.lease_expires_at AS leaseExpiresAt
      FROM task_runs r JOIN plan_tasks t ON t.id=r.task_id
      JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id
      JOIN projects pr ON pr.id=p.project_id
      LEFT JOIN task_leases l ON l.task_id=t.id
      WHERE r.id=? AND t.id=?`).get(input.runId, input.taskId) as any;
    if (!run || run.projectId !== input.projectId) throw new Error('WORKER_RUN_BINDING_INVALID');
    if (run.runStatus !== 'RUNNING' || run.planStatus !== 'ACTIVE') throw new Error('WORKER_RUN_NOT_RUNNING');
    if (run.leaseOwner !== input.nodeId || String(run.fencingToken) !== String(run.leaseToken) ||
        Number(run.leaseExpiresAt) <= Date.now()) throw new Error('WORKER_LEASE_INVALID');
    if (Number(run.leaseExpiresAt) <= Date.now() + timeoutMs) throw new Error('WORKER_LEASE_TOO_SHORT');
    const node = this.ctx.executionNodes.requireOnline(input.nodeId);
    if (node.projectId !== input.projectId) throw new Error('WORKER_NODE_PROJECT_MISMATCH');
    const root = path.resolve(run.rootPath);
    if (!fs.existsSync(root) || fs.lstatSync(root).isSymbolicLink()) throw new Error('PROJECT_ROOT_INVALID');
    const names = filesUnder(root, '', ['node_modules', '.git', 'dist', 'coverage', '.cache'], false);
    if (names.length > 10000) throw new Error('WORKER_SNAPSHOT_TOO_MANY_FILES');
    let total = 0;
    const files: WorkerSnapshotFile[] = names.map((name) => {
      const full = safePath(root, name);
      const bytes = fs.readFileSync(full);
      total += bytes.length;
      if (total > 64 * 1024 * 1024) throw new Error('WORKER_SNAPSHOT_SIZE_LIMIT');
      return { path: name, size: bytes.length, sha256: sha256(bytes), base64: bytes.toString('base64') };
    });
    const manifest = files.map((file) => ({ path: file.path, size: file.size, sha256: file.sha256 }));
    const snapshotSha256 = sha256(canonicalJson(manifest));
    const approvalId = crypto.randomUUID();
    const nonce = crypto.randomUUID();
    const issuedAt = Date.now();
    const expiresAt = issuedAt + 60_000;
    const grant: AuthorizedExecution = {
      operation: 'execute', projectId: input.projectId, taskId: input.taskId, runId: input.runId,
      agentId: run.agentId, planVersion: run.planVersion, approvalId, nodeId: input.nodeId,
      fencingToken: String(run.fencingToken), snapshotSha256, allowedPaths,
      network, budgetCents: input.budgetCents, timeoutMs,
      executable, args,
    };
    const grantHash = sha256(canonicalJson(grant));
    const approvalPayload = {
      approvalId, bossId: input.bossId, sessionId: input.sessionId,
      targetType: 'WORKER_RUN', targetId: input.runId, targetHash: grantHash,
      purpose: 'EXECUTE_ISOLATED_TASK', decision: 'APPROVED', nonce, issuedAt, expiresAt,
    };
    return { grant, grantHash, approvalPayload, approvalCanonical: canonicalJson(approvalPayload), files };
  }

  dispatch(input: {
    grant: AuthorizedExecution;
    grantHash: string;
    approvalPayload: Record<string, unknown>;
    files: WorkerSnapshotFile[];
    signature: string;
  }): { queued: true; runId: string; approvalId: string } {
    const { grant, approvalPayload, files, signature } = input;
    const hash = sha256(canonicalJson(grant));
    if (hash !== input.grantHash || approvalPayload.targetHash !== hash ||
        approvalPayload.targetId !== grant.runId || approvalPayload.targetType !== 'WORKER_RUN' ||
        approvalPayload.purpose !== 'EXECUTE_ISOLATED_TASK' || approvalPayload.decision !== 'APPROVED') {
      throw new Error('WORKER_APPROVAL_BINDING_INVALID');
    }
    this.ctx.approvals.create({ ...(approvalPayload as any), signature });
    try {
      this.ctx.workerTasks.enqueue(grant, files);
    } catch (error) {
      try { this.ctx.db.prepare('DELETE FROM boss_approvals WHERE approval_id=? AND consumed_at IS NULL').run(grant.approvalId); } catch { /* best effort */ }
      throw error;
    }
    return { queued: true, runId: grant.runId, approvalId: grant.approvalId };
  }
}
