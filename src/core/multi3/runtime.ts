import crypto from 'node:crypto';
import { Multi3Db, now, transaction } from './db';
import { RuntimeSettingsService } from './settings3';
import { BudgetService } from './budget';
import { ModelPricingService } from './pricing';
import { ExamService } from './governance';
import { recordObjectState, transitionRow } from './state-machine';

export interface RuntimeRequest {
  taskId: string;
  prompt: string;
  contextFiles?: string[];
  timeoutMs?: number;
  estimatedUsd?: number;
  modelVersion?: string;
  signal?: AbortSignal;
}

export interface RuntimeResult {
  text: string;
  files?: string[];
  usage?: { inputTokens?: number; outputTokens?: number; cachedTokens?: number };
  costUsd?: number;
}

export interface AgentRuntime {
  readonly id: string;
  readonly provider?: string;
  readonly model?: string;
  readonly modelVersion?: string;
  run(request: RuntimeRequest, signal: AbortSignal): Promise<RuntimeResult>;
}

export class ScriptedRuntime implements AgentRuntime {
  readonly id = 'scripted';
  readonly provider = 'scripted';
  readonly model = 'deterministic';
  constructor(private readonly behavior: 'ok' | 'hang' | 'fail' = 'ok') {}
  async run(request: RuntimeRequest, signal: AbortSignal): Promise<RuntimeResult> {
    if (this.behavior === 'fail') throw new Error('SCRIPTED_FAILURE');
    if (this.behavior === 'hang') await new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('RUNTIME_TIMEOUT')), { once: true }); });
    return { text: `completed:${request.taskId}` };
  }
}

export class RuntimeExecutor {
  constructor(private readonly db: Multi3Db) {}

  async execute(taskRunId: string, runtime: AgentRuntime, request: RuntimeRequest): Promise<RuntimeResult> {
    const timeoutMs = request.timeoutMs ?? new RuntimeSettingsService(this.db).get().timeoutMs;
    const runId = crypto.randomUUID();
    if (runtime.provider !== 'scripted') {
      if (!runtime.provider || runtime.provider === 'unspecified' || !runtime.model || runtime.model === 'unspecified') throw new Error('MODEL_IDENTITY_REQUIRED');
      if (!(runtime.modelVersion || request.modelVersion) || (runtime.modelVersion || request.modelVersion) === 'unspecified') throw new Error('MODEL_IDENTITY_REQUIRED:version');
    }
    new ExamService(this.db, { append: () => {} } as any).assertRuntimeIdentity(taskRunId, { provider: runtime.provider, model: runtime.model, modelVersion: runtime.modelVersion || request.modelVersion });
    const budget = new BudgetService(this.db);
    let reservation: { reservationId: string; projectId: string } | undefined;
    if (request.estimatedUsd && request.estimatedUsd > 0) reservation = budget.reserveForTask(taskRunId, request.estimatedUsd);
    const controller = new AbortController();
    const externalAbort = () => controller.abort();
    if (request.signal) { if (request.signal.aborted) controller.abort(); else request.signal.addEventListener('abort', externalAbort, { once: true }); }
    const abortError = () => request.signal?.aborted ? new Error('RUNTIME_CANCELLED') : new Error('RUNTIME_TIMEOUT');
    this.db.prepare('INSERT INTO runtime_runs (id,task_run_id,runtime_id,provider,model,status,started_at) VALUES (?,?,?,?,?,?,?)')
      .run(runId, taskRunId, runtime.id, runtime.provider ?? null, runtime.model ?? null, 'RUNNING', now());
    recordObjectState(this.db, 'RuntimeRun', runId, 'RUNNING');
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const result = await Promise.race([
        runtime.run(request, controller.signal),
        new Promise<RuntimeResult>((_, reject) => {
          controller.signal.addEventListener('abort', () => reject(abortError()), { once: true });
        }),
      ]);
      transaction(this.db, () => {
        transitionRow(this.db, 'RuntimeRun', 'runtime_runs', runId, 'RUNNING', 'COMPLETED', 'ended_at=?,result_json=?', [now(), JSON.stringify(result)]);
      });
      const computedCost = result.costUsd ?? new ModelPricingService(this.db).cost(runtime.provider || 'unknown', runtime.model || 'unknown', result.usage || {}, request.modelVersion || 'unspecified');
      if (reservation && computedCost !== undefined) budget.settle(reservation.reservationId, computedCost);
      else if (reservation) budget.markUnknown(reservation.reservationId);
      return result;
    } catch (error) {
      transaction(this.db, () => {
        const cancelled = (error as Error).message === 'RUNTIME_CANCELLED';
        transitionRow(this.db, 'RuntimeRun', 'runtime_runs', runId, 'RUNNING', cancelled ? 'CANCELLED' : 'FAILED', 'ended_at=?,error_code=?', [now(), (error as Error).message]);
      });
      if (reservation) budget.markUnknown(reservation.reservationId);
      throw error;
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', externalAbort);
    }
  }
}

export class OutboxPublisher {
  constructor(private readonly db: Multi3Db) {}

  publish(handler: (row: any) => void): number {
    return transaction(this.db, () => {
      const rows = this.db.prepare('SELECT * FROM outbox WHERE published_at IS NULL ORDER BY created_at ASC LIMIT 100').all() as any[];
      for (const row of rows) {
        handler(row);
        this.db.prepare('UPDATE outbox SET published_at=? WHERE id=? AND published_at IS NULL').run(now(), row.id);
      }
      return rows.length;
    });
  }
}
