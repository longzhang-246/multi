import fs from 'node:fs';
import os from 'node:os';
import { AuditLog } from './audit';
import { Multi3Db } from './db';

export interface HealthSnapshot {
  ok: boolean;
  database: { ok: boolean; integrity: string };
  audit: { ok: boolean; reason?: string };
  leases: { active: number; expired: number };
  outbox: { pending: number };
  processes: { memoryMb: number; uptimeSec: number };
  runs: { running: number; completed: number; failed: number };
}

export class HealthMonitor {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  snapshot(): HealthSnapshot {
    const integrity = String((this.db.prepare('PRAGMA quick_check').get() as any)?.quick_check || 'unknown');
    const audit = this.audit.verify();
    const leases = {
      active: Number((this.db.prepare("SELECT COUNT(*) AS n FROM task_leases").get() as any).n),
      expired: Number((this.db.prepare('SELECT COUNT(*) AS n FROM task_leases WHERE lease_expires_at < ?').get(Date.now()) as any).n),
    };
    const outbox = { pending: Number((this.db.prepare('SELECT COUNT(*) AS n FROM outbox WHERE published_at IS NULL').get() as any).n) };
    const runs = {
      running: Number((this.db.prepare("SELECT COUNT(*) AS n FROM runtime_runs WHERE status='RUNNING'").get() as any).n),
      completed: Number((this.db.prepare("SELECT COUNT(*) AS n FROM runtime_runs WHERE status='COMPLETED'").get() as any).n),
      failed: Number((this.db.prepare("SELECT COUNT(*) AS n FROM runtime_runs WHERE status='FAILED'").get() as any).n),
    };
    const ok = integrity === 'ok' && audit.ok && leases.expired === 0;
    return { ok, database: { ok: integrity === 'ok', integrity }, audit: { ok: audit.ok, reason: audit.reason }, leases, outbox, runs, processes: { memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024), uptimeSec: Math.round(process.uptime()) } };
  }
}

export interface ProviderStatus {
  id: string;
  available: boolean;
  authenticated: boolean;
  reason?: string;
}

export class ProviderMonitor {
  constructor(private readonly providers: Record<string, () => Promise<ProviderStatus>>) {}

  async snapshot(): Promise<{ ok: boolean; providers: ProviderStatus[] }> {
    const providers: ProviderStatus[] = [];
    for (const [id, health] of Object.entries(this.providers)) {
      try { providers.push({ ...(await health()), id }); }
      catch (error) { providers.push({ id, available: false, authenticated: false, reason: (error as Error).message }); }
    }
    return { ok: providers.every(p => p.available && p.authenticated), providers };
  }
}

export type FaultAction = 'RETRY' | 'PAUSE_PROVIDER' | 'BLOCK_TASK' | 'HANDOFF' | 'ABORT';

export class FaultPolicy {
  decide(input: { code?: string; retryable?: boolean; attempts?: number; maxAttempts?: number }): { action: FaultAction; reason: string } {
    const attempts = input.attempts ?? 0;
    const max = input.maxAttempts ?? 3;
    const code = String(input.code || '').toUpperCase();
    if (code.includes('QUOTA') || code.includes('AUTH')) return { action: 'PAUSE_PROVIDER', reason: 'provider quota/auth unavailable' };
    if (code.includes('TIMEOUT') || code.includes('NETWORK')) return { action: attempts < max ? 'RETRY' : 'BLOCK_TASK', reason: `transient failure attempts=${attempts}/${max}` };
    if (code.includes('CONFLICT') || code.includes('LOCK')) return { action: 'BLOCK_TASK', reason: 'resource conflict requires operator' };
    if (code.includes('PERMISSION') || code.includes('POLICY')) return { action: 'ABORT', reason: 'policy violation is not retryable' };
    if (input.retryable && attempts < max) return { action: 'RETRY', reason: 'retryable provider failure' };
    return { action: 'BLOCK_TASK', reason: 'unclassified failure requires review' };
  }
}
