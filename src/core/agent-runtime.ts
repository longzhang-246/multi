import fs from 'node:fs';
import { assertLegacyExternalExecution } from './external-execution-policy';
import { assertLegacyWrite } from './legacy-write-guard';
import path from 'node:path';
import { StateStore, newId, nowIso } from './store';
import { WorkspaceManager } from './workspace';
import { runAcceptance, verifyChangedFiles } from './test-runner';
import { createProvider } from './providers';
import { ProviderEvent, ProviderRunContext, Task, Workspace, ExecutionOutcome, ExecutionEvidence, Agent, Provider } from './types';
import { redactSecrets } from './security';
import { BudgetGuard, BudgetExceededError, loadBudgetConfig } from './budget';
import { BudgetManager } from './budget-manager';
import { TaskExecutor } from './task-executor';
import { WorkerRegistry } from './worker/worker-registry';
import { WorkerSupervisor } from './worker/worker-supervisor';
import { modelFor } from './model-config';
import { AgentOperation, checkAgentPermission, effectiveRolePermissions, PermissionDecision, safeWorkspacePath } from './agent-permissions';
import { execFileSync } from 'node:child_process';
import { sanitizeRuleContext } from './requirement-scope';
import { clipText, TOKEN_BUDGET } from './token-budget';

export interface AgentRuntimeOptions {
  runsDir: string;
  workspacesDir: string;
  budget?: BudgetGuard | BudgetManager;
  /** 测试/扩展可注入 Provider；生产默认 createProvider。 */
  providerFactory?: (kind: Task['provider'], model?: string, providerId?: string) => Provider;
  /** Resolve the configured AgentProfile budget without leaking provider secrets. */
  agentBudgetResolver?: (agentProfileId: string) => number | undefined;
  contextManager?: import('./context-manager').ContextManager;
  /** 默认 legacy，显式 extracted 才使用新 TaskExecutor；便于随时回滚。 */
  taskExecutorMode?: 'legacy' | 'extracted';
  workerMode?: boolean;
  /** Explicit per-orchestrator worker environment; avoids process-global test env races. */
  workerEnv?: Record<string, string>;
  ipcEventSink?: (event: Record<string, unknown>) => void;
  /** Current SettingsCenter lifecycle; a stale ENABLED snapshot must not outlive an Agent disable. */
  agentLifecycleResolver?: (agentProfileId: string, task?: Task) => string | undefined;
  capabilityExecutionBlock?: (task: Task) => string | undefined;
}

export class AgentRuntime {
  private readonly budget: BudgetGuard | BudgetManager;
  private readonly taskExecutorMode: 'legacy' | 'extracted';
  private readonly workerMode: boolean;

  constructor(
    private readonly store: StateStore,
    private readonly workspaces: WorkspaceManager,
    private readonly options: AgentRuntimeOptions,
  ) {
    const baseDir = path.resolve(options.runsDir, '..');
    this.budget = options.budget || BudgetManager.fromStore(store, baseDir);
    this.taskExecutorMode = options.taskExecutorMode
      || (process.env.MDC_TASK_EXECUTOR === 'extracted' ? 'extracted' : 'legacy');
    this.workerMode = options.workerMode ?? process.env.MDC_WORKER_MODE === 'worker';
  }

  private preflightTaskBudget(task: Task): void {
    this.budget.preflight(task.provider, task.id);
    const project = this.store.getProject(task.projectId);
    if (project?.budgetUsd !== undefined) this.budget.preflightProject(task.projectId, project.budgetUsd);
    if (task.agentProfileId && this.options.agentBudgetResolver) {
      const agentBudget = this.options.agentBudgetResolver(task.agentProfileId);
      if (agentBudget !== undefined) this.budget.preflightAgent(task.agentProfileId, agentBudget);
    }
  }

