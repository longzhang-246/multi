import { canonicalJson, Multi3Db, sha256 } from './db';
import { ObjectType } from './state-machine';

interface BusinessRow { id: string; status: string; projectId: string | null; }

const QUERIES: Record<ObjectType, string> = {
  Requirement: `SELECT v.id,v.status,r.project_id AS projectId FROM requirement_versions v JOIN requirements r ON r.id=v.requirement_id`,
  Plan: `SELECT v.id,v.status,p.project_id AS projectId FROM plan_versions v JOIN plans p ON p.id=v.plan_id`,
  Task: `SELECT t.id,t.status,p.project_id AS projectId FROM plan_tasks t JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id`,
  Run: `SELECT r.id,r.status,p.project_id AS projectId FROM task_runs r JOIN plan_tasks t ON t.id=r.task_id JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id`,
  Review: `SELECT ra.id,ra.status,p.project_id AS projectId FROM reviewer_assignments ra JOIN plan_versions v ON v.id=ra.plan_version_id JOIN plans p ON p.id=v.plan_id`,
  Delivery: `SELECT d.id,d.status,d.project_id AS projectId FROM deliveries d`,
  RuntimeRun: `SELECT r.id,r.status,p.project_id AS projectId FROM runtime_runs r JOIN task_runs tr ON tr.id=r.task_run_id JOIN plan_tasks t ON t.id=tr.task_id JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id`,
};

