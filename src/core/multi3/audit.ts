import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { canonicalJson, Multi3Db, sha256, transaction } from './db';

export interface AuditInput {
  projectId?: string;
  correlationId: string;
  actorType: 'BOSS' | 'AI' | 'SYSTEM';
  actorId?: string;
  action: string;
  targetType?: string;
  targetId?: string;
  beforeHash?: string;
  afterHash?: string;
  result: 'OK' | 'DENIED' | 'FAILED';
}

export interface AuditEvent extends AuditInput {
  id: string;
  prevHash: string;
  eventHash: string;
  createdAt: number;
}

export class AuditLog {
  private readonly anchorPath: string;

  constructor(private readonly db: Multi3Db, anchorPath: string) {
    this.anchorPath = anchorPath;
  }

  append(input: AuditInput): AuditEvent {
    return transaction(this.db, () => {
      const last = this.db.prepare('SELECT event_hash FROM audit_events ORDER BY created_at DESC, rowid DESC LIMIT 1').get() as { event_hash?: string } | undefined;
      const prevHash = last?.event_hash || 'GENESIS';
      const createdAt = Date.now();
      const id = crypto.randomUUID();
      const body = { ...input, id, prevHash, createdAt };
      const eventHash = sha256(prevHash + '\n' + canonicalJson(body));
      this.db.prepare(`INSERT INTO audit_events
        (id,project_id,correlation_id,actor_type,actor_id,action,target_type,target_id,before_hash,after_hash,result,prev_hash,event_hash,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        id, input.projectId ?? null, input.correlationId, input.actorType, input.actorId ?? null,
        input.action, input.targetType ?? null, input.targetId ?? null,
        input.beforeHash ?? null, input.afterHash ?? null, input.result, prevHash, eventHash, createdAt,
      );
      this.writeAnchor(eventHash);
      return { ...input, id, prevHash, eventHash, createdAt };
    });
  }

  verify(): { ok: boolean; checked: number; reason?: string; lastHash?: string } {
    const rows = this.db.prepare('SELECT * FROM audit_events ORDER BY created_at ASC, rowid ASC').all() as any[];
    let prev = 'GENESIS';
    for (const row of rows) {
      const body = {
        projectId: row.project_id ?? undefined,
        correlationId: row.correlation_id,
        actorType: row.actor_type,
        actorId: row.actor_id ?? undefined,
        action: row.action,
        targetType: row.target_type ?? undefined,
        targetId: row.target_id ?? undefined,
        beforeHash: row.before_hash ?? undefined,
        afterHash: row.after_hash ?? undefined,
        result: row.result,
        id: row.id,
        prevHash: row.prev_hash,
        createdAt: row.created_at,
      };
      const expected = sha256(prev + '\n' + canonicalJson(body));
      if (row.prev_hash !== prev) return { ok: false, checked: rows.length, reason: 'PREV_HASH_MISMATCH' };
      if (row.event_hash !== expected) return { ok: false, checked: rows.length, reason: 'EVENT_HASH_MISMATCH' };
      prev = row.event_hash;
    }
    if (!fs.existsSync(this.anchorPath)) return { ok: false, checked: rows.length, reason: 'ANCHOR_MISSING' };
    const anchor = JSON.parse(fs.readFileSync(this.anchorPath, 'utf8')) as { lastHash?: string };
    if (anchor.lastHash !== prev) return { ok: false, checked: rows.length, reason: 'ANCHOR_MISMATCH', lastHash: prev };
    return { ok: true, checked: rows.length, lastHash: prev };
  }

  private writeAnchor(lastHash: string): void {
    fs.mkdirSync(path.dirname(this.anchorPath), { recursive: true });
    const tmp = `${this.anchorPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ lastHash, updatedAt: Date.now() }), 'utf8');
    fs.renameSync(tmp, this.anchorPath);
  }
}