  private recordUsage(input: {
    provider: Task['provider'];
    model?: string;
    taskId: string;
    runId: string;
    orchestrationId?: string;
    requestId?: string;
    attemptId?: string;
    workerId?: string;
    agentId: string;
    purpose: string;
    usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number; calls?: number };
  }): void {
    const resolvedModel = modelFor(input.provider, input.model || (input.provider === 'deepseek' ? process.env.DEEPSEEK_MODEL : input.provider === 'openai' ? process.env.OPENAI_MODEL : input.provider === 'qwen' ? process.env.QWEN_MODEL : undefined));
    if (this.budget instanceof BudgetManager) {
      const projectId = this.store.getTask(input.taskId)?.projectId;
      this.budget.record({ ...input, projectId, model: resolvedModel, orchestrationId: input.orchestrationId, requestId: input.requestId, attemptId: input.attemptId, usage: input.usage });
      return;
    }
    if (!input.usage) return;
    this.store.addUsage({
      id: newId('use'),
      provider: input.provider,
      model: resolvedModel,
      taskId: input.taskId,
      runId: input.runId,
      agentId: input.agentId,
      purpose: input.purpose,
      inputTokens: input.usage.inputTokens,
      outputTokens: input.usage.outputTokens,
      costUsd: input.usage.costUsd,
      calls: input.usage.calls ?? 1,
      usageStatus: 'actual',
      createdAt: nowIso(),
    });
  }

  private permission(task: Task, agent: Agent, runId: string, operation: AgentOperation, target: string, workspaceRoot: string, command?: string): PermissionDecision {
    let lifecycle = task.agentLifecycle;
    if (task.agentProfileId) {
      try { lifecycle = this.options.agentLifecycleResolver?.(task.agentProfileId, task) || 'UNKNOWN'; }
      catch { lifecycle = 'ERROR'; }
    }
    const decision = checkAgentPermission({
      agentId: agent.id, agentProfileId: task.agentProfileId, role: task.role, permissions: task.provider === 'scripted' ? task.agentPermissions : effectiveRolePermissions(task.role, task.agentPermissions),
      lifecycle, taskId: task.id, runId, projectId: task.projectId,
      operation, target, workspaceRoot, command,
    });
    try {
      this.store.addPermissionAudit({
        id: newId('paudit'), agentId: agent.id, agentProfileId: task.agentProfileId || '', taskId: task.id,
        runId, projectId: task.projectId, operation, target, allowed: decision.allowed,
        reason: decision.reason, rule: decision.rule, legacy: decision.legacy, at: decision.at,
      });
    } catch { /* audit failure must not allow an operation */ }
    if (!decision.allowed) {
      const error = new Error(decision.reason);
      error.name = 'PermissionDeniedError';
      throw error;
    }
    return decision;
  }

  private findActiveWorkspace(taskId: string): Workspace | undefined {
    return this.store.state.workspaces.find((workspace) => workspace.taskId === taskId && workspace.status === 'active');
  }

  /** Fixer 必须在父任务的原 worktree 串行续接，不能从 base 再建一个看不到父 diff 的副本。 */
  private findExecutionWorkspace(task: Task): Workspace | undefined {
    const direct = this.findActiveWorkspace(task.id);
    if (direct) return direct;
    if (task.role === 'fixer' && task.parentTaskId) {
      const parent = this.findActiveWorkspace(task.parentTaskId);
      if (parent) {
        return { ...parent, taskId: task.id, fileClaims: task.fileClaims };
      }
    }
    return undefined;
  }

  private mergeDependencyOutputs(task: Task, workspace: Workspace): void {
    const branches = (task.dependsOn || []).flatMap((id) => {
      const dependency = this.store.getTask(id);
      const output = this.findActiveWorkspace(id);
      return dependency?.projectId === task.projectId && dependency.status === "Completed" && output && output.branch !== workspace.branch
        ? [output.branch] : [];
    });
    if (!branches.length) return;
    this.workspaces.merge(workspace, [...new Set(branches)]);
    workspace.baseCommit = this.workspaces.head(workspace.path);
  }

  private appendLog(file: string, event: ProviderEvent | Record<string, unknown>): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${redactSecrets(JSON.stringify(event))}\n`, 'utf8');
  }

  async execute(task: Task, agent: Agent, signal: AbortSignal): Promise<ExecutionOutcome> {
    const project=this.store.getProject(task.projectId);
    if(project) assertLegacyWrite(this.store.dataDir,project.rootPath,project.id);
    const capabilityBlock = this.options.capabilityExecutionBlock?.(task);
    if (capabilityBlock) {
      this.store.appendEvent('capability_execution_blocked', {
        taskId: task.id, projectId: task.projectId, agentId: agent.id,
        data: { provider: task.provider, providerId: task.providerId, model: task.model, role: task.role, reason: capabilityBlock },
      });
      return { ok: false, summary: capabilityBlock, errorCode: 'permission_denied', retryable: false, blocked: true };
    }
    const budget = this.options.budget;
    const canReserve = budget && typeof (budget as any).reserveAttempt === 'function';
    const reservation = canReserve ? budget!.reserveAttempt({
      provider: task.provider, taskId: task.id, projectId: task.projectId, agentId: agent.id,
      costUsd: budget instanceof BudgetManager ? (budget.estimateMaxCost(task.provider, task.model) || 0) : 0,
    }) : undefined;
    try {
      if (this.taskExecutorMode === 'extracted') {
        return await this.executeExtracted(task, agent, signal);
      }
      return await this.executeLegacy(task, agent, signal);
    } finally {
      if (budget && reservation && typeof (budget as any).release === 'function') budget.release(reservation);
    }
  }

  /** 保留原始 InProcess 执行路径，作为默认和回滚路径。 */
  private async executeLegacy(task: Task, agent: Agent, signal: AbortSignal): Promise<ExecutionOutcome> {
    const project = this.store.getProject(task.projectId);
    if (!project) {
      return { ok: false, summary: '项目不存在', errorCode: 'internal', retryable: false };
    }

    let workspace = this.findExecutionWorkspace(task);
    if (!workspace) {
      try {
        workspace = this.workspaces.createTaskWorktree(project, task);
        this.mergeDependencyOutputs(task, workspace);
        this.store.addWorkspace(workspace);
      } catch (error) {
        return {
          ok: false,
          summary: `创建工作区失败: ${(error as Error).message}`,
          errorCode: 'internal',
          retryable: false,
          blocked: true,
        };
      }
    }

    const attempt = task.attempts;
    const headBefore = this.workspaces.head(workspace.path);
    const runToken = `${task.id}:${attempt}:${task.provider}:${headBefore}`;
    const existingRun = this.store.state.runs.find((run) => run.runToken === runToken);
    if (existingRun && existingRun.status === 'completed') {
      return { ok: true, summary: '检测到同一 runToken 已完成，跳过重复执行', evidence: {} };
    }

    const runId = newId('run');
    const artifactDir = path.join(this.options.runsDir, runId);
    fs.mkdirSync(artifactDir, { recursive: true });
    const logPath = path.join(artifactDir, 'agent.log');
    const run = this.store.createRun({
      id: runId,
      taskId: task.id,
      agentId: agent.id,
      provider: task.provider,
      model: task.model,
      status: 'starting',
      runToken,
      workspacePath: workspace.path,
      startedAt: nowIso(),
      logPath,
    });

    this.store.upsertAgent({ ...agent, status: 'running', currentTaskId: task.id, currentRunId: runId });
    this.store.updateRun(runId, { status: 'running', heartbeatAt: nowIso() });
    this.appendLog(logPath, { type: 'run.started', runId, taskId: task.id, workspace: workspace.path });
    if (task.provider !== 'scripted') {
      try {
        this.preflightTaskBudget(task);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.store.updateRun(runId, { status: 'failed', endedAt: nowIso(), errorCode: 'budget', errorMessage: message });
        this.store.updateTask(task.id, { lastError: message });
        this.store.setTaskStatus(task.id, 'Blocked', { blockedReason: message, lastError: 'budget' });
        return { ok: false, summary: message, errorCode: 'budget', retryable: false, blocked: true };
      }
    }

    const heartbeat = setInterval(() => {
      try {
        this.store.updateRun(runId, { heartbeatAt: nowIso() });
      } catch {
        /* ignore */
      }
    }, 5000);
    heartbeat.unref();

    if (this.workerMode) {
      try {
        return await this.executeWorkerTask(task, agent, workspace, runId, artifactDir, logPath, signal);
      } finally {
        clearInterval(heartbeat);
      }
    }

    const provider = this.options.providerFactory
      ? this.options.providerFactory(task.provider, task.model, task.providerId)
      : createProvider(task.provider);
    let usageReported = false;
    const log = (event: ProviderEvent) => {
      this.appendLog(logPath, event);
      try {
        this.store.appendEvent('provider_event', {
          taskId: task.id,
          runId,
          agentId: agent.id,
          data: { type: event.type, message: event.message },
        });
      } catch {
        /* 日志失败不影响执行 */
      }
    };

    try {
      const health = await provider.health();
      if (!health.available || !health.authenticated) {
        this.store.updateRun(runId, {
          status: 'failed',
          endedAt: nowIso(),
          errorCode: health.available ? 'auth' : 'config',
          errorMessage: health.reason,
        });
        return {
          ok: false,
          summary: health.reason || `${task.provider} 不可用`,
          errorCode: health.available ? 'auth' : 'config',
          retryable: false,
          blocked: true,
        };
      }

      if (task.provider !== 'scripted') {
        try {
          if (this.budget instanceof BudgetManager) this.budget.preflightRun(runId);
          this.preflightTaskBudget(task);
        } catch (error) {
          const message = error instanceof BudgetExceededError ? error.message : String(error);
          this.store.updateRun(runId, {
            status: 'failed',
            endedAt: nowIso(),
            errorCode: 'budget',
            errorMessage: message,
          });
          return { ok: false, summary: message, errorCode: 'budget', retryable: false, blocked: true };
        }
      }

      if (this.options.contextManager && !this.options.contextManager.canContinue(task.id)) {
        this.store.appendEvent('context_hard_stop', { taskId: task.id, runId, data: { reason: '原上下文达到 75% 硬阻断线，已安全暂停等待续接 Worker' } });
        return { ok: false, summary: '上下文达到 75% 硬阻断线，已安全暂停等待续接', errorCode: 'context_limit', retryable: false, blocked: true };
      }

      const context: ProviderRunContext = {
        task,
        workspace,
        runId,
        workspacePath: workspace.path,
        artifactDir,
        prompt: this.buildPrompt(task, agent),
        handoffPrompt: task.handoffId ? this.buildPrompt(task, agent) : '',
        signal,
        tools: {
          writeFile: async (relativePath, content) => {
            this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
            this.workspaces.writeClaimedFile(workspace as Workspace, relativePath, content);
          },
          readFile: async (relativePath) => {
            this.permission(task, agent, runId, 'file.read', relativePath, workspace.path);
            return this.workspaces.readWorkspaceFile(workspace as Workspace, relativePath);
          },
          listFiles: async (relativeDir) => {
            this.permission(task, agent, runId, 'file.read', relativeDir, workspace.path);
            return this.workspaces.listWorkspaceFiles(workspace as Workspace, relativeDir);
          },
          deleteFile: async (relativePath) => {
            this.permission(task, agent, runId, 'file.delete', relativePath, workspace.path);
            const safety = safeWorkspacePath(workspace.path, relativePath, 'file.delete');
            if (!safety.ok || !safety.absolute) throw new Error(safety.reason);
            assertLegacyWrite(this.store.dataDir,safety.absolute,task.projectId);
            fs.rmSync(safety.absolute, { force: false });
          },
          runCommand: async (command, args = []) => {
            assertLegacyExternalExecution(this.store.dataDir);
            const commandText = [command, ...args].join(' ');
            this.permission(task, agent, runId, 'terminal', commandText, workspace.path, commandText);
            return execFileSync(command, args, { cwd: workspace.path, encoding: 'utf8', timeout: Math.min(task.timeoutMs || 60000, 60000), windowsHide: true, maxBuffer: 1024 * 1024 });
          },
          fetchUrl: async (url) => {
            this.permission(task, agent, runId, 'network', url, workspace.path);
            const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' });
            return { status: response.status, body: (await response.text()).slice(0, 100_000) };
          },
        },
        log,
        reportUsage: (usage) => {
          usageReported = true;
          if (task.provider !== 'scripted') {
            this.recordUsage({
              provider: task.provider,
              model: task.model,
              taskId: task.id,
              runId,
              agentId: agent.id,
              purpose: task.role,
              usage,
            });
          }
          this.options.contextManager?.observeUsage({ taskId: task.id, agentId: agent.id, usage });
        },
        checkpoint: async (phase, summary, data) => {
          const checkpoint = {
            id: newId('cp'),
            taskId: task.id,
            runId,
            phase,
            gitHead: this.workspaces.head(workspace.path),
            summary,
            data: data ?? {},
            createdAt: nowIso(),
          };
          this.store.addCheckpoint(checkpoint);
          this.appendLog(logPath, { type: 'checkpoint', phase, summary });
        },
      };

      let providerResult: import('./types').ProviderResult;
      try { providerResult = await provider.run(context); }
      catch (error) {
        if ((error as Error).name === 'PermissionDeniedError') {
          this.store.updateRun(runId, { status: 'failed', endedAt: nowIso(), errorCode: 'permission_denied', errorMessage: (error as Error).message });
          return { ok: false, summary: (error as Error).message, errorCode: 'permission_denied', retryable: false, blocked: true };
        }
        throw error;
      }
      if (task.provider !== 'scripted' && !usageReported) {
        this.recordUsage({
          provider: task.provider,
          model: task.model,
          taskId: task.id,
          runId,
          agentId: agent.id,
          purpose: task.role,
          usage: providerResult.usage,
        });
        if (this.options.contextManager && providerResult.usage) {
          this.options.contextManager.observeUsage({
            taskId: task.id,
            agentId: agent.id,
            usage: providerResult.usage,
          });
        }
      }

      if (!providerResult.ok) {
        this.store.updateRun(runId, {
          status: providerResult.blocked ? 'failed' : 'failed',
          endedAt: nowIso(),
          errorCode: providerResult.errorCode,
          errorMessage: providerResult.summary,
          summary: providerResult.summary,
          rawEventPath: providerResult.rawEventPath,
        });
        this.appendLog(logPath, { type: 'provider.failed', summary: providerResult.summary });
        return {
          ok: false,
          summary: providerResult.summary,
          errorCode: providerResult.errorCode,
          retryable: providerResult.retryable === true,
          blocked: providerResult.blocked === true,
        };
      }

      // 不信任 Provider 的“完成”声明：先检查真实文件变化
      const beforeTests = verifyChangedFiles(workspace, this.workspaces, task.acceptance.allowTestEdits === true);
      if (!beforeTests.changedFiles.length) {
        this.store.updateRun(runId, {
          status: 'failed',
          endedAt: nowIso(),
          errorCode: 'provider_error',
          errorMessage: 'Agent 没有产生任何文件变化',
        });
        return {
          ok: false,
          summary: 'Agent 没有产生任何文件变化',
          errorCode: 'provider_error',
          retryable: true,
        };
      }
      if (beforeTests.violation) {
        this.store.updateRun(runId, {
          status: 'failed',
          endedAt: nowIso(),
          errorCode: 'policy',
          errorMessage: beforeTests.violation,
        });
        this.store.addApproval({
          id: newId('ap'),
          taskId: task.id,
          runId,
          action: 'file_policy_violation',
          risk: 'high',
          status: 'pending',
          requestedAt: nowIso(),
          reason: beforeTests.violation,
          payload: { changedFiles: beforeTests.changedFiles },
        });
        return {
          ok: false,
          summary: beforeTests.violation,
          errorCode: 'file_claim_violation',
          retryable: false,
          blocked: true,
        };
      }

      if (task.testRequired === false) {
        const commit = this.workspaces.commit(workspace, `feat(${task.taskKey}): ${task.title}`);
        this.store.updateRun(runId, { status: 'completed', endedAt: nowIso(), exitCode: 0, summary: `${providerResult.summary}; skipped acceptance tests`, rawEventPath: providerResult.rawEventPath });
        this.store.addCheckpoint({ id: newId('cp'), taskId: task.id, runId, phase: 'completed_without_tests', gitHead: commit, summary: providerResult.summary, data: { skippedTests: true, changedFiles: beforeTests.changedFiles }, createdAt: nowIso() });
        this.appendLog(logPath, { type: 'task.evidence', commit, skippedTests: true, changedFiles: beforeTests.changedFiles });
        return { ok: true, summary: `${providerResult.summary}; 按任务策略跳过验收测试`, evidence: { changedFiles: beforeTests.changedFiles, gitHead: commit } };
      }

      this.store.updateRun(runId, { status: 'testing' });
      this.appendLog(logPath, { type: 'test.started', command: task.acceptance.display });
      assertLegacyExternalExecution(this.store.dataDir);
      const acceptance = await runAcceptance(
        task.id,
        workspace,
        runId,
        this.store,
        this.workspaces,
        artifactDir,
        signal,
        task.acceptance,
      );

      if (!acceptance.result.passed || acceptance.violation) {
        const reason = acceptance.violation || `验收失败 (exit ${acceptance.result.exitCode})`;
        this.store.updateRun(runId, {
          status: 'failed',
          endedAt: nowIso(),
          errorCode: 'test_failed',
          errorMessage: reason,
          summary: reason,
          exitCode: acceptance.result.exitCode,
        });
        this.store.addCheckpoint({
          id: newId('cp'),
          taskId: task.id,
          runId,
          phase: 'test_failed',
          gitHead: this.workspaces.head(workspace.path),
          summary: reason,
          data: { testResultId: acceptance.result.id, stdoutPath: acceptance.result.stdoutPath },
          createdAt: nowIso(),
        });
        return {
          ok: false,
          summary: reason,
          errorCode: 'test_failed',
          retryable: !acceptance.evidenceFailure && task.attempts < task.maxAttempts,
          evidence: { testResult: acceptance.result, changedFiles: acceptance.changedFiles },
        };
      }

      const commit = this.workspaces.commit(workspace, `feat(${task.taskKey}): ${task.title}`);
      this.store.updateRun(runId, {
        status: 'completed',
        endedAt: nowIso(),
        exitCode: 0,
        summary: providerResult.summary,
        rawEventPath: providerResult.rawEventPath,
      });
      this.store.addCheckpoint({
        id: newId('cp'),
        taskId: task.id,
        runId,
        phase: 'completed',
        gitHead: commit,
        summary: providerResult.summary,
        data: { testResultId: acceptance.result.id, changedFiles: acceptance.changedFiles },
        createdAt: nowIso(),
      });
      this.appendLog(logPath, {
        type: 'task.evidence',
        commit,
        testExitCode: acceptance.result.exitCode,
        changedFiles: acceptance.changedFiles,
      });
      return {
        ok: true,
        summary: `${providerResult.summary}; tests exit ${acceptance.result.exitCode}`,
        evidence: {
          testResult: acceptance.result,
          changedFiles: acceptance.changedFiles,
          gitHead: commit,
        },
      };
    } catch (error) {
      const message = (error as Error).message || String(error);
      this.store.updateRun(runId, {
        status: signal.aborted ? 'timed_out' : 'crashed',
        endedAt: nowIso(),
        errorCode: signal.aborted ? 'timeout' : 'internal',
        errorMessage: message,
      });
      this.appendLog(logPath, { type: 'run.exception', message });
      return {
        ok: false,
        summary: message,
        errorCode: signal.aborted ? 'timeout' : 'internal',
        retryable: true,
      };
    } finally {
      clearInterval(heartbeat);
      this.store.upsertAgent({ ...agent, status: 'idle', currentTaskId: undefined, currentRunId: undefined });
    }
  }

  private async executeWorkerTask(
    task: Task,
    agent: Agent,
    workspace: Workspace,
    runId: string,
    artifactDir: string,
    logPath: string,
    signal: AbortSignal,
  ): Promise<ExecutionOutcome> {
    try {
      this.permission(task, agent, runId, 'project.read', workspace.path, workspace.path);
    } catch (error) {
      this.store.updateRun(runId, { status: 'failed', endedAt: nowIso(), errorCode: 'permission_denied', errorMessage: (error as Error).message });
      return { ok: false, summary: (error as Error).message, errorCode: 'permission_denied', retryable: false, blocked: true };
    }
    try {
      if (task.provider !== 'scripted') {
        if (this.budget instanceof BudgetManager) this.budget.preflightRun(runId);
        this.preflightTaskBudget(task);
      }
    } catch (error) {
      this.store.updateRun(runId, { status: 'failed', endedAt: nowIso(), errorCode: 'budget', errorMessage: (error as Error).message });
      return { ok: false, summary: (error as Error).message, errorCode: 'budget', retryable: false, blocked: true };
    }
    const env: Record<string, string> = {
      PATH: process.env.PATH || '', SystemRoot: process.env.SystemRoot || '',
      TEMP: process.env.TEMP || '', TMP: process.env.TMP || '',
      USERPROFILE: process.env.USERPROFILE || '', APPDATA: process.env.APPDATA || '',
      LOCALAPPDATA: process.env.LOCALAPPDATA || '',
    };
    if (task.provider === 'deepseek') {
      env.DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || '';
      if (process.env.DEEPSEEK_BASE_URL) env.DEEPSEEK_BASE_URL = process.env.DEEPSEEK_BASE_URL;
      if (process.env.DEEPSEEK_MODEL) env.DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL;
    }
    if (task.provider === 'qwen') {
      env.DASHSCOPE_API_KEY = process.env.DASHSCOPE_API_KEY || '';
      env.QWEN_MODEL = process.env.QWEN_MODEL || 'qwen-max';
      if (process.env.QWEN_BASE_URL) env.QWEN_BASE_URL = process.env.QWEN_BASE_URL;
    }
    if (task.provider === 'openai') {
      env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
      if (process.env.OPENAI_BASE_URL) env.OPENAI_BASE_URL = process.env.OPENAI_BASE_URL;
      if (process.env.OPENAI_MODEL) env.OPENAI_MODEL = process.env.OPENAI_MODEL;
    }
    if (task.provider === 'codex') {
      if (process.env.CODEX_EXE) env.CODEX_EXE = process.env.CODEX_EXE;
      if (process.env.CODEX_MODEL) env.CODEX_MODEL = process.env.CODEX_MODEL;
    }
    if (task.provider === 'scripted') {
      env.MDC_SCRIPTED_DELAY_MS = process.env.MDC_SCRIPTED_DELAY_MS || '5000';
      if (process.env.MDC_SCRIPTED_TOKENS) env.MDC_SCRIPTED_TOKENS = process.env.MDC_SCRIPTED_TOKENS;
    }
    Object.assign(env, this.options.workerEnv || {});
    const workerId = 'worker-' + runId;
    const usage = { requestId: runId + ':' + task.id, attemptId: runId + ':' + task.attempts };
    const attemptModel = modelFor(task.provider, task.model || (task.provider === 'deepseek' ? process.env.DEEPSEEK_MODEL : task.provider === 'openai' ? process.env.OPENAI_MODEL : task.provider === 'qwen' ? process.env.QWEN_MODEL : undefined));
    this.store.appendEvent('fallback_attempt', { projectId: task.projectId, taskId: task.id, runId, data: { phase: 'started', provider: task.provider, model: attemptModel, workerId, requestId: usage.requestId, attemptId: usage.attemptId, startedAt: nowIso() } });
    const registration = new WorkerRegistry(this.options.runsDir).create({
      workerId, runId, taskId: task.id, orchestrationId: task.orchestrationId, projectId: task.projectId,
      provider: task.provider, model: attemptModel, workspacePath: workspace.path, artifactDir, usage,
      agentId: agent.id, agentProfileId: task.agentProfileId, agentName: agent.name,
      agentPermissions: task.agentPermissions ? [...task.agentPermissions] : undefined,
    });
    let worker: WorkerSupervisor;
    try {
      worker = await WorkerSupervisor.start({
        workerId, runId, taskId: task.id, cwd: workspace.path,
        isolateEnv: true, env: {...env,MDC_LEGACY_DATA_DIR:this.store.dataDir}, readyTimeoutMs: 15000,
      });
    } catch (error) {
      registration.update({ status: 'failed', error: (error as Error).message });
      this.store.updateRun(runId, { status: 'failed', endedAt: nowIso(), errorCode: 'internal', errorMessage: (error as Error).message });
      return { ok: false, summary: `Worker 启动失败: ${(error as Error).message}`, errorCode: 'internal', retryable: false, blocked: true };
    }
    let exitCode: number | null | undefined;
    worker.once('exit', (exit: { code: number | null }) => { exitCode = exit.code; });
    registration.bindControls({ pause: () => worker.pause(), resume: () => worker.resume(), cancel: () => worker.cancel() });
    const snapshot = worker.snapshot();
    registration.update({ status: 'running', pid: snapshot.workerPid, hostPid: snapshot.hostPid, startedAt: nowIso() });
    this.store.updateRun(runId, { pid: snapshot.workerPid, status: 'running', heartbeatAt: nowIso() });
    this.appendLog(logPath, { type: 'worker.started', hostPid: snapshot.hostPid, workerPid: snapshot.workerPid });
    const onMessage = (message: Record<string, unknown>) => {
      if (message.type === 'task.usage' && message.usage) {
        this.recordUsage({ provider: task.provider, model: task.model, taskId: task.id, runId, orchestrationId: task.orchestrationId, ...usage, workerId, agentId: agent.id, purpose: task.role, usage: message.usage as { inputTokens?: number; outputTokens?: number; calls?: number } });
        this.options.contextManager?.observeUsage({ taskId: task.id, agentId: agent.id, usage: message.usage as { inputTokens?: number; outputTokens?: number; calls?: number } });
      }
      if (message.type === 'task.checkpoint') {
        this.store.addCheckpoint({ id: newId('cp'), taskId: task.id, runId, phase: 'paused',
          gitHead: String(message.gitHead), summary: 'Worker 已暂停', data: { clean: message.clean === true, workerId }, createdAt: nowIso() });
      }
      if (message.type === 'task.progress' && message.phase) {
        this.store.updateRun(runId, { heartbeatAt: nowIso(), status: message.phase === 'testing' ? 'testing' : 'running' });
      }
      this.appendLog(logPath, message);
    };
    worker.on('message', onMessage);
    const onAbort = () => { void worker.terminate(); };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      signal.throwIfAborted();
      const message = await worker.executeTask({ task: { ...task, agentId: agent.id } as unknown as Record<string, unknown>, workspacePath: workspace.path, artifactDir, provider: task.provider as 'deepseek' | 'qwen' | 'openai' | 'codex', taskId: task.id, runId });
      await worker.shutdown();
      const audits = Array.isArray(message.permissionAudits) ? message.permissionAudits : [];
      for (const audit of audits) {
        try {
          const item = audit as Record<string, any>;
          this.store.addPermissionAudit({
            id: newId('paudit'), agentId: agent.id, agentProfileId: task.agentProfileId || '', taskId: task.id, runId,
            projectId: task.projectId, operation: String(item.operation || ''), target: String(item.target || ''),
            allowed: Boolean(item.allowed), reason: String(item.reason || ''), rule: String(item.rule || ''),
            legacy: Boolean(item.legacy), at: String(item.at || nowIso()),
          });
        } catch { /* audit failure does not change worker result */ }
      }
      const summary = String(message.summary || (message.ok ? 'worker completed' : 'worker failed'));
      registration.update({ status: message.ok ? 'success' : 'failed', exitCode, error: message.ok ? undefined : summary, result: { ok: Boolean(message.ok), summary } });
      const evidence = message.evidence as ExecutionEvidence | undefined;
      if (evidence?.testResult) {
        this.store.addTestResult({ ...evidence.testResult, id: newId('tr'), runId, taskId: task.id });
      }
      if (!message.ok) {
        const permissionDenied = String(message.errorCode || '') === 'permission_denied';
        this.store.appendEvent('fallback_attempt', { projectId: task.projectId, taskId: task.id, runId, data: { phase: 'failed', provider: task.provider, model: attemptModel, workerId, requestId: usage.requestId, attemptId: usage.attemptId, error: String(message.summary || 'worker failed'), endedAt: nowIso() } });
        this.store.updateRun(runId, { status: 'failed', endedAt: nowIso(), exitCode: evidence?.testResult?.exitCode, errorCode: String(message.errorCode || 'provider_error'), errorMessage: String(message.summary || 'worker failed') });
        return { ok: false, summary: String(message.summary || 'worker failed'), errorCode: (message.errorCode as ExecutionOutcome['errorCode']) || 'provider_error', retryable: !permissionDenied, blocked: permissionDenied || undefined, evidence };
      }
      this.store.updateRun(runId, { status: 'completed', endedAt: nowIso(), exitCode: 0, summary: String(message.summary || '') });
      this.store.appendEvent('fallback_attempt', { projectId: task.projectId, taskId: task.id, runId, data: { phase: 'succeeded', provider: task.provider, model: attemptModel, workerId, requestId: usage.requestId, attemptId: usage.attemptId, endedAt: nowIso() } });
      return { ok: true, summary: String(message.summary || 'worker completed'), evidence };
    } catch (error) {
      registration.update({ status: signal.aborted ? 'cancelled' : exitCode !== undefined ? 'abnormal_exit' : 'failed', exitCode, error: (error as Error).message });
      const cancelled = signal.aborted && signal.reason instanceof Error && signal.reason.message === 'cancelled';
      this.store.updateRun(runId, { status: cancelled ? 'cancelled' : signal.aborted ? 'timed_out' : 'crashed', endedAt: nowIso(), errorCode: signal.aborted ? 'timeout' : 'internal', errorMessage: (error as Error).message });
      this.store.appendEvent('fallback_attempt', { projectId: task.projectId, taskId: task.id, runId, data: { phase: 'failed', provider: task.provider, model: attemptModel, workerId, requestId: usage.requestId, attemptId: usage.attemptId, error: (error as Error).message, endedAt: nowIso() } });
      return { ok: false, summary: (error as Error).message, errorCode: signal.aborted ? 'timeout' : 'internal', retryable: true };
    } finally {
      signal.removeEventListener('abort', onAbort);
      worker.removeListener('message', onMessage);
      await worker.terminate().catch(() => undefined);
      this.store.upsertAgent({ ...agent, status: 'idle', currentTaskId: undefined, currentRunId: undefined });
    }
  }

  private async executeExtracted(task: Task, agent: Agent, signal: AbortSignal): Promise<ExecutionOutcome> {
    const project = this.store.getProject(task.projectId);
    if (!project) return { ok: false, summary: '项目不存在', errorCode: 'internal', retryable: false };

    let workspace = this.findExecutionWorkspace(task);
    if (!workspace) {
      try {
        workspace = this.workspaces.createTaskWorktree(project, task);
        this.mergeDependencyOutputs(task, workspace);
        this.store.addWorkspace(workspace);
      } catch (error) {
        return {
          ok: false,
          summary: `创建工作区失败: ${(error as Error).message}`,
          errorCode: 'internal',
          retryable: false,
          blocked: true,
        };
      }
    }

    const headBefore = this.workspaces.head(workspace.path);
    const runToken = `${task.id}:${task.attempts}:${task.provider}:${headBefore}`;
    const existingRun = this.store.state.runs.find((run) => run.runToken === runToken);
    if (existingRun?.status === 'completed') {
      return { ok: true, summary: '检测到同一 runToken 已完成，跳过重复执行', evidence: {} };
    }

    const runId = newId('run');
    const artifactDir = path.join(this.options.runsDir, runId);
    fs.mkdirSync(artifactDir, { recursive: true });
    const logPath = path.join(artifactDir, 'agent.log');
    this.store.createRun({
      id: runId,
      taskId: task.id,
      agentId: agent.id,
      provider: task.provider,
      model: task.model,
      status: 'starting',
      runToken,
      workspacePath: workspace.path,
      startedAt: nowIso(),
      logPath,
    });
    this.store.upsertAgent({ ...agent, status: 'running', currentTaskId: task.id, currentRunId: runId });
    this.store.updateRun(runId, { status: 'running', heartbeatAt: nowIso() });
    if (task.provider !== 'scripted') {
      try {
        this.preflightTaskBudget(task);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.store.updateRun(runId, { status: 'failed', endedAt: nowIso(), errorCode: 'budget', errorMessage: message });
        this.store.updateTask(task.id, { lastError: message });
        this.store.setTaskStatus(task.id, 'Blocked', { blockedReason: message, lastError: 'budget' });
        return { ok: false, summary: message, errorCode: 'budget', retryable: false, blocked: true };
      }
    }

    const heartbeat = setInterval(() => {
      try { this.store.updateRun(runId, { heartbeatAt: nowIso() }); } catch { /* ignore */ }
    }, 5000);
    heartbeat.unref();

    if (this.workerMode) {
      try {
        return await this.executeWorkerTask(task, agent, workspace, runId, artifactDir, logPath, signal);
      } finally {
        clearInterval(heartbeat);
      }
    }

    const provider = this.options.providerFactory
      ? this.options.providerFactory(task.provider, task.model, task.providerId)
      : createProvider(task.provider);
    const log = (event: import('./types').ProviderEvent) => {
      this.appendLog(logPath, event);
      try {
        this.store.appendEvent('provider_event', {
          taskId: task.id,
          runId,
          agentId: agent.id,
          data: { type: event.type, message: event.message },
        });
      } catch { /* ignore logging failure */ }
    };

    try {
      const executor = new TaskExecutor({
        task,
        workspace,
        runId,
        artifactDir,
        prompt: this.buildPrompt(task, agent),
        handoffPrompt: task.handoffId ? this.buildPrompt(task, agent) : '',
        provider,
        signal,
        ports: {
          preflight: () => {
            this.permission(task, agent, runId, 'project.read', workspace!.path, workspace!.path);
            if (task.provider === 'scripted') return;
            if (this.budget instanceof BudgetManager) this.budget.preflightRun(runId);
            this.preflightTaskBudget(task);
          },
          head: () => this.workspaces.head(workspace!.path),
          writeFile: async (relativePath, content) => {
            this.permission(task, agent, runId, 'file.write', relativePath, workspace!.path);
            this.workspaces.writeClaimedFile(workspace as Workspace, relativePath, content);
          },
          readFile: async (relativePath) => {
            this.permission(task, agent, runId, 'file.read', relativePath, workspace!.path);
            return this.workspaces.readWorkspaceFile(workspace as Workspace, relativePath);
          },
          listFiles: async (relativeDir) => {
            this.permission(task, agent, runId, 'file.read', relativeDir || '.', workspace!.path);
            return this.workspaces.listWorkspaceFiles(workspace as Workspace, relativeDir || '.');
          },
          deleteFile: async (relativePath) => {
            this.permission(task, agent, runId, 'file.delete', relativePath, workspace!.path);
            const safety = safeWorkspacePath(workspace!.path, relativePath, 'file.delete');
            if (!safety.ok || !safety.absolute) throw new Error(safety.reason);
            assertLegacyWrite(this.store.dataDir,safety.absolute,task.projectId);
            fs.rmSync(safety.absolute, { force: false });
          },
          runCommand: async (command, args = []) => {
            assertLegacyExternalExecution(this.store.dataDir);
            const commandText = [command, ...args].join(' ');
            this.permission(task, agent, runId, 'terminal', commandText, workspace!.path, commandText);
            return execFileSync(command, args, { cwd: workspace!.path, encoding: 'utf8', timeout: Math.min(task.timeoutMs || 60000, 60000), windowsHide: true, maxBuffer: 1024 * 1024 });
          },
          fetchUrl: async (targetUrl) => {
            this.permission(task, agent, runId, 'network', targetUrl, workspace!.path);
            const response = await fetch(targetUrl, { signal: AbortSignal.timeout(10000), redirect: 'error' });
            return { status: response.status, body: (await response.text()).slice(0, 100_000) };
          },
          verifyChangedFiles: () => verifyChangedFiles(workspace as Workspace, this.workspaces, task.acceptance.allowTestEdits === true),
          runAcceptance: (abortSignal) => {
            assertLegacyExternalExecution(this.store.dataDir);
            return runAcceptance(
              task.id, workspace as Workspace, runId, this.store, this.workspaces, artifactDir, abortSignal, task.acceptance,
            );
          },
          commit: () => {
            return this.workspaces.commit(workspace as Workspace, `feat(${task.taskKey}): ${task.title}`);
          },
          log,
          checkpoint: (phase, summary, data) => {
            this.store.addCheckpoint({
              id: newId('cp'),
              taskId: task.id,
              runId,
              phase,
              gitHead: this.workspaces.head(workspace!.path),
              summary,
              data: data ?? {},
              createdAt: nowIso(),
            });
          },
          reportUsage: (usage) => {
            if (task.provider !== 'scripted') {
              this.recordUsage({
                provider: task.provider,
                model: task.model,
                taskId: task.id,
                runId,
                agentId: agent.id,
                purpose: task.role,
                usage,
              });
            }
            if (usage) this.options.contextManager?.observeUsage({ taskId: task.id, agentId: agent.id, usage });
          },
          phase: (phase) => {
            this.store.updateRun(runId, { status: phase });
            this.appendLog(logPath, { type: `${phase}.started`, at: nowIso() });
          },
        },
      });
      const result = await executor.execute();
      if (!result.ok) {
        this.store.updateRun(runId, {
          status: result.errorCode === 'timeout' ? 'timed_out' : 'failed',
          endedAt: nowIso(),
          errorCode: result.errorCode,
          errorMessage: result.summary,
          summary: result.summary,
          exitCode: result.evidence?.testResult?.exitCode,
        });
        if (result.errorCode === 'file_claim_violation') {
          this.store.addApproval({
            id: newId('ap'),
            taskId: task.id,
            runId,
            action: 'file_policy_violation',
            risk: 'high',
            status: 'pending',
            requestedAt: nowIso(),
            reason: result.summary,
            payload: { changedFiles: result.evidence?.changedFiles || [] },
          });
        }
        this.appendLog(logPath, { type: 'run.failed', summary: result.summary, errorCode: result.errorCode });
        return {
          ok: false,
          summary: result.summary,
          errorCode: result.errorCode as ExecutionOutcome['errorCode'],
          retryable: result.retryable,
          blocked: result.blocked,
          evidence: result.evidence,
        };
      }
      this.store.updateRun(runId, {
        status: 'completed',
        endedAt: nowIso(),
        exitCode: 0,
        summary: result.summary,
      });
      return {
        ok: true,
        summary: result.summary,
        evidence: {
          testResult: result.evidence?.testResult,
          changedFiles: result.evidence?.changedFiles,
          gitHead: result.evidence?.gitHead,
        },
      };
    } catch (error) {
      const message = (error as Error).message || String(error);
      this.store.updateRun(runId, {
        status: signal.aborted ? 'timed_out' : 'crashed',
        endedAt: nowIso(),
        errorCode: signal.aborted ? 'timeout' : 'internal',
        errorMessage: message,
      });
      return { ok: false, summary: message, errorCode: signal.aborted ? 'timeout' : 'internal', retryable: true };
    } finally {
      clearInterval(heartbeat);
      this.store.upsertAgent({ ...agent, status: 'idle', currentTaskId: undefined, currentRunId: undefined });
    }
  }

  private buildPrompt(task: Task, agent?: Agent): string {
    const safeRuleContext = sanitizeRuleContext(task.ruleContext || '').trim();
    const rules = safeRuleContext
      ? ['', '必须先遵守以下 ACTIVE 工程规则；违规会被自动阻断：', clipText(safeRuleContext, TOKEN_BUDGET.ruleContextChars)]
      : [];
    const tone: Record<string, string> = {
      planner: '果断、直接、有担当：负责拍板和承担结果，不搞平等投票。',
      worker: '务实、直接、有工程判断：说明风险，也提出更好的实现建议，但服从主计划。',
      reviewer: '严谨、略带怀疑：负责挑问题，可以提出异议，但不擅自改主计划。',
      tester: '谨慎、重证据：只认测试结果和复现步骤，可以要求补验证。',
      integrator: '稳健、交付导向：关注合并风险、验收和回滚。',
      fixer: '克制、聚焦根因：只修问题，不做无关改动。',
    };
    const personality = agent ? [
      '',
      `你的角色：${agent.role}；工作性格：${tone[agent.role] || '务实、直接、对结果负责'}`,
      '你有专业判断和建议权：可以指出风险、提出更优做法；但不能擅自修改主计划或扩大文件范围。',
    ] : [];
    const handoff = task.handoffId
      ? this.store.state.handoffs.find((candidate) => candidate.id === task.handoffId)
      : undefined;
    const context = handoff ? this.compactHandoff(handoff) : '';
    const dependencies = this.compactDependencies(task);
    const visualDraft = (task.role === 'worker' || task.role === 'fixer') &&
      task.fileClaims.some(file => /\.(html?|svg|png|jpe?g|webp)$/i.test(file))
      ? ['如果当前工具支持分步写入，请将可预览的阶段成果逐次保存到任务允许修改的文件。例如先保存表盘，再保存指针。未保存的步骤不要宣称已可预览。']
      : [];
    return [
      `目标：${task.title}`,
      `用户原始冻结需求（不可被成员改写）：${task.requirement || '未记录；以任务描述为唯一范围'}`,
      `需求版本：${task.requirementVersion || 'legacy'}`,
      `需求指纹：${task.requirementFingerprint ? JSON.stringify(task.requirementFingerprint) : 'legacy'}`,
      task.contract ? `任务契约：输入=${task.contract.inputs.join(',')}；输出=${task.contract.outputs.join(',')}；禁止=${task.contract.forbidden.join('；')}；接口/验收=${task.contract.interface}；接口版本=${task.contract.interfaceVersion || 'legacy'}；兼容性=${task.contract.compatibility || 'unknown'}；独立审查人=${task.contract.reviewer || 'missing'}；超时=${task.contract.timeoutPolicy || 'legacy'}；重试=${task.contract.retryPolicy || 'legacy'}；恢复=${task.contract.recoveryPolicy || 'legacy'}；证据=${task.contract.evidence.join(',')}` : '',
      clipText(task.description, TOKEN_BUDGET.descriptionChars),
      `允许修改：${task.fileClaims.join(', ')}`,
      `验收：${clipText(task.acceptance.display, 500)}`,
      '不要修改验收测试；不要访问工作区之外。',
      ...visualDraft,
      dependencies,
      context,
      ...personality,
      '需求边界（最高优先级）：只实现用户明确要求和本任务描述；禁止添加未要求的模块、页面、按钮或功能；交付物只能来自当前项目群；缺少核心功能或夹带额外模块，必须判定失败。',
      ...rules,
    ].join('\n');
  }

  /** 所有上下游角色共享同一套压缩依赖摘要；不注入完整输出、diff 或日志。 */
  private compactDependencies(task: Task): string {
    const lines: string[] = [];
    for (const id of (task.dependsOn || []).slice(0, 5)) {
      const dependency = this.store.getTask(id);
      if (!dependency) continue;
      const tests = this.store.state.testResults.filter((test) => test.taskId === id).slice(-2);
      const checkpoint = [...this.store.state.checkpoints].reverse().find((item) => item.taskId === id);
      lines.push([
        `依赖：${String(dependency.title || '').slice(0, 100)}`,
        `状态：${dependency.status}`,
        `文件：${(dependency.fileClaims || []).slice(0, 8).join(', ') || '无'}`,
        `测试：${tests.length ? tests.map((test) => (test.passed ? '通过' : '失败')).join('/') : '无'}`,
        `checkpoint：${checkpoint?.id || '无'}`,
      ].join('；'));
    }
    if (!lines.length) return '';
    return ['', '已完成上游摘要（只读摘要；细节按路径自行读取）：', ...lines].join('\n').slice(0, 1200);
  }

  /** 交接只传短摘要和指针；详细内容由下一位按需读文件/commit。 */
  private compactHandoff(handoff: import('./types').Handoff): string {
    const clip = (value: unknown, max: number) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
    const lines = [
      '',
      'A→B 交接摘要（只读摘要；细节按文件路径自行读取，禁止重复已完成工作）：',
      `目标：${clip(handoff.goal, 180)}`,
      `已完成：${(handoff.completed || []).slice(0, 3).map((item) => clip(item, 180)).join('；') || '无'}`,
      `修改文件：${(handoff.filesChanged || []).slice(0, 12).join(', ') || '无'}`,
      `测试：${(handoff.tests || []).slice(0, 4).map((test) => `${clip((test as { command?: string }).command, 80)}:${(test as { passed?: boolean }).passed ? '通过' : '失败'}`).join('；') || '无'}`,
      `未解决：${(handoff.unresolved || []).slice(0, 3).map((item) => clip(item, 180)).join('；') || '无'}`,
      `下一步：${(handoff.nextSteps || []).slice(0, 3).map((item) => clip(item, 160)).join('；') || '继续当前任务'}`,
      `checkpoint：${clip(handoff.checkpointId, 80) || '无'}`,
    ];
    return lines.join('\n').slice(0, 1400);
  }
}
