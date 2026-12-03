import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { canonicalJson, Multi3Db, now, transaction } from './db';

export interface ApprovalInput {
  approvalId: string;
  bossId: string;
  sessionId: string;
  targetType: string;
  targetId: string;
  targetHash: string;
  purpose: string;
  decision: 'APPROVED' | 'REJECTED';
  nonce: string;
  issuedAt: number;
  expiresAt: number;
  signature: string;
}

export class ApprovalCenter {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  create(input: ApprovalInput): void {
    this.db.prepare(`INSERT INTO boss_approvals
      (approval_id,boss_id,session_id,target_type,target_id,target_hash,purpose,decision,nonce,issued_at,expires_at,signature)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      input.approvalId, input.bossId, input.sessionId, input.targetType, input.targetId, input.targetHash,
      input.purpose, input.decision, input.nonce, input.issuedAt, input.expiresAt, input.signature,
    );
  }

  verify(approvalId: string, expected: { targetType: string; targetId: string; targetHash: string; purpose: string }): any {
    const row = this.db.prepare(`SELECT a.*, b.public_key_pem, b.status AS boss_status,
        s.expires_at AS session_expires, s.revoked_at
        FROM boss_approvals a JOIN boss_identities b ON b.boss_id=a.boss_id
        JOIN boss_sessions s ON s.session_id=a.session_id AND s.boss_id=a.boss_id WHERE a.approval_id=?`).get(approvalId) as any;
    if (!row) throw new Error('APPROVAL_NOT_FOUND');
    if (row.boss_status !== 'ACTIVE') throw new Error('BOSS_REVOKED');
    if (row.revoked_at) throw new Error('SESSION_REVOKED');
    if (row.session_expires < Date.now() || row.expires_at < Date.now()) throw new Error('APPROVAL_EXPIRED');
    if (row.target_type !== expected.targetType || row.target_id !== expected.targetId || row.target_hash !== expected.targetHash || row.purpose !== expected.purpose || row.decision !== 'APPROVED') throw new Error('APPROVAL_BINDING_MISMATCH');
    const payload = {
      approvalId: row.approval_id, bossId: row.boss_id, sessionId: row.session_id,
      targetType: row.target_type, targetId: row.target_id, targetHash: row.target_hash,
      purpose: row.purpose, decision: row.decision, nonce: row.nonce,
      issuedAt: row.issued_at, expiresAt: row.expires_at,
    };
    if (!crypto.verify(null, Buffer.from(canonicalJson(payload)), row.public_key_pem, Buffer.from(row.signature, 'base64'))) throw new Error('SIGNATURE_INVALID');
    return row;
  }

  consume(approvalId: string, expected: { targetType: string; targetId: string; targetHash: string; purpose: string }, onConsumed?: (row: any) => void): void {
    transaction(this.db, () => {
      const row = this.verify(approvalId, expected);
      if (row.consumed_at) throw new Error('APPROVAL_CONSUMED');
      this.db.prepare('UPDATE boss_approvals SET consumed_at=? WHERE approval_id=? AND consumed_at IS NULL').run(now(), approvalId);
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'BOSS', actorId: row.boss_id, action: 'APPROVAL_CONSUMED', targetType: row.target_type, targetId: row.target_id, afterHash: row.target_hash, result: 'OK' });
      this.db.prepare('INSERT INTO outbox (id,aggregate_type,aggregate_id,event_type,payload_json,created_at) VALUES (?,?,?,?,?,?)')
        .run(crypto.randomUUID(), row.target_type, row.target_id, 'APPROVAL_CONSUMED', '{}', now());
      onConsumed?.(row);
    });
  }
}
