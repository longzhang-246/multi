import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { StateStore, newId, nowIso } from './store';
import { AutonomousOrchestrator, OrchestrationControl, OrchestratorOptions } from './orchestrator';
import { OrchestrationEvent, OrchestrationRun } from './types';
import { WorkerRegistry } from './worker/worker-registry';
import { isTerminal } from './state-machine';
import { WorkspaceManager } from './workspace';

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
  private readonly runOptions = new Map<string, Partial<OrchestrationServiceOptions>>();
  private modelRegistry?: import('./model-registry').ModelRegistry;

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

  setModelRegistry(registry: import('./model-registry').ModelRegistry): void {
    this.modelRegistry = registry;
  }

  create(input: {
    projectId: string;
    goal: string;
    options?: Partial<OrchestrationServiceOptions>;
    defer?: boolean;
    priority?: number;
    manualPlanId?: string;
    manualPlanVersion?: number;
  }): OrchestrationRun {
    const effectiveOptions = {
      ...(input.options || {}),
      ...(this.modelRegistry ? { registry: this.modelRegistry } : {}),
    };
    const id = newId('orun');    const run: OrchestrationRun = {
      id,
      projectId: input.projectId,
      goal: input.goal,
      manualPlanId: input.manualPlanId,
      manualPlanVersion: input.manualPlanVersion,
      status: 'queued',
      realAi: false,
      createdAt: nowIso(),
      maxDurationMs: input.options?.maxDurationMs ?? this.options.maxDurationMs ?? 10 * 60 * 1000,
      plannerMode: input.options?.plannerMode || this.options.plannerMode || 'rules',
      reviewerMode: input.options?.reviewerMode || this.options.reviewerMode || 'deterministic',
      allowScripted: input.options?.allowScriptedForTests === true,
      providerOverride: input.options?.providerOverride,
      events: [{ seq: 1, at: nowIso(), stage: 'queue', status: 'info', message: '已创建，等待后台执行' }],
      lastEventSeq: 1,
    };
    (run as OrchestrationRun & { priority?: number }).priority = input.priority ?? 0;
    this.store.createOrchestrationRun(run);
    this.runOptions.set(id, { ...effectiveOptions });
    this.emit('event', { runId: id, event: run.events[0] });
    if (!input.defer) setImmediate(() => void this.execute(run.id, effectiveOptions, 'run'));
    return run;
  }

  /** 队列模式启动一个已存在的 queued Run。 */
  start(runId: string): OrchestrationRun | undefined {
    const run = this.store.getOrchestrationRun(runId);
    if (!run || run.status !== 'queued' || this.active.has(runId)) return run;
    const options = this.runOptions.get(runId) || this.options;
    setImmediate(() => void this.execute(runId, options, 'run'));
    return run;
  }

  activeCount(): number {
    return this.active.size;
  }

  get(runId: string): OrchestrationRun | undefined {
    return this.store.getOrchestrationRun(runId);
  }

  list(): OrchestrationRun[] {
    return this.store.listOrchestrationRuns().slice().reverse();
  }

  private async controlWorkers(runId: string, action: 'pause' | 'resume', taskId?: string): Promise<void> {
    const workers = new WorkerRegistry(this.options.runsDir || path.join(this.options.baseDir || process.cwd(), 'runs'));
    const deadline = Date.now() + 16000;
    for (;;) {
      const scheduler = this.active.get(runId)?.scheduler;
      const active = workers.list().filter((worker) => worker.orchestrationId === runId && !scheduler?.isCancelling(worker.taskId) &&
        (!taskId || worker.taskId === taskId) && (taskId || !this.store.getTask(worker.taskId)?.manualPaused));
      await Promise.all(active.filter((worker) => worker.status === (action === 'pause' ? 'running' : 'paused'))
        .map((worker) => workers.control(worker.workerId, action)));
      if (action === 'resume') return;
      const awaiting = this.store.state.tasks.some((task) => task.orchestrationId === runId && !scheduler?.isCancelling(task.id) &&
        (!taskId || task.id === taskId) && (taskId || !task.manualPaused) && task.status === 'Running' &&
        this.store.state.runs.some((attempt) => attempt.taskId === task.id && ['starting', 'running', 'testing'].includes(attempt.status)) &&
        !workers.list().some((worker) => worker.taskId === task.id && worker.status === 'paused'));
      if (!awaiting) return;
      if (Date.now() >= deadline) throw new Error('等待 Worker 确认暂停超时');
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    }
  }

  async controlTask(runId: string, taskId: string, action: 'pause' | 'resume' | 'cancel'): Promise<OrchestrationRun> {
    const run = this.get(runId);
    const entry = this.active.get(runId);
    const task = this.store.getTask(taskId);
    if (!run || !task || task.orchestrationId !== runId) throw new Error('运行或任务不存在');
    if (!entry?.scheduler || !['running', 'paused'].includes(run.status) || isTerminal(task.status)) {
      throw new Error('任务当前不可执行该操作');
    }
    if (action === 'cancel') entry.scheduler.cancel(taskId);
    else {
      this.store.updateTask(taskId, { manualPaused: action === 'pause' });
      if (action === 'pause' || !entry.paused) await this.controlWorkers(runId, action, taskId);
    }
    this.store.appendEvent('manual_task_' + action, { taskId, projectId: run.projectId, orchestrationId: runId });
    return run;
  }

  async pause(runId: string): Promise<OrchestrationRun> {
    const entry = this.active.get(runId);
    const run = this.store.getOrchestrationRun(runId);
    if (!run) throw new Error('运行不存在');
    if (!entry || run.status !== 'running') return run;
    entry.paused = true;
    entry.scheduler?.pause();
    if (run.manualPlanId) {
      try { await this.controlWorkers(runId, 'pause'); }
      catch (error) {
        this.pushEvent(run, { at: nowIso(), stage: 'control', status: 'failed', message: `已停止派发，Worker 暂停未全部确认: ${(error as Error).message}` });
        throw error;
      }
    }
    if (run.status !== 'running') return run;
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
    if (run.manualPlanId) await this.controlWorkers(runId, 'resume');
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

  assessRecovery(runId: string): {
    canResume: boolean;
    reasons: string[];
    taskIds: string[];
    completed: number;
    pending: number;
  } {
    const run = this.store.getOrchestrationRun(runId);
    if (!run) throw new Error('运行不存在');
    if (run.status !== 'interrupted') {
      return { canResume: false, reasons: [`运行状态不是 interrupted: ${run.status}`], taskIds: [], completed: 0, pending: 0 };
    }
    const reasons: string[] = [];
    const tasks = this.store.listTasks(run.projectId).filter((task) => task.orchestrationId === run.id);
    if (!tasks.length) reasons.push('没有可恢复的任务');
    let completed = 0;
    let pending = 0;
    for (const task of tasks) {
      if (task.status === 'Completed') {
        completed += 1;
        const passed = [...this.store.state.testResults].reverse().find((result) => result.taskId === task.id)?.passed;
        if (!passed) reasons.push(`已完成任务缺少通过测试记录: ${task.title}`);
      } else {
        pending += 1;
        if (['Failed', 'Blocked', 'Cancelled'].includes(task.status)) {
          reasons.push(`任务处于不可安全恢复状态 ${task.status}: ${task.title}`);
          continue;
        }
        const latestRun = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
        if (latestRun?.pid && (!latestRun.endedAt || latestRun.status === 'crashed')) {
          try {
            process.kill(latestRun.pid, 0);
            reasons.push(`任务进程仍存活，拒绝重复启动: ${task.title} pid=${latestRun.pid}`);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
              reasons.push(`无法确认进程已退出: ${task.title} pid=${latestRun.pid}`);
            }
          }
        }
        const workspace = this.store.state.workspaces.find((candidate) => candidate.taskId === task.id && candidate.status === 'active');
        if (latestRun && workspace) {
          if (!fs.existsSync(workspace.path) || !fs.existsSync(path.join(workspace.path, '.git'))) {
            reasons.push(`worktree 不存在或损坏: ${task.title}`);
          }
          const hasCheckpoint = this.store.state.checkpoints.some((checkpoint) => checkpoint.taskId === task.id);
          if (run.manualPlanId && latestRun.status === 'crashed') {
            const checkpoint = [...this.store.state.checkpoints].reverse().find((item) => item.runId === latestRun.id && item.phase === 'paused');
            const workspaces = new WorkspaceManager(path.dirname(workspace.path));
            try {
              if (!(checkpoint?.data as { clean?: boolean } | undefined)?.clean ||
                  checkpoint?.gitHead !== workspaces.head(workspace.path) || workspaces.changedFiles(workspace.path).length) {
                reasons.push(`任务缺少可恢复的干净工作区检查点: ${task.title}`);
              }
            } catch {
              reasons.push(`无法验证工作区检查点: ${task.title}`);
            }
          }
          if (!hasCheckpoint && task.status === 'Running') {
            reasons.push(`Running 任务缺少检查点，不能安全续接: ${task.title}`);
          }
        }
      }
    }
    return {
      canResume: reasons.length === 0 && pending > 0,
      reasons,
      taskIds: tasks.map((task) => task.id),
      completed,
      pending,
    };
  }

  async recoverRun(runId: string, confirm = false, options: Partial<OrchestrationServiceOptions> = {}): Promise<{
    run: OrchestrationRun;
    assessment: ReturnType<OrchestrationService['assessRecovery']>;
  }> {
    const assessment = this.assessRecovery(runId);
    const run = this.store.getOrchestrationRun(runId);
    if (!run) throw new Error('运行不存在');
    if (!confirm) return { run, assessment };
    if (!assessment.canResume) return { run, assessment };
    if (this.active.has(runId)) throw new Error('运行仍在活动');
    run.status = 'running';
    run.error = undefined;
    run.finishedAt = undefined;
    this.pushEvent(run, { at: nowIso(), stage: 'recover', status: 'info', message: '恢复检查通过，续接未完成任务' });
    const merged = {
      ...this.options,
      ...(this.runOptions.get(runId) || {}),
      plannerMode: run.plannerMode,
      reviewerMode: run.reviewerMode,
      allowScriptedForTests: run.allowScripted === true,
      providerOverride: run.providerOverride,
      ...options,
    };
    setImmediate(() => void this.execute(runId, merged, 'resume'));
    return { run, assessment };
  }

  async stop(): Promise<void> {
    for (const runId of [...this.active.keys()]) {
      await this.cancel(runId, 'supervisor-shutdown');
    }
    const deadline = Date.now() + 30000;
    while (this.active.size > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (this.active.size > 0) throw new Error('orchestration service did not become idle before shutdown');
  }

  private pushEvent(run: OrchestrationRun, event: OrchestrationEvent): void {
    if (!Number.isSafeInteger(run.lastEventSeq)) {
      run.lastEventSeq = run.events.at(-1)?.seq ?? run.events.length;
    }
    const seq = Number(run.lastEventSeq) + 1;
    run.lastEventSeq = seq;
    event.seq = seq;
    run.events.push(event);
    if (run.events.length > 500) run.events.splice(0, run.events.length - 500);
    run.currentStage = event.stage;
    this.store.updateOrchestrationRun(run.id, run);
    this.emit('event', { runId: run.id, event });
  }

  private async execute(
    runId: string,
    override: Partial<OrchestrationServiceOptions>,
    mode: 'run' | 'resume' = 'run',
  ): Promise<void> {
    const run = this.store.getOrchestrationRun(runId);
    if (!run || this.active.has(runId)) return;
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
    run.startedAt ??= nowIso();
    this.store.updateOrchestrationRun(run.id, run);
    const timer = setTimeout(() => {
      entry.timedOut = true;
      this.pushEvent(run, { at: nowIso(), stage: 'timeout', status: 'failed', message: '运行总时限到达' });
      controller.abort();
      entry.scheduler?.cancelAll(run.projectId);
      entry.paused = false;
      for (const resolve of entry.pauseWaiters.splice(0)) resolve();
    }, run.maxDurationMs || 10 * 60 * 1000);
    timer.unref();

    try {
      const orchestrator = new AutonomousOrchestrator(this.store, {
        ...options,
        orchestrationId: run.id,
        control,
      });
      const report = mode === 'resume'
        ? await orchestrator.resume(run.projectId, run.goal)
        : await orchestrator.run(run.projectId, run.goal);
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
        finalReview: report.finalReview,
        parallel: report.parallel,
        modelRoutes: report.modelRoutes,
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
      this.store.updateOrchestrationRun(run.id, run);
      this.active.delete(runId);
      this.emit('finished', { runId, run });
    }
  }
}
