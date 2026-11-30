import { StateStore, newId, nowIso } from './store';
import { WorkspaceManager } from './workspace';
import { FailureClassification, FailureFallback, FailureInput, ProviderFailureHandler } from './failure-handler';
import { ModelRegistry, ModelRole } from './model-registry';
import { Checkpoint, ExecutionOutcome, Handoff, ProviderKind, Task, ContextUsage } from './types';
import { BudgetManager } from './budget-manager';

export interface TakeoverResult {
  recovered: boolean;
  paused?: boolean;
  retryScheduled?: boolean;
  mode: 'cross_model' | 'same_model_retry' | 'none';
  reason: string;
  handoff?: Handoff;
  checkpoint?: Checkpoint;
  fallback?: FailureFallback;
}

export interface TakeoverAgent {
  agentId?: string;
  providerId?: string;
  model?: string;
  name?: string;
  permissions?: string[];
  lifecycle?: string;
}

export interface HandoffCoordinatorOptions {
  fallbackAgent?: (task: Task, provider: ProviderKind) => TakeoverAgent | undefined;
  workspaces: WorkspaceManager;
  registry: ModelRegistry;
  contextLimitTokens?: number;
  maxTakeovers?: number;
  fallbackPreference?: ProviderKind[];
  budget?: BudgetManager;
}

/**
 * AgentHandoffCoordinator：
 * - 保留原 worktree，不删除、不覆盖；
 * - 接管前提交 Git checkpoint 并保存未提交 diff；
 * - 保存测试/usage/checkpoint；
 * - 通过 Registry 选择其他真实可用模型；
 * - 将 Handoff 注入同一个未完成任务的续接尝试。
 */
export class AgentHandoffCoordinator {
  private readonly failures = new ProviderFailureHandler();
  private readonly maxTakeovers: number;

  constructor(
    private readonly store: StateStore,
    private readonly options: HandoffCoordinatorOptions,
  ) {
    this.maxTakeovers = Math.max(0, options.maxTakeovers ?? 2);
  }

  private roleFor(task: Task): ModelRole {
    if (task.role === 'fixer') return 'fixer';
    if (task.role === 'reviewer') return 'reviewer';
    if (task.role === 'tester') return 'tester';
    if (task.role === 'integrator') return 'integrator';
    return 'developer';
  }

  private contextUsage(taskId: string): ContextUsage {
    const usages = this.store.state.usage.filter((usage) => usage.taskId === taskId);
    const used = usages.reduce((sum, usage) => sum + (usage.inputTokens || 0) + (usage.outputTokens || 0), 0);
    const limit = this.options.contextLimitTokens
      ?? (process.env.MDC_CONTEXT_LIMIT_TOKENS ? Number(process.env.MDC_CONTEXT_LIMIT_TOKENS) : null);
    if (used && limit) {
      return { usedTokens: used, limitTokens: limit, percent: Number(((used / limit) * 100).toFixed(2)), status: 'actual' };
    }
    const task = this.store.getTask(taskId);
    const estimated = task ? Math.ceil((task.title.length + task.description.length + task.fileClaims.join(' ').length) / 4) : 0;
    return {
      usedTokens: estimated || null,
      limitTokens: limit,
      percent: estimated && limit ? Number(((estimated / limit) * 100).toFixed(2)) : null,
      status: estimated ? 'estimated' : 'not_tracked',
    };
  }

