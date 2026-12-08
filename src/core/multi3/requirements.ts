import { recordObjectState, transitionRow } from './state-machine';
import crypto from 'node:crypto';
import { ApprovalCenter } from './approvals';
import { AuditLog } from './audit';
import { canonicalJson, Multi3Db, now, sha256, transaction } from './db';

export class RequirementsService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog, private readonly approvals: ApprovalCenter) {}

  create(projectId: string, text: string, createdBy = 'BOSS'): { id: string } {
    if (!text.trim()) throw new Error('REQUIREMENT_TEXT_REQUIRED');
    if (!this.db.prepare('SELECT 1 FROM projects WHERE id=?').get(projectId)) throw new Error('PROJECT_NOT_FOUND');
    // 每个项目只保留一条需求：已存在就直接复用，不重复插入（需求本身不可改）
    const existing = this.db.prepare('SELECT id FROM requirements WHERE project_id=? ORDER BY created_at ASC LIMIT 1').get(projectId) as any;
    if (existing) {
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: createdBy === 'BOSS' ? 'BOSS' : 'AI', actorId: createdBy, action: 'REQUIREMENT_REUSED', targetType: 'REQUIREMENT', targetId: existing.id, result: 'OK' });
      return { id: existing.id };
    }
    const id = crypto.randomUUID();
    this.db.prepare('INSERT INTO requirements (id,project_id,original_text,created_at) VALUES (?,?,?,?)').run(id, projectId, text, now());
    // 首条需求自动冻结为基线，后续 AI 不得擅改
    try {
      const contentJson = canonicalJson({ text });
      const contentHash = sha256(contentJson);
      const versionId = crypto.randomUUID();
      this.db.prepare('INSERT INTO requirement_versions (id,requirement_id,version,content_hash,content_json,status,created_at) VALUES (?,?,?,?,?,?,?)')
        .run(versionId, id, 1, contentHash, contentJson, 'FROZEN', now());
      recordObjectState(this.db, 'Requirement', versionId, 'FROZEN');
    } catch { /* 冻结失败不阻塞创建 */ }
    this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: createdBy === 'BOSS' ? 'BOSS' : 'AI', actorId: createdBy, action: 'REQUIREMENT_CREATED', targetType: 'REQUIREMENT', targetId: id, result: 'OK' });
    return { id };
  }

  list(projectId: string): any[] {
    return this.db.prepare('SELECT id,project_id,original_text,created_at FROM requirements WHERE project_id=? ORDER BY created_at DESC').all(projectId);
  }

  get(requirementId: string): any {
    const requirement = this.db.prepare('SELECT * FROM requirements WHERE id=?').get(requirementId) as any;
    if (!requirement) throw new Error('REQUIREMENT_NOT_FOUND');
    return requirement;
  }

  versions(requirementId: string): any[] {
    return this.db.prepare('SELECT id,version,content_hash,content_json,status,created_at FROM requirement_versions WHERE requirement_id=? ORDER BY version DESC').all(requirementId);
  }

  changes(requirementId: string): any[] {
    return this.db.prepare('SELECT id,requested_by,reason,proposed_json,proposed_hash,status,decided_by,created_at,decided_at FROM requirement_change_requests WHERE requirement_id=? ORDER BY created_at DESC').all(requirementId);
  }

  freeze(requirementId: string, versionId: string, content: unknown, approvalId: string): { contentHash: string } {
    const contentJson = canonicalJson(content);
    const contentHash = sha256(contentJson);
    transaction(this.db, () => {
      if (!this.db.prepare('SELECT 1 FROM requirements WHERE id=?').get(requirementId)) throw new Error('REQUIREMENT_NOT_FOUND');
      const current = this.db.prepare("SELECT id FROM requirement_versions WHERE requirement_id=? AND status='FROZEN'").get(requirementId);
      if (current) throw new Error('REQUIREMENT_ALREADY_FROZEN');
      this.approvals.consume(approvalId, { targetType: 'REQUIREMENT', targetId: versionId, targetHash: contentHash, purpose: 'REQUIREMENT_FREEZE' }, (boss) => {
        const latest = this.db.prepare('SELECT MAX(version) AS v FROM requirement_versions WHERE requirement_id=?').get(requirementId) as any;
        this.db.prepare('INSERT INTO requirement_versions (id,requirement_id,version,content_hash,content_json,status,created_at) VALUES (?,?,?,?,?,?,?)')
          .run(versionId, requirementId, Number(latest?.v || 0) + 1, contentHash, contentJson, 'FROZEN', now());
        recordObjectState(this.db, 'Requirement', versionId, 'FROZEN');
        this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'BOSS', actorId: boss.boss_id, action: 'REQUIREMENT_FROZEN', targetType: 'REQUIREMENT_VERSION', targetId: versionId, afterHash: contentHash, result: 'OK' });
      });
    });
    return { contentHash };
  }

  createChange(requirementId: string, requestedBy: string, reason: string, proposed: unknown): { id: string; proposedHash: string } {
    if (!reason.trim()) throw new Error('CHANGE_REASON_REQUIRED');
    if (!this.db.prepare('SELECT 1 FROM requirements WHERE id=?').get(requirementId)) throw new Error('REQUIREMENT_NOT_FOUND');
    const id = crypto.randomUUID();
    const proposedHash = sha256(canonicalJson(proposed));
    this.db.prepare('INSERT INTO requirement_change_requests (id,requirement_id,requested_by,reason,proposed_json,proposed_hash,status,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, requirementId, requestedBy, reason, canonicalJson(proposed), proposedHash, 'PENDING', now());
    this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'AI', actorId: requestedBy, action: 'REQUIREMENT_CHANGE_REQUESTED', targetType: 'REQUIREMENT_CHANGE', targetId: id, afterHash: proposedHash, result: 'OK' });
    return { id, proposedHash };
  }

  approve(changeId: string, approvalId: string): { newVersionId: string } {
    return transaction(this.db, () => {
      const change = this.db.prepare('SELECT * FROM requirement_change_requests WHERE id=?').get(changeId) as any;
      if (!change) throw new Error('CHANGE_NOT_FOUND');
      if (change.status !== 'PENDING') throw new Error('CHANGE_NOT_PENDING');
      let newVersionId = '';
      this.approvals.consume(approvalId, { targetType: 'CHANGE_REQUEST', targetId: changeId, targetHash: change.proposed_hash, purpose: 'REQUIREMENT_CHANGE' }, (boss) => {
        const current = this.db.prepare("SELECT * FROM requirement_versions WHERE requirement_id=? AND status='FROZEN'").get(change.requirement_id) as any;
        if (!current) throw new Error('NO_FROZEN_REQUIREMENT');
        const nextVersion = Number((this.db.prepare('SELECT MAX(version) AS v FROM requirement_versions WHERE requirement_id=?').get(change.requirement_id) as any).v) + 1;
        transitionRow(this.db, 'Requirement', 'requirement_versions', current.id, 'FROZEN', 'SUPERSEDED');
        newVersionId = crypto.randomUUID();
        this.db.prepare('INSERT INTO requirement_versions (id,requirement_id,version,content_hash,content_json,status,created_at) VALUES (?,?,?,?,?,?,?)')
          .run(newVersionId, change.requirement_id, nextVersion, change.proposed_hash, change.proposed_json, 'FROZEN', now());
        recordObjectState(this.db, 'Requirement', newVersionId, 'FROZEN');
        this.db.prepare("UPDATE requirement_change_requests SET status='APPROVED',decided_by=?,decided_at=? WHERE id=?").run(boss.boss_id, now(), changeId);
        this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'BOSS', actorId: boss.boss_id, action: 'REQUIREMENT_CHANGE_APPROVED', targetType: 'REQUIREMENT_CHANGE', targetId: changeId, beforeHash: current.content_hash, afterHash: change.proposed_hash, result: 'OK' });
      });
      return { newVersionId };
    });
  }

  reject(changeId: string, decidedBy: string, reason: string): void {
    transaction(this.db, () => {
      const change = this.db.prepare('SELECT * FROM requirement_change_requests WHERE id=?').get(changeId) as any;
      if (!change || change.status !== 'PENDING') throw new Error('CHANGE_NOT_PENDING');
      this.db.prepare("UPDATE requirement_change_requests SET status='REJECTED',decided_by=?,decided_at=? WHERE id=?").run(decidedBy, now(), changeId);
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'BOSS', actorId: decidedBy, action: 'REQUIREMENT_CHANGE_REJECTED', targetType: 'REQUIREMENT_CHANGE', targetId: changeId, result: 'DENIED' });
    });
  }

  diff(versionA: string, versionB: string): { changed: boolean; before: unknown; after: unknown } {
    const a = this.db.prepare('SELECT content_json FROM requirement_versions WHERE id=?').get(versionA) as any;
    const b = this.db.prepare('SELECT content_json FROM requirement_versions WHERE id=?').get(versionB) as any;
    if (!a || !b) throw new Error('REQUIREMENT_VERSION_NOT_FOUND');
    return { changed: a.content_json !== b.content_json, before: JSON.parse(a.content_json), after: JSON.parse(b.content_json) };
  }
}

export class BrainService {
  constructor(private readonly plans: any) {}

  propose(planId: string, requirementVersionId: string, snapshot: any): any {
    if (snapshot.requirementVersionId !== requirementVersionId) throw new Error('BRAIN_REQUIREMENT_MISMATCH');
    // The brain may only propose. Approval/activation remain PlanService/BOSS operations.
    return this.plans.propose(planId, snapshot);
  }
}