export interface ConsistencyIssue {
  kind: 'MISSING_REGISTRY' | 'ORPHAN_REGISTRY' | 'STATUS_MISMATCH' | 'MISSING_AUDIT' | 'VERSION_MISMATCH' | 'VERSION_REGRESSION' | 'DUPLICATE_REGISTRY' | 'AUDIT_BINDING_MISMATCH' | 'PROJECT_ID_MISMATCH' | 'AUDIT_PROJECT_MISMATCH' | 'HISTORY_TAMPERED' | 'MISSING_HISTORY';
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
        const reg = this.db.prepare('SELECT status,version,project_id FROM state_registry WHERE object_type=? AND object_id=?').get(type, row.id) as any;
        if (!reg) {
          issues.push({ kind: 'MISSING_REGISTRY', type, objectId: row.id, projectId: row.projectId, businessStatus: row.status });
          continue;
        }
        if (reg.status !== row.status) issues.push({ kind: 'STATUS_MISMATCH', type, objectId: row.id, projectId: row.projectId, businessStatus: row.status, registryStatus: reg.status });
        if (row.projectId && reg.project_id && row.projectId !== reg.project_id) issues.push({ kind: 'PROJECT_ID_MISMATCH', type, objectId: row.id, projectId: row.projectId, registryStatus: reg.status });
        const history = this.db.prepare('SELECT status,from_status,version,project_id,prev_hash,entry_hash,recorded_at FROM state_registry_history WHERE object_type=? AND object_id=? ORDER BY version,rowid').all(type, row.id) as any[];
        if (!history.length) issues.push({ kind: 'MISSING_HISTORY', type, objectId: row.id, projectId: row.projectId });
        let expectedPrev: string | null = null;
        for (const h of history) {
          const payload = { objectType: type, objectId: row.id, status: h.status, fromStatus: h.from_status, version: h.version, projectId: h.project_id, prevHash: expectedPrev, recordedAt: h.recorded_at };
          if (h.prev_hash !== expectedPrev || h.entry_hash !== sha256(canonicalJson(payload))) { issues.push({ kind: 'HISTORY_TAMPERED', type, objectId: row.id, projectId: row.projectId }); break; }
          expectedPrev = h.entry_hash;
        }
        const historyMax = Number((this.db.prepare('SELECT COALESCE(MAX(version),0) AS n FROM state_registry_history WHERE object_type=? AND object_id=?').get(type, row.id) as any).n);
        if (historyMax > Number(reg.version)) issues.push({ kind: 'VERSION_REGRESSION', type, objectId: row.id, projectId: row.projectId, registryStatus: reg.status });
        else if (historyMax !== 0 && historyMax !== Number(reg.version)) issues.push({ kind: 'VERSION_MISMATCH', type, objectId: row.id, projectId: row.projectId, registryStatus: reg.status });
        const audit = this.db.prepare("SELECT project_id FROM audit_events WHERE target_type=? AND target_id=? ORDER BY created_at DESC LIMIT 1").get(type, row.id) as any;
        if (!audit) issues.push({ kind: 'MISSING_AUDIT', type, objectId: row.id, projectId: row.projectId, businessStatus: row.status });
        else if (audit.project_id && row.projectId && audit.project_id !== row.projectId) issues.push({ kind: 'AUDIT_PROJECT_MISMATCH', type, objectId: row.id, projectId: row.projectId, businessStatus: row.status });
        else if (!this.db.prepare("SELECT 1 FROM audit_events WHERE target_type=? AND target_id=? AND after_hash=? LIMIT 1").get(type, row.id, row.status)) {
          issues.push({ kind: 'AUDIT_BINDING_MISMATCH', type, objectId: row.id, projectId: row.projectId, businessStatus: row.status });
        }
      }
      const duplicates = this.db.prepare('SELECT object_id,COUNT(*) AS n FROM state_registry WHERE object_type=? GROUP BY object_id HAVING n>1').all(type) as any[];
      for (const d of duplicates) issues.push({ kind: 'DUPLICATE_REGISTRY', type, objectId: d.object_id });
      const registry = this.db.prepare('SELECT object_id FROM state_registry WHERE object_type=?').all(type) as any[];
      for (const r of registry) if (!ids.has(r.object_id)) issues.push({ kind: 'ORPHAN_REGISTRY', type, objectId: r.object_id });
    }
    return { ok: issues.length === 0, issues, checked };
  }

  repairPlan(issue: ConsistencyIssue): { action: string; reason: string } {
    if (issue.kind === 'MISSING_REGISTRY') return { action: 'REBUILD_REGISTRY_ENTRY', reason: '业务记录存在但未登记；需人工确认后按业务状态登记，不能自动猜测' };
    if (issue.kind === 'ORPHAN_REGISTRY') return { action: 'QUARANTINE_ORPHAN', reason: '状态记录没有业务对象；需保留证据并人工确认删除' };
    if (issue.kind === 'STATUS_MISMATCH') return { action: 'MANUAL_RECONCILE', reason: '业务表与状态表不一致；必须人工确认哪一个是真实状态' };
    if (issue.kind === 'AUDIT_PROJECT_MISMATCH') return { action: 'MANUAL_AUDIT_PROJECT_RECONCILE', reason: '审计事件项目与业务对象不一致；需人工确认归属' };
    if (issue.kind === 'HISTORY_TAMPERED') return { action: 'QUARANTINE_HISTORY', reason: '状态历史哈希链断裂；需保留证据并人工审计' };
    if (issue.kind === 'MISSING_HISTORY') return { action: 'REBUILD_HISTORY', reason: '缺少状态历史；不能自动补造，需人工确认' };
    if (issue.kind === 'PROJECT_ID_MISMATCH') return { action: 'MANUAL_PROJECT_RECONCILE', reason: '业务对象与状态登记项目不一致；需人工确认归属' };
    if (issue.kind === 'VERSION_REGRESSION' || issue.kind === 'VERSION_MISMATCH') return { action: 'MANUAL_VERSION_RECONCILE', reason: '状态历史版本与当前登记不一致；需人工确认后修复' };
    if (issue.kind === 'DUPLICATE_REGISTRY') return { action: 'QUARANTINE_DUPLICATE', reason: '同一对象存在重复登记；需人工确认保留项' };
    if (issue.kind === 'AUDIT_BINDING_MISMATCH') return { action: 'REBUILD_AUDIT_BINDING', reason: '审计事件未绑定当前状态；需人工复核' };
    return { action: 'REBUILD_AUDIT', reason: '缺少审计事件；需从业务历史重建并人工复核' };
  }
}
