import { recoverRunnerTrees } from './runner-delivery';
import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';
import { TaskScheduler } from './tasks';

export type RecoveryLauncher = (taskId: string, idempotencyKey: string) => Promise<{ code: number | null; stdout: string; stderr: string }>;

export class AutoRecoveryService {
  private timer: NodeJS.Timeout | null = null;
  constructor(
    private readonly db: Multi3Db,
    private readonly audit: AuditLog,
    private readonly scheduler: TaskScheduler,
    private readonly launcher?: RecoveryLauncher,
  ) {}

  runOnce(): { recovered: number; taskIds: string[] } {
    const result=transaction(this.db, () => {
      const expired = this.db.prepare('SELECT task_id FROM task_leases WHERE lease_expires_at <= ?').all(now()) as any[];
      const recovered = this.scheduler.recoverExpired();
      if (recovered > 0) {
        this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'AUTO_RECOVERY_REQUEUE', targetType: 'TASK_LEASE', targetId: 'batch', result: 'OK' });
      }
      return { recovered, taskIds: expired.map(r => r.task_id) };
    });
    recoverRunnerTrees(this.db,this.audit);
    return result;
  }

  async runOnceWithWorker(): Promise<{ recovered: number; taskIds: string[]; launched: number; errors: string[] }> {
    const result = this.runOnce();
    if (!this.launcher || !result.taskIds.length) return { ...result, launched: 0, errors: [] };
    let launched = 0;
    const errors: string[] = [];
    for (const taskId of result.taskIds) {
      try {
        const worker = await this.launcher(taskId, `auto-recovery-${taskId}-${Date.now()}-${crypto.randomUUID()}`);
        if (worker.code === 0) launched++;
        else errors.push(`${taskId}:${worker.code}:${worker.stderr.trim()}`);
      } catch (error) {
        errors.push(`${taskId}:${(error as Error).message}`);
      }
    }
    this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'AUTO_RECOVERY_WORKER_LAUNCH', targetType: 'TASK_LEASE', targetId: 'batch', result: errors.length ? 'FAILED' : 'OK' });
    return { ...result, launched, errors };
  }

  start(intervalMs = 5000): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.runOnceWithWorker().catch(() => { /* next tick retries */ }); }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
