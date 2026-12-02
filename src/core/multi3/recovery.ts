import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db } from './db';
import { SelfCheckService } from './governance';
import { FileReservationService } from './reservations';
import { BudgetService } from './budget';
import { TaskScheduler } from './tasks';

export class StartupRecoveryService {
  private readonly selfcheck: SelfCheckService;

  constructor(
    private readonly db: Multi3Db,
    private readonly audit: AuditLog,
    private readonly scheduler: TaskScheduler,
    private readonly reservations: FileReservationService,
  ) {
    this.selfcheck = new SelfCheckService(db, audit, scheduler);
  }

  run(): { ok: boolean; issues: string[]; recoveredLeases: number; recoveredReservations: number; releasedBudgetReservations: number; pendingOutbox: number } {
    const check = this.selfcheck.run();
    const recoveredReservations = this.reservations.recoverExpired();
    const releasedBudgetReservations = new BudgetService(this.db, this.audit).releaseStale(24 * 60 * 60 * 1000);
    const pendingOutbox = Number((this.db.prepare('SELECT COUNT(*) AS n FROM outbox WHERE published_at IS NULL').get() as any).n);
    const issues = [...check.issues.filter(i => !i.startsWith('UNPUBLISHED_OUTBOX'))];
    if (pendingOutbox > 0) issues.push(`UNPUBLISHED_OUTBOX:${pendingOutbox}`);
    this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'STARTUP_RECOVERY', targetType: 'SYSTEM', targetId: 'startup', result: issues.length ? 'DENIED' : 'OK' });
    return { ok: issues.length === 0, issues, recoveredLeases: check.recoveredLeases, recoveredReservations, releasedBudgetReservations, pendingOutbox };
  }
}
