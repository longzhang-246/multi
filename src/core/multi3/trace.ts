import { Multi3Db } from './db';

export class TraceService {
  constructor(private readonly db: Multi3Db) {}

  traceDelivery(deliveryId: string): any {
    const delivery = this.db.prepare(`SELECT d.*,p.id AS project_id,p.name AS project_name,v.plan_id,v.version AS plan_version,v.content_hash AS plan_hash
      FROM deliveries d JOIN projects p ON p.id=d.project_id JOIN plan_versions v ON v.id=d.plan_version_id WHERE d.id=?`).get(deliveryId) as any;
    if (!delivery) throw new Error('DELIVERY_NOT_FOUND');
    const artifacts = this.db.prepare('SELECT path,size,sha256 FROM actual_artifacts WHERE delivery_id=? ORDER BY path').all(deliveryId);
    const tasks = this.db.prepare(`SELECT t.id,t.task_key,t.title,t.owner_agent_id,t.status
      FROM plan_tasks t WHERE t.plan_version_id=? ORDER BY t.task_key`).all(delivery.plan_version_id);
    const runs = this.db.prepare(`SELECT r.id,r.task_id,r.status,r.developer_agent_id,r.fencing_token,r.idempotency_key,r.started_at,r.ended_at
      FROM task_runs r JOIN plan_tasks t ON t.id=r.task_id WHERE t.plan_version_id=? ORDER BY r.started_at`).all(delivery.plan_version_id);
    const runtime = this.db.prepare(`SELECT rr.id,rr.task_run_id,rr.runtime_id,rr.provider,rr.model,rr.status,rr.result_json,rr.error_code
      FROM runtime_runs rr JOIN task_runs r ON r.id=rr.task_run_id JOIN plan_tasks t ON t.id=r.task_id WHERE t.plan_version_id=? ORDER BY rr.started_at`).all(delivery.plan_version_id);
    const reviews = this.db.prepare(`SELECT rv.id,rv.task_run_id,rv.reviewer_agent_id,rv.developer_agent_id,rv.decision,rv.findings_json
      FROM reviews rv JOIN task_runs r ON r.id=rv.task_run_id JOIN plan_tasks t ON t.id=r.task_id WHERE t.plan_version_id=?`).all(delivery.plan_version_id);
    const tests = this.db.prepare(`SELECT tr.id,tr.task_run_id,tr.command,tr.exit_code,tr.passed,tr.created_at
      FROM test_results tr JOIN task_runs r ON r.id=tr.task_run_id JOIN plan_tasks t ON t.id=r.task_id WHERE t.plan_version_id=?`).all(delivery.plan_version_id);
    return {
      delivery: { id: delivery.id, status: delivery.status, acceptedBy: delivery.accepted_by, acceptedAt: delivery.accepted_at, approvalId: delivery.accepted_approval_id },
      project: { id: delivery.project_id, name: delivery.project_name },
      plan: { id: delivery.plan_id, version: delivery.plan_version, hash: delivery.plan_hash },
      artifacts, tasks, runs, runtime, reviews, tests,
    };
  }
}
