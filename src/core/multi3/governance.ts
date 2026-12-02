import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { canonicalJson, Multi3Db, now, sha256, transaction } from './db';
import { TaskScheduler } from './tasks';

export class ExamService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  record(agentId: string, role: string, score: number, evidence: unknown): { passed: boolean } {
    const passed = score >= 80;
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO agent_exams (id,agent_id,role,score,passed,evidence_json,created_at) VALUES (?,?,?,?,?,?,?)')
        .run(crypto.randomUUID(), agentId, role, score, passed ? 1 : 0, JSON.stringify(evidence), now());
      this.db.prepare('UPDATE agents SET exam_status=? WHERE id=?').run(passed ? 'PASSED' : 'FAILED', agentId);
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'AGENT_EXAM_RECORDED', targetType: 'AGENT', targetId: agentId, result: passed ? 'OK' : 'DENIED' });
    });
    return { passed };
  }
}

export interface ProgressView {
  planVersionId: string;
  total: number;
  completed: number;
  running: number;
  blocked: number;
  criticalPath: string[];
  criticalCompleted: number;
  percent: number;
  nextReady: string[];
  atRisk: boolean;
  deliveryReady: boolean;
  remainingEffort: number;
  criticalEffort: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'UNKNOWN';
}

export class ProgressService {
  constructor(private readonly db: Multi3Db) {}

  compute(planVersionId: string): ProgressView {
    const tasks = this.db.prepare('SELECT id,task_key,status,estimated_effort FROM plan_tasks WHERE plan_version_id=? ORDER BY task_key').all(planVersionId) as any[];
    if (!tasks.length) return { planVersionId, total: 0, completed: 0, running: 0, blocked: 0, criticalPath: [], criticalCompleted: 0, percent: 0, nextReady: [], atRisk: false, deliveryReady: false, remainingEffort: 0, criticalEffort: 0, riskLevel: 'UNKNOWN' };
    const byId = new Map(tasks.map(t => [t.id, t]));
    const weight = (id: string) => Math.max(1, Number((byId.get(id) as any)?.estimated_effort || 1));
    const deps = new Map<string, string[]>();
    for (const t of tasks) deps.set(t.id, []);
    for (const d of this.db.prepare('SELECT task_id,depends_on_task_id FROM task_dependencies WHERE task_id IN (' + tasks.map(() => '?').join(',') + ')').all(...tasks.map(t => t.id)) as any[]) {
      if (deps.has(d.task_id)) deps.get(d.task_id)!.push(d.depends_on_task_id);
    }
    const memo = new Map<string, number>();
    const depth = (id: string, stack = new Set<string>()): number => {
      if (memo.has(id)) return memo.get(id)!;
      if (stack.has(id)) throw new Error('DAG_CYCLE');
      stack.add(id);
      const value = weight(id) + Math.max(0, ...(deps.get(id) || []).map(d => depth(d, stack)));
      stack.delete(id); memo.set(id, value); return value;
    };
    let maxDepth = 0;
    for (const t of tasks) maxDepth = Math.max(maxDepth, depth(t.id));
    const criticalIds = new Set<string>();
    let cursor = tasks.find(t => depth(t.id) === maxDepth);
    while (cursor) {
      criticalIds.add(cursor.id);
      const parent = (deps.get(cursor.id) || []).map(id => byId.get(id)).filter(Boolean).sort((a, b) => depth(b.id) - depth(a.id))[0];
      cursor = parent;
    }
    const critical = tasks.filter(t => criticalIds.has(t.id)).map(t => t.task_key);
    const completed = tasks.filter(t => t.status === 'COMPLETED').length;
    const criticalCompleted = tasks.filter(t => criticalIds.has(t.id) && t.status === 'COMPLETED').length;
    const criticalEffort = [...criticalIds].reduce((sum, id) => sum + weight(id), 0);
    const criticalCompletedEffort = [...criticalIds].filter(id => (byId.get(id) as any)?.status === 'COMPLETED').reduce((sum, id) => sum + weight(id), 0);
    const remainingEffort = tasks.filter(t => t.status !== 'COMPLETED').reduce((sum, t) => sum + weight(t.id), 0);
    const atRisk = tasks.some(t => criticalIds.has(t.id) && (t.status === 'BLOCKED' || t.status === 'FAILED'));
    const failed = tasks.some(t => t.status === 'FAILED');
    const blocked = tasks.some(t => t.status === 'BLOCKED');
    const deliveryReady = tasks.length > 0 && completed === tasks.length && criticalCompleted === criticalIds.size && !atRisk;
    const nextReady = tasks.filter(t => t.status === 'READY').map(t => t.task_key);
    return {
      planVersionId, total: tasks.length, completed,
      running: tasks.filter(t => t.status === 'RUNNING').length,
      blocked: tasks.filter(t => t.status === 'BLOCKED').length,
      criticalPath: critical, criticalCompleted,
      percent: criticalEffort && !atRisk ? Math.round((criticalCompletedEffort / criticalEffort) * 100) : 0,
      nextReady, atRisk, deliveryReady, remainingEffort, criticalEffort,
      riskLevel: atRisk || failed ? 'HIGH' : blocked ? 'MEDIUM' : 'LOW',
    };
  }
}

export class SelfCheckService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog, private readonly scheduler: TaskScheduler) {}

  run(): { ok: boolean; issues: string[]; recoveredLeases: number } {
    const issues: string[] = [];
    const fk = this.db.prepare('PRAGMA foreign_key_check').all() as any[];
    if (fk.length) issues.push(`FOREIGN_KEY_VIOLATIONS:${fk.length}`);
    const plans = this.db.prepare("SELECT id,content_hash,snapshot_json FROM plan_versions WHERE status IN ('APPROVED','ACTIVE')").all() as any[];
    for (const p of plans) {
      try {
        if (sha256(canonicalJson(JSON.parse(p.snapshot_json))) !== p.content_hash) issues.push(`PLAN_HASH_MISMATCH:${p.id}`);
      } catch { issues.push(`PLAN_SNAPSHOT_INVALID:${p.id}`); }
    }
    const recoveredLeases = this.scheduler.recoverExpired();
    const unpublished = (this.db.prepare('SELECT COUNT(*) AS n FROM outbox WHERE published_at IS NULL').get() as any).n;
    if (unpublished > 0) issues.push(`UNPUBLISHED_OUTBOX:${unpublished}`);
    const audit = this.audit.verify();
    if (!audit.ok) issues.push(`AUDIT_${audit.reason}`);
    return { ok: issues.length === 0, issues, recoveredLeases };
  }
}
