import {
  AcceptanceSpec,
  Provider,
  ProviderEvent,
  ProviderRunContext,
  ProviderUsageInput,
  Task,
  TestResult,
  Workspace,
} from './types';

export interface TaskExecutorPorts {
  /** 预算/策略前置检查；失败时抛错，不访问 Store。 */
  preflight(): void;
  head(): string;
  writeFile(relativePath: string, content: string): Promise<void>;
  readFile(relativePath: string): Promise<string>;
  listFiles(relativeDir?: string): Promise<string[]>;
  deleteFile?(relativePath: string): Promise<void>;
  runCommand?(command: string, args?: string[]): Promise<string>;
  fetchUrl?(url: string): Promise<{ status: number; body: string }>;
  verifyChangedFiles(): { changedFiles: string[]; violation?: string };
  runAcceptance(signal: AbortSignal): Promise<{
    result: TestResult;
    changedFiles: string[];
    violation?: string;
    evidenceFailure?: string;
  }>;
  commit(): string;
  log(event: ProviderEvent): void;
  checkpoint(phase: string, summary: string, data?: unknown): void;
  reportUsage(usage?: ProviderUsageInput): void;
  phase?(phase: 'testing' | 'running'): void;
}

export interface TaskExecutorInput {
  task: Task;
  workspace: Workspace;
  runId: string;
  artifactDir: string;
  prompt: string;
  handoffPrompt?: string;
  provider: Provider;
  signal: AbortSignal;
  ports: TaskExecutorPorts;
}

export interface TaskExecutionResult {
  ok: boolean;
  summary: string;
  errorCode?: string;
  retryable?: boolean;
  blocked?: boolean;
  usageReported?: boolean;
  evidence?: {
    testResult?: TestResult;
    changedFiles?: string[];
    gitHead?: string;
  };
}

/**
 * 纯任务执行器：Provider 执行 + 文件/测试/提交编排。
 * 不导入 StateStore，不直接读取/修改 Supervisor 状态；所有副作用通过 ports 回调。
 * 暂停/恢复/取消由本类控制，取消会传播到 Provider 的 AbortSignal。
 */
export class TaskExecutor {
  private paused = false;
  private pausedWaiters: Array<() => void> = [];
  private readonly controller = new AbortController();
  private canceled = false;
  private usageReported = false;

  constructor(private readonly input: TaskExecutorInput) {
    if (input.signal.aborted) this.controller.abort();
    input.signal.addEventListener('abort', () => this.cancel(), { once: true });
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    for (const resolve of this.pausedWaiters.splice(0)) resolve();
  }

