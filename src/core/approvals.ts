import { StateStore, newId, nowIso } from './store';
import { Approval, RiskLevel } from './types';

/** 危险操作审批的唯一写入口。审批本身不会执行命令。 */
export class ApprovalService {
  constructor(private readonly store: StateStore) {}

  request(input: {
    taskId?: string;
    runId?: string;
    action: string;
    risk: RiskLevel;
    reason: string;
    payload?: unknown;
  }): Approval {
    const approval: Approval = {
      id: newId('ap'),
      taskId: input.taskId,
      runId: input.runId,
      action: input.action,
      risk: input.risk,
      status: 'pending',
      requestedAt: nowIso(),
      reason: input.reason,
      payload: input.payload,
    };
    this.store.addApproval(approval);
    return approval;
  }

  list(status?: Approval['status']): Approval[] {
    return this.store.state.approvals.filter((approval) => !status || approval.status === status);
  }

  decide(id: string, approved: boolean, decidedBy: string, reason?: string): Approval {
    const approval = this.store.state.approvals.find((entry) => entry.id === id);
    if (!approval) throw new Error(`审批不存在: ${id}`);
    if (approval.status !== 'pending') throw new Error(`审批已处理: ${approval.status}`);
    approval.status = approved ? 'approved' : 'denied';
    approval.decidedAt = nowIso();
    approval.decidedBy = decidedBy;
    if (reason) approval.reason = reason;
    this.store.appendEvent('approval_decided', {
      taskId: approval.taskId,
      runId: approval.runId,
      data: { approvalId: id, approved, decidedBy, reason },
    });
    return approval;
  }
}
