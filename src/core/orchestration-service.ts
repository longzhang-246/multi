import { EventEmitter } from 'node:events';
import { StateStore, newId, nowIso } from './store';
import { AutonomousOrchestrator, OrchestrationControl, OrchestratorOptions } from './orchestrator';
import { OrchestrationEvent, OrchestrationRun } from './types';

export interface OrchestrationServiceOptions extends Omit<OrchestratorOptions, 'control'> {
  maxDurationMs?: number;
}

interface ActiveRun {
  controller: AbortController;
  paused: boolean;
  timedOut: boolean;
  scheduler?: import('./scheduler').Scheduler;
  pauseWaiters: Array<() => void>;
}

/** 后台 Run 服务：创建即返回 runId，Dashboard 关闭不影响。 */
export class OrchestrationService extends EventEmitter {
  private readonly active = new Map<string, ActiveRun>();

  constructor(
    private readonly store: StateStore,
    private readonly options: OrchestrationServiceOptions,
  ) {
    super();
  }

  recover(): void {
    for (const run of this.store.listOrchestrationRuns()) {
      if (['queued', 'running', 'paused'].includes(run.status)) {
        run.status = 'interrupted';
        run.finishedAt = nowIso();
        run.error = '程序重启时运行未完成；已标记 interrupted，可查询阶段记录';
        run.events.push({
          at: nowIso(),
          stage: 'recover',
          status: 'failed',
          message: run.error,
        });
        this.store.updateOrchestrationRun(run.id, run);
      }
    }
  }

  create(input: {
    projectId: string;
    goal: string;
    options?: Partial<OrchestrationServiceOptions>;
  }): OrchestrationRun {
    const id = newId('orun');
    const run: OrchestrationRun = {
      id,
      projectId: input.projectId,
      goal: input.goal,
      status: 'queued',
      realAi: false,
      createdAt: nowIso(),
      maxDurationMs: input.options?.maxDurationMs ?? this.options.maxDurationMs ?? 10 * 60 * 1000,
      events: [{ at: nowIso(), stage: 'queue', status: 'info', message: '已创建，等待后台执行' }],
    };
    this.store.createOrchestrationRun(run);
    this.emit('event', { runId: id, event: run.events[0] });
    setImmediate(() => void this.execute(run.id, input.options || {}));
    return run;
  }

  get(runId: string): OrchestrationRun | undefined {
    return this.store.getOrchestrationRun(runId);
  }

  list(): OrchestrationRun[] {
    return this.store.listOrchestrationRuns().slice().reverse();
  }

  async pause(runId: string): Promise<OrchestrationRun> {
    const entry = this.active.get(runId);
    const run = this.store.getOrchestrationRun(runId);
    if (!run) throw new Error('运行不存在');
    if (!entry || run.status !== 'running') return run;
    entry.paused = true;
    entry.scheduler?.pause();
    run.status = 'paused';
    run.pausedAt = nowIso();
    this.pushEvent(run, { at: nowIso(), stage: 'control', status: 'paused', message: '已暂停' });
    return run;
  }

  async resume(runId: string): Promise<OrchestrationRun> {
    const entry = this.active.get(runId);
    const run = this.store.getOrchestrationRun(runId);
    if (!run) throw new Error('运行不存在');
    if (!entry || run.status !== 'paused') return run;
    entry.paused = false;
    entry.scheduler?.resume();
    for (const resolve of entry.pauseWaiters.splice(0)) resolve();
    run.status = 'running';
    run.resumedAt = nowIso();
    this.pushEvent(run, { at: nowIso(), stage: 'control', status: 'info', message: '已恢复' });
    return run;
  }

  async cancel(runId: string, reason = 'user-cancelled'): Promise<OrchestrationRun> {
    const entry = this.active.get(runId);
    const run = this.store.getOrchestrationRun(runId);
    if (!run) throw new Error('运行不存在');
    if (entry) {
      entry.controller.abort();
      entry.scheduler?.cancelAll(run.projectId);
      for (const resolve of entry.pauseWaiters.splice(0)) resolve();
    }
    if (!['completed', 'failed', 'cancelled', 'timed_out', 'interrupted'].includes(run.status)) {
      run.status = 'cancelled';
      run.error = reason;
      this.pushEvent(run, { at: nowIso(), stage: 'control', status: 'cancelled', message: reason });
    }
    return run;
  }

