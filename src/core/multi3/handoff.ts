import crypto from 'node:crypto';
import { ApprovalCenter } from './approvals';
import { AuditLog } from './audit';
import { canonicalJson, Multi3Db, now, sha256, transaction } from './db';

export class HandoffService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog, private readonly approvals: ApprovalCenter) {}

  request(taskId: string, toAgentId: string, approvalId: string): { handoffId: string; contentHash: string } {
    return transaction(this.db, () => {
      const task = this.db.prepare('SELECT * FROM plan_tasks WHERE id=?').get(taskId) as any;
      if (!task) throw new Error('TASK_NOT_FOUND');
      const plan = this.db.prepare('SELECT * FROM plan_versions WHERE id=?').get(task.plan_version_id) as any;
      if (!plan) throw new Error('PLAN_NOT_FOUND');
      if (plan.status !== 'PROPOSED') throw new Error('HANDOFF_REQUIRES_NEW_PLAN_VERSION');
      if (task.owner_agent_id === toAgentId) throw new Error('HANDOFF_SAME_AGENT');
      if (!this.db.prepare('SELECT 1 FROM agents WHERE id=?').get(toAgentId)) throw new Error('TARGET_AGENT_NOT_FOUND');
      const content = { taskId, planVersionId: plan.id, fromAgentId: task.owner_agent_id, toAgentId };
      const contentHash = sha256(canonicalJson(content));
      const handoffId = crypto.randomUUID();
      this.approvals.consume(approvalId, { targetType: 'HANDOFF', targetId: taskId, targetHash: contentHash, purpose: 'HANDOFF' }, (boss) => {
        this.db.prepare('INSERT INTO handoff_records (id,task_id,plan_version_id,from_agent_id,to_agent_id,content_hash,approval_id,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(handoffId, taskId, plan.id, task.owner_agent_id, toAgentId, contentHash, approvalId, 'APPROVED', now());
        const ownerUpdate = this.db.prepare('UPDATE plan_tasks SET owner_agent_id=? WHERE id=? AND plan_version_id=? AND owner_agent_id=?').run(toAgentId, taskId, plan.id, task.owner_agent_id);
        if (ownerUpdate.changes !== 1) throw new Error('TASK_OWNER_CONFLICT');
        this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'BOSS', actorId: boss.boss_id, action: 'HANDOFF_APPROVED', targetType: 'TASK', targetId: taskId, afterHash: contentHash, result: 'OK' });
      });
      return { handoffId, contentHash };
    });
  }
}
