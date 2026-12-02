import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';
import { ROLE_PERMISSIONS } from './agents';
import { ExamService } from './governance';

export type Capability = 'developer' | 'tester' | 'reviewer' | 'documenter';

export class AgentProfileService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  save(input: { agentId: string; credentialId: string; reason?: string }): void {
    const exams = new ExamService(this.db, this.audit);
    const credential = exams.verify(input.credentialId, { agentId: input.agentId });
    const role = credential.role as Capability;
    if (!ROLE_PERMISSIONS[role]) throw new Error(`UNKNOWN_ROLE:${role}`);
    if (credential.revoked || credential.expires_at <= now()) throw new Error('CREDENTIAL_NOT_VALID');
    const score = Number(credential.score);
    if (score < 80) throw new Error('EXAM_NOT_PASSED');
    const capabilities: Record<Capability, number> = { developer: 0, tester: 0, reviewer: 0, documenter: 0 };
    capabilities[role] = score;
    const permissions = ROLE_PERMISSIONS[role];
    transaction(this.db, () => {
      const consumed = this.db.prepare("SELECT 1 FROM agent_profile_history WHERE agent_id=? AND json_extract(snapshot_json,'$.credentialId')=?").get(input.agentId, input.credentialId);
      if (consumed) throw new Error('CREDENTIAL_ALREADY_CONSUMED');
      this.db.prepare(`INSERT INTO agent_profiles (agent_id,provider,model,model_version,developer_score,tester_score,reviewer_score,documenter_score,role,permissions_json,exam_status,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(agent_id) DO UPDATE SET provider=excluded.provider,model=excluded.model,model_version=excluded.model_version,developer_score=excluded.developer_score,tester_score=excluded.tester_score,reviewer_score=excluded.reviewer_score,documenter_score=excluded.documenter_score,role=excluded.role,permissions_json=excluded.permissions_json,exam_status=excluded.exam_status,updated_at=excluded.updated_at`)
        .run(input.agentId, credential.provider, credential.model, credential.model_version, capabilities.developer, capabilities.tester, capabilities.reviewer, capabilities.documenter, role, JSON.stringify(permissions), 'PASSED', now());
      this.db.prepare('INSERT INTO agent_profile_history (id,agent_id,snapshot_json,reason,created_at) VALUES (?,?,?,?,?)')
        .run(crypto.randomUUID(), input.agentId, JSON.stringify({ credentialId: input.credentialId, role, score, provider: credential.provider, model: credential.model, modelVersion: credential.model_version, permissions }), input.reason || 'EXAM_CREDENTIAL_BOUND', now());
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'AGENT_PROFILE_UPDATED', targetType: 'AGENT', targetId: input.agentId, afterHash: input.credentialId, result: 'OK' });
    });
  }

  get(agentId: string): any {
    const row = this.db.prepare('SELECT * FROM agent_profiles WHERE agent_id=?').get(agentId) as any;
    if (!row) throw new Error('PROFILE_NOT_FOUND');
    return { ...row, permissions: JSON.parse(row.permissions_json) };
  }

  can(agentId: string, permission: string): boolean {
    return this.permissions(agentId).includes(permission);
  }

  permissions(agentId: string): string[] {
    const credential = this.activeCredential(agentId);
    return credential ? [...(ROLE_PERMISSIONS[credential.role] ?? [])] : [];
  }

  activeCredential(agentId: string): { credentialId: string; role: string } | undefined {
    const profile = this.db.prepare(`SELECT p.*, (
      SELECT json_extract(h.snapshot_json, '$.credentialId') FROM agent_profile_history h
      WHERE h.agent_id=p.agent_id ORDER BY h.rowid DESC LIMIT 1
    ) AS credential_id FROM agent_profiles p JOIN agents a ON a.id=p.agent_id
      WHERE p.agent_id=? AND p.exam_status='PASSED' AND a.exam_status='PASSED'`).get(agentId);
    if (!profile?.credential_id) return;
    try {
      const credential = new ExamService(this.db, this.audit).verify(profile.credential_id, {
        agentId, provider: profile.provider, model: profile.model,
        modelVersion: profile.model_version, role: profile.role,
      });
      if (credential.score >= 80) return { credentialId: credential.credential_id, role: credential.role };
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('CREDENTIAL_')) return;
      throw error;
    }
  }

  history(agentId: string): any[] {
    return this.db.prepare('SELECT id,snapshot_json,reason,created_at FROM agent_profile_history WHERE agent_id=? ORDER BY created_at DESC').all(agentId);
  }
}