  cancel(): void {
    this.canceled = true;
    this.controller.abort();
    for (const resolve of this.pausedWaiters.splice(0)) resolve();
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  private async beforeOperation(): Promise<void> {
    await this.waitIfPaused();
    this.controller.signal.throwIfAborted();
  }

  async execute(): Promise<TaskExecutionResult> {
    const { task, workspace, runId, artifactDir, provider, ports } = this.input;
    try {
      await this.waitIfPaused();
      if (this.canceled || this.controller.signal.aborted) {
        return { ok: false, summary: '任务已取消', errorCode: 'timeout', retryable: false };
      }

      const health = await provider.health();
      if (!health.available || !health.authenticated) {
        return {
          ok: false,
          summary: health.reason || `${task.provider} 不可用`,
          errorCode: health.available ? 'auth' : 'config',
          retryable: false,
          blocked: true,
        };
      }

      ports.preflight();
      const context: ProviderRunContext = {
        task,
        workspace,
        runId,
        workspacePath: workspace.path,
        artifactDir,
        prompt: this.input.prompt,
        handoffPrompt: this.input.handoffPrompt || '',
        signal: this.controller.signal,
        tools: {
          writeFile: async (relativePath, content) => { await this.beforeOperation(); return ports.writeFile(relativePath, content); },
          readFile: async (relativePath) => ports.readFile(relativePath),
          listFiles: async (relativeDir) => ports.listFiles(relativeDir),
          deleteFile: ports.deleteFile ? async (relativePath) => { await this.beforeOperation(); return ports.deleteFile!(relativePath); } : undefined,
          runCommand: ports.runCommand ? async (command, args) => { await this.beforeOperation(); return ports.runCommand!(command, args); } : undefined,
          fetchUrl: ports.fetchUrl ? async (url) => { await this.beforeOperation(); return ports.fetchUrl!(url); } : undefined,
        },
        log: (event) => ports.log(event),
        reportUsage: (usage) => {
          this.usageReported = true;
          ports.reportUsage(usage);
        },
        checkpoint: async (phase, summary, data) => {
          ports.checkpoint(phase, summary, data);
        },
      };

      await this.waitIfPaused();
      if (this.canceled || this.controller.signal.aborted) {
        return { ok: false, summary: '任务已取消', errorCode: 'timeout', retryable: false };
      }
      const providerResult = await provider.run(context);
      if (task.provider !== 'scripted' && !this.usageReported && providerResult.usage) {
        ports.reportUsage(providerResult.usage);
      }
      if (!providerResult.ok) {
        ports.log({ type: 'provider.failed', message: providerResult.summary, at: new Date().toISOString() });
        return {
          ok: false,
          summary: providerResult.summary,
          errorCode: providerResult.errorCode,
          retryable: providerResult.retryable === true,
          blocked: providerResult.blocked === true,
          usageReported: this.usageReported,
        };
      }

      await this.beforeOperation();
      const changed = ports.verifyChangedFiles();
      if (!changed.changedFiles.length) {
        return {
          ok: false,
          summary: 'Agent 没有产生任何文件变化',
          errorCode: 'provider_error',
          retryable: true,
        };
      }
      if (changed.violation) {
        return {
          ok: false,
          summary: changed.violation,
          errorCode: 'file_claim_violation',
          retryable: false,
          blocked: true,
        };
      }

      if (task.testRequired === false) {
        await this.beforeOperation();
        const commit = ports.commit();
        ports.checkpoint('completed_without_tests', providerResult.summary, { changedFiles: changed.changedFiles });
        ports.log({ type: 'task.evidence', message: `${providerResult.summary}; skipped acceptance tests`, at: new Date().toISOString(), data: { commit, skippedTests: true, changedFiles: changed.changedFiles } });
        return {
          ok: true,
          summary: `${providerResult.summary}; 按任务策略跳过验收测试`,
          evidence: { changedFiles: changed.changedFiles, gitHead: commit },
        };
      }

      ports.phase?.('testing');
      ports.log({ type: 'test.started', message: task.acceptance.display, at: new Date().toISOString() });
      const acceptance = await ports.runAcceptance(this.controller.signal);
      if (!acceptance.result.passed || acceptance.violation) {
        const reason = acceptance.violation || `验收失败 (exit ${acceptance.result.exitCode})`;
        ports.checkpoint('test_failed', reason, {
          testResultId: acceptance.result.id,
          stdoutPath: acceptance.result.stdoutPath,
        });
        return {
          ok: false,
          summary: reason,
          errorCode: 'test_failed',
          retryable: !acceptance.evidenceFailure && task.attempts < task.maxAttempts,
          evidence: { testResult: acceptance.result, changedFiles: acceptance.changedFiles },
        };
      }

      await this.beforeOperation();
      const commit = ports.commit();
      ports.checkpoint('completed', providerResult.summary, {
        testResultId: acceptance.result.id,
        changedFiles: acceptance.changedFiles,
      });
      ports.log({
        type: 'task.evidence',
        message: providerResult.summary,
        at: new Date().toISOString(),
        data: { commit, testExitCode: acceptance.result.exitCode, changedFiles: acceptance.changedFiles },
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
      const budgetError = (error as Error).name === 'BudgetExceededError';
      const permissionError = (error as Error).name === 'PermissionDeniedError';
      return {
        ok: false,
        summary: message,
        errorCode: budgetError ? 'budget' : permissionError ? 'permission_denied' : this.canceled || this.controller.signal.aborted ? 'timeout' : 'internal',
        retryable: !budgetError && !permissionError,
        blocked: budgetError || permissionError || undefined,
      };
    }
  }

  private async waitIfPaused(): Promise<void> {
    while (this.paused && !this.controller.signal.aborted) {
      await new Promise<void>((resolve) => this.pausedWaiters.push(resolve));
    }
  }
}
