import { OrchestrationRun } from './types';

export interface QueueableRunService {
  create(input: {
    projectId: string;
    goal: string;
    options?: Record<string, unknown>;
    defer?: boolean;
    priority?: number;
  }): OrchestrationRun;
  start(runId: string): OrchestrationRun | undefined;
  list(): OrchestrationRun[];
  activeCount(): number;
}

export interface RunQueueOptions {
  maxConcurrent?: number;
  canStart?: (run: OrchestrationRun) => boolean;
}

/**
 * 持久化 RunQueue：队列项就是 Store.orchestratorRuns 中的 queued run。
 * 不另建数据库，不复制 OrchestrationService。
 */
export class RunQueue {
  private readonly maxConcurrent: number;
  private timer: NodeJS.Timeout | null = null;
  private readonly started = new Set<string>();

  constructor(
    private readonly service: QueueableRunService,
    private readonly options: RunQueueOptions = {},
  ) {
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? 2);
  }

  enqueue(input: {
    projectId: string;
    goal: string;
    options?: Record<string, unknown>;
    priority?: number;
  }): OrchestrationRun {
    return this.service.create({ ...input, defer: true });
  }

  queued(): OrchestrationRun[] {
    return this.service.list()
      .filter((run) => run.status === 'queued')
      .sort((a, b) => {
        const pa = (a as OrchestrationRun & { priority?: number }).priority || 0;
        const pb = (b as OrchestrationRun & { priority?: number }).priority || 0;
        return pb - pa || a.createdAt.localeCompare(b.createdAt);
      });
  }

  tick(): OrchestrationRun[] {
    this.pruneStarted();
    const started: OrchestrationRun[] = [];
    for (const run of this.queued()) {
      if (Math.max(this.started.size, this.service.activeCount()) >= this.maxConcurrent) break;
      if (this.options.canStart && !this.options.canStart(run)) continue;
      this.started.add(run.id);
      const result = this.service.start(run.id);
      if (result) started.push(result);
    }
    return started;
  }

  startContinuous(intervalMs = 5000): void {
    if (this.timer) return;
    this.tick();
    this.timer = setInterval(() => this.tick(), Math.max(500, intervalMs));
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  status(): {
    queued: number;
    active: number;
    maxConcurrent: number;
    running: boolean;
  } {
    this.pruneStarted();
    return {
      queued: this.queued().length,
      active: Math.max(this.started.size, this.service.activeCount()),
      maxConcurrent: this.maxConcurrent,
      running: this.timer !== null,
    };
  }

  private pruneStarted(): void {
    for (const runId of [...this.started]) {
      const run = this.service.list().find((candidate) => candidate.id === runId);
      if (!run || !['queued', 'running', 'paused'].includes(run.status)) this.started.delete(runId);
    }
  }
}
