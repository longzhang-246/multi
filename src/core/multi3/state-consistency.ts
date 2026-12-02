import { Multi3Db } from './db';
import { ObjectType } from './state-machine';

interface BusinessRow { id: string; status: string; projectId: string | null; }

const QUERIES: Record<ObjectType, string> = {
  Requirement: `SELECT v.id,v.status,r.project_id AS projectId FROM requirement_versions v JOIN requirements r ON r.id=v.requirement_id`,
  Plan: `SELECT v.id,v.status,p.project_id AS projectId FROM plan_versions v JOIN plans p ON p.id=v.plan_id`,
  Task: `SELECT t.id,t.status,p.project_id AS projectId FROM plan_tasks t JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id`,
  Run: `SELECT r.id,r.status,p.project_id AS projectId FROM task_runs r JOIN plan_tasks t ON t.id=r.task_id JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id`,
  Review: `SELECT rv.id,rv.decision AS status,p.project_id AS projectId FROM reviews rv JOIN task_runs r ON r.id=rv.task_run_id JOIN plan_tasks t ON t.id=r.task_id JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id`,
  Delivery: `SELECT d.id,d.status,d.project_id AS projectId FROM deliveries d`,
};

export interface ConsistencyIssue {
  kind: 'MISSING_REGISTRY' | 'ORPHAN_REGISTRY' | 'STATUS_MISMATCH' | 'MISSING_AUDIT';
  type: ObjectType; objectId: string; projectId?: string | null;
  businessStatus?: string; registryStatus?: string;
}

export class StateConsistencyService {
  constructor(private readonly db: Multi3Db) {}

  check(): { ok: boolean; issues: ConsistencyIssue[]; checked: number } {
    const issues: ConsistencyIssue[] = [];
    let checked = 0;
    for (const type of Object.keys(QUERIES) as ObjectType[]) {
      const rows = this.db.prepare(QUERIES[type]).all() as BusinessRow[];
      const ids = new Set(rows.map(r => r.id));
      for (const row of rows) {
        checked++;
        const reg = this.db.prepare('SELECT status FROM state_registry WHERE object_type=? AND object_id=?').get(type, row.id) as any;
        if (!reg) {
          issues.push({ kind: 'MISSING_REGISTRY', type, objectId: row.id, projectId: row.projectId, businessStatus: row.status });
          continue;
        }
        if (reg.status !== row.status) issues.push({ kind: 'STATUS_MISMATCH', type, objectId: row.id, projectId: row.projectId, businessStatus: row.status, registryStatus: reg.status });
        const audit = this.db.prepare("SELECT 1 FROM audit_events WHERE target_type=? AND target_id=? LIMIT 1").get(type, row.id);
        if (!audit) issues.push({ kind: 'MISSING_AUDIT', type, objectId: row.id, projectId: row.projectId, businessStatus: row.status });
      }
      const registry = this.db.prepare('SELECT object_id FROM state_registry WHERE object_type=?').all(type) as any[];
      for (const r of registry) if (!ids.has(r.object_id)) issues.push({ kind: 'ORPHAN_REGISTRY', type, objectId: r.object_id });
    }
    return { ok: issues.length === 0, issues, checked };
  }

  repairPlan(issue: ConsistencyIssue): { action: string; reason: string } {
    if (issue.kind === 'MISSING_REGISTRY') return { action: 'REBUILD_REGISTRY_ENTRY', reason: '业务记录存在但未登记；需人工确认后按业务状态登记，不能自动猜测' };
    if (issue.kind === 'ORPHAN_REGISTRY') return { action: 'QUARANTINE_ORPHAN', reason: '状态记录没有业务对象；需保留证据并人工确认删除' };
    if (issue.kind === 'STATUS_MISMATCH') return { action: 'MANUAL_RECONCILE', reason: '业务表与状态表不一致；必须人工确认哪一个是真实状态' };
    return { action: 'REBUILD_AUDIT', reason: '缺少审计事件；需从业务历史重建并人工复核' };
  }
}