  handleFailure(task: Task, outcome: ExecutionOutcome): TakeoverResult {
    const classification = this.failures.classify({
      errorCode: outcome.errorCode,
      message: outcome.summary,
      blocked: outcome.blocked,
    });
    if (!['timeout', 'quota_exhausted', 'authentication_failed', 'provider_unavailable', 'rate_limited', 'process_exit', 'context_limit', 'heartbeat_timeout'].includes(classification.type)) {
      return { recovered: false, mode: 'none', reason: `不触发接管: ${classification.type}` };
    }
    const count = task.takeoverCount || 0;
    if (count >= this.maxTakeovers) {
      return { recovered: false, mode: 'none', reason: `达到最大接管次数 ${this.maxTakeovers}` };
    }
    if (task.providerLocked) {
      this.store.appendEvent('model_takeover_blocked', { taskId: task.id, projectId: task.projectId, data: { reason: 'providerLocked', failedProvider: task.provider } });
      return { recovered: false, mode: 'none', reason: 'Provider 已手动锁定，禁止自动接管' };
    }
    const attemptedProviders = new Set<ProviderKind>([
      task.provider,
      ...this.store.state.handoffs.filter((handoff) => handoff.taskId === task.id && handoff.failedProvider).map((handoff) => handoff.failedProvider as ProviderKind),
    ]);
    const workspace = this.store.state.workspaces.find(
      (candidate) => candidate.taskId === task.id && candidate.status === 'active',
    );
    if (!workspace) {
      return { recovered: false, mode: 'none', reason: '没有活动 worktree，拒绝接管' };
    }
    const agents = new Map<ProviderKind, TakeoverAgent>();
    const preferred = this.options.fallbackAgent
      ? (this.options.fallbackPreference || this.options.registry.candidates(this.roleFor(task)).map((record) => record.provider)).filter((provider) => {
          if (attemptedProviders.has(provider)) return false;
          const agent = this.options.fallbackAgent?.(task, provider);
          if (!agent) return false;
          agents.set(provider, agent);
          return true;
        })
      : this.options.fallbackPreference;
    const fallback = this.failures.chooseFallback(
      this.options.registry,
      task.provider,
      this.roleFor(task),
      classification,
      preferred,
      attemptedProviders,
    );
    const selected = fallback && agents.get(fallback.provider);
    if (fallback && this.options.budget) {
      try {
        this.options.budget.preflightCall({ provider: fallback.provider, model: selected?.model || fallback.record.model, taskId: task.id, projectId: task.projectId });
      } catch (error) {
        const reason = `Fallback 预算阻断: ${(error as Error).message}`;
        this.store.appendEvent('model_takeover_blocked', { taskId: task.id, projectId: task.projectId, data: { reason, provider: fallback.provider, model: fallback.record.model } });
        return { recovered: false, mode: 'none', reason };
      }
    }
    let checkpoint: Checkpoint | undefined;
    let diff = '';
    let gitHead = '';
    let changedBefore: string[] = [];
    try {
      changedBefore = this.options.workspaces.changedFiles(workspace.path);
      diff = this.options.workspaces.uncommittedDiff(workspace.path);
      gitHead = this.options.workspaces.head(workspace.path);
      if (diff) {
        gitHead = this.options.workspaces.commit(workspace, `checkpoint: takeover ${task.taskKey} ${nowIso()}`);
      }
      checkpoint = {
        id: newId('cp'),
        taskId: task.id,
        runId: [...this.store.state.runs].reverse().find((run) => run.taskId === task.id)?.id,
        phase: 'takeover_checkpoint',
        gitHead,
        summary: `${classification.reason}; diff ${diff.length} bytes`,
        data: {
          diff,
          classification,
          fallback: fallback?.mode,
          failedProvider: task.provider,
          workspace: workspace.path,
        },
        createdAt: nowIso(),
      };
      this.store.addCheckpoint(checkpoint);
    } catch (error) {
      return { recovered: false, mode: 'none', reason: `保存 Git checkpoint 失败: ${(error as Error).message}` };
    }

    const tests = this.store.state.testResults
      .filter((result) => result.taskId === task.id)
      .map((result) => ({ command: result.command, passed: result.passed, exitCode: result.exitCode }));
    const changed = [...new Set([
      ...changedBefore,
      ...this.store.state.workspaces
        .filter((candidate) => candidate.taskId === task.id)
        .flatMap((candidate) => {
          try { return this.options.workspaces.changedFiles(candidate.path); } catch { return []; }
        }),
    ])];
    const handoff: Handoff = {
      id: newId('ho'),
      taskId: task.id,
      parentTaskId: task.parentTaskId,
      projectId: task.projectId,
      goal: task.title,
      completed: [
        ...(tests.filter((test) => test.passed).map((test) => `测试通过: ${test.command}`)),
        ...(changed.length ? [`已修改文件: ${changed.join(', ')}`] : []),
      ],
      filesChanged: [...new Set(changed)],
      tests,
      unresolved: [outcome.summary],
      nextSteps: [
        '读取 Handoff 与 checkpoint，确认已完成文件',
        '不要重复修改已完成文件或重复提交',
        '继续未完成的工作并运行真实测试',
      ],
      contextUsage: this.contextUsage(task.id),
      checkpointId: checkpoint.id,
      kind: 'failure',
      failedProvider: task.provider,
      failedModel: task.model,
      failureType: classification.type,
      errorMessage: outcome.summary,
      gitHead,
      baseCommit: workspace.baseCommit,
      diff,
      takeoverCount: count + 1,
      createdAt: nowIso(),
    };
    this.store.addHandoff(handoff);
    this.store.appendEvent('failure_classified', {
      taskId: task.id,
      projectId: task.projectId,
      data: { classification, failedProvider: task.provider, handoffId: handoff.id },
    });

    if (!fallback) {
      const reason = `所有备用 Agent 均不可用: ${classification.reason}`;
      const transient = /(超时|timeout|网络|不可用|API\/执行超时|不是合法 JSON|语法无效|write_files)/i.test(`${reason} ${outcome.summary || ''}`);
      const repairCycles = Number(task.repairCycles || 0);
      const maxRepairCycles = Math.max(1, Number(task.maxRepairCycles || 3));
      if (transient && repairCycles < maxRepairCycles) {
        this.store.updateTask(task.id, {
          repairCycles: repairCycles + 1,
          attempts: 0,
          maxAttempts: Math.max(Number(task.maxAttempts || 1) + 1, 2),
          blockedReason: undefined,
          lastError: `自动修复：${reason}`,
          takeoverCount: count + 1,
        });
        this.store.setTaskStatus(task.id, 'Ready');
        this.store.appendEvent('handoff_auto_retry', {
          taskId: task.id,
          projectId: task.projectId,
          data: { repairCycles: repairCycles + 1, reason, handoffId: handoff.id },
        });
        return { recovered: false, retryScheduled: true, mode: 'none', reason, handoff, checkpoint };
      }
      this.store.updateTask(task.id, {
        blockedReason: reason,
        lastError: reason,
        takeoverCount: count + 1,
      });
      try { this.store.setTaskStatus(task.id, 'Blocked', { blockedReason: reason, lastError: reason }); } catch { /* terminal state wins */ }
      this.store.appendEvent('takeover_exhausted_paused', {
        taskId: task.id,
        projectId: task.projectId,
        data: { reason, classification, handoffId: handoff.id, checkpointId: checkpoint.id },
      });
      this.store.appendEvent('model_takeover_blocked', {
        taskId: task.id,
        projectId: task.projectId,
        data: { reason: classification.reason, handoffId: handoff.id },
      });
      return { recovered: false, paused: true, mode: 'none', reason, handoff, checkpoint };
    }

    const failedProvider = task.provider;
    this.store.updateTask(task.id, {
      provider: fallback.provider,
      providerId: selected?.providerId,
      model: selected?.model || fallback.record.model,
      agentName: selected?.name || `${fallback.provider} Agent`,
      ...(selected ? { agentProfileId: selected.agentId, agentPermissions: selected.permissions, agentLifecycle: selected.lifecycle } : {}),
      handoffId: handoff.id,
      takeoverCount: count + 1,
      lastError: undefined,
      blockedReason: undefined,
    });
    this.store.setTaskStatus(task.id, 'Ready', { lastError: undefined, blockedReason: undefined });
    this.store.appendEvent('model_takeover', {
      taskId: task.id,
      projectId: task.projectId,
      data: {
        from: failedProvider,
        to: fallback.provider,
        mode: fallback.mode,
        reason: fallback.reason,
        handoffId: handoff.id,
        checkpointId: checkpoint.id,
        gitHead,
        diffBytes: diff.length,
        tests,
      },
    });
    return {
      recovered: true,
      mode: fallback.mode,
      reason: fallback.reason,
      handoff,
      checkpoint,
      fallback,
    };
  }
}