  async stop(): Promise<void> {
    for (const runId of [...this.active.keys()]) {
      await this.cancel(runId, 'supervisor-shutdown');
    }
  }

  private pushEvent(run: OrchestrationRun, event: OrchestrationEvent): void {
    run.events.push(event);
    if (run.events.length > 500) run.events.splice(0, run.events.length - 500);
    run.currentStage = event.stage;
    this.store.updateOrchestrationRun(run.id, run);
    this.emit('event', { runId: run.id, event });
  }

  private async execute(runId: string, override: Partial<OrchestrationServiceOptions>): Promise<void> {
    const run = this.store.getOrchestrationRun(runId);
    if (!run) return;
    if (['cancelled', 'timed_out', 'completed', 'interrupted'].includes(run.status)) return;
    const controller = new AbortController();
    const entry: ActiveRun = {
      controller,
      paused: false,
      timedOut: false,
      pauseWaiters: [],
    };
    this.active.set(runId, entry);
    const options = { ...this.options, ...override };
    const control: OrchestrationControl = {
      signal: controller.signal,
      isPaused: () => entry.paused,
      waitIfPaused: () => {
        if (!entry.paused) return Promise.resolve();
        return new Promise<void>((resolve) => entry.pauseWaiters.push(resolve));
      },
      onStage: (stage, status, message, data) => {
        const event: OrchestrationEvent = {
          at: nowIso(),
          stage,
          status: status === 'started' ? 'started' : status === 'completed' ? 'completed' : status === 'failed' ? 'failed' : 'info',
          message,
          data,
        };
        this.pushEvent(run, event);
      },
      onScheduler: (scheduler) => {
        entry.scheduler = scheduler;
        if (entry.paused) scheduler.pause();
      },
    };

    run.status = 'running';
    run.startedAt = nowIso();
    this.store.updateOrchestrationRun(run.id, run);
    const timer = setTimeout(() => {
      entry.timedOut = true;
      this.pushEvent(run, { at: nowIso(), stage: 'timeout', status: 'failed', message: '运行总时限到达' });
      controller.abort();
      entry.scheduler?.cancelAll(run.projectId);
    }, run.maxDurationMs || 10 * 60 * 1000);
    timer.unref();

    try {
      const orchestrator = new AutonomousOrchestrator(this.store, {
        ...options,
        orchestrationId: run.id,
        control,
      });
      const report = await orchestrator.run(run.projectId, run.goal);
      run.realAi = report.realAi;
      run.provider = report.provider;
      run.reportPath = report.reportPath;
      run.reportSummary = {
        ok: report.ok,
        realAi: report.realAi,
        provider: report.provider,
        blockedReason: report.blockedReason,
        tasks: report.tasks.length,
        taskCount: report.tasks.length,
        reviews: report.reviews.length,
        reviewCount: report.reviews.length,
        integration: report.integration,
        parallel: report.parallel,
      };
      if (entry.timedOut) run.status = 'timed_out';
      else if (controller.signal.aborted) run.status = 'cancelled';
      else run.status = report.ok ? 'completed' : 'failed';
      run.error = run.status === 'failed' ? report.blockedReason : undefined;
      run.finishedAt = nowIso();
      this.pushEvent(run, {
        at: nowIso(),
        stage: 'finish',
        status: run.status === 'completed' ? 'completed' : 'failed',
        message: run.status,
        data: run.reportSummary,
      });
    } catch (error) {
      run.status = entry.timedOut ? 'timed_out' : controller.signal.aborted ? 'cancelled' : 'failed';
      run.error = (error as Error).message;
      run.finishedAt = nowIso();
      this.pushEvent(run, { at: nowIso(), stage: 'error', status: 'failed', message: run.error });
    } finally {
      clearTimeout(timer);
      this.active.delete(runId);
      this.store.updateOrchestrationRun(run.id, run);
      this.emit('finished', { runId, run });
    }
  }
}
