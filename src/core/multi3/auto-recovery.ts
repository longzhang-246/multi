import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';
import { TaskScheduler } from './tasks';

export class AutoRecoveryService {
  private timer: NodeJS.Timeout | null = null;
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog, private readonly scheduler: TaskScheduler) {}

  runOnce(): { recovered: number; taskIds: string[] } {
    return transaction(this.db, () => {
      const expired = this.db.prepare('SELECT task_id FROM task_leases WHERE lease_expires_at <= ?').all(now()) as any[];
      const recovered = this.scheduler.recoverExpired();
      if (recovered > 0) {
        this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'AUTO_RECOVERY_REQUEUE', targetType: 'TASK_LEASE', targetId: 'batch', result: 'OK' });
      }
      return { recovered, taskIds: expired.map(r => r.task_id) };
    });
  }

  start(intervalMs = 5000): void {
    if (this.timer) return;
    this.timer = setInterval(() => { try { this.runOnce(); } catch { /* next tick retries */ } }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
