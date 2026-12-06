import { recordObjectState, transitionRow } from './state-machine';
import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { canonicalJson, Multi3Db, now, sha256, transaction } from './db';

export interface PlanTaskInput {
  taskKey: string;
  title: string;
  ownerAgentId: string;
  dependsOn: string[];
  acceptance: string[];
  outputArtifacts: string[];
  estimatedEffort?: number;
}

export interface PlanSnapshot {
  projectId: string;
  requirementVersionId: string;
  goal: string;
  tasks: PlanTaskInput[];
  expectedArtifacts: Array<{ path: string; required?: boolean; minSize?: number; sha256?: string }>;
}

export interface ProposedPlan {
  planId: string;
  planVersionId: string;
  version: number;
  contentHash: string;
  snapshot: PlanSnapshot;
}

export class PlanService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  createProject(id: string, name: string, rootPath: string): void {
    this.db.prepare('INSERT INTO projects (id,name,root_path,created_at) VALUES (?,?,?,?)').run(id, name, rootPath, now());
  }

  createRequirement(projectId: string, requirementId: string, text: string): void {
    this.db.prepare('INSERT INTO requirements (id,project_id,original_text,created_at) VALUES (?,?,?,?)').run(requirementId, projectId, text, now());
  }

  freezeRequirement(requirementId: string, versionId: string, content: unknown): { contentHash: string } {
    const contentJson = canonicalJson(content);
    const contentHash = sha256(contentJson);
    transaction(this.db, () => {
      const latest = this.db.prepare('SELECT version FROM requirement_versions WHERE requirement_id=? ORDER BY version DESC LIMIT 1').get(requirementId) as { version?: number } | undefined;
      this.db.prepare('INSERT INTO requirement_versions (id,requirement_id,version,content_hash,content_json,status,created_at) VALUES (?,?,?,?,?,?,?)')
        .run(versionId, requirementId, (latest?.version || 0) + 1, contentHash, contentJson, 'FROZEN', now());
      recordObjectState(this.db, 'Requirement', versionId, 'FROZEN');
      this.audit.append({ projectId: this.projectOfRequirement(requirementId), correlationId: crypto.randomUUID(), actorType: 'BOSS', action: 'REQUIREMENT_FROZEN', targetType: 'REQUIREMENT_VERSION', targetId: versionId, afterHash: contentHash, result: 'OK' });
    });
    return { contentHash };
  }

  addAgent(agent: { id: string; name: string; role: string; examStatus: 'PASSED' | 'FAILED' | 'PENDING'; permissions: string[] }, projectId?: string): void {
    if (agent.examStatus === 'PASSED') throw new Error('DIRECT_PASSED_FORBIDDEN:USE_EXAM_SERVICE');
    this.db.prepare('INSERT INTO agents (id,name,role,exam_status,permissions_json) VALUES (?,?,?,?,?)')
      .run(agent.id, agent.name, agent.role, agent.examStatus, JSON.stringify(agent.permissions));
    if (projectId) this.db.prepare('INSERT INTO project_agents (project_id,agent_id) VALUES (?,?)').run(projectId, agent.id);
  }

  propose(planId: string, snapshot: PlanSnapshot): ProposedPlan {
    const contentHash = sha256(canonicalJson(snapshot));
    return transaction(this.db, () => {
      this.validateSnapshot(snapshot);
      const plan = this.db.prepare('SELECT project_id FROM plans WHERE id=?').get(planId);
      if (plan && plan.project_id !== snapshot.projectId) throw new Error('PLAN_PROJECT_MISMATCH');
      if (!plan) {
        this.db.prepare('INSERT INTO plans (id,project_id,requirement_version_id,created_at) VALUES (?,?,?,?)').run(planId, snapshot.projectId, snapshot.requirementVersionId, now());
      }
      const latest = this.db.prepare('SELECT version FROM plan_versions WHERE plan_id=? ORDER BY version DESC LIMIT 1').get(planId) as { version?: number } | undefined;
      const version = (latest?.version || 0) + 1;
      const planVersionId = `${planId}:v${version}`;
      this.db.prepare('INSERT INTO plan_versions (id,plan_id,version,content_hash,snapshot_json,status,created_at) VALUES (?,?,?,?,?,?,?)')
        .run(planVersionId, planId, version, contentHash, canonicalJson(snapshot), 'PROPOSED', now());
      recordObjectState(this.db, 'Plan', planVersionId, 'PROPOSED');
      for (const task of snapshot.tasks) {
        const taskId = this.taskId(planVersionId, task.taskKey);
        this.db.prepare('INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,estimated_effort) VALUES (?,?,?,?,?,?,?,?)')
          .run(taskId, planVersionId, task.taskKey, task.title, task.ownerAgentId, JSON.stringify(task.acceptance), JSON.stringify(task.outputArtifacts), Math.max(1, Number(task.estimatedEffort || 1)));
      }
      for (const task of snapshot.tasks) {
        for (const dep of task.dependsOn) {
          this.db.prepare('INSERT INTO task_dependencies (task_id,depends_on_task_id) VALUES (?,?)').run(this.taskId(planVersionId, task.taskKey), this.taskId(planVersionId, dep));
        }
      }
      for (const artifact of snapshot.expectedArtifacts) {
        this.db.prepare('INSERT INTO expected_artifacts (id,plan_version_id,path,required,min_size,sha256) VALUES (?,?,?,?,?,?)')
          .run(`${planVersionId}:${artifact.path}`, planVersionId, artifact.path, artifact.required === false ? 0 : 1, artifact.minSize ?? 1, artifact.sha256 ?? null);
      }
      this.audit.append({ projectId: snapshot.projectId, correlationId: crypto.randomUUID(), actorType: 'AI', action: 'PLAN_PROPOSED', targetType: 'PLAN_VERSION', targetId: planVersionId, afterHash: contentHash, result: 'OK' });
      return { planId, planVersionId, version, contentHash, snapshot };
    });
  }

  createApproval(input: {
    approvalId: string; bossId: string; sessionId: string; targetId: string; targetHash: string;
    purpose: string; decision: 'APPROVED' | 'REJECTED'; nonce: string; issuedAt: number; expiresAt: number; signature: string;
  }): void {
    this.db.prepare(`INSERT INTO boss_approvals
      (approval_id,boss_id,session_id,target_type,target_id,target_hash,purpose,decision,nonce,issued_at,expires_at,signature)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      input.approvalId, input.bossId, input.sessionId, 'PLAN', input.targetId, input.targetHash, input.purpose,
      input.decision, input.nonce, input.issuedAt, input.expiresAt, input.signature,
    );
  }

  approve(planVersionId: string, approvalId: string): void {
    transaction(this.db, () => {
      const plan = this.db.prepare('SELECT * FROM plan_versions WHERE id=?').get(planVersionId) as any;
      if (!plan) throw new Error('PLAN_NOT_FOUND');
      if (plan.status !== 'PROPOSED') throw new Error('PLAN_NOT_PROPOSED');
      const approval = this.db.prepare(`SELECT a.*, b.public_key_pem, b.status AS boss_status, s.expires_at AS session_expires, s.revoked_at
        FROM boss_approvals a JOIN boss_identities b ON b.boss_id=a.boss_id JOIN boss_sessions s ON s.session_id=a.session_id
        WHERE a.approval_id=?`).get(approvalId) as any;
      if (!approval) throw new Error('APPROVAL_NOT_FOUND');
      if (approval.consumed_at) throw new Error('APPROVAL_CONSUMED');
      if (approval.boss_status !== 'ACTIVE') throw new Error('BOSS_REVOKED');
      if (approval.revoked_at) throw new Error('SESSION_REVOKED');
      if (approval.session_expires < Date.now() || approval.expires_at < Date.now()) throw new Error('APPROVAL_EXPIRED');
      if (approval.target_type !== 'PLAN' || approval.target_id !== planVersionId || approval.target_hash !== plan.content_hash || approval.purpose !== 'PLAN_APPROVAL' || approval.decision !== 'APPROVED') throw new Error('APPROVAL_BINDING_MISMATCH');
      const payload = {
        approvalId: approval.approval_id, bossId: approval.boss_id, sessionId: approval.session_id,
        targetType: approval.target_type, targetId: approval.target_id, targetHash: approval.target_hash,
        purpose: approval.purpose, decision: approval.decision, nonce: approval.nonce,
        issuedAt: approval.issued_at, expiresAt: approval.expires_at,
      };
      const ok = crypto.verify(null, Buffer.from(canonicalJson(payload)), approval.public_key_pem, Buffer.from(approval.signature, 'base64'));
      if (!ok) throw new Error('SIGNATURE_INVALID');
      this.db.prepare('UPDATE boss_approvals SET consumed_at=? WHERE approval_id=? AND consumed_at IS NULL').run(now(), approvalId);
      this.db.prepare('INSERT INTO plan_approvals (id,plan_version_id,approval_id,expected_hash,created_at) VALUES (?,?,?,?,?)')
        .run(crypto.randomUUID(), planVersionId, approvalId, approval.target_hash, now());
      transitionRow(this.db, 'Plan', 'plan_versions', planVersionId, 'PROPOSED', 'APPROVED');
      this.audit.append({ projectId: this.projectOfPlan(plan.plan_id), correlationId: crypto.randomUUID(), actorType: 'BOSS', actorId: approval.boss_id, action: 'PLAN_APPROVED', targetType: 'PLAN_VERSION', targetId: planVersionId, afterHash: plan.content_hash, result: 'OK' });
      this.db.prepare('INSERT INTO outbox (id,aggregate_type,aggregate_id,event_type,payload_json,created_at) VALUES (?,?,?,?,?,?)')
        .run(crypto.randomUUID(), 'PLAN', planVersionId, 'PLAN_APPROVED', '{}', now());
    });
  }

  activate(planVersionId: string): void {
    transaction(this.db, () => {
      const plan = this.db.prepare('SELECT * FROM plan_versions WHERE id=?').get(planVersionId) as any;
      if (!plan || plan.status !== 'APPROVED') throw new Error('PLAN_NOT_APPROVED');
      const frozen = this.db.prepare('SELECT rv.status FROM plans p JOIN requirement_versions rv ON rv.id=p.requirement_version_id WHERE p.id=?').get(plan.plan_id) as any;
      if (frozen?.status !== 'FROZEN') throw new Error('REQUIREMENT_NOT_FROZEN');
      const approval = this.db.prepare('SELECT expected_hash FROM plan_approvals WHERE plan_version_id=?').get(planVersionId) as any;
      if (!approval || approval.expected_hash !== plan.content_hash) throw new Error('PLAN_APPROVAL_HASH_MISMATCH');
      transitionRow(this.db, 'Plan', 'plan_versions', planVersionId, 'APPROVED', 'ACTIVE');
      this.audit.append({ projectId: this.projectOfPlan(plan.plan_id), correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'PLAN_ACTIVATED', targetType: 'PLAN_VERSION', targetId: planVersionId, afterHash: plan.content_hash, result: 'OK' });
    });
  }

  compare(versionA: string, versionB: string): { added: string[]; removed: string[]; changed: string[]; artifactAdded: string[]; artifactRemoved: string[] } {
    const a = this.db.prepare('SELECT snapshot_json FROM plan_versions WHERE id=?').get(versionA) as any;
    const b = this.db.prepare('SELECT snapshot_json FROM plan_versions WHERE id=?').get(versionB) as any;
    if (!a || !b) throw new Error('PLAN_VERSION_NOT_FOUND');
    const sa = JSON.parse(a.snapshot_json) as PlanSnapshot;
    const sb = JSON.parse(b.snapshot_json) as PlanSnapshot;
    const ma = new Map(sa.tasks.map(t => [t.taskKey, t]));
    const mb = new Map(sb.tasks.map(t => [t.taskKey, t]));
    const added = [...mb.keys()].filter(k => !ma.has(k));
    const removed = [...ma.keys()].filter(k => !mb.has(k));
    const changed = [...ma.keys()].filter(k => mb.has(k) && canonicalJson(ma.get(k)) !== canonicalJson(mb.get(k)));
    const aa = new Set(sa.expectedArtifacts.map(x => x.path));
    const ab = new Set(sb.expectedArtifacts.map(x => x.path));
    return { added, removed, changed, artifactAdded: [...ab].filter(x => !aa.has(x)), artifactRemoved: [...aa].filter(x => !ab.has(x)) };
  }

  restoreAsProposal(planId: string, sourceVersionId: string): ProposedPlan {
    const source = this.db.prepare('SELECT * FROM plan_versions WHERE id=? AND plan_id=?').get(sourceVersionId, planId) as any;
    if (!source) throw new Error('PLAN_VERSION_NOT_FOUND');
    const snapshot = JSON.parse(source.snapshot_json) as PlanSnapshot;
    const proposed = this.propose(planId, snapshot);
    this.audit.append({ projectId: snapshot.projectId, correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'PLAN_RESTORED_AS_PROPOSAL', targetType: 'PLAN_VERSION', targetId: proposed.planVersionId, beforeHash: source.content_hash, afterHash: proposed.contentHash, result: 'OK' });
    return proposed;
  }

  createBoss(bossId: string, publicKeyPem: string): void {
    this.db.prepare('INSERT INTO boss_identities (boss_id,public_key_pem,status,created_at) VALUES (?,?,?,?)').run(bossId, publicKeyPem, 'ACTIVE', now());
  }

  createSession(sessionId: string, bossId: string, expiresAt: number): void {
    this.db.prepare('INSERT INTO boss_sessions (session_id,boss_id,expires_at) VALUES (?,?,?)').run(sessionId, bossId, expiresAt);
  }

  revokeSession(sessionId: string): void {
    this.db.prepare('UPDATE boss_sessions SET revoked_at=? WHERE session_id=?').run(now(), sessionId);
  }

  private validateSnapshot(snapshot: PlanSnapshot): void {
    const req = this.db.prepare(`SELECT v.status,r.project_id FROM requirement_versions v
      JOIN requirements r ON r.id=v.requirement_id WHERE v.id=?`).get(snapshot.requirementVersionId);
    if (!req || req.status !== 'FROZEN') throw new Error('REQUIREMENT_NOT_FROZEN');
    if (req.project_id !== snapshot.projectId) throw new Error('REQUIREMENT_PROJECT_MISMATCH');
    const keys = new Set<string>();
    for (const task of snapshot.tasks) {
      if (keys.has(task.taskKey)) throw new Error(`DUPLICATE_TASK:${task.taskKey}`);
      keys.add(task.taskKey);
      const agent = this.db.prepare('SELECT * FROM agents WHERE id=?').get(task.ownerAgentId) as any;
      if (!agent) throw new Error(`AGENT_NOT_FOUND:${task.ownerAgentId}`);
      if (agent.exam_status !== 'PASSED') throw new Error(`AGENT_NOT_EXAMINED:${task.ownerAgentId}`);
      const member = this.db.prepare('SELECT 1 FROM project_agents WHERE project_id=? AND agent_id=?').get(snapshot.projectId, task.ownerAgentId);
      if (!member) throw new Error(`AGENT_NOT_IN_PROJECT:${task.ownerAgentId}`);
      for (const dep of task.dependsOn) if (!snapshot.tasks.some(t => t.taskKey === dep)) throw new Error(`DEPENDENCY_NOT_FOUND:${dep}`);
      for (const artifact of task.outputArtifacts) if (!artifact.trim()) throw new Error('EMPTY_ARTIFACT');
      if (task.acceptance.length === 0) throw new Error(`NO_ACCEPTANCE:${task.taskKey}`);
    }
    const visiting = new Set<string>(); const visited = new Set<string>();
    const visit = (key: string): void => {
      if (visiting.has(key)) throw new Error(`DAG_CYCLE:${key}`);
      if (visited.has(key)) return;
      visiting.add(key);
      const task = snapshot.tasks.find(t => t.taskKey === key)!;
      for (const dep of task.dependsOn) visit(dep);
      visiting.delete(key); visited.add(key);
    };
    for (const task of snapshot.tasks) visit(task.taskKey);
    if (!snapshot.expectedArtifacts.length) throw new Error('EXPECTED_ARTIFACTS_EMPTY');
    for (const artifact of snapshot.expectedArtifacts) {
      if (!artifact.path || artifact.path.includes('..') || /^[a-zA-Z]:/.test(artifact.path)) throw new Error(`UNSAFE_ARTIFACT_PATH:${artifact.path}`);
    }
  }

  private taskId(planVersionId: string, taskKey: string): string {
    return `${planVersionId}:${taskKey}`;
  }

  private projectOfPlan(planId: string): string | undefined {
    return (this.db.prepare('SELECT project_id FROM plans WHERE id=?').get(planId) as any)?.project_id;
  }

  private projectOfRequirement(requirementId: string): string | undefined {
    return (this.db.prepare('SELECT project_id FROM requirements WHERE id=?').get(requirementId) as any)?.project_id;
  }
}
