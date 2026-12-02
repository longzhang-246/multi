import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';

export type Capability = 'developer' | 'tester' | 'reviewer' | 'documenter';

const ROLE_PERMISSIONS: Record<string, string[]> = {
  developer: ['task.claim', 'task.execute', 'file.write'],
  tester: ['task.claim', 'test.execute'],
  reviewer: ['review.execute'],
  documenter: ['docs.write'],
};

export class AgentProfileService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  save(input: { agentId: string; provider: string; model: string; modelVersion: string; developer: number; tester: number; reviewer: number; documenter: number; role: Capability; reason?: string }): void {
    for (const value of [input.developer, input.tester, input.reviewer, input.documenter]) {
      if (!Number.isInteger(value) || value < 0 || value > 100) throw new Error('SCORE_OUT_OF_RANGE');
    }
    if (!this.db.prepare('SELECT 1 FROM agents WHERE id=?').get(input.agentId)) throw new Error('AGENT_NOT_FOUND');
    if ((input.role === 'developer' && input.developer < 80) || (input.role === 'reviewer' && input.reviewer < 80) || (input.role === 'tester' && input.tester < 80) || (input.role === 'documenter' && input.documenter < 80)) {
      throw new Error(`CAPABILITY_NOT_QUALIFIED:${input.role}`);
    }
    const permissions = ROLE_PERMISSIONS[input.role];
    const examStatus = 'PASSED';
    transaction(this.db, () => {
      this.db.prepare(`INSERT INTO agent_profiles (agent_id,provider,model,model_version,developer_score,tester_score,reviewer_score,documenter_score,role,permissions_json,exam_status,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(agent_id) DO UPDATE SET provider=excluded.provider,model=excluded.model,model_version=excluded.model_version,developer_score=excluded.developer_score,tester_score=excluded.tester_score,reviewer_score=excluded.reviewer_score,documenter_score=excluded.documenter_score,role=excluded.role,permissions_json=excluded.permissions_json,exam_status=excluded.exam_status,updated_at=excluded.updated_at`)
        .run(input.agentId, input.provider, input.model, input.modelVersion, input.developer, input.tester, input.reviewer, input.documenter, input.role, JSON.stringify(permissions), examStatus, now());
      const snapshot = JSON.stringify({ ...input, permissions, examStatus });
      this.db.prepare('INSERT INTO agent_profile_history (id,agent_id,snapshot_json,reason,created_at) VALUES (?,?,?,?,?)').run(crypto.randomUUID(), input.agentId, snapshot, input.reason || 'PROFILE_UPDATED', now());
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'AGENT_PROFILE_UPDATED', targetType: 'AGENT', targetId: input.agentId, afterHash: snapshot, result: 'OK' });
    });
  }

  get(agentId: string): any {
    const row = this.db.prepare('SELECT * FROM agent_profiles WHERE agent_id=?').get(agentId) as any;
    if (!row) throw new Error('PROFILE_NOT_FOUND');
    return { ...row, permissions: JSON.parse(row.permissions_json) };
  }

  can(agentId: string, permission: string): boolean {
    const profile = this.db.prepare('SELECT permissions_json FROM agent_profiles WHERE agent_id=?').get(agentId) as any;
    return !!profile && (JSON.parse(profile.permissions_json) as string[]).includes(permission);
  }

  history(agentId: string): any[] {
    return this.db.prepare('SELECT id,snapshot_json,reason,created_at FROM agent_profile_history WHERE agent_id=? ORDER BY created_at DESC').all(agentId);
  }
}
