import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';

export type ContextState = 'normal' | 'reminder' | 'warning' | 'continuation_ready' | 'unknown';

export interface ContextUsage {
  percent: number | null;
  state: ContextState;
}

export class ContextMonitor {
  evaluate(usedTokens: number | null | undefined, limitTokens: number | null | undefined): ContextUsage {
    if (usedTokens == null || limitTokens == null || limitTokens <= 0) return { percent: null, state: 'unknown' };
    const percent = Math.round((usedTokens / limitTokens) * 1000) / 10;
    const state = percent >= 75 ? 'continuation_ready' : percent >= 70 ? 'warning' : percent >= 65 ? 'reminder' : 'normal';
    return { percent, state };
  }
}

export class ContinuationService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  suggest(sourceTaskId: string, agentId: string, usedTokens: number | null, limitTokens: number | null, snapshot: unknown): { created: boolean; recordId: string; usage: ContextUsage } {
    const usage = new ContextMonitor().evaluate(usedTokens, limitTokens);
    if (usage.state !== 'continuation_ready') throw new Error(`CONTEXT_NOT_READY:${usage.state}`);
    return transaction(this.db, () => {
      const existing = this.db.prepare('SELECT id FROM continuation_records WHERE source_task_id=?').get(sourceTaskId) as any;
      if (existing) return { created: false, recordId: existing.id, usage };
      const recordId = crypto.randomUUID();
      this.db.prepare('INSERT INTO continuation_records (id,source_task_id,agent_id,used_tokens,limit_tokens,percent,status,snapshot_json,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(recordId, sourceTaskId, agentId, usedTokens, limitTokens, usage.percent, 'PENDING', JSON.stringify(snapshot), now());
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'CONTINUATION_CREATED', targetType: 'TASK', targetId: sourceTaskId, result: 'OK' });
      return { created: true, recordId, usage };
    });
  }
}

export interface ExperienceInput {
  agentId: string;
  role: string;
  taskType: string;
  outcome: 'SUCCESS' | 'FAILED' | 'BLOCKED';
  durationMs?: number;
  costUsd?: number;
}

export class ExperienceCenter {
  constructor(private readonly db: Multi3Db) {}

  record(input: ExperienceInput): void {
    this.db.prepare('INSERT INTO agent_experiences (id,agent_id,role,task_type,outcome,duration_ms,cost_usd,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(crypto.randomUUID(), input.agentId, input.role, input.taskType, input.outcome, input.durationMs ?? null, input.costUsd ?? null, now());
  }

  rank(role: string, taskType?: string): Array<{ agentId: string; success: number; failed: number; successRate: number; avgDurationMs: number | null }> {
    const rows = this.db.prepare(`SELECT agent_id, outcome, duration_ms FROM agent_experiences WHERE role=? ${taskType ? 'AND task_type=?' : ''}`).all(...(taskType ? [role, taskType] : [role])) as any[];
    const map = new Map<string, { success: number; failed: number; durations: number[] }>();
    for (const row of rows) {
      if (!map.has(row.agent_id)) map.set(row.agent_id, { success: 0, failed: 0, durations: [] });
      const item = map.get(row.agent_id)!;
      if (row.outcome === 'SUCCESS') item.success++; else item.failed++;
      if (typeof row.duration_ms === 'number') item.durations.push(row.duration_ms);
    }
    return [...map.entries()].map(([agentId, item]) => ({
      agentId, success: item.success, failed: item.failed,
      successRate: item.success + item.failed ? item.success / (item.success + item.failed) : 0,
      avgDurationMs: item.durations.length ? Math.round(item.durations.reduce((a, b) => a + b, 0) / item.durations.length) : null,
    })).sort((a, b) => b.successRate - a.successRate || b.success - a.success || a.agentId.localeCompare(b.agentId));
  }
}
