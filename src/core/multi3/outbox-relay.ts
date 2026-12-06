import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';

export class OutboxRelay {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  run(handler: (row: any) => void, maxAttempts = 3): { published: number; retried: number; deadLettered: number } {
    return transaction(this.db, () => {
      const dead = new Set((this.db.prepare('SELECT outbox_id FROM outbox_dead_letters').all() as any[]).map(r => r.outbox_id));
      const rows = this.db.prepare('SELECT * FROM outbox WHERE published_at IS NULL ORDER BY created_at ASC LIMIT 100').all() as any[];
      let published = 0; let retried = 0; let deadLettered = 0;
      for (const row of rows) {
        if (dead.has(row.id)) continue;
        const attempts = Number((this.db.prepare('SELECT COUNT(*) AS n FROM outbox_attempts WHERE outbox_id=?').get(row.id) as any).n);
        try {
          handler(row);
          this.db.prepare('UPDATE outbox SET published_at=? WHERE id=? AND published_at IS NULL').run(now(), row.id);
          this.db.prepare('INSERT INTO outbox_attempts (id,outbox_id,attempt,status,error,created_at) VALUES (?,?,?,?,?,?)').run(crypto.randomUUID(), row.id, attempts + 1, 'PUBLISHED', null, now());
          published++;
        } catch (error) {
          retried++;
          const message = (error as Error).message;
          this.db.prepare('INSERT INTO outbox_attempts (id,outbox_id,attempt,status,error,created_at) VALUES (?,?,?,?,?,?)').run(crypto.randomUUID(), row.id, attempts + 1, 'FAILED', message, now());
          if (attempts + 1 >= maxAttempts) {
            this.db.prepare('INSERT OR REPLACE INTO outbox_dead_letters (outbox_id,reason,created_at) VALUES (?,?,?)').run(row.id, message, now());
            this.db.prepare('UPDATE outbox SET published_at=? WHERE id=?').run(now(), row.id);
            deadLettered++;
            this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'OUTBOX_DEAD_LETTER', targetType: 'OUTBOX', targetId: row.id, result: 'FAILED' });
          }
        }
      }
      return { published, retried, deadLettered };
    });
  }
}
