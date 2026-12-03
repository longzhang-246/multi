import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';
import { AgentRuntime, RuntimeRequest, RuntimeResult } from './runtime';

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

  async resume(recordId: string, owner: string, idempotencyKey: string, engine: { runOnce(taskId: string, owner: string, idempotencyKey: string, runtime: AgentRuntime, request: RuntimeRequest): Promise<RuntimeResult> }, runtime: AgentRuntime): Promise<RuntimeResult> {
    const prepared = this.prepareResume(recordId);
    const result = await engine.runOnce(prepared.request.taskId, owner, idempotencyKey, runtime, prepared.request);
    this.markResumed(recordId);
    return result;
  }

  prepareResume(recordId: string): { context: any; request: { taskId: string; prompt: string; contextFiles: string[] } } {
    const resolved = this.resolve(recordId);
    const context = resolved.context;
    const prompt = [
      '# Continuation',
      `Original requirement (immutable): ${context.originalRequirement.originalText}`,
      `Plan: ${context.plan.planVersionId} status=${context.plan.status}`,
      `Task: ${context.task.id} ${context.task.taskKey} ${context.task.title} status=${context.task.status}`,
      `Completed: ${context.completedSteps.map((x: any) => x.taskKey).join(', ') || 'none'}`,
      `Pending: ${context.pendingSteps.map((x: any) => `${x.taskKey}(${x.ownerAgentId})`).join(', ') || 'none'}`,
      `Files: ${context.files.map((x: any) => x.path).join(', ') || 'none'}`,
      'Continue the pending work. Do not change the original requirement or approved plan.',
    ].join('\n');
    return { context, request: { taskId: context.task.id, prompt, contextFiles: context.files.map((x: any) => x.path) } };
  }

  markResumed(recordId: string): void {
    const result = this.db.prepare("UPDATE continuation_records SET status='RESUMED' WHERE id=? AND status='READY'").run(recordId);
    if (result.changes !== 1) throw new Error('CONTINUATION_NOT_READY');
    this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'CONTINUATION_RESUMED', targetType: 'TASK', targetId: recordId, result: 'OK' });
  }

  resolve(recordId: string): { context: any; alreadyReady: boolean } {
    return transaction(this.db, () => {
      const record = this.db.prepare('SELECT * FROM continuation_records WHERE id=?').get(recordId) as any;
      if (!record) throw new Error('CONTINUATION_NOT_FOUND');
      const existing = this.db.prepare('SELECT context_json FROM continuation_contexts WHERE record_id=?').get(recordId) as any;
      if (existing) return { context: JSON.parse(existing.context_json), alreadyReady: true };
      const task = this.db.prepare('SELECT t.*,v.id AS planVersionId,v.plan_id AS planId,p.project_id AS projectId,v.status AS planStatus FROM plan_tasks t JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE t.id=?').get(record.source_task_id) as any;
      if (!task) throw new Error('CONTINUATION_SOURCE_TASK_NOT_FOUND');
      const requirement = this.db.prepare('SELECT r.id,r.original_text AS originalText,v.id AS requirementVersionId,v.content_hash AS contentHash,v.status FROM requirements r JOIN requirement_versions v ON v.requirement_id=r.id JOIN plans p ON p.requirement_version_id=v.id WHERE p.id=?').get(task.planId) as any;
      if (!requirement) throw new Error('CONTINUATION_REQUIREMENT_NOT_FOUND');
      const completed = this.db.prepare("SELECT t.id,t.task_key AS taskKey,t.title FROM plan_tasks t WHERE t.plan_version_id=? AND t.status='COMPLETED' ORDER BY t.task_key").all(task.planVersionId) as any[];
      const pending = this.db.prepare("SELECT t.id,t.task_key AS taskKey,t.title,t.owner_agent_id AS ownerAgentId FROM plan_tasks t WHERE t.plan_version_id=? AND t.status<>'COMPLETED' ORDER BY t.task_key").all(task.planVersionId) as any[];
      const files = this.db.prepare("SELECT a.path,a.sha256 FROM actual_artifacts a JOIN deliveries d ON d.id=a.delivery_id WHERE d.project_id=? ORDER BY a.path").all(task.projectId) as any[];
      const context = {
        version: 1,
        originalRequirement: requirement,
        plan: { planId: task.planId, planVersionId: task.planVersionId, status: task.planStatus },
        task: { id: task.id, taskKey: task.task_key, title: task.title, ownerAgentId: task.owner_agent_id, status: task.status },
        completedSteps: completed,
        pendingSteps: pending,
        files,
        previousSnapshot: JSON.parse(record.snapshot_json),
      };
      this.db.prepare('INSERT INTO continuation_contexts (record_id,context_json,created_at) VALUES (?,?,?)').run(recordId, JSON.stringify(context), now());
      this.db.prepare("UPDATE continuation_records SET status='READY' WHERE id=? AND status='PENDING'").run(recordId);
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'SYSTEM', action: 'CONTINUATION_READY', targetType: 'TASK', targetId: record.source_task_id, result: 'OK' });
      return { context, alreadyReady: false };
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
