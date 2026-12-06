import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';

export interface Reservation {
  id: string;
  pathNorm: string;
  ownerTaskId: string;
  leaseExpiresAt: number;
}

export class FileReservationService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  normalize(root: string, candidate: string): string {
    if (!candidate || path.isAbsolute(candidate) || candidate.includes('\0')) throw new Error('INVALID_PATH');
    const rootReal = fs.realpathSync(root);
    const full = path.resolve(rootReal, candidate);
    if (!(full === rootReal || full.startsWith(rootReal + path.sep))) throw new Error('PATH_ESCAPE');
    let probe = full;
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) throw new Error('PATH_ESCAPE');
      probe = parent;
    }
    const realProbe = fs.realpathSync(probe);
    if (!(realProbe === rootReal || realProbe.startsWith(rootReal + path.sep))) throw new Error('REPARSE_ESCAPE');
    return full.replaceAll('\\', '/').toLowerCase();
  }

  acquire(projectId: string, taskId: string, root: string, candidate: string, leaseMs = 60000): Reservation {
    const pathNorm = this.normalize(root, candidate);
    return transaction(this.db, () => {
      const conflict = this.db.prepare(`SELECT * FROM file_reservations
        WHERE project_id=? AND status='HELD' AND (
          path_norm=? OR path_norm LIKE ? OR ? LIKE path_norm || '/%'
        ) LIMIT 1`).get(projectId, pathNorm, `${pathNorm}/%`, pathNorm) as any;
      if (conflict) throw new Error(`FILE_RESERVED:${conflict.owner_task_id}`);
      const id = crypto.randomUUID();
      this.db.prepare('INSERT INTO file_reservations (id,project_id,path_norm,owner_task_id,status,lease_expires_at,created_at) VALUES (?,?,?,?,?,?,?)')
        .run(id, projectId, pathNorm, taskId, 'HELD', now() + leaseMs, now());
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'FILE_RESERVED', targetType: 'TASK', targetId: taskId, afterHash: pathNorm, result: 'OK' });
      return { id, pathNorm, ownerTaskId: taskId, leaseExpiresAt: now() + leaseMs };
    });
  }

  release(reservationId: string, ownerTaskId: string): void {
    transaction(this.db, () => {
      const row = this.db.prepare('SELECT * FROM file_reservations WHERE id=?').get(reservationId) as any;
      if (!row) throw new Error('RESERVATION_NOT_FOUND');
      if (row.owner_task_id !== ownerTaskId) throw new Error('RESERVATION_OWNER_MISMATCH');
      if (row.status !== 'HELD') throw new Error('RESERVATION_NOT_HELD');
      this.db.prepare("UPDATE file_reservations SET status='RELEASED' WHERE id=?").run(reservationId);
      this.audit.append({ projectId: row.project_id, correlationId: crypto.randomUUID(), actorType: 'SYSTEM', actorId: ownerTaskId, action: 'FILE_RESERVATION_RELEASED', targetType: 'RESERVATION', targetId: reservationId, result: 'OK' });
    });
  }

  recoverExpired(): number {
    return transaction(this.db, () => {
      const rows = this.db.prepare("SELECT * FROM file_reservations WHERE status='HELD' AND lease_expires_at < ?").all(now()) as any[];
      for (const row of rows) {
        this.db.prepare("UPDATE file_reservations SET status='RELEASED' WHERE id=?").run(row.id);
        this.audit.append({ projectId: row.project_id, correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'FILE_RESERVATION_EXPIRED', targetType: 'RESERVATION', targetId: row.id, result: 'OK' });
      }
      return rows.length;
    });
  }
}
