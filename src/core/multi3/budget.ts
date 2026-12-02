import crypto from 'node:crypto';
import { Multi3Db, now, transaction } from './db';
import { RuntimeSettingsService } from './settings3';

export class BudgetService {
  constructor(private readonly db: Multi3Db) {}

  reserve(projectId: string, idempotencyKey: string, estimatedUsd: number): { reservationId: string; remainingUsd: number } {
    if (!Number.isFinite(estimatedUsd) || estimatedUsd < 0) throw new Error('INVALID_ESTIMATE');
    return transaction(this.db, () => {
      const existing = this.db.prepare('SELECT * FROM budget_reservations WHERE idempotency_key=?').get(idempotencyKey) as any;
      if (existing) return { reservationId: existing.id, remainingUsd: this.remaining(projectId) };
      const settings = new RuntimeSettingsService(this.db).get();
      const projectBudget = Number(settings.projectBudgets[projectId] ?? 0);
      const globalCommitted = Number((this.db.prepare("SELECT COALESCE(SUM(CASE WHEN status='SETTLED' THEN actual_usd ELSE estimated_usd END),0) AS n FROM budget_reservations WHERE status IN ('RESERVED','SETTLED')").get() as any).n);
      const projectCommitted = Number((this.db.prepare("SELECT COALESCE(SUM(CASE WHEN status='SETTLED' THEN actual_usd ELSE estimated_usd END),0) AS n FROM budget_reservations WHERE project_id=? AND status IN ('RESERVED','SETTLED')").get(projectId) as any).n);
      if (settings.globalBudgetUsd > 0 && globalCommitted + estimatedUsd > settings.globalBudgetUsd) throw new Error('GLOBAL_BUDGET_EXCEEDED');
      if (projectBudget > 0 && projectCommitted + estimatedUsd > projectBudget) throw new Error('PROJECT_BUDGET_EXCEEDED');
      const reservationId = crypto.randomUUID();
      this.db.prepare("INSERT INTO budget_reservations (id,project_id,idempotency_key,estimated_usd,status,created_at) VALUES (?,?,?,?,'RESERVED',?)")
        .run(reservationId, projectId, idempotencyKey, estimatedUsd, now());
      return { reservationId, remainingUsd: this.remaining(projectId) };
    });
  }

  settle(reservationId: string, actualUsd: number): void {
    if (!Number.isFinite(actualUsd) || actualUsd < 0) throw new Error('INVALID_ACTUAL_COST');
    const result = this.db.prepare("UPDATE budget_reservations SET status='SETTLED',actual_usd=?,settled_at=? WHERE id=? AND status='RESERVED'").run(actualUsd, now(), reservationId);
    if (result.changes !== 1) throw new Error('RESERVATION_NOT_ACTIVE');
  }

  release(reservationId: string): void {
    const result = this.db.prepare("UPDATE budget_reservations SET status='RELEASED',settled_at=? WHERE id=? AND status='RESERVED'").run(now(), reservationId);
    if (result.changes !== 1) throw new Error('RESERVATION_NOT_ACTIVE');
  }

  usage(projectId: string): { reservedUsd: number; settledUsd: number; remainingUsd: number } {
    const global = this.db.prepare("SELECT COALESCE(SUM(estimated_usd),0) AS reserved, COALESCE(SUM(actual_usd),0) AS settled FROM budget_reservations WHERE project_id=? AND status='RESERVED'").get(projectId) as any;
    const settled = this.db.prepare("SELECT COALESCE(SUM(actual_usd),0) AS n FROM budget_reservations WHERE project_id=? AND status='SETTLED'").get(projectId) as any;
    return { reservedUsd: Number(global.reserved), settledUsd: Number(settled.n), remainingUsd: this.remaining(projectId) };
  }

  remaining(projectId: string): number {
    const settings = new RuntimeSettingsService(this.db).get();
    const committed = Number((this.db.prepare("SELECT COALESCE(SUM(CASE WHEN status='SETTLED' THEN actual_usd ELSE estimated_usd END),0) AS n FROM budget_reservations WHERE status IN ('RESERVED','SETTLED')").get() as any).n);
    const projectCommitted = Number((this.db.prepare("SELECT COALESCE(SUM(CASE WHEN status='SETTLED' THEN actual_usd ELSE estimated_usd END),0) AS n FROM budget_reservations WHERE project_id=? AND status IN ('RESERVED','SETTLED')").get(projectId) as any).n);
    const globalLeft = settings.globalBudgetUsd > 0 ? settings.globalBudgetUsd - committed : Infinity;
    const projectBudget = Number(settings.projectBudgets[projectId] ?? 0);
    const projectLeft = projectBudget > 0 ? projectBudget - projectCommitted : Infinity;
    return Math.max(0, Math.min(globalLeft, projectLeft));
  }
}
