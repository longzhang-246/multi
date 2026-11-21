import { StateStore, newId, nowIso } from './store';
import { WorkspaceManager } from './workspace';
import { ContextUsage, Handoff, Task } from './types';

export interface ContextManagerOptions {
  workspaces?: WorkspaceManager;
  /** 真实上下文窗口；未配置时 percent 保持 null，不估算。 */
  contextLimitTokens?: number;
  warningThreshold?: number;
}

/**
 * 统一 Handoff。
 * Token 只统计 Provider 返回的真实 input/output tokens；没有真实 usage 时明确 not_tracked。
 */
export class ContextManager {
  private readonly workspaces: WorkspaceManager | null;

  constructor(
    private readonly store: StateStore,
    private readonly options: ContextManagerOptions = {},
  ) {
    this.workspaces = options.workspaces || null;
  }

  private actualUsage(taskId: string): ContextUsage {
    const usages = this.store.state.usage.filter((usage) => usage.taskId === taskId);
    let used = 0;
    let hasTokens = false;
    for (const usage of usages) {
      if (typeof usage.inputTokens === 'number' || typeof usage.outputTokens === 'number') {
        hasTokens = true;
        used += (usage.inputTokens || 0) + (usage.outputTokens || 0);
      }
    }
    const limit = this.options.contextLimitTokens
      ?? (process.env.MDC_CONTEXT_LIMIT_TOKENS ? Number(process.env.MDC_CONTEXT_LIMIT_TOKENS) : undefined);
    if (!hasTokens || !limit || !Number.isFinite(limit) || limit <= 0) {
      return { usedTokens: hasTokens ? used : null, limitTokens: limit || null, percent: null, status: 'not_tracked' };
    }
    const percent = Number(((used / limit) * 100).toFixed(2));
    return { usedTokens: used, limitTokens: limit, percent, status: 'actual' };
  }

  private changedFiles(task: Task): string[] {
    const run = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
    if (!run) return [];
    if (this.workspaces) {
      try {
        return this.workspaces.changedFiles(run.workspacePath);
      } catch {
        return [];
      }
    }
    return [];
  }

  /** Provider 返回真实 usage 后调用；不会在有真实 token 前伪造百分比。 */
  observeUsage(input: {
    taskId: string;
    agentId?: string;
    usage: { inputTokens?: number; outputTokens?: number };
  }): ContextUsage {
    const usage = this.actualUsage(input.taskId);
    this.store.appendEvent('context_usage_observed', {
      taskId: input.taskId,
      agentId: input.agentId,
      data: { ...input.usage, contextUsage: usage },
    });
    const threshold = this.options.warningThreshold ?? 0.8;
    if (
      usage.status === 'actual' &&
      usage.percent !== null &&
      usage.percent >= threshold * 100 &&
      !this.store.state.handoffs.some((handoff) => handoff.taskId === input.taskId)
    ) {
      this.store.appendEvent('context_warning', {
        taskId: input.taskId,
        agentId: input.agentId,
        data: { threshold: threshold * 100, contextUsage: usage },
      });
      this.build(input.taskId, { createContinuation: true });
    }
    return usage;
  }

  build(taskId: string, options: { createContinuation?: boolean } = {}): Handoff {    const task = this.store.getTask(taskId);
    if (!task) throw new Error(`任务不存在: ${taskId}`);
    const run = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
    const tests = this.store.state.testResults
      .filter((result) => result.taskId === task.id)
      .map((result) => ({ command: result.command, passed: result.passed, exitCode: result.exitCode }));
    const checkpoints = this.store.state.checkpoints.filter((checkpoint) => checkpoint.taskId === task.id);
    const usage = this.actualUsage(task.id);
    const handoffId = newId('ho');
    const filesChanged = this.changedFiles(task);
    const unresolved: string[] = [];
    if (task.lastError) unresolved.push(task.lastError);
    for (const test of tests.filter((entry) => !entry.passed)) {
      unresolved.push(`测试失败: ${test.command} (exit ${test.exitCode})`);
    }
    if (this.store.state.approvals.some((approval) => approval.taskId === task.id && approval.status === 'pending')) {
      unresolved.push('存在未处理审批');
    }
    const completed = [
      ...checkpoints.map((checkpoint) => `${checkpoint.phase}: ${checkpoint.summary}`),
      ...tests.filter((entry) => entry.passed).map((entry) => `测试通过: ${entry.command}`),
    ];
    const handoff: Handoff = {
      id: handoffId,
      taskId: task.id,
      parentTaskId: task.parentTaskId,
      projectId: task.projectId,
      goal: task.description || task.title,
      completed,
      filesChanged,
      tests,
      unresolved,
      nextSteps: task.status === 'Completed'
        ? ['无；任务已完成']
        : ['根据未解决问题继续实现', '重新运行 Review + Test 后再集成'],
      contextUsage: usage,
      createdAt: nowIso(),
    };
    const checkpoint = this.store.addCheckpoint({
      id: newId('cp'),
      taskId: task.id,
      runId: run?.id,
      phase: 'handoff',
      gitHead: run?.workspacePath ? this.tryHead(run.workspacePath) : undefined,
      summary: `Handoff: ${handoff.goal.slice(0, 120)}`,
      data: handoff,
      createdAt: nowIso(),
    });
    handoff.checkpointId = checkpoint.id;

    const threshold = this.options.warningThreshold ?? 0.8;
    const shouldContinue =
      options.createContinuation === true &&
      usage.status === 'actual' &&
      usage.percent !== null &&
      usage.percent >= threshold * 100;
    if (shouldContinue && !this.store.state.tasks.some((candidate) => candidate.parentTaskId === task.id && candidate.handoffId)) {
      const continuation: Task = {
        ...task,
        id: newId('task'),
        taskKey: `${task.taskKey}:handoff:${handoffId}`,
        inputHash: `${task.inputHash}:${handoffId}`,
        title: `${task.title}（续接）`,
        status: 'Pending',
        dependsOn: [],
        attempts: 0,
        repairCycles: 0,
        parentTaskId: task.id,
        handoffId,
        blockedReason: undefined,
        lastError: undefined,
        startedAt: undefined,
        completedAt: undefined,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      this.store.createTask(continuation);
      handoff.continuationTaskId = continuation.id;
    }
    this.store.addHandoff(handoff);
    return handoff;
  }

  private tryHead(workspacePath: string): string | undefined {
    try {
      return this.workspaces?.head(workspacePath);
    } catch {
      return undefined;
    }
  }

  list(taskId?: string): Handoff[] {
    return this.store.state.handoffs.filter((handoff) => !taskId || handoff.taskId === taskId);
  }
}
