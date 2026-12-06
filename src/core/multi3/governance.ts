import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { canonicalJson, Multi3Db, now, sha256, transaction } from './db';
import { TaskScheduler } from './tasks';
import { ROLE_PERMISSIONS } from './agents';
import { SecretStore } from './secret-store';
import { scoreAnswers, PASS_ANSWERS, FAIL_ANSWERS } from './exam-definition';

export class ExamService {
  static readonly PASS_ANSWERS = PASS_ANSWERS;
  static readonly FAIL_ANSWERS = FAIL_ANSWERS;
  private readonly keys: SecretStore;
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) { this.keys = new SecretStore(db); }

  record(agentId: string, role: string, answers: Record<string, string>, binding?: { provider?: string; model?: string; modelVersion?: string; expiresAt?: number }): { passed: boolean; credentialId?: string };
  record(agentId: string, role: string, score: number, evidence?: unknown, binding?: { provider?: string; model?: string; modelVersion?: string; expiresAt?: number }): never;
  record(agentId: string, role: string, answers: Record<string, string> | number, binding: { provider?: string; model?: string; modelVersion?: string; expiresAt?: number } = {}): { passed: boolean; credentialId?: string } {
    if (typeof answers === 'number') throw new Error('EXAM_RESULT_UNTRUSTED');
    const scored = scoreAnswers(answers);
    const score = scored.score;
    const passed = score >= 80;
    let credentialId: string | undefined;
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO agent_exams (id,agent_id,role,score,passed,evidence_json,created_at) VALUES (?,?,?,?,?,?,?)')
        .run(crypto.randomUUID(), agentId, role, score, passed ? 1 : 0, JSON.stringify({ exam: 'default-v1', answers, details: scored.details }), now());
      this.db.prepare('UPDATE agents SET exam_status=?,permissions_json=? WHERE id=?').run(passed ? 'PASSED' : 'FAILED', JSON.stringify(passed ? (ROLE_PERMISSIONS[role] || []) : []), agentId);
      if (passed) {
        credentialId = crypto.randomUUID();
        const issuedAt = now();
        const expiresAt = binding.expiresAt ?? issuedAt + 30 * 24 * 60 * 60 * 1000;
        const payload = { credentialId, agentId, provider: binding.provider || 'unspecified', model: binding.model || 'unspecified', modelVersion: binding.modelVersion || 'unspecified', role, scope: role, score, issuedAt, expiresAt };
        const signature = this.keys.hmac('agent-exam', payload, 'exam_hmac_secret');
        this.db.prepare('INSERT INTO exam_credentials (credential_id,agent_id,provider,model,model_version,role,scope,score,issued_at,expires_at,signature,revoked) VALUES (?,?,?,?,?,?,?,?,?,?,?,0)')
          .run(credentialId, agentId, payload.provider, payload.model, payload.modelVersion, role, role, score, issuedAt, expiresAt, signature);
      }
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'AGENT_EXAM_RECORDED', targetType: 'AGENT', targetId: agentId, result: passed ? 'OK' : 'DENIED' });
    });
    return { passed, credentialId };
  }

  verify(credentialId: string, binding: { agentId?: string; role?: string; provider?: string; model?: string; modelVersion?: string } = {}): any {
    const row = this.db.prepare('SELECT * FROM exam_credentials WHERE credential_id=?').get(credentialId) as any;
    if (!row) throw new Error('CREDENTIAL_NOT_FOUND');
    if (row.revoked) throw new Error('CREDENTIAL_REVOKED');
    if (row.expires_at <= now()) throw new Error('CREDENTIAL_EXPIRED');
    if (binding.agentId && binding.agentId !== row.agent_id) throw new Error('CREDENTIAL_BINDING_MISMATCH:agent');
    if (binding.role && binding.role !== row.role) throw new Error('CREDENTIAL_BINDING_MISMATCH:role');
    if (binding.provider && binding.provider !== row.provider) throw new Error('CREDENTIAL_BINDING_MISMATCH:provider');
    if (binding.model && binding.model !== row.model) throw new Error('CREDENTIAL_BINDING_MISMATCH:model');
    if (binding.modelVersion && binding.modelVersion !== row.model_version) throw new Error('CREDENTIAL_BINDING_MISMATCH:version');
    const payload = { credentialId: row.credential_id, agentId: row.agent_id, provider: row.provider, model: row.model, modelVersion: row.model_version, role: row.role, scope: row.scope, score: row.score, issuedAt: row.issued_at, expiresAt: row.expires_at };
    if (!this.keys.verify('agent-exam', payload, row.signature, 'exam_hmac_secret')) throw new Error('CREDENTIAL_SIGNATURE_INVALID');
    return row;
  }

  consume(credentialId: string, agentId: string, binding: { role?: string; provider?: string; model?: string; modelVersion?: string } = {}): any {
    return transaction(this.db, () => {
      const credential = this.verify(credentialId, { agentId, ...binding });
      const result = this.db.prepare('UPDATE exam_credentials SET consumed_at=?,consumed_by=? WHERE credential_id=? AND consumed_at IS NULL').run(now(), agentId, credentialId);
      if (result.changes !== 1) throw new Error('CREDENTIAL_ALREADY_CONSUMED');
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'EXAM_CREDENTIAL_CONSUMED', targetType: 'EXAM_CREDENTIAL', targetId: credentialId, result: 'OK' });
      return credential;
    });
  }

  assertRuntimeIdentity(taskRunId: string, identity: { provider?: string; model?: string; modelVersion?: string }): void {
    if (identity.provider === 'scripted') return; // mechanism-only runtime, never a real Provider
    const row = this.db.prepare('SELECT r.developer_agent_id AS agentId,c.credential_id AS credentialId FROM task_runs r JOIN task_run_credentials c ON c.task_run_id=r.id WHERE r.id=?').get(taskRunId) as any;
    if (!row) throw new Error('RUN_IDENTITY_REQUIRED');
    const credential = this.verify(row.credentialId, { agentId: row.agentId });
    if (!identity.provider || identity.provider === 'unspecified') throw new Error('MODEL_IDENTITY_REQUIRED:provider');
    if (!identity.model || identity.model === 'unspecified') throw new Error('MODEL_IDENTITY_REQUIRED:model');
    if (!identity.modelVersion || identity.modelVersion === 'unspecified') throw new Error('MODEL_IDENTITY_REQUIRED:version');
    if (!credential.provider || credential.provider === 'unspecified' || !credential.model || credential.model === 'unspecified' || !credential.model_version || credential.model_version === 'unspecified') throw new Error('EXAM_CREDENTIAL_INVALID:unspecified-identity');
    if (credential.provider !== identity.provider) throw new Error('MODEL_IDENTITY_MISMATCH:provider');
    if (credential.model !== identity.model) throw new Error('MODEL_IDENTITY_MISMATCH:model');
    if (credential.model_version !== identity.modelVersion) throw new Error('MODEL_IDENTITY_MISMATCH:version');
  }

  revoke(credentialId: string): void {
    this.db.prepare('UPDATE exam_credentials SET revoked=1 WHERE credential_id=?').run(credentialId);
    this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'EXAM_CREDENTIAL_REVOKED', targetType: 'EXAM_CREDENTIAL', targetId: credentialId, result: 'OK' });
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
