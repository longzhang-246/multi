import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';
import { RuntimeSettingsService } from './settings3';

export class BudgetService {
  constructor(private readonly db: Multi3Db, private readonly audit?: AuditLog) {}

  reserveForTask(taskRunId: string, estimatedUsd: number): { reservationId: string; projectId: string } {
    const projectId = this.projectOfRun(taskRunId);
    const result = this.reserve(projectId, `task-run:${taskRunId}`, estimatedUsd);
    return { reservationId: result.reservationId, projectId };
  }

  projectOfRun(taskRunId: string): string {
    const row = this.db.prepare(`SELECT p.project_id AS projectId FROM task_runs r JOIN plan_tasks t ON t.id=r.task_id JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE r.id=?`).get(taskRunId) as any;
    if (!row?.projectId) throw new Error('TASK_RUN_PROJECT_NOT_FOUND');
    return row.projectId;
  }

  releaseStale(maxAgeMs: number): number {
    const cutoff = now() - maxAgeMs;
    const rows = this.db.prepare("SELECT id FROM budget_reservations WHERE status='RESERVED' AND created_at < ?").all(cutoff) as any[];
    for (const r of rows) {
      this.release(r.id);
      this.audit?.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'BUDGET_RESERVATION_STALE_RELEASED', targetType: 'BUDGET_RESERVATION', targetId: r.id, result: 'OK' });
    }
    return rows.length;
  }

  reserve(projectId: string, idempotencyKey: string, estimatedUsd: number): { reservationId: string; remainingUsd: number } {
    if (!Number.isFinite(estimatedUsd) || estimatedUsd < 0) throw new Error('INVALID_ESTIMATE');
    return transaction(this.db, () => {
      const existing = this.db.prepare('SELECT * FROM budget_reservations WHERE idempotency_key=?').get(idempotencyKey) as any;
      if (existing) {
        if (existing.project_id !== projectId || Number(existing.estimated_usd) !== estimatedUsd) throw new Error('BUDGET_IDEMPOTENCY_MISMATCH');
        return { reservationId: existing.id, remainingUsd: this.remaining(projectId) };
      }
      const settings = new RuntimeSettingsService(this.db).get();
      const status = this.statusFor(projectId, settings);
      if (settings.autoPause && status.paused) throw new Error('BUDGET_PAUSED:' + status.reason);
      const projectBudget = Number(settings.projectBudgets[projectId] ?? 0);
      const globalCommitted = Number((this.db.prepare("SELECT COALESCE(SUM(CASE WHEN status='SETTLED' THEN actual_usd ELSE estimated_usd END),0) AS n FROM budget_reservations WHERE status IN ('RESERVED','SETTLED','UNKNOWN_COST')").get() as any).n);
      const projectCommitted = Number((this.db.prepare("SELECT COALESCE(SUM(CASE WHEN status='SETTLED' THEN actual_usd ELSE estimated_usd END),0) AS n FROM budget_reservations WHERE project_id=? AND status IN ('RESERVED','SETTLED','UNKNOWN_COST')").get(projectId) as any).n);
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
    const existing = this.db.prepare('SELECT status,actual_usd FROM budget_reservations WHERE id=?').get(reservationId) as any;
    if (existing?.status === 'SETTLED') {
      if (Number(existing.actual_usd) === actualUsd) return;
      throw new Error('RESERVATION_ALREADY_SETTLED');
    }
    const result = this.db.prepare("UPDATE budget_reservations SET status='SETTLED',actual_usd=?,settled_at=? WHERE id=? AND status IN ('RESERVED','UNKNOWN_COST')").run(actualUsd, now(), reservationId);
    if (result.changes !== 1) throw new Error('RESERVATION_NOT_ACTIVE');
  }

  markUnknown(reservationId: string): void {
    const result = this.db.prepare("UPDATE budget_reservations SET status='UNKNOWN_COST' WHERE id=? AND status='RESERVED'").run(reservationId);
    if (result.changes !== 1) {
      const existing = this.db.prepare('SELECT status FROM budget_reservations WHERE id=?').get(reservationId) as any;
      if (existing?.status === 'UNKNOWN_COST') return;
      throw new Error('RESERVATION_NOT_ACTIVE');
    }
  }

  release(reservationId: string): void {
    const existing = this.db.prepare('SELECT status FROM budget_reservations WHERE id=?').get(reservationId) as any;
    if (existing?.status === 'RELEASED') return;
    if (existing?.status === 'SETTLED' || existing?.status === 'UNKNOWN_COST') throw new Error('RESERVATION_NOT_ACTIVE');
    const result = this.db.prepare("UPDATE budget_reservations SET status='RELEASED',settled_at=? WHERE id=? AND status='RESERVED'").run(now(), reservationId);
    if (result.changes !== 1) throw new Error('RESERVATION_NOT_ACTIVE');
  }

  status(projectId: string): { paused: boolean; reason: string; remainingUsd: number; globalBudgetUsd: number; projectBudgetUsd: number; reservedUsd: number; settledUsd: number } {
    return this.statusFor(projectId, new RuntimeSettingsService(this.db).get());
  }

  private statusFor(projectId: string, settings: any): { paused: boolean; reason: string; remainingUsd: number; globalBudgetUsd: number; projectBudgetUsd: number; reservedUsd: number; settledUsd: number } {
    const usage = this.usage(projectId);
    const projectBudgetUsd = Number(settings.projectBudgets[projectId] ?? 0);
    const paused = Boolean(settings.autoPause) && ((settings.globalBudgetUsd > 0 && usage.remainingUsd <= 0) || (projectBudgetUsd > 0 && usage.remainingUsd <= 0));
    return { paused, reason: paused ? 'BUDGET_EXHAUSTED' : '', remainingUsd: usage.remainingUsd, globalBudgetUsd: Number(settings.globalBudgetUsd || 0), projectBudgetUsd, reservedUsd: usage.reservedUsd, settledUsd: usage.settledUsd };
  }

  usage(projectId: string): { reservedUsd: number; settledUsd: number; remainingUsd: number } {
    const global = this.db.prepare("SELECT COALESCE(SUM(estimated_usd),0) AS reserved, COALESCE(SUM(actual_usd),0) AS settled FROM budget_reservations WHERE project_id=? AND status='RESERVED'").get(projectId) as any;
    const settled = this.db.prepare("SELECT COALESCE(SUM(actual_usd),0) AS n FROM budget_reservations WHERE project_id=? AND status='SETTLED'").get(projectId) as any;
    return { reservedUsd: Number(global.reserved), settledUsd: Number(settled.n), remainingUsd: this.remaining(projectId) };
  }

  remaining(projectId: string): number {
    const settings = new RuntimeSettingsService(this.db).get();
    const committed = Number((this.db.prepare("SELECT COALESCE(SUM(CASE WHEN status='SETTLED' THEN actual_usd ELSE estimated_usd END),0) AS n FROM budget_reservations WHERE status IN ('RESERVED','SETTLED','UNKNOWN_COST')").get() as any).n);
    const projectCommitted = Number((this.db.prepare("SELECT COALESCE(SUM(CASE WHEN status='SETTLED' THEN actual_usd ELSE estimated_usd END),0) AS n FROM budget_reservations WHERE project_id=? AND status IN ('RESERVED','SETTLED','UNKNOWN_COST')").get(projectId) as any).n);
    const globalLeft = settings.globalBudgetUsd > 0 ? settings.globalBudgetUsd - committed : Infinity;
    const projectBudget = Number(settings.projectBudgets[projectId] ?? 0);
    const projectLeft = projectBudget > 0 ? projectBudget - projectCommitted : Infinity;
    return Math.max(0, Math.min(globalLeft, projectLeft));
  }
}
