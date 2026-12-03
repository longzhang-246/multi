import fs from 'node:fs';
import { assertLegacyWrite } from './legacy-write-guard';
import { createHash } from 'node:crypto';
import { planFunctionalCases, htmlFunctionalTestFiles, requiresPlanFunctionalTests } from './plan-validator';
import { requiredNodeTestFailure, verifyChangedFiles } from './test-runner';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { StateStore, newId, nowIso } from './store';
import { AgentRuntime } from './agent-runtime';
import { ContextManager } from './context-manager';
import { DynamicPlanner, DevelopmentPlan, PlannedTask, RepoScan } from './planner';
import { ReviewGate } from './review';
import { toReviewFindings } from './review';
import { resolveReviewerConsensus, ReviewerOpinion } from './review-consensus';
import { ProjectSessionLog } from './project-session-log';
import { ProjectLogStore } from './project-log';
import { OrchestrationLease } from './orchestration-lease';
import { LogConsistencyGuard, hashGitFiles, hashWorkingFiles } from './log-consistency';
import { CostPolicy, loadCostPolicyConfig } from './cost-policy';
import { approvalFromFindings, ReviewOutputError } from './review-schema';
import { Scheduler } from './scheduler';
import { WorkspaceManager } from './workspace';
import { runProcess } from './exec';
import { createProvider } from './providers';
import { Agent, AgentRole, ProviderHealth, ProviderKind, SchedulerSummary, Task, ReviewFinding, SeverityConflict, ExecutionOutcome } from './types';
import { loadBudgetConfig, BudgetGuard } from './budget';
import { LifecycleManager, RequirementBaseline, DesignAssessment } from './lifecycle';
import { validateFingerprint, scopeViolations } from './requirement-scope';
import { BudgetManager } from './budget-manager';
import { ModelRegistry } from './model-registry';
import { ExecutionRouter, RoutingStrategy } from './execution-router';
import { AgentHandoffCoordinator } from './agent-handoff-coordinator';
import { modelFor } from './model-config';
import { AgentOperation, checkAgentPermission } from './agent-permissions';

export interface AiReviewer {
  provider?: ProviderKind;
  model?: string;
  lastUsage?: { inputTokens?: number; outputTokens?: number; calls?: number };
  review(input: { task: Task; diff: string; testPassed: boolean; workspacePath?: string; requirements?: Array<{ id: string; text: string; verify: string }> }): Promise<{
    approved: boolean;
    issues: string[];
    findings?: import('./types').ReviewFinding[];
    rawResponse?: string;
    parseError?: string;
    repairAttempts?: number;
  }>;
}

export interface OrchestrationControl {
  signal: AbortSignal;
  isPaused(): boolean;
  waitIfPaused(): Promise<void>;
  onStage?: (stage: string, status: 'started' | 'completed' | 'failed' | 'info', message?: string, data?: unknown) => void;
  onScheduler?: (scheduler: Scheduler) => void;
}

export function reconcileSeverity(reviewerFindings: ReviewFinding[], systemFindings: ReviewFinding[]): SeverityConflict[] {
  const conflicts: SeverityConflict[] = [];
  for (const rule of systemFindings) {
    for (const reviewer of reviewerFindings) {
      const sameLocation = (!rule.file || !reviewer.file || rule.file === reviewer.file) &&
        (rule.line === undefined || reviewer.line === undefined || rule.line === reviewer.line);
      const sameSecurity = reviewer.issueType === 'security' || /eval|secret|password|凭据|密钥|注入/i.test(reviewer.explanation);
      if (sameLocation && sameSecurity && reviewer.severity !== rule.severity) {
        conflicts.push({
          type: 'severity_conflict', ruleId: rule.ruleId, file: rule.file, line: rule.line,
          reviewerSeverity: reviewer.severity, ruleSeverity: rule.severity,
          reviewerExplanation: reviewer.explanation, ruleExplanation: rule.explanation,
        });
      }
    }
  }
  return conflicts;
}

export interface OrchestratorOptions {
  baseDir: string;
  runsDir?: string;
  costPolicy?: CostPolicy;
  workspacesDir?: string;
  concurrency?: number;
  workerMode?: boolean;
  /** Explicit per-orchestrator worker environment; avoids process-global test env races. */
  workerEnv?: Record<string, string>;
  plannerMode?: 'rules' | 'ai';
  reviewerMode?: 'deterministic' | 'ai';
  orchestrationId?: string;
  control?: OrchestrationControl;
  /** 默认 true：没有真实 Provider 时必须在执行前阻塞，不使用 scripted 冒充 AI。 */
  requireRealProvider?: boolean;
  /** 仅测试框架使用；真实运行不要覆盖 Provider。 */
  providerOverride?: ProviderKind;
  /** 仅测试框架可显式打开；报告会标记 realAi=false。 */
  allowScriptedForTests?: boolean;
  maxRepairCycles?: number;
  contextLimitTokens?: number;
  payloads?: Record<string, string>;
  fixPayloads?: Record<string, string>;
  providerFactory?: (kind: Task['provider']) => import('./types').Provider;
  aiPlanner?: {
    provider?: ProviderKind;
    model?: string;
    lastUsage?: { inputTokens?: number; outputTokens?: number; calls?: number };
    plan(input: { project: { id: string; rootPath: string }; goal: string; scan: RepoScan }): Promise<DevelopmentPlan>;
  };
  aiReviewer?: AiReviewer;
  /** 按 Registry 选择与开发者不同的 Reviewer；不可用则回退 aiReviewer 并标记 single_model。 */
  aiReviewers?: Partial<Record<ProviderKind, AiReviewer>>;
  aiReviewerForTask?: (task: Task, developerProvider?: ProviderKind) => AiReviewer | undefined;
  /** 生产开关：MDC_REVIEW_CONSENSUS=enabled 时启用多 Reviewer Consensus；默认旧路径。 */
  reviewConsensus?: boolean;
  consensusReviewers?: ProviderKind[];
  takeoverPreference?: ProviderKind[];
  fallbackAgent?: import("./agent-handoff-coordinator").HandoffCoordinatorOptions["fallbackAgent"];
  maxTakeovers?: number;
  providerLocked?: boolean;
  engineeringRules?: import('./engineering-rules').EngineeringRuleCenter;
  /** 验收/专项测试可显式指定 Fixer Provider；生产默认仍由 Router 选择。 */
  fixerProvider?: ProviderKind;
  /** 专项测试可固定/裁剪 Planner 产物；生产不设置，Qwen 规划不变。 */
  planTransform?: (plan: DevelopmentPlan) => DevelopmentPlan | Promise<DevelopmentPlan>;
  registry?: ModelRegistry;
  routingStrategy?: RoutingStrategy;
  finalReview?: boolean;
  /** Experimental only; never default-on. Task book requires independent final acceptance. */
  fastFinalReview?: boolean;
  budget?: BudgetManager;
  /** UI-05: pick an enabled, tested Agent profile. Disabled/unready profiles are never returned by the SettingsCenter. */
  manualReviewRepairApproval?: boolean;
  manualIntegrator?: DevelopmentPlan['tasks'][number];
  selectManualIntegrator?: (task: Task) => ReturnType<NonNullable<OrchestratorOptions['agentSelector']>>;
  agentSelector?: (role: AgentRole, task: Task) => { name?: string; provider: ProviderKind; providerId?: string; model?: string; agentId?: string; permissions?: string[]; lifecycle?: string } | undefined;
  agentLifecycleResolver?: (agentProfileId: string, task?: Task) => string | undefined;
  capabilityExecutionBlock?: (task: Task) => string | undefined;
  agentBudgetResolver?: (agentProfileId: string) => number | undefined;
}

export interface OrchestrationReport {
  id: string;
  projectId: string;
  goal: string;
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  blockedReason?: string;
  realAi: boolean;
  provider?: ProviderKind;
  providerHealth: Record<string, ProviderHealth>;
  plannerMode: string;
  reviewerMode: string;
  plan?: DevelopmentPlan;
  scheduler: SchedulerSummary[];
  tasks: Array<{
    id: string;
    key: string;
    title: string;
    role: AgentRole;
    status: string;
    provider?: ProviderKind;
    agentId?: string;
    reviewApproved?: boolean;
    reviewIssues?: string[];
    tests: Array<{ command: string; passed: boolean; exitCode: number }>;
  }>;
  agents: Agent[];
  reviews: Array<Record<string, unknown>>;
  handoffs: Array<Record<string, unknown>>;
  integration?: {
    attempted: boolean;
    passed: boolean;
    taskId?: string;
    commit?: string;
    candidateBranch?: string;
    requiresApproval?: boolean;
    test?: { command: string; passed: boolean; exitCode: number };
    reason?: string;
  };
  taskIntegrations?: Array<{
    taskId: string;
    title: string;
    finalReview: { attempted: boolean; passed: boolean; reason: string };
    integration?: {
      attempted: boolean;
      passed: boolean;
      taskId?: string;
      commit?: string;
      test?: { command: string; passed: boolean; exitCode: number };
      reason?: string;
    };
  }>;
  finalReview?: {
    attempted: boolean;
    passed: boolean;
    reviewerProvider?: ProviderKind;
    reviewerModel?: string;
    reason?: string;
    findings?: number;
  };
  parallel?: {
    workerRuns: number;
    startDeltaMs: number | null;
    overlapping: boolean;
  };
  logPath: string;
  reportPath?: string;
  modelRoutes?: Array<Record<string, unknown>>;
  takeovers?: Array<Record<string, unknown>>;
}

interface ReviewLoopResult {
  passed: boolean;
  exhausted: boolean;
  reason: string;
}

interface RunState {
  agentsByTask: Map<string, Agent>;
  reviewerByTask: Map<string, Agent>;
  payloads: Record<string, string>;
  fixPayloads: Record<string, string>;
  reviews: Array<Record<string, unknown>>;
  schedulerSummaries: SchedulerSummary[];
  modelRoutes: Array<Record<string, unknown>>;
  takeovers: Array<Record<string, unknown>>;
}

function agentName(role: AgentRole, index: number): string {
  const names: Record<AgentRole, string> = {
    orchestrator: 'Orchestrator',
    planner: 'Planner',
    worker: 'Developer',
    fixer: 'Fixer',
    tester: 'Tester',
    reviewer: 'Reviewer',
    integrator: 'Integrator',
  };
  return `${names[role]}-${index}`;
}

interface RunAuditContext {
  projectId: string;
  orchestrationId: string;
  runId: string;
  sessionLog: ProjectSessionLog;
  projectLog: ProjectLogStore;
  consistency: LogConsistencyGuard;
  sessionListener: (event: Record<string, unknown>) => void;
  unregisterGuard: () => void;
  status: 'ACTIVE' | 'FINISHING' | 'FINISHED' | 'DEGRADED';
  closeErrors: string[];
  finishEventWritten: boolean;
}

export class AutonomousOrchestrator {
  private readonly runsDir: string;
  private readonly workspacesDir: string;
  private readonly concurrency: number;
  private activeRun = false;
  private activeOrchestrationId?: string;
  private orchestrationLease?: OrchestrationLease;
  private readonly finishedReportIds = new Set<string>();
  private readonly maxRepairCycles: number;
  private readonly reviewConsensus: boolean;
  private readonly consensusReviewers?: ProviderKind[];
  private readonly requireRealProvider: boolean;
  private readonly allowScripted: boolean;
  private readonly workspaces: WorkspaceManager;
  private readonly context: ContextManager;
  private readonly budget: BudgetManager;
  private readonly registry?: ModelRegistry;
  private readonly router = new ExecutionRouter();
  private readonly costPolicy: CostPolicy;
  private readonly engineeringRules?: import('./engineering-rules').EngineeringRuleCenter;

  constructor(
    private readonly store: StateStore,
    private readonly options: OrchestratorOptions,
  ) {
    this.runsDir = path.resolve(options.runsDir || path.join(options.baseDir, 'runs'));
    this.workspacesDir = path.resolve(options.workspacesDir || path.join(options.baseDir, 'workspaces'));
    this.concurrency = Math.max(1, options.concurrency || 2);
    this.maxRepairCycles = Math.max(0, options.maxRepairCycles ?? 2);
    this.reviewConsensus = options.reviewConsensus ?? process.env.MDC_REVIEW_CONSENSUS === 'enabled';
    this.consensusReviewers = options.consensusReviewers;
    this.requireRealProvider = options.requireRealProvider !== false;
    this.allowScripted = options.allowScriptedForTests === true;
    this.workspaces = new WorkspaceManager(this.workspacesDir,this.store.dataDir);
    this.engineeringRules = options.engineeringRules;
    this.context = new ContextManager(store, {
      workspaces: this.workspaces,
      contextLimitTokens: options.contextLimitTokens,
    });
    this.budget = options.budget || BudgetManager.fromStore(store, options.baseDir);
    this.registry = options.registry;
    this.costPolicy = options.costPolicy || new CostPolicy(loadCostPolicyConfig(options.baseDir));
  }

  private createAgent(role: AgentRole, provider: ProviderKind, index: number, name?: string): Agent {
    return this.store.upsertAgent({
      id: newId('ag'),
      name: name || agentName(role, index),
      role,
      provider,
      status: 'idle',
    });
  }

  private ownTasks(projectId: string): Task[] {
    const runId = this.activeOrchestrationId ?? this.options.orchestrationId;
    return this.store.listTasks(projectId).filter((task) => task.purpose !== 'capability_retest' && (!runId || task.orchestrationId === runId));
  }

  private async providerHealth(): Promise<{
    health: Record<string, ProviderHealth>;
    real?: ProviderKind;
  }> {
    const health: Record<string, ProviderHealth> = {};
    for (const kind of ['deepseek', 'codex', 'scripted'] as ProviderKind[]) {
      try {
        health[kind] = await createProvider(kind).health();
      } catch (error) {
        health[kind] = {
          id: kind,
          kind,
          available: false,
          authenticated: false,
          reason: (error as Error).message,
        };
      }
    }
    const preferred = process.env.MDC_PROVIDER as ProviderKind | undefined;
    const real = [preferred, 'deepseek', 'codex'].find(
      (kind): kind is ProviderKind =>
        kind !== undefined &&
        kind !== 'scripted' &&
        Boolean(health[kind]?.available && health[kind]?.authenticated),
    );
    return { health, real };
  }

  private applyPayload(task: Task, payloads: Record<string, string>): void {
    const files: Array<{ path: string; content: string }> = [];
    for (const claim of task.fileClaims) {
      const content = payloads[claim];
      if (typeof content === 'string') files.push({ path: claim, content });
    }
    if (files.length) this.store.updateTask(task.id, { payload: { files } });
  }

  private createRunAuditContext(projectId: string, orchestrationId: string, runId: string): RunAuditContext {
    let session: ProjectSessionLog | undefined;
    let project: ProjectLogStore | undefined;
    let unregisterGuard: (() => void) | undefined;
    let listener: ((event: Record<string, unknown>) => void) | undefined;
    try {
      session = ProjectSessionLog.open(this.runsDir, projectId);
      project = new ProjectLogStore(this.runsDir, projectId);
      const guard = new LogConsistencyGuard(project, this.runsDir);
      listener = (event: Record<string, unknown>) => {
        if (event.projectId && event.projectId !== projectId) return;
        const task = event.taskId ? this.store.getTask(String(event.taskId)) : undefined;
        const eventOrchestrationId = String(event.orchestrationId || task?.orchestrationId || '');
        if (eventOrchestrationId && eventOrchestrationId !== orchestrationId) return;
        if (!eventOrchestrationId && event.type === 'orchestrator_finished' && event.runId && event.runId !== runId) return;
        session!.append(event);
        project!.append({
          eventId: `store_${String(event.seq || Date.now())}_${String(event.type)}`,
          sessionId: session!.sessionId,
          orchestrationId,
          runId: event.runId as string,
          taskId: event.taskId as string,
          provider: event.data ? String((event.data as Record<string, unknown>).provider || '') : undefined,
          type: String(event.type),
          data: (event.data as Record<string, unknown>) || {},
        });
      };
      unregisterGuard = this.store.registerStatusGuard(orchestrationId, (task, to, patch) => {
        if (to === 'Completed') guard.persistCritical(task.id, { type: 'task.completed', status: 'Completed', taskId: task.id, data: { commit: (patch as Record<string, unknown>).commit } });
        else if (to === 'Failed') guard.persistCritical(task.id, { type: 'task.failed', status: 'Failed', taskId: task.id, data: { reason: task.lastError || task.blockedReason } });
        else if (to === 'Blocked') guard.persistCritical(task.id, { type: 'task.blocked', status: 'Blocked', taskId: task.id, data: { reason: task.blockedReason || task.lastError } });
      });
      this.store.on('event', listener);
      // TEMP compatibility during staged migration; removed after all callers use context.
      return { projectId, orchestrationId, runId, sessionLog: session, projectLog: project, consistency: guard, sessionListener: listener, unregisterGuard, status: 'ACTIVE', closeErrors: [], finishEventWritten: false };
    } catch (error) {
      try { unregisterGuard?.(); } catch { /* preserve init error */ }
      try { if (listener) this.store.off('event', listener); } catch { /* preserve init error */ }
      try { session?.close(); } catch { /* preserve init error */ }
      try { project?.rebuildIndex(); } catch { /* preserve init error */ }
      throw new Error(`production audit init failed: ${(error as Error).message}`);
    }
  }

  private closeRunAuditContext(context: RunAuditContext): void {
    if (context.status === 'FINISHED') return;
    context.status = 'FINISHING';
    context.closeErrors.length = 0;
    try { this.store.off('event', context.sessionListener); } catch (error) { context.closeErrors.push(`listener remove: ${(error as Error).message}`); }
    try { context.unregisterGuard(); } catch (error) { context.closeErrors.push(`guard unregister: ${(error as Error).message}`); }
    try { context.sessionLog.close(); } catch (error) { context.closeErrors.push(`session close: ${(error as Error).message}`); }
    try { context.projectLog.rebuildIndex(); } catch (error) { context.closeErrors.push(`project index: ${(error as Error).message}`); }
    if (context.closeErrors.length) { context.status = 'DEGRADED'; throw new Error(`production audit cleanup failed: ${context.closeErrors.join('; ')}`); }
    context.status = 'FINISHED';
  }
  private normalizeBudgetBlocked(projectId: string): void {
    for (const task of this.ownTasks(projectId)) {
      if (!['Running', 'Ready', 'Retrying'].includes(task.status)) continue;
      const reason = task.lastError || task.blockedReason || '';
      if (!/预算|费用.*上限|budget/i.test(reason)) continue;
      this.store.setTaskStatus(task.id, 'Blocked', { blockedReason: reason, lastError: 'budget' });
      this.store.appendEvent('task_budget_blocked', { projectId, taskId: task.id, data: { reason } });
    }
  }

  private enforceEngineeringRules(task: Task, outcome: ExecutionOutcome, stage: string): ExecutionOutcome {
    if (!this.engineeringRules) return outcome;
    const runForScope = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
    const fingerprintIssues = validateFingerprint(task);
    const changedFiles = Array.isArray(outcome.evidence?.changedFiles) ? outcome.evidence!.changedFiles as string[] : [];
    let scopeIssues = fingerprintIssues;
    if (task.requirementFingerprint && runForScope?.workspacePath) {
      let executedText = '';
      for (const file of changedFiles.slice(0, 30)) {
        try { executedText += '\n' + fs.readFileSync(path.join(runForScope.workspacePath, file), 'utf8'); } catch { /* missing file */ }
      }
      scopeIssues = scopeIssues.concat(scopeViolations({
        goal: task.requirement || task.requirementFingerprint.coreFunctions.join('\n'),
        coreFunctions: task.requirementFingerprint.coreFunctions,
        changedFiles,
        allowedFiles: task.requirementFingerprint.allowedFiles,
        diffText: executedText,
      }));
    }
    if (scopeIssues.length) {
      const summary = [...new Set(scopeIssues)].join('; ');
      this.store.updateTask(task.id, { blockedReason: summary, lastError: 'requirement_drift' });
      this.store.appendEvent('requirement_scope_blocked', { projectId: task.projectId, taskId: task.id, runId: runForScope?.id, data: { stage, issues: scopeIssues, requirementFingerprint: task.requirementFingerprint } });
      return { ...outcome, ok: false, blocked: true, retryable: false, errorCode: 'rule_violation', summary: '需求偏离，已阻断: ' + summary };
    }
    const run = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
    const check = this.engineeringRules.check({
      task,
      stage,
      changedFiles: Array.isArray(outcome.evidence?.changedFiles) ? outcome.evidence!.changedFiles as string[] : [],
      workspacePath: run?.workspacePath,
      runId: run?.id,
      evidence: [run?.logPath || '', run?.rawEventPath || ''],
    });
    if (!check.blocked) return outcome;
    const summary = check.violations.map((v) => `${v.rule.name}: ${v.reason}`).join('; ');
    this.store.updateTask(task.id, { blockedReason: summary, lastError: 'rule_violation' });
    this.store.appendEvent('rule_blocked', {
      projectId: task.projectId,
      taskId: task.id,
      runId: run?.id,
      data: { stage, violations: check.violations.map((v) => ({ ruleId: v.rule.ruleId, name: v.rule.name, reason: v.reason, evidence: v.evidence })) },
    });
    return { ...outcome, ok: false, blocked: true, retryable: false, errorCode: 'rule_violation', summary: `工程规则阻断: ${summary}` };
  }

  private async runScheduler(projectId: string, state: RunState, audit: RunAuditContext): Promise<SchedulerSummary> {
    const control = this.options.control;
    await control?.waitIfPaused();
    if (control?.signal.aborted) {
      return { total: 0, completed: 0, failed: 0, blocked: 0, cancelled: 0 };
    }
    const runtime = new AgentRuntime(this.store, this.workspaces, {
      runsDir: this.runsDir,
      workspacesDir: this.workspacesDir,
      budget: this.budget,
      providerFactory: this.options.providerFactory,
      agentBudgetResolver: this.options.agentBudgetResolver,
      contextManager: this.context,
      workerMode: this.options.workerMode,
      workerEnv: this.options.workerEnv,
      agentLifecycleResolver: this.options.agentLifecycleResolver,
      capabilityExecutionBlock: this.options.capabilityExecutionBlock,
      ipcEventSink: (event) => {
        audit.projectLog.append({
          eventId: String(event.eventId || `ipc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`),
          sessionId: audit.sessionLog.sessionId,
          runId: event.runId as string,
          taskId: event.taskId as string,
          workerId: event.workerId as string,
          instanceId: event.instanceId as string,
          generation: Number(event.generation || 0),
          provider: event.provider as string,
          type: 'worker.ipc',
          data: event,
        });
      },
    });
    const scheduler = new Scheduler(
      this.store,
      async (task, signal) => {
        let agent = state.agentsByTask.get(task.id);
        if (agent && task.agentName && (agent.name !== task.agentName || agent.provider !== task.provider)) {
          agent = this.createAgent(task.role, task.provider, state.agentsByTask.size + 1, task.agentName);
          state.agentsByTask.set(task.id, agent);
        }
        if (!agent) {
          return {
            ok: false,
            summary: `任务没有分配 Agent: ${task.id}`,
            errorCode: 'internal',
            retryable: false,
            blocked: true,
          };
        }
        const repairApproval = this.options.manualReviewRepairApproval && task.role === 'fixer' && Boolean(task.parentTaskId);
        const gate = await this.engineeringRules?.awaitManualApproval(task, signal, undefined, repairApproval);
        if (gate && !gate.approved) {
          const summary = `人工审批阻断: ${gate.reason || '未批准'}`;
          this.store.updateTask(task.id, { blockedReason: summary, lastError: 'manual_approval_required' });
          this.store.appendEvent('manual_approval_blocked', { projectId: task.projectId, taskId: task.id, data: { approvalId: gate.approval?.approvalId, reason: gate.reason } });
          return { ok: false, blocked: true, retryable: false, errorCode: 'rule_violation', summary };
        }
        const preflightIssues = validateFingerprint(task);
        if (preflightIssues.length) {
          this.store.updateTask(task.id, { blockedReason: preflightIssues.join('; '), lastError: 'requirement_drift' });
          this.store.appendEvent('requirement_preflight_blocked', { projectId: task.projectId, taskId: task.id, data: { issues: preflightIssues, requirementFingerprint: task.requirementFingerprint } });
          return { ok: false, blocked: true, retryable: false, errorCode: 'rule_violation', summary: 'preflight fingerprint: ' + preflightIssues.join('; ') };
        }
        await scheduler.waitUntilRunnable(task.id, signal);
        return this.enforceEngineeringRules(task, await runtime.execute(task, agent, signal), 'worker');
      },
      {
        concurrency: this.concurrency,
        retryBaseDelayMs: 300,
        retryMaxDelayMs: 2000,
        signal: control?.signal,
        onFailure: this.registry
          ? (task, outcome) => {
              const coordinator = new AgentHandoffCoordinator(this.store, {
                workspaces: this.workspaces,
                registry: this.registry!,
                contextLimitTokens: this.options.contextLimitTokens,
                maxTakeovers: Math.max(0, Math.min(4, this.options.maxTakeovers ?? 2)),
                fallbackPreference: this.options.takeoverPreference,
                fallbackAgent: this.options.fallbackAgent,
                budget: this.budget,
              });
              const result = coordinator.handleFailure(task, outcome);
              if (result.recovered) {
                state.takeovers.push({
                  taskId: task.id,
                  from: result.handoff?.failedProvider || task.provider,
                  to: result.fallback?.provider,
                  mode: result.mode,
                  reason: result.reason,
                  handoffId: result.handoff?.id,
                  checkpointId: result.checkpoint?.id,
                  gitHead: result.handoff?.gitHead,
                  failureType: result.handoff?.failureType,
                });
                this.store.appendEvent('model_takeover_recorded', {
                  projectId: task.projectId,
                  taskId: task.id,
                  data: result,
                });
              }
              if (this.options.fallbackAgent && !result.recovered) {
                if (outcome.errorCode === "timeout") outcome.retryable = false;
                if (result.reason.startsWith("Fallback 预算阻断")) {
                  outcome.blocked = true;
                  outcome.summary = result.reason;
                }
              }
              return result.recovered || result.retryScheduled === true || (Boolean(this.options.fallbackAgent) && result.paused === true);
            }
          : undefined,
      },
    );
    control?.onScheduler?.(scheduler);
    if (control?.isPaused()) scheduler.pause();
    const summary = await scheduler.run(projectId, this.ownTasks(projectId).map((task) => task.id));
    state.schedulerSummaries.push(summary);
    return summary;
  }

  private aiReviewEnabled(): boolean {
    return this.options.reviewerMode === 'ai';
  }

  /** 根据真实 Registry 把任务分配给执行模型；不可用时保留原 Provider，不伪造切换。 */
  private assignModelProviders(
    tasks: Task[],
    state: RunState,
    role: 'developer' | 'fixer',
  ): void {
    if (!this.registry) return;
    if (this.options.providerOverride) {
      for (const task of tasks) {
        if (!task.providerLocked && task.provider !== this.options.providerOverride) {
          this.store.updateTask(task.id, { provider: this.options.providerOverride });
          state.modelRoutes.push({
            taskId: task.id,
            taskKey: task.taskKey,
            role,
            executor: this.options.providerOverride,
            reason: 'explicit_provider_override',
            alternatives: [],
            strategy: 'specified',
          });
        }
      }
      return;
    }
    for (const task of tasks) {
      if (role === 'fixer' && this.options.fixerProvider) {
        this.store.updateTask(task.id, { provider: this.options.fixerProvider });
        state.modelRoutes.push({
          taskId: task.id,
          taskKey: task.taskKey,
          role,
          executor: this.options.fixerProvider,
          reason: 'explicit_fixer_provider',
          alternatives: [],
          strategy: 'specified',
        });
        continue;
      }
      if (task.providerLocked) {
        state.modelRoutes.push({
          taskId: task.id,
          taskKey: task.taskKey,
          role,
          executor: task.provider,
          reason: 'commander_assigned_locked',
          alternatives: [],
          strategy: 'specified',
        });
        continue;
      }
      try {
        const language = task.fileClaims.some((file) => file.endsWith('.py')) ? 'python'
          : task.fileClaims.some((file) => file.endsWith('.rs')) ? 'rust'
            : 'typescript';
        const complexity = Math.min(10, Math.max(1, Math.ceil(task.description.length / 200)));
        const strategy = this.options.routingStrategy || 'auto';
        const decision = strategy === 'auto'
          ? (() => {
              const costDecision = this.costPolicy.chooseModel(this.registry!, {
                role,
                complexity,
                language,
                strategy: 'auto',
              }, this.store.state.usage);
              return {
                executor: costDecision.provider,
                reason: `strategy=auto, ${costDecision.reason}`,
                alternatives: costDecision.alternatives,
                strategy: 'auto' as const,
                costDecision,
              };
            })()
          : {
              ...this.router.routeFromRegistry(this.registry, {
                taskKey: task.taskKey,
                role,
                language,
                complexity,
                strategy,
              }),
              costDecision: undefined,
            };
        const fromProvider = task.provider;
        const fromModel = task.model;
        const switched = fromProvider !== decision.executor;
        const toModel = (decision as { costDecision?: { model?: string } }).costDecision?.model
          || this.registry.get(decision.executor as ProviderKind)?.model;
        this.store.updateTask(task.id, { provider: decision.executor as ProviderKind, model: toModel });
        const route = {
          taskId: task.id,
          taskKey: task.taskKey,
          role,
          executor: decision.executor,
          reason: decision.reason,
          alternatives: decision.alternatives,
          strategy: decision.strategy,
          switched,
          fromProvider: switched ? fromProvider : undefined,
          fromModel: switched ? fromModel : undefined,
          toModel,
          toProvider: switched ? decision.executor : undefined,
          priceImpact: decision.costDecision?.switchRecord?.priceImpact || (switched ? 'unknown' : 'none'),
          warnings: decision.costDecision?.warnings || [],
        };
        state.modelRoutes.push(route);
        this.store.appendEvent('model_routed', { projectId: task.projectId, taskId: task.id, data: route });
      } catch (error) {
        const message = (error as Error).message;
        if (/预算|上限|budget|没有满足预算/i.test(message)) {
          this.store.setTaskStatus(task.id, 'Blocked', { lastError: `cost routing blocked: ${message}` });
        }
        this.store.appendEvent('model_routing_blocked', {
          projectId: task.projectId,
          taskId: task.id,
          data: { message, keptProvider: task.provider },
        });
      }
    }
  }

  private reviewerForTask(task: Task, developerProvider?: ProviderKind): AiReviewer | undefined {
    if (this.options.aiReviewerForTask) {
      return this.options.aiReviewerForTask(task, developerProvider);
    }
    if (this.registry && this.options.aiReviewers) {
      const cross = this.registry.candidates('reviewer')
        .filter((record) => record.provider !== developerProvider)
        .sort((a, b) => b.metrics.successRate - a.metrics.successRate);
      for (const record of cross) {
        const reviewer = this.options.aiReviewers[record.provider];
        if (reviewer) return reviewer;
      }
    }
    if (this.options.aiReviewer && this.options.aiReviewer.provider !== developerProvider) {
      return this.options.aiReviewer;
    }
    return undefined;
  }

  private workspaceForTask(task: Task): import('./types').Workspace | undefined {
    const direct = this.store.state.workspaces.find(
      (candidate) => candidate.taskId === task.id && candidate.status === 'active',
    );
    if (direct) return direct;
    if (task.parentTaskId) {
      return this.store.state.workspaces.find(
        (candidate) => candidate.taskId === task.parentTaskId && candidate.status === 'active',
      );
    }
    return undefined;
  }

  private functionalRepairTarget(source: Task) {
    const run = this.store.state.runs.filter((item) => item.taskId === source.id).at(-1);
    const test = run && this.store.state.testResults.filter((item) => item.runId === run.id && item.taskId === source.id).at(-1);
    const page = source.acceptance.referenceFiles?.find((file) => /\.html?$/i.test(file));
    if (!test?.failedFunctionalCases?.length || !page || !source.fileClaims.every((file) => /(^|[/\\])tests?[/\\]/i.test(file))) return undefined;
    const workspace = this.workspaceForTask(source);
    if (!workspace || verifyChangedFiles(workspace, this.workspaces).violation || source.repairCycles >= source.maxRepairCycles) return undefined;
    return { page, workspace, failedCases: test.failedFunctionalCases };
  }

  private prepareFunctionalFix(source: Task, fix: Task): Task {
    const target = this.functionalRepairTarget(source);
    if (!target) return fix;
    const { page, workspace, failedCases } = target;
    // Preserve the generated test as a read-only checkpoint before handing off the implementation.
    const baseCommit = this.workspaces.commit(workspace, "checkpoint: preserve functional tests");
    const acceptance = { ...fix.acceptance, expectedFiles: [page], referenceFiles: [...source.fileClaims], allowTestEdits: false };
    const prepared = this.store.updateTask(fix.id, {
      title: "修复页面功能：" + source.title,
      description: "只修页面，保持现有测试文件不变。修正这些功能断言后运行原测试：\n" + failedCases.join("\n"),
      fileClaims: [page], acceptance, dependsOn: [...source.dependsOn],
    });
    this.store.addWorkspace({ ...workspace, id: newId("ws"), taskId: fix.id, baseCommit, fileClaims: [page], createdAt: nowIso(), updatedAt: nowIso() });
    this.store.appendEvent("functional_implementation_repair", { projectId: source.projectId, taskId: fix.id, data: { tests: source.fileClaims, page, failedCases, baseCommit } });
    return prepared;
  }

  /** Recover orphaned Running tasks and transient Blocked/Failed tasks. */
  private recoverStalledTasks(projectId: string): number {
    const tasks = this.ownTasks(projectId);
    const now = Date.now();
    let recovered = 0;
    for (const task of tasks) {
      const latestRun = [...this.store.state.runs]
        .filter((run) => run.taskId === task.id)
        .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))[0];
      if (task.status === 'Running') {
        const last = Date.parse(latestRun?.heartbeatAt || latestRun?.startedAt || task.startedAt || '') || 0;
        const limit = Math.max(30000, Number(task.timeoutMs || 120000));
        if (!latestRun || now - last > limit) {
          this.store.setTaskStatus(task.id, 'Blocked', {
            blockedReason: '自动看门狗：运行心跳超时，进入自动修复',
            lastError: 'watchdog_heartbeat_timeout',
          });
          this.store.appendEvent('task_watchdog_recovered', {
            projectId, taskId: task.id,
            data: { reason: 'heartbeat_timeout', lastHeartbeatAt: latestRun?.heartbeatAt, startedAt: task.startedAt },
          });
          recovered += 1;
        }
        continue;
      }
      if (!['Blocked', 'Failed'].includes(task.status)) continue;
      const reason = String(task.blockedReason || task.lastError || '');
      if (!/(超时|心跳|调度停滞|工作区|stalled|timeout|中断|依赖不可达|不是合法 JSON|语法无效|write_files)/i.test(reason)) continue;
      if (/(权限|permission|file_claim|未声明|白名单|密钥|凭据|authentication)/i.test(reason)) continue;
      this.store.updateTask(task.id, {
        attempts: 0,
        maxAttempts: Math.max(Number(task.maxAttempts || 1) + 1, 2),
        lastError: undefined,
        blockedReason: undefined,
      });
      this.store.setTaskStatus(task.id, 'Ready');
      this.store.appendEvent('task_auto_repaired', {
        projectId, taskId: task.id,
        data: { previousStatus: task.status, reason, cycle: task.repairCycles + 1 },
      });
      recovered += 1;
    }
    return recovered;
  }

  private async runReviewLoop(projectId: string, state: RunState, plan: DevelopmentPlan, audit: RunAuditContext): Promise<ReviewLoopResult> {
    this.engineeringRules?.selectRules({ text: `${plan.summary} ${plan.tasks.map((t) => t.title).join(' ')}`, role: 'reviewer', projectId, stage: 'reviewer' });
    const gate = new ReviewGate(this.store, this.workspaces);
    // ContextManager 可能已在 Provider usage 回调中创建续接任务；
    // 必须先调度这些续接 worker，否则会把 Pending 误判为初始开发失败。
    const pendingContinuations = this.ownTasks(projectId).filter(
      (task) => task.role === 'worker' && task.parentTaskId &&
        ['Pending', 'Ready'].includes(task.status),
    );
    if (pendingContinuations.length) {
      for (const continuation of pendingContinuations) {
        if (this.engineeringRules) {
          const selected = this.engineeringRules.selectRules({
            text: `${continuation.title} ${continuation.description} ${continuation.fileClaims.join(' ')}`,
            provider: continuation.provider,
            role: continuation.role,
            taskId: continuation.id,
            projectId: continuation.projectId,
            stage: 'continuation',
          });
          if (selected.length) {
            continuation.ruleIds = selected.map((rule) => rule.ruleId);
            continuation.ruleContext = selected.map((rule) => `[${rule.ruleId}] ${rule.name}: ${rule.content}`).join('\n');
            this.store.updateTask(continuation.id, { ruleIds: continuation.ruleIds, ruleContext: continuation.ruleContext });
          }
        }
        if (!state.agentsByTask.has(continuation.id)) {
          state.agentsByTask.set(
            continuation.id,
            this.createAgent('worker', continuation.provider, state.agentsByTask.size + 1),
          );
        }
      }
      await this.runScheduler(projectId, state, audit);
    }
    // A 75% hard stop blocks the original worker. Once its continuation has
    // completed and passed tests, close the logical parent without replaying it.
    for (const parent of this.ownTasks(projectId).filter((task) => task.role === 'worker' && task.status === 'Blocked' && task.blockedReason?.includes('上下文达到 75%'))) {
      const child = this.ownTasks(projectId).find((task) => task.parentTaskId === parent.id && task.status === 'Completed');
      const passed = child && [...this.store.state.testResults].reverse().find((result) => result.taskId === child.id)?.passed === true;
      if (child && passed) this.store.setTaskStatus(parent.id, 'Completed', { blockedReason: undefined, lastError: undefined });
    }
    const initialWorkers = this.ownTasks(projectId).filter((task) => task.role === 'worker');
    const repairable = new Set(initialWorkers.filter((task) => {
      if (task.status !== 'Failed' || !this.workspaceForTask(task)) return false;
      const run = this.store.state.runs.filter((item) => item.taskId === task.id).at(-1);
      return run?.errorCode === 'test_failed' &&
        this.store.state.testResults.some((test) => test.runId === run.id && !test.passed && typeof test.exitCode === 'number' && (test.exitCode !== 0 || Boolean(task.acceptance.requiredCases?.length)));
    }).map((task) => task.id));
    if (!initialWorkers.length || initialWorkers.some((task) => task.status !== 'Completed' && !repairable.has(task.id))) {
      const detail = initialWorkers.filter((task) => task.status !== "Completed")
        .map((task) => task.title + "：" + (task.blockedReason || task.lastError || task.status)).join("；");
      return { passed: false, exhausted: false, reason: "初始开发任务未全部完成。" + detail };
    }
    let cycles = 0;
    let consensusBlocked = false;
    let taskBlocked = false;
    while (true) {
      const tasks = this.ownTasks(projectId).filter(
        (task) => (['worker', 'fixer', 'reviewer', 'tester'].includes(task.role) && task.status === 'Completed') || repairable.has(task.id),
      );
      const pageFixSources = new Map<string, Task>();
      for (const source of tasks) {
        if (!repairable.has(source.id) || state.reviews.some((review) => review.taskId === source.id)) continue;
        const target = this.functionalRepairTarget(source);
        if (target && !pageFixSources.has(target.page)) pageFixSources.set(target.page, source);
      }
      const pendingFindings = new Map<string, Array<{ taskId: string; issues: string[] }>>();
      const pageFixes = new Map<string, Task>();
      let createdFix = false;
      for (const task of tasks) {
        if (state.reviews.some((review) => review.taskId === task.id)) continue;
        const developer = state.agentsByTask.get(task.id);
        const needsAiReview = this.aiReviewEnabled() && !(repairable.has(task.id) && task.acceptance.requiredCases?.length);
        const reviewerImpl = needsAiReview
          ? this.reviewerForTask(task, developer?.provider)
          : undefined;
        if (needsAiReview && !reviewerImpl) {
          throw new Error('AI Reviewer 模式需要可用的 aiReviewer/aiReviewers；不能把确定性 Review 冒充 AI Review');
        }
        const reviewerProvider = reviewerImpl?.provider || developer?.provider || 'scripted';
        const reviewerRunId = audit.runId;
        const reviewerWorkerId = `reviewer-${reviewerProvider}-${task.id}`;
        const reviewer = this.createAgent('reviewer', reviewerProvider, state.agentsByTask.size + 1);
        state.reviewerByTask.set(task.id, reviewer);
        const pageFixSource = task.status === "Completed" && task.fileClaims.length === 1 ? pageFixSources.get(task.fileClaims[0]) : undefined;
        const deferRepair = Boolean(pageFixSource?.dependsOn.includes(task.id));
        const result = gate.review(task.id, reviewer.id, !deferRepair);
        state.reviews.push({
          ...result.review,
          reviewLayer: 'deterministic',
        });

        let aiReview: {
          approved: boolean;
          issues: string[];
          findings?: import('./types').ReviewFinding[];
          rawResponse?: string;
          parseError?: string;
          repairAttempts?: number;
        } | null = null;
        if (needsAiReview && this.reviewConsensus) {
          const workspace = this.workspaceForTask(task);
          const run = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
          const diff = workspace && run ? this.workspaces.diffSince(run.workspacePath, workspace.baseCommit) : '';
          const candidates: ProviderKind[] = this.consensusReviewers || (Object.keys(this.options.aiReviewers || {}) as ProviderKind[])
            .filter((provider) => provider !== developer?.provider && Boolean(this.options.aiReviewers?.[provider]));
          const opinions: ReviewerOpinion[] = [];
          for (const provider of [...new Set(candidates)]) {
            const impl = this.options.aiReviewers?.[provider]
              || (this.options.aiReviewer?.provider === provider ? this.options.aiReviewer : undefined);
            if (!impl) {
              opinions.push({ provider, approved: false, findings: [], error: 'reviewer unavailable' });
              consensusBlocked = true;
              continue;
            }
            this.budget.preflightCall({ provider, taskId: task.id });
            try {
              const ai = await impl.review({
                task,
                diff,
                testPassed: result.review.testPassed,
                workspacePath: run?.workspacePath,
              });
              opinions.push({ provider, approved: ai.approved, findings: ai.findings || toReviewFindings(ai.issues) });
              const record = {
                ...result.review,
                id: newId('rv'),
                reviewerAgentId: `ai-reviewer-${provider}`,
                reviewerProvider: provider,
                reviewerModel: impl.model,
                reviewerRunId,
                reviewerWorkerId: `reviewer-${provider}-${task.id}`,
                reviewMode: developer?.provider === provider ? 'single_model' as const : 'cross_model' as const,
                approved: ai.approved,
                issues: ai.issues,
                findings: ai.findings || toReviewFindings(ai.issues),
                rawResponsePath: this.persistReviewRaw(`consensus-${provider}-${newId('rv')}`, ai.rawResponse),
                parseError: ai.parseError,
                repairAttempts: ai.repairAttempts,
                reviewLayer: 'consensus',
                createdAt: nowIso(),
              };
              this.store.addReview(record);
              state.reviews.push(record);
              this.budget.record({
                provider,
                model: impl.model || modelFor(provider),
                taskId: task.id,
                runId: reviewerRunId,
                orchestrationId: audit.orchestrationId,
                agentId: `ai-reviewer-${provider}`,
                workerId: `reviewer-${provider}-${task.id}`,
                purpose: 'ai-reviewer',
                usage: impl.lastUsage,
              });
            } catch (error) {
              consensusBlocked = true;
              const rawPath = error instanceof ReviewOutputError
                ? this.persistReviewRaw(`consensus-failed-${provider}-${newId('rv')}`, error.rawResponse)
                : undefined;
              const message = error instanceof Error ? error.message : String(error);
              opinions.push({ provider, approved: false, findings: [], error: message });
              this.store.appendEvent('consensus_reviewer_failed', {
                taskId: task.id,
                data: { provider, error: message, rawResponsePath: rawPath },
              });
              const record = {
                ...result.review,
                id: newId('rv'),
                reviewerAgentId: `ai-reviewer-${provider}`,
                reviewerProvider: provider,
                reviewerModel: impl.model,
                reviewMode: 'cross_model' as const,
                approved: false,
                issues: [`Reviewer ${provider} 故障: ${message}`],
                findings: [],
                rawResponsePath: rawPath,
                parseError: error instanceof ReviewOutputError ? error.parseError : undefined,
                repairAttempts: error instanceof ReviewOutputError ? error.repairAttempts : undefined,
                reviewLayer: 'consensus',
                createdAt: nowIso(),
              };
              this.store.addReview(record);
              state.reviews.push(record);
            }
          }
          const consensus = resolveReviewerConsensus(opinions);
          this.store.appendEvent('review_consensus', {
            taskId: task.id,
            data: { approved: consensus.approved, blocked: consensus.blocked, reason: consensus.reason, opinions },
          });
          const summary = {
            ...result.review,
            id: newId('rv'),
            reviewerAgentId: 'consensus',
            approved: consensus.approved,
            issues: consensus.approved ? [] : [consensus.reason],
            findings: consensus.findings,
            reviewLayer: 'consensus',
            createdAt: nowIso(),
          };
          this.store.addReview(summary);
          state.reviews.push(summary);
          if (!consensus.approved) {
            result.review.approved = false;
            result.review.issues.push(consensus.reason);
            if (!consensus.findings.some((finding) => finding.severity === 'Critical' || finding.severity === 'High')) {
              consensusBlocked = true;
            } else if (!result.fixTask && !deferRepair) {
              result.fixTask = gate.createFixTask(task, result.review.issues);
              if (!result.fixTask) result.maxRepairReached = true;
            }
          }
        } else if (needsAiReview) {
          if (!reviewerImpl) throw new Error('AI Reviewer 不可用');
          const workspace = this.workspaceForTask(task);
          const run = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
          const diff = workspace && run ? this.workspaces.diffSince(run.workspacePath, workspace.baseCommit) : '';
          this.budget.preflightCall({ provider: reviewerProvider, taskId: task.id });
          try {
            aiReview = await reviewerImpl.review({
              task,
              diff,
              testPassed: result.review.testPassed,
              workspacePath: run?.workspacePath,
            });
          } catch (error) {
            const rawPath = error instanceof ReviewOutputError
              ? this.persistReviewRaw(`cross-failed-${newId('rv')}`, error.rawResponse)
              : undefined;
            this.store.appendEvent('ai_review_failed', {
              taskId: task.id,
              data: {
                error: (error as Error).message,
                provider: reviewerProvider,
                rawResponsePath: rawPath,
                parseError: error instanceof ReviewOutputError ? error.parseError : undefined,
                repairAttempts: error instanceof ReviewOutputError ? error.repairAttempts : undefined,
              },
            });
            throw error;
          }
          this.budget.record({
            provider: reviewerProvider,
            model: reviewerImpl.model || modelFor(reviewerProvider),
            taskId: task.id,
            runId: reviewerRunId,
            orchestrationId: audit.orchestrationId,
            agentId: `ai-reviewer-${reviewerProvider}`,
            workerId: reviewerWorkerId,
            purpose: 'ai-reviewer',
            usage: reviewerImpl.lastUsage,
          });
          const aiReviewMode: 'single_model' | 'cross_model' =
            developer?.provider === reviewerProvider ? 'single_model' : 'cross_model';
          const aiRecord = {
            ...result.review,
            id: newId('rv'),
            reviewerAgentId: `ai-reviewer-${reviewerProvider}`,
            reviewerProvider,
            reviewerModel: reviewerImpl.model,
            reviewerRunId,
            reviewerWorkerId,
            reviewMode: aiReviewMode,
            approved: aiReview.approved && result.review.approved,
            issues: aiReview.issues,
            findings: aiReview.findings || toReviewFindings(aiReview.issues),
            reviewerFindings: (aiReview.findings || toReviewFindings(aiReview.issues)).map((finding) => ({ ...finding, source: 'reviewer' as const })),
            systemFindings: result.review.systemFindings || [],
            rawResponsePath: this.persistReviewRaw(`cross-${newId('rv')}`, aiReview.rawResponse),
            parseError: aiReview.parseError,
            repairAttempts: aiReview.repairAttempts,
            createdAt: nowIso(),
          };
          const severityConflicts = reconcileSeverity(aiRecord.reviewerFindings, aiRecord.systemFindings);
          aiRecord.severityConflicts = severityConflicts;
          if (severityConflicts.length) {
            aiRecord.approved = false;
            aiRecord.issues = [...aiRecord.issues, ...severityConflicts.map((conflict) =>
              `severity_conflict ${conflict.ruleId || 'rule'}: reviewer=${conflict.reviewerSeverity}, rule=${conflict.ruleSeverity}`)];
            this.store.appendEvent('severity_conflict', {
              taskId: task.id,
              data: { conflicts: severityConflicts, reviewerProvider, ruleDecision: 'block' },
            });
          }
          this.store.addReview(aiRecord);
          state.reviews.push({ ...aiRecord, reviewLayer: 'ai' });
          if (!aiReview.approved) {
            result.review.approved = false;
            result.review.issues.push(...aiReview.issues);
            if (!result.fixTask && !deferRepair) {
              result.fixTask = gate.createFixTask(task, aiReview.issues);
              if (!result.fixTask) result.maxRepairReached = true;
            }
          }
        }
        if (result.review.approved) {
          this.store.upsertAgent({ ...reviewer, status: 'idle', currentTaskId: undefined });
          continue;
        }
        if (deferRepair && pageFixSource) {
          const findings = pendingFindings.get(pageFixSource.id) || [];
          findings.push({ taskId: task.id, issues: [...result.review.issues] });
          pendingFindings.set(pageFixSource.id, findings);
          continue;
        }
        if (result.fixTask) {
          result.fixTask = this.prepareFunctionalFix(task, result.fixTask);
          if (result.fixTask.fileClaims.length === 1 && pageFixSources.get(result.fixTask.fileClaims[0])?.id === task.id) pageFixes.set(task.id, result.fixTask);
          if (this.engineeringRules) {
            const parent = this.store.getTask(task.id);
            if (parent?.ruleIds) this.store.updateTask(result.fixTask.id, { ruleIds: parent.ruleIds, ruleContext: parent.ruleContext });
            this.engineeringRules.selectRules({ text: `${task.title} ${task.description}`, role: 'fixer', provider: result.fixTask.provider, taskId: result.fixTask.id, projectId, stage: 'fixer' });
          }
          this.applyPayload(result.fixTask, state.fixPayloads);
          this.assignModelProviders([result.fixTask], state, "fixer");
          const selectedFixer = this.options.agentSelector?.("fixer", result.fixTask);
          if (selectedFixer) result.fixTask = this.store.updateTask(result.fixTask.id, {
            provider: selectedFixer.provider, providerId: selectedFixer.providerId, model: selectedFixer.model,
            agentProfileId: selectedFixer.agentId, agentName: selectedFixer.name,
            agentPermissions: selectedFixer.permissions, agentLifecycle: selectedFixer.lifecycle,
          });
          state.agentsByTask.set(
            result.fixTask.id,
            this.createAgent('fixer', result.fixTask.provider, state.agentsByTask.size + 1, result.fixTask.agentName),
          );
          createdFix = true;
        } else if (result.maxRepairReached) {
          this.store.appendEvent('orchestrator_repair_limit', {
            projectId,
            taskId: task.id,
            data: { issues: result.review.issues, cycles: task.repairCycles },
          });
          this.store.addApproval({
            id: newId('ap'),
            taskId: task.id,
            action: 'review_repair_limit',
            risk: 'high',
            status: 'pending',
            requestedAt: nowIso(),
            reason: '达到最大修复次数，必须人工审批后继续',
            payload: { issues: result.review.issues, cycles: task.repairCycles },
          });
          this.store.setTaskStatus(task.id, 'Blocked', { blockedReason: 'Consensus 阻止：Reviewer 故障或未达成安全结论' });
          taskBlocked = true;
        }
      }
      for (const [sourceId, findings] of pendingFindings) {
        const fix = pageFixes.get(sourceId);
        if (!fix) return { passed: false, exhausted: false, reason: "同一页面的审查问题未能挂到功能返工任务" };
        this.store.updateTask(fix.id, {
          description: fix.description + "\n同时修复页面审查问题：\n" + findings.flatMap((entry) => entry.issues).join("\n"),
          repairCoversTaskIds: findings.map((entry) => entry.taskId),
        });
      }
      if (taskBlocked) {
        return { passed: false, exhausted: true, reason: '达到最大修复次数，必须人工审批后继续' };
      }
      if (consensusBlocked && !createdFix) {
        return { passed: false, exhausted: false, reason: 'Consensus 阻止：Reviewer 故障或未达成安全结论' };
      }
      if (!createdFix) break;
      cycles += 1;
      if (cycles > this.maxRepairCycles) {
        return { passed: false, exhausted: true, reason: '达到最大修复次数，必须人工审批后继续' };
      }
      await this.runScheduler(projectId, state, audit);
      if (this.ownTasks(projectId).some((task) => task.role === 'fixer' && task.status !== 'Completed')) {
        return { passed: false, exhausted: false, reason: '修复任务未通过验收，已停止交付' };
      }
    }
    return { passed: true, exhausted: false, reason: 'Review + Test 通过' };
  }

  private async handleContext(projectId: string, state: RunState, audit: RunAuditContext): Promise<void> {
    const tasks = this.ownTasks(projectId).filter((task) => task.status === 'Completed');
    let continuationCreated = false;
    for (const task of tasks) {
      const handoff = this.context.build(task.id, { createContinuation: true });
      if (handoff.continuationTaskId) {
        const continuation = this.store.getTask(handoff.continuationTaskId);
        if (continuation) {
          state.agentsByTask.set(
            continuation.id,
            this.createAgent('worker', continuation.provider, state.agentsByTask.size + 1),
          );
          continuationCreated = true;
        }
      }
    }
    if (continuationCreated) await this.runScheduler(projectId, state, audit);
  }

  private finalReviewerForTask(task: Task): AiReviewer | undefined {
    const primary = this.reviewerForTask(task, task.provider);
    if (primary && primary.provider !== task.provider) return primary;
    const fallback = (Object.entries(this.options.aiReviewers || {}) as Array<[ProviderKind, AiReviewer]>)
      .find(([provider, reviewer]) => provider !== task.provider && provider !== 'codex' && Boolean(reviewer));
    return fallback?.[1] || primary;
  }

  private async integrateSafeTasks(
    projectId: string,
    state: RunState,
    plan: DevelopmentPlan,
    report: OrchestrationReport,
    audit: RunAuditContext,
  ): Promise<void> {
    if (!this.reviewConsensus) return;
    const safe = this.ownTasks(projectId).filter((task) => {
      if (!['worker', 'fixer'].includes(task.role) || task.status !== 'Completed') return false;
      const gate = new ReviewGate(this.store, this.workspaces).canMerge(task.id);
      return gate.allowed && task.dependsOn.every((dependency) => this.store.getTask(dependency)?.status === 'Completed');
    });
    report.taskIntegrations = [];
    for (const task of safe) {
      const finalPassed = await this.finalReview(projectId, state, plan, new Set([task.id]));
      const entry: NonNullable<OrchestrationReport['taskIntegrations']>[number] = {
        taskId: task.id,
        title: task.title,
        finalReview: { attempted: true, passed: finalPassed, reason: finalPassed ? 'task final passed' : 'task final failed' },
      };
      if (finalPassed) {
        entry.integration = await this.integrate(projectId, plan, state, new Set([task.id]), audit);
      }
      report.taskIntegrations.push(entry);
    }
  }

  private goalFidelityIssues(plan: DevelopmentPlan, diffText: string): string[] {
    const goal = String(plan.goal || '');
    const issues: string[] = [];
    const clockGoal = /时钟|clock/i.test(goal);
    if (/modbus/i.test(goal)) {
      if (!/modbus/i.test(diffText)) issues.push('目标要求 Modbus，但最终 diff 未出现 Modbus');
      if (!/(crc16|crc-16|crc)/i.test(diffText)) issues.push('目标要求 CRC16，但最终 diff 未发现 CRC 实现');
      if (/(任务控制台|任务配置|Multi-AI Dev Console|task control)/i.test(diffText)) issues.push('最终 diff 出现通用任务控制台模板，不是 Modbus 工具');
    }
    if (clockGoal) {
      if (!/(clock|时间|Date|setInterval|setTimeout|时钟)/i.test(diffText)) issues.push('目标要求时钟，但最终 diff 未发现时钟实现');
      for (const [label, pattern] of [['温度换算', /温度|temperature|converter/i], ['天气', /天气|weather/i], ['计算器', /计算器|calculator/i]] as Array<[string, RegExp]>) {
        if (!pattern.test(goal) && pattern.test(diffText)) issues.push(`目标未要求${label}，但最终 diff 包含了它`);
      }
    }
    return issues;
  }

  private canFastFinalReview(tasks: Task[], diffs: string[], testPassed: boolean, plan: DevelopmentPlan): boolean {
    if (!testPassed || tasks.length > 4) return false;
    const lines = diffs.join('\n').split('\n').length;
    if (lines > 320) return false;
    if (this.goalFidelityIssues(plan, diffs.join('\n')).length) return false;
    return tasks.every((task) => this.store.state.reviews.some((review) => review.taskId === task.id && review.approved));
  }

  private async finalReview(projectId: string, state: RunState, plan: DevelopmentPlan, scopeTaskIds?: Set<string>): Promise<boolean> {
    if (!this.options.finalReview) return true;
    const tasks = this.ownTasks(projectId).filter(
      (task) => ['worker', 'fixer'].includes(task.role) && task.status === 'Completed' &&
        (!scopeTaskIds || scopeTaskIds.has(task.id)),
    );
    if (!tasks.length) return false;
    const lastTask = tasks[tasks.length - 1];
    let reviewer = this.finalReviewerForTask(lastTask);
    let singleModel = false;
    if (!reviewer || (reviewer.provider && reviewer.provider === lastTask.provider)) {
      reviewer = this.reviewerForTask(lastTask, lastTask.provider) || reviewer;
      singleModel = true;
      this.store.appendEvent('final_review_single_model', {
        projectId,
        taskId: lastTask.id,
        data: { reason: '没有独立于最后 Developer 的 Final Reviewer，使用同模型最终审查', provider: reviewer?.provider },
      });
    }
    if (!reviewer) {
      this.store.appendEvent('final_review_blocked', {
        projectId,
        taskId: lastTask.id,
        data: { reason: '没有可用的 Final Reviewer' },
      });
      return false;
    }
    const diffs: string[] = [];
    const changedFiles = new Set<string>();
    const seenWorkspacePaths = new Set<string>();
    for (const task of tasks) {
      const workspace = this.workspaceForTask(task);
      const run = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
      if (!workspace || !run || seenWorkspacePaths.has(workspace.path)) continue;
      seenWorkspacePaths.add(workspace.path);
      try {
        diffs.push(this.workspaces.diffSince(run.workspacePath, workspace.baseCommit));
        for (const file of this.workspaces.changedFilesSince(run.workspacePath, workspace.baseCommit)) {
          changedFiles.add(file);
        }
      } catch { /* keep other task diffs */ }
    }
    const testPassed = tasks.every((task) =>
      [...this.store.state.testResults].reverse().find((result) => result.taskId === task.id)?.passed === true,
    );
    let provider = reviewer.provider || lastTask.provider;
    if (this.options.fastFinalReview === true && this.canFastFinalReview(tasks, diffs, testPassed, plan)) {
      const fastReview = {
        id: newId('rv'), taskId: lastTask.id, reviewerAgentId: 'deterministic-fast',
        reviewerProvider: 'scripted' as ProviderKind, reviewerModel: 'scope+tests',
        reviewMode: 'single_model' as const, final: true, approved: true, issues: [], findings: [],
        testPassed, changedFiles: [...changedFiles], createdAt: nowIso(),
      };
      this.store.addReview(fastReview); state.reviews.push(fastReview);
      this.store.appendEvent('final_review_fast', { projectId, taskId: lastTask.id, data: { reason: 'small diff, tests + task reviews + scope gate passed', lines: diffs.join('\n').split('\n').length } });
      return true;
    }
    this.budget.preflightCall({ provider, taskId: lastTask.id });
    const finalTask = {
      ...lastTask,
      title: 'Final integration review',
      description: '独立最终审查整个工程的最终 diff；fileClaims 为本次所有已完成任务的修改文件。' + ((plan.requirements || []).length ? '\n\n必须逐条核对以下需求，并在 requirements_covered 中返回全部需求 ID：\n' + (plan.requirements || []).map((item) => `${item.id}｜${item.text}｜验证：${item.verify}`).join('\n') : ''),
      fileClaims: [...changedFiles],
    };
    let result: {
      approved: boolean;
      issues: string[];
      findings?: import('./types').ReviewFinding[];
      rawResponse?: string;
      parseError?: string;
      repairAttempts?: number;
    };
    try {
      result = await reviewer.review({
        task: finalTask,
        diff: diffs.join('\n'),
        testPassed,
        requirements: plan.requirements || [],
      });
    } catch (error) {
      const rawPath = error instanceof ReviewOutputError
        ? this.persistReviewRaw(`failed-${newId('rv')}`, error.rawResponse)
        : undefined;
      this.store.appendEvent('final_review_failed', {
        projectId,
        taskId: lastTask.id,
        data: {
          error: (error as Error).message,
          provider,
          rawResponsePath: rawPath,
          parseError: error instanceof ReviewOutputError ? error.parseError : undefined,
          repairAttempts: error instanceof ReviewOutputError ? error.repairAttempts : undefined,
        },
      });
      // Quota/parse failure must not end acceptance when another independent
      // reviewer is available. Retry once with a different provider.
      const fallbackEntry = (Object.entries(this.options.aiReviewers || {}) as Array<[ProviderKind, AiReviewer]>)
        .find(([candidate, candidateReviewer]) => candidate !== provider && candidate !== lastTask.provider && candidate !== 'codex' && Boolean(candidateReviewer));
      if (!fallbackEntry) return false;
      try {
        reviewer = fallbackEntry[1];
        provider = fallbackEntry[0];
        result = await reviewer.review({
          task: finalTask,
          diff: diffs.join('\n'),
          testPassed,
          requirements: plan.requirements || [],
        });
      } catch (fallbackError) {
        this.store.appendEvent('final_review_fallback_failed', { projectId, taskId: lastTask.id, data: { error: (fallbackError as Error).message, provider } });
        return false;
      }
    }
    this.budget.record({
      provider,
      model: reviewer.model || provider,
      taskId: lastTask.id,
      purpose: 'final-reviewer',
      usage: reviewer.lastUsage,
    });
    const findings = result.findings || toReviewFindings(result.issues);
    const scopeIssues = this.goalFidelityIssues(plan, diffs.join('\n'));
    if (scopeIssues.length) result.issues.push(...scopeIssues);
    const requirements = plan.requirements || [];
    const covered = new Set<string>();
    if (result.rawResponse) {
      try {
        const parsedRaw = JSON.parse(String(result.rawResponse).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
        const list = parsedRaw.requirements_covered || parsedRaw.requirementsCovered;
        if (Array.isArray(list)) list.forEach((id: unknown) => covered.add(String(id)));
      } catch { /* fall back to ID scan */ }
      for (const requirement of requirements) if (String(result.rawResponse).includes(requirement.id)) covered.add(requirement.id);
    }
    const missingRequirements = requirements.filter((requirement) => !covered.has(requirement.id));
    const approved = approvalFromFindings(result.approved, findings, result.issues) && missingRequirements.length === 0 && scopeIssues.length === 0;
    if (missingRequirements.length) result.issues.push('需求未覆盖: ' + missingRequirements.map((item) => item.id + ' ' + item.text).join('；'));
    const finalReviewMode: 'single_model' | 'cross_model' =
      provider === lastTask.provider ? 'single_model' : 'cross_model';
    const reviewId = newId('rv');
    const rawResponsePath = this.persistReviewRaw(reviewId, result.rawResponse);
    const record = {
      id: reviewId,
      taskId: lastTask.id,
      reviewerAgentId: `final-reviewer-${provider}`,
      reviewerProvider: provider,
      reviewerModel: reviewer.model,
      reviewMode: finalReviewMode,
      final: true,
      approved,
      issues: result.issues,
      findings,
      testPassed,
      changedFiles: [...changedFiles],
      rawResponsePath,
      parseError: result.parseError,
      repairAttempts: result.repairAttempts,
      createdAt: nowIso(),
    };
    this.store.addReview(record);
    state.reviews.push(record);
    return approved;
  }

  private persistReviewRaw(reviewId: string, raw?: string): string | undefined {
    if (!raw) return undefined;
    try {
      const dir = path.join(this.runsDir, 'review-raw');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${reviewId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
      fs.writeFileSync(file, raw, 'utf8');
      return file;
    } catch {
      return undefined;
    }
  }

  private async finalAuditAfterReviewFailure(
    projectId: string,
    state: RunState,
    plan: DevelopmentPlan,
    report: OrchestrationReport,
    reason: string,
  ): Promise<void> {
    const finalPassed = await this.finalReview(projectId, state, plan);
    const finalRecord = [...state.reviews].reverse().find((review) => review.final === true);
    report.finalReview = {
      attempted: true,
      passed: finalPassed,
      reviewerProvider: finalRecord?.reviewerProvider as ProviderKind | undefined,
      reviewerModel: finalRecord?.reviewerModel as string | undefined,
      findings: Array.isArray(finalRecord?.findings) ? finalRecord.findings.length : 0,
      reason: finalPassed
        ? '前置 Review 未通过，Final Review 通过仅记录，禁止自动合并'
        : '前置 Review 未通过，Final Review 也未通过',
    };
    report.ok = false;
    report.blockedReason = finalPassed
      ? `${reason}；Final Audit 通过但前置 Review 失败，禁止 Integrator`
      : `${reason}；Final Reviewer 未通过`;
    this.store.appendEvent('final_audit_after_review_failure', {
      projectId,
      data: report.finalReview,
    });
  }

  private async integrate(
    projectId: string,
    plan: DevelopmentPlan,
    state: RunState,
    scopeTaskIds: Set<string> | undefined,
    audit: RunAuditContext,
  ): Promise<OrchestrationReport['integration']> {
    this.engineeringRules?.selectRules({ text: `${plan.summary} ${plan.tasks.map((t) => t.title).join(' ')}`, role: 'integrator', projectId, stage: 'integrator' });
    const project = this.store.getProject(projectId);
    if (!project) return { attempted: false, passed: false, reason: '项目不存在' };
    const allTasks = this.ownTasks(projectId);
    const tasks = allTasks.filter(
      (task) => ['worker', 'fixer'].includes(task.role) && task.status === 'Completed' &&
        (!scopeTaskIds || scopeTaskIds.has(task.id)),
    );
    const repaired = new Set(allTasks.filter((task) => task.role === 'fixer' && task.status === 'Completed' &&
      (!scopeTaskIds || scopeTaskIds.has(task.id))).map((task) => task.parentTaskId));
    const invalid = allTasks.filter(
      (task) => ['worker', 'fixer', 'reviewer', 'tester'].includes(task.role) && task.status !== 'Completed' &&
        !(task.status === 'Failed' && repaired.has(task.id)) &&
        (!scopeTaskIds || scopeTaskIds.has(task.id)),
    );
    if (invalid.length) {
      return { attempted: false, passed: false, reason: `仍有未完成任务: ${invalid.map((task) => task.title).join('; ')}` };
    }
    // 被 Fixer 接管的原始任务不直接合并；只合并最终叶子任务，避免把带 bug 的分支合入。
    const coveredTasks = new Set(tasks.flatMap((task) => task.repairCoversTaskIds || []));
    const leafTasks = tasks.filter(
      (task) => !coveredTasks.has(task.id) && !allTasks.some((other) => other.parentTaskId === task.id),
    );
    const review = new ReviewGate(this.store, this.workspaces);
    for (const task of leafTasks) {
      const gate = review.canMerge(task.id);
      if (!gate.allowed) {
        return { attempted: false, passed: false, reason: `${task.title}: ${gate.reason}` };
      }
    }
    const requireFunctionalTests = !scopeTaskIds && requiresPlanFunctionalTests(plan);
    const functionalFiles = requireFunctionalTests ? htmlFunctionalTestFiles(plan) : [];
    if (requireFunctionalTests && !functionalFiles.length)
      return { attempted: false, passed: false, reason: "交付缺少可运行的功能测试任务" };
    const testCommand = requireFunctionalTests
      ? { file: process.execPath, args: ["--test", "--test-reporter=tap", ...functionalFiles], display: "node --test " + functionalFiles.join(" "), timeoutMs: 120000 }
      : scopeTaskIds ? tasks[0]?.acceptance : this.options.manualIntegrator?.acceptance || plan.tasks.find((task) => task.key === 'integration')?.acceptance || tasks[0]?.acceptance || plan.scan.testCommand;
    if (!testCommand) {
      return { attempted: false, passed: false, reason: '未发现可执行验收命令' };
    }
    const fingerprint = JSON.stringify({ projectId, planId: plan.id, tasks: tasks.map((task) => ({ id: task.id, status: task.status, attempts: task.attempts, payload: task.payload })) });
    const integrationKey = `${projectId}:${plan.id}:${createHash('sha256').update(fingerprint).digest('hex').slice(0, 16)}`;
    const reservation = audit.consistency?.reserveIntegration(integrationKey, fingerprint);
    if (reservation && !reservation.claimed) {
      return { attempted: false, passed: false, taskId: "", commit: reservation.commit, reason: `integration not confirmed: ${reservation.conflict ? 'fingerprint conflict' : reservation.state || 'RESERVED'}` };
    }
    let integrationWorkspace: ReturnType<WorkspaceManager['createIntegrationWorktree']>;
    try {
      integrationWorkspace = this.workspaces.createIntegrationWorktree(project, 'integration-' + newId('attempt'));
      this.store.addWorkspace(integrationWorkspace);
    } catch (error) {
      audit.consistency?.releaseIntegration(integrationKey);
      return { attempted: true, passed: false, reason: (error as Error).message };
    }
    const now = nowIso();
    const integrationTaskDraft: Task = {
      id: newId('task'),
      projectId,
      taskKey: `${plan.id}:integration`,
      inputHash: `${plan.id}:integration:${createHash('sha256').update(fingerprint).digest('hex').slice(0, 16)}`,
      title: '集成与验收',
      description: '合并所有 Review+Test 通过的任务并运行集成测试',
      role: 'integrator',
      status: 'Pending',
      priority: 1,
      dependsOn: tasks.map((task) => task.id),
      fileClaims: [],
      acceptance: testCommand,
      provider: tasks[0]?.provider || 'scripted',
      attempts: 0,
      maxAttempts: 1,
      repairCycles: 0,
      maxRepairCycles: this.maxRepairCycles,
      timeoutMs: 120000,
      createdAt: now,
      updatedAt: now,
      orchestrationId: audit.orchestrationId,
    };
    const integrationTask = this.store.createTask(integrationTaskDraft);
    const assigned = this.options.manualIntegrator;
    const integratorSelection = assigned?.agentProfileId ? {
      name: assigned.agentName, provider: assigned.provider, model: assigned.model, agentId: assigned.agentProfileId,
      permissions: assigned.agentPermissions, lifecycle: assigned.agentLifecycle,
    } : this.options.selectManualIntegrator?.(integrationTask) || this.options.agentSelector?.('integrator', integrationTask);
    if (integratorSelection) {
      integrationTask.agentProfileId = integratorSelection.agentId;
      integrationTask.agentName = integratorSelection.name;
      integrationTask.provider = integratorSelection.provider;
      integrationTask.model = integratorSelection.model;
      integrationTask.agentPermissions = integratorSelection.permissions;
      integrationTask.agentLifecycle = integratorSelection.lifecycle;
      this.store.updateTask(integrationTask.id, {
        agentProfileId: integrationTask.agentProfileId, agentName: integrationTask.agentName,
        provider: integrationTask.provider, model: integrationTask.model,
        agentPermissions: integrationTask.agentPermissions,
        agentLifecycle: integrationTask.agentLifecycle,
      });
      let lifecycle = integratorSelection.lifecycle;
      try { if (this.options.agentLifecycleResolver) lifecycle = this.options.agentLifecycleResolver(integratorSelection.agentId || '', integrationTask) || 'UNKNOWN'; }
      catch { lifecycle = 'ERROR'; }
      const permissionChecks: Array<{ operation: AgentOperation; target: string; command?: string }> = [
        { operation: 'task.integrate', target: integrationWorkspace.path },
        { operation: 'git', target: 'merge integration branches' },
        { operation: 'file.write', target: 'app.js' },
        { operation: 'terminal', target: testCommand.display, command: testCommand.display },
      ];
      let denied: ReturnType<typeof checkAgentPermission> | undefined;
      for (const check of permissionChecks) {
        const decision = checkAgentPermission({
          agentId: integratorSelection.agentId || '', agentProfileId: integratorSelection.agentId,
          role: integrationTask.role || 'integrator',
          permissions: integratorSelection.permissions, lifecycle, taskId: integrationTask.id,
          runId: audit.runId, projectId, operation: check.operation, target: check.target,
          workspaceRoot: integrationWorkspace.path, command: check.command,
        });
        this.store.addPermissionAudit({
          id: newId('paudit'), agentId: integratorSelection.agentId || '', agentProfileId: integratorSelection.agentId || '',
          taskId: integrationTask.id, runId: audit.runId, projectId, operation: check.operation, target: check.target,
          allowed: decision.allowed, reason: decision.reason, rule: decision.rule, legacy: decision.legacy, at: decision.at,
        });
        if (!decision.allowed) { denied = decision; break; }
      }
      if (denied) {
        audit.consistency?.releaseIntegration(integrationKey);
        this.store.setTaskStatus(integrationTask.id, 'Blocked', { blockedReason: denied.reason, lastError: 'permission_denied' });
        this.store.appendEvent('integration_permission_denied', { projectId, taskId: integrationTask.id, data: { operation: denied.operation, target: denied.target, rule: denied.rule, reason: denied.reason } });
        return { attempted: true, passed: false, taskId: integrationTask.id, reason: `Integrator 权限不足: ${denied.reason}` };
      }
    } else if (this.options.agentSelector || this.options.selectManualIntegrator) {
      audit.consistency?.releaseIntegration(integrationKey);
      this.store.setTaskStatus(integrationTask.id, 'Blocked', { blockedReason: '没有可用且已启用的 Integrator Agent', lastError: 'permission_denied' });
      this.store.appendEvent('integration_permission_denied', { projectId, taskId: integrationTask.id, data: { reason: 'no_enabled_integrator', rule: 'agent-unavailable' } });
      return { attempted: true, passed: false, taskId: integrationTask.id, reason: '没有可用且已启用的 Integrator Agent' };
    }
    this.store.updateTask(integrationTask.id, {
      agentName: '系统集成',
      agentProfileId: 'system-integrator',
      model: '本地 Git / 测试',
    });
    integrationTask.agentName = '系统集成';
    integrationTask.agentProfileId = 'system-integrator';
    integrationTask.model = '本地 Git / 测试';

    this.store.upsertAgent({
      id: newId('ag'),
      name: 'Integrator-1',
      role: 'integrator',
      provider: integrationTask.provider,
      status: 'running',
      currentTaskId: integrationTask.id,
    });
    let publishing = false;
    try {
      const branches = leafTasks
        .map((task) => this.workspaceForTask(task))
        .filter((workspace): workspace is NonNullable<typeof workspace> => Boolean(workspace))
        .map((workspace) => workspace.branch);
      this.store.setTaskStatus(integrationTask.id, 'Ready');
      this.store.setTaskStatus(integrationTask.id, 'Running');
      if (branches.length) this.workspaces.merge(integrationWorkspace, branches);
      const result = await runProcess(testCommand, {
        cwd: integrationWorkspace.path,
        timeoutMs: testCommand.timeoutMs || 120000,
        enforceAllowlist: this.options.manualReviewRepairApproval === true,
        signal: this.options.control?.signal,
      });
      await this.options.control?.waitIfPaused();
      this.options.control?.signal.throwIfAborted();
      const evidenceFailure = requireFunctionalTests && result.exitCode === 0 ? requiredNodeTestFailure(result.stdout, functionalFiles, planFunctionalCases(plan)) : undefined;
      this.store.addTestResult({
        id: newId('tr'),
        taskId: integrationTask.id,
        command: testCommand.display,
        cwd: integrationWorkspace.path,
        exitCode: result.exitCode,
        passed: result.exitCode === 0 && !evidenceFailure,
        durationMs: result.durationMs,
        createdAt: nowIso(),
      });
      if (result.exitCode !== 0 || evidenceFailure) {
        audit.consistency?.releaseIntegration(integrationKey);
        this.store.setTaskStatus(integrationTask.id, 'Failed', {
          lastError: evidenceFailure || `集成测试失败: exit ${result.exitCode}`,
        });
        return {
          attempted: true,
          passed: false,
          taskId: integrationTask.id,
          test: { command: testCommand.display, passed: false, exitCode: result.exitCode },
          reason: evidenceFailure || result.stderr.slice(0, 2000),
        };
      }
      const commit = this.workspaces.commit(integrationWorkspace, `integration: ${plan.summary}`);
      const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: integrationWorkspace.path, encoding: "utf8", windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      if (head !== commit) {
        audit.consistency?.markIntegrationUnknown(integrationKey, `Git HEAD mismatch: ${head} != ${commit}`);
        return { attempted: true, passed: false, taskId: integrationTask.id, commit, reason: "RECONCILIATION_REQUIRED: Git HEAD mismatch" };
      }
      const changedFiles = execFileSync('git', ['show', '--name-only', '-z', '--pretty=format:', commit], { cwd: integrationWorkspace.path, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).split('\0').filter(Boolean);
      const gitHashes = hashGitFiles(integrationWorkspace.path, commit, changedFiles);
      const workHashes = hashWorkingFiles(integrationWorkspace.path, changedFiles);
      for (const file of changedFiles) {
        if (gitHashes[file] !== workHashes[file]) {
          audit.consistency?.markIntegrationUnknown(integrationKey, `file hash mismatch: ${file}`);
          return { attempted: true, passed: false, taskId: integrationTask.id, commit, reason: 'RECONCILIATION_REQUIRED: file hash mismatch' };
        }
      }
      assertLegacyWrite(this.store.dataDir,project.rootPath,project.id);
      const requiresReleaseApproval = project.projectType === 'leadership-software';
      publishing = true;
      if (!requiresReleaseApproval) {
        try {
          execFileSync('git', ['-C', project.rootPath, 'merge', '--ff-only', integrationWorkspace.branch], {
            encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000,
          });
        } catch {
          try {
            execFileSync('git', ['-C', project.rootPath, 'merge', '--no-ff', integrationWorkspace.branch, '-m', `integrate: ${plan.summary}`], {
              encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000,
            });
          } catch (mergeError) {
            audit.consistency?.markIntegrationUnknown(integrationKey, `merge to project root failed: ${(mergeError as Error).message}`);
            return { attempted: true, passed: false, taskId: integrationTask.id, commit, reason: '集成提交成功，但无法合并回项目主干: ' + (mergeError as Error).message };
          }
        }
      }
      try {
        audit.consistency?.persistCritical(integrationTask.id, { type: "task.completed", status: "Completed", taskId: integrationTask.id, data: { commit, fileHashes: workHashes } });
      } catch (error) {
        audit.consistency?.markIntegrationUnknown(integrationKey, `audit failed after commit: ${(error as Error).message}`);
        return { attempted: true, passed: false, taskId: integrationTask.id, commit, reason: 'OUTCOME_UNKNOWN: commit exists but audit failed' };
      }
      audit.consistency?.completeIntegration(integrationKey, commit, fingerprint);
      if (requiresReleaseApproval) {
        this.store.appendEvent('software_release_candidate', {
          projectId,
          taskId: integrationTask.id,
          data: { branch: integrationWorkspace.branch, commit, summary: plan.summary, reportId: audit.orchestrationId },
        });
      }
      this.store.setTaskStatus(integrationTask.id, 'Review');
      this.store.setTaskStatus(integrationTask.id, 'Completed');
      return {
        attempted: true,
        passed: true,
        taskId: integrationTask.id,
        commit,
        candidateBranch: requiresReleaseApproval ? integrationWorkspace.branch : undefined,
        requiresApproval: requiresReleaseApproval || undefined,
        test: { command: testCommand.display, passed: true, exitCode: 0 },
      };
    } catch (error) {
      const reason = (error as Error).message;
      if (publishing) audit.consistency?.markIntegrationUnknown(integrationKey, reason);
      else audit.consistency?.releaseIntegration(integrationKey);
      if (this.store.getTask(integrationTask.id)?.status === 'Running') {
        if (this.options.control?.signal.aborted) this.store.setTaskStatus(integrationTask.id, 'Cancelled', { lastError: '集成验收取消' });
        else this.store.setTaskStatus(integrationTask.id, 'Failed', { lastError: reason });
      }
      return { attempted: true, passed: false, taskId: integrationTask.id, reason: (error as Error).message };
    }
  }

  /** 安全恢复：不重新 materialize，只续接当前 orchestrationId 的未完成任务。 */
  async resume(projectId: string, goal: string): Promise<OrchestrationReport> {
    const project = this.store.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    if (this.activeRun) throw new Error('Orchestrator instance is not reentrant');
    this.activeRun = true;
    const id = newId('orch');
    const orchestrationId = this.options.orchestrationId || id;
    let audit: RunAuditContext;
    try {
      this.orchestrationLease = OrchestrationLease.acquire(this.runsDir, projectId, orchestrationId, id);
      audit = this.createRunAuditContext(projectId, orchestrationId, id);
    } catch (error) { this.orchestrationLease?.release(); this.activeRun = false; throw error; }
    const startedAt = nowIso();
    const logDir = path.join(this.runsDir, id);
    try { fs.mkdirSync(logDir, { recursive: true }); } catch (error) { try { this.closeRunAuditContext(audit); } catch { /* preserve mkdir error */ } this.orchestrationLease?.release(); this.activeRun = false; throw error; }
    const logPath = path.join(logDir, 'orchestrator.log');
    const tasks = this.ownTasks(projectId);
    const scan = new DynamicPlanner({ provider: tasks[0]?.provider || 'scripted' }).scan(project.rootPath);
    const plan: DevelopmentPlan = {
      id: `${this.options.orchestrationId || id}:recovery`,
      projectId,
      goal,
      summary: '安全恢复已有任务',
      assumptions: ['仅续接未完成任务；已完成任务不会重复执行'],
      risks: ['需要一个有效 checkpoint/workspace；否则恢复前应拒绝'],
      scan,
      tasks: [],
      createdAt: nowIso(),
      aiBacked: false,
      maxRepairCycles: this.maxRepairCycles,
    };
    const report: OrchestrationReport = {
      id,
      projectId,
      goal,
      startedAt,
      finishedAt: '',
      ok: false,
      realAi: false,
      providerHealth: {},
      plannerMode: 'recovery',
      reviewerMode: this.options.reviewerMode || 'deterministic',
      plan,
      scheduler: [],
      tasks: [],
      agents: this.store.state.agents,
      reviews: [],
      handoffs: [],
      logPath,
    };
    const state: RunState = {
      agentsByTask: new Map(),
      reviewerByTask: new Map(),
      payloads: this.options.payloads || {},
      fixPayloads: this.options.fixPayloads || {},
      reviews: this.store.state.reviews.map((review) => ({ ...review })),
      schedulerSummaries: [],
      modelRoutes: [],
      takeovers: [],
    };
    this.assignModelProviders(tasks, state, 'developer');
    for (const task of tasks) {
      if (task.status === 'Running') {
        this.store.updateTask(task.id, {
          attempts: task.attempts,
          maxAttempts: Math.max(task.maxAttempts, task.attempts + 1),
          lastError: 'recovery: 原进程/运行已中断，重新进入 Ready',
        });
        this.store.setTaskStatus(task.id, 'Ready', {
          lastError: 'recovery: 原进程/运行已中断，重新进入 Ready',
        });
      } else if (task.status === 'Ready' && task.attempts >= task.maxAttempts) {
        this.store.updateTask(task.id, { maxAttempts: task.attempts + 1, lastError: 'recovery: 恢复中断任务，允许一次新尝试' });
      }
      if (!state.agentsByTask.has(task.id)) {
        state.agentsByTask.set(
          task.id,
          this.createAgent(task.role, task.provider, state.agentsByTask.size + 1, task.agentName),
        );
      }
    }
    report.realAi = tasks.some((task) => task.provider !== 'scripted');
    report.provider = tasks.find((task) => task.provider !== 'scripted')?.provider;
    try {
      await this.runScheduler(projectId, state, audit);
      let repairRounds = 0;
      while (repairRounds < this.maxRepairCycles) {
        const recovered = this.recoverStalledTasks(projectId);
        if (!recovered) break;
        repairRounds += 1;
        this.store.appendEvent('task_repair_round', {
          projectId,
          data: { recovered, round: repairRounds },
        });
        await this.runScheduler(projectId, state, audit);
      }
      this.normalizeBudgetBlocked(projectId);
      const reviewResult = await this.runReviewLoop(projectId, state, plan, audit);
      if (!reviewResult.passed) {
        report.ok = false;
        report.blockedReason = reviewResult.reason;
        if (reviewResult.exhausted) {
          await this.finalAuditAfterReviewFailure(projectId, state, plan, report, reviewResult.reason);
        }
      } else {
        const finalPassed = await this.finalReview(projectId, state, plan);
        const finalRecord = [...state.reviews].reverse().find((review) => review.final === true);
        report.finalReview = {
          attempted: true,
          passed: finalPassed,
          reviewerProvider: finalRecord?.reviewerProvider as ProviderKind | undefined,
          reviewerModel: finalRecord?.reviewerModel as string | undefined,
          findings: Array.isArray(finalRecord?.findings) ? finalRecord.findings.length : 0,
          reason: finalPassed ? 'Final Review 通过' : 'Final Review 未通过或缺少独立 Reviewer',
        };
        if (!finalPassed) {
          report.ok = false;
          report.blockedReason = report.finalReview.reason;
        } else {
          await this.handleContext(projectId, state, audit);
          report.integration = await this.integrate(projectId, plan, state, undefined, audit);
          report.ok = Boolean(report.integration?.passed);
          if (!report.ok) report.blockedReason = report.integration?.reason || '恢复后集成未通过';
        }
      }      report.tasks = this.ownTasks(projectId).map((task) => ({
        id: task.id,
        key: task.taskKey,
        title: task.title,
        role: task.role,
        status: task.status,
        provider: task.provider,
        agentId: state.agentsByTask.get(task.id)?.id,
        reviewApproved: state.reviews.find((review) => review.taskId === task.id)?.approved as boolean | undefined,
        reviewIssues: state.reviews.find((review) => review.taskId === task.id)?.issues as string[] | undefined,
        tests: this.store.state.testResults
          .filter((result) => result.taskId === task.id)
          .map((result) => ({ command: result.command, passed: result.passed, exitCode: result.exitCode })),
      }));
      report.reviews = state.reviews;
      const taskIds = new Set(report.tasks.map((task) => task.id));
      report.handoffs = this.store.state.handoffs.filter((handoff) => taskIds.has(handoff.taskId)).map((handoff) => ({ ...handoff }));
      report.scheduler = state.schedulerSummaries;
      report.modelRoutes = state.modelRoutes;
      report.takeovers = state.takeovers;
      report.finishedAt = nowIso();
      return this.finish(report, logDir, audit);
    } catch (error) {
      report.blockedReason = (error as Error).message;
      report.finishedAt = nowIso();
      return this.finish(report, logDir, audit);
    }
  }

  private untrackedProjectFiles(rootPath: string): Set<string> {
    try {
      const output = execFileSync('git', ['-C', rootPath, 'ls-files', '--cached', '--others'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      return new Set(output.split(/\r?\n/).map((file) => file.trim().replace(/\\/g, '/')).filter(Boolean));
    } catch { return new Set(); }
  }

  private projectFilesSnapshot(rootPath: string): Set<string> {
    const files = new Set<string>();
    const walk = (dir: string, prefix: string) => {
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const relative = prefix ? prefix + '/' + entry.name : entry.name;
        if (entry.isDirectory()) walk(path.join(dir, entry.name), relative);
        else files.add(relative);
      }
    };
    walk(rootPath, '');
    return files;
  }

  async run(projectId: string, goal: string): Promise<OrchestrationReport> {
    const project = this.store.getProject(projectId);
    if (!project) throw new Error(`项目不存在: ${projectId}`);
    if (this.activeRun) throw new Error('Orchestrator instance is not reentrant');
    this.activeRun = true;
    const id = newId('orch');
    const orchestrationId = this.options.orchestrationId || id;
    let audit: RunAuditContext;
    try {
      this.orchestrationLease = OrchestrationLease.acquire(this.runsDir, projectId, orchestrationId, id);
      audit = this.createRunAuditContext(projectId, orchestrationId, id);
    } catch (error) { this.orchestrationLease?.release(); this.activeRun = false; throw error; }
    const startedAt = nowIso();
    const logDir = path.join(this.runsDir, id);
    try { fs.mkdirSync(logDir, { recursive: true }); } catch (error) { try { this.closeRunAuditContext(audit); } catch { /* preserve mkdir error */ } this.orchestrationLease?.release(); this.activeRun = false; throw error; }
    this.activeOrchestrationId = orchestrationId;
    const logPath = path.join(logDir, 'orchestrator.log');
    const report: OrchestrationReport = {
      id,
      projectId,
      goal,
      startedAt,
      finishedAt: '',
      ok: false,
      realAi: false,
      providerHealth: {},
      plannerMode: this.options.plannerMode || 'rules',
      reviewerMode: this.options.reviewerMode || 'deterministic',
      scheduler: [],
      tasks: [],
      agents: [],
      reviews: [],
      handoffs: [],
      logPath,
    };
    const lifecycle = new LifecycleManager(this.options.baseDir);
    let lifecycleBaseline: RequirementBaseline | undefined;
    let lifecycleDesign: DesignAssessment | undefined;
    const write = (event: unknown) => {
      fs.appendFileSync(logPath, `${JSON.stringify(event)}\n`, 'utf8');
    };
    const state: RunState = {
      agentsByTask: new Map(),
      reviewerByTask: new Map(),
      payloads: this.options.payloads || {},
      fixPayloads: this.options.fixPayloads || {},
      reviews: [],
      schedulerSummaries: [],
      modelRoutes: [],
      takeovers: [],
    };
    const stage = (name: string, status: 'started' | 'completed' | 'failed' | 'info', message?: string, data?: unknown) => {
      this.options.control?.onStage?.(name, status, message, data);
    };
    const defectGate = this.engineeringRules?.defectGate(projectId);
    if (defectGate?.blocked) {
      report.blockedReason = `${defectGate.reason}；缺陷必须修复并验证后才能启动新 Run`;
      report.finishedAt = nowIso();
      this.store.appendEvent('defect_gate_blocked', { projectId, data: { orchestrationId: report.id, defects: defectGate.defects.map((d) => ({ defectId: d.defectId, severity: d.severity, title: d.title, status: d.status })) } });
      stage('defect_gate', 'failed', report.blockedReason, { defects: defectGate.defects.length });
      return this.finish(report, logDir, audit);
    }
    try {
      stage('provider', 'started', '检查真实 AI Provider');
      await this.options.control?.waitIfPaused();
      if (this.options.control?.signal.aborted) {
        report.blockedReason = '运行已取消';
        report.finishedAt = nowIso();
        return this.finish(report, logDir, audit);
      }
      const providers = await this.providerHealth();
      report.providerHealth = providers.health;
      let providerKind: ProviderKind;
      if (this.options.providerOverride) {
        providerKind = this.options.providerOverride;
        if (providerKind === 'scripted' && !this.allowScripted) {
          throw new Error('providerOverride=scripted 只允许测试框架开启');
        }
        report.realAi = providerKind !== 'scripted';
      } else if (providers.real) {
        providerKind = providers.real;
        report.realAi = true;
      } else if (this.allowScripted) {
        providerKind = 'scripted';
        report.realAi = false;
      } else {
        report.blockedReason = '没有可用的真实 AI Provider；拒绝用 scripted 冒充 AI 执行';
        this.store.appendEvent('orchestrator_blocked', { projectId, data: { reason: report.blockedReason } });
        report.finishedAt = nowIso();
        return this.finish(report, logDir, audit);
      }
      report.provider = providerKind;
      write({ type: 'provider.selected', provider: providerKind, realAi: report.realAi, health: providers.health });
      stage('provider', 'completed', `provider=${providerKind} realAi=${report.realAi}`, { provider: providerKind, realAi: report.realAi });

      let plan: DevelopmentPlan;
      const plannerRules = this.engineeringRules?.selectRules({ text: goal, provider: providerKind, role: 'planner', projectId, stage: 'planner' }) || [];
      const plannerExperience = plannerRules.filter((rule) => rule.key.startsWith('experience:')).slice(0, 3)
        .map((rule) => `- ${rule.content}`).join('\n').slice(0, 900);
      const plannerGoal = plannerExperience ? `${goal}\n\n团队共享经验（必须避免重复犯错）：\n${plannerExperience}` : goal;
      stage('planner', 'started', '生成开发计划');
      if (this.options.plannerMode === 'ai') {
        if (!this.options.aiPlanner) throw new Error('AI Planner 模式需要 aiPlanner；未配置，不能用规则拆分冒充 AI');
        const plannerProvider = this.options.aiPlanner.provider || 'deepseek';
        const plannerModel = this.options.aiPlanner.model || modelFor(plannerProvider);
        const plannerBudget = this.costPolicy.canCall(this.store.state.usage, plannerProvider, plannerModel);
        if (!plannerBudget.allowed) {
          throw new Error(`Planner budget blocked: ${plannerBudget.reason}`);
        }
        if (project.budgetUsd !== undefined) this.budget.preflightProject(project.id, project.budgetUsd);
        this.budget.preflightCall({ provider: plannerProvider, projectId: project.id });
        const scanner = new DynamicPlanner({ provider: providerKind });
        const scan = scanner.scan(project.rootPath);
        plan = await this.options.aiPlanner.plan({ project, goal: plannerGoal, scan });
        this.budget.record({
          provider: plannerProvider,
          model: plannerModel,
          projectId: project.id,
          runId: report.id,
          orchestrationId: report.id,
          requestId: `${report.id}:planner`,
          attemptId: `${report.id}:planner:1`,
          purpose: 'ai-planner',
          usage: this.options.aiPlanner.lastUsage,
        });
      } else {
        const planner = new DynamicPlanner({ provider: providerKind, availableProviders: [providerKind] });
        plan = planner.plan(project, goal);
      }
      report.plan = plan;
      const plannerAgent = this.createAgent('planner', this.options.aiPlanner?.provider || providerKind, 0);
      this.store.upsertAgent({ ...plannerAgent, status: 'idle' });
      stage('planner', 'completed', plan.summary, { tasks: plan.tasks.length, aiBacked: plan.aiBacked, agentId: plannerAgent.id });
      if (this.options.planTransform) {
        plan = await this.options.planTransform(plan);
        report.plan = plan;
      }
      plan = {
        ...plan,
        tasks: plan.tasks.map((task) => task.providerLocked ? task : { ...task, provider: providerKind }),
      };
      const workerPlan: DevelopmentPlan = {
        ...plan,
        tasks: plan.tasks.filter((task) => task.role !== 'integrator'),
      };
      const plannerImpl = new DynamicPlanner({ provider: providerKind });
      const tasks = plannerImpl.materialize(workerPlan, this.store, audit.orchestrationId);
      if (!this.options.allowScriptedForTests) {
      lifecycleBaseline = lifecycle.freeze({ projectId, goal, plan, runId: report.id });
      if (['L3', 'L4', 'L5'].includes(lifecycleBaseline.complexity || '') && !lifecycleBaseline.confirmedBy) {
        report.ok = false;
        report.blockedReason = '需求基线尚未由 BOSS 确认，L3+ 禁止进入设计/实施';
        stage('baseline_confirmation', 'failed', report.blockedReason, { baselineId: lifecycleBaseline.baselineId, version: lifecycleBaseline.version, complexity: lifecycleBaseline.complexity });
        report.finishedAt = nowIso();
        return this.finish(report, logDir, audit);
      }
      lifecycleDesign = lifecycle.assessDesign({ projectId, baseline: lifecycleBaseline, plan, tasks });
      this.store.appendEvent('lifecycle_baseline_frozen', { projectId, data: { baselineId: lifecycleBaseline.baselineId, version: lifecycleBaseline.version, requirements: lifecycleBaseline.requirements, complexity: lifecycleDesign.complexity } });
      this.store.appendEvent('lifecycle_design_assessed', { projectId, data: { designId: lifecycleDesign.designId, status: lifecycleDesign.status, complexity: lifecycleDesign.complexity, issues: lifecycleDesign.issues, taskIssues: lifecycleDesign.taskIssues, missingSections: lifecycleDesign.missingSections } });
      if (lifecycleDesign.status !== 'PASS') {
        report.ok = false;
        report.blockedReason = '设计完整性门禁未通过：' + [...new Set(lifecycleDesign.issues)].join('；');
        stage('design_gate', 'failed', report.blockedReason, lifecycleDesign);
        report.finishedAt = nowIso();
        return this.finish(report, logDir, audit);
      }
      stage('design_gate', 'completed', '需求基线与设计完整性通过', { baselineId: lifecycleBaseline.baselineId, version: lifecycleBaseline.version, complexity: lifecycleDesign.complexity });      }


      if (this.engineeringRules) {
        for (const task of tasks) {
          const selected = this.engineeringRules.selectRules({
            text: `${goal} ${task.title} ${task.description} ${task.fileClaims.join(' ')}`,
            provider: task.provider,
            role: task.role,
            taskId: task.id,
            projectId,
            stage: 'worker',
            limit: 6,
          });
          const snapshot = selected.map((rule) => `[${rule.ruleId}] ${rule.name}: ${rule.content}`).join('\n');
          task.ruleIds = selected.map((rule) => rule.ruleId);
          task.ruleContext = snapshot;
          this.store.updateTask(task.id, { ruleIds: task.ruleIds, ruleContext: task.ruleContext });
        }
      }
      this.assignModelProviders(tasks, state, 'developer');
      if (this.options.providerLocked) {
        for (const task of tasks) this.store.updateTask(task.id, { provider: providerKind, providerLocked: true, maxAttempts: 1 });
      }
      for (const task of tasks) {
        const selected = task.agentProfileId
          ? { name: task.agentName, provider: task.provider, model: task.model, agentId: task.agentProfileId, permissions: task.agentPermissions, lifecycle: task.agentLifecycle }
          : this.options.agentSelector?.('worker', task);
        if (selected) {
          task.provider = selected.provider;
          task.model = selected.model;
          task.agentProfileId = selected.agentId;
          task.agentPermissions = selected.permissions;
          task.agentLifecycle = selected.lifecycle;
          this.store.updateTask(task.id, { provider: selected.provider, model: selected.model, agentProfileId: selected.agentId, agentPermissions: selected.permissions, agentLifecycle: selected.lifecycle });
          state.modelRoutes.push({ taskId: task.id, taskKey: task.taskKey, role: task.role, executor: selected.provider, reason: 'agent_selector', alternatives: [], strategy: 'capability' } as any);
        } else if (this.options.agentSelector) {
          task.agentProfileId = '__no_enabled_agent__';
          task.agentPermissions = [];
          task.agentLifecycle = 'DISABLED';
          this.store.updateTask(task.id, { agentProfileId: task.agentProfileId, agentPermissions: [], agentLifecycle: 'DISABLED' });
        }
        const agent = this.createAgent(task.role, task.provider, state.agentsByTask.size + 1, selected?.name);
        state.agentsByTask.set(task.id, agent);
        this.applyPayload(task, state.payloads);
      }
      report.agents = this.store.state.agents.filter((agent) => agent.role !== 'reviewer' || agent.status !== 'offline');
      write({ type: 'tasks.materialized', count: tasks.length, tasks: tasks.map((task) => ({ id: task.id, title: task.title })) });
      stage('develop', 'started', '并行执行开发任务', { tasks: tasks.length });
      await this.runScheduler(projectId, state, audit);
      this.normalizeBudgetBlocked(projectId);
      stage('develop', 'completed', '开发任务执行结束', { scheduler: state.schedulerSummaries });
      await this.options.control?.waitIfPaused();
      stage('review', 'started', '独立 Review + Fixer 循环');
      const reviewResult = await this.runReviewLoop(projectId, state, plan, audit);
      if (!reviewResult.passed) {
        report.ok = false;
        report.blockedReason = reviewResult.reason;
        stage('review', 'failed', report.blockedReason);
        await this.integrateSafeTasks(projectId, state, plan, report, audit);
        if (reviewResult.exhausted) {
          await this.finalAuditAfterReviewFailure(projectId, state, plan, report, reviewResult.reason);
          stage('final_review', report.finalReview?.passed ? 'completed' : 'failed', report.finalReview?.reason);
        }
      } else {
        stage('review', 'completed', 'Review + Test 通过');
        const finalPassed = await this.finalReview(projectId, state, plan);
        const finalRecord = [...state.reviews].reverse().find((review) => review.final === true);
        report.finalReview = {
          attempted: true,
          passed: finalPassed,
          reviewerProvider: finalRecord?.reviewerProvider as ProviderKind | undefined,
          reviewerModel: finalRecord?.reviewerModel as string | undefined,
          findings: Array.isArray(finalRecord?.findings) ? finalRecord.findings.length : 0,
          reason: finalPassed ? 'Final Review 通过' : 'Final Review 未通过或缺少独立 Reviewer',
        };
        if (!finalPassed) {
          report.ok = false;
          report.blockedReason = report.finalReview.reason;
          stage('final_review', 'failed', report.blockedReason);
        } else {
          stage('final_review', 'completed', '独立 Final Review 通过');
          stage('context', 'started', '检查上下文 Handoff');
          await this.handleContext(projectId, state, audit);
          stage('context', 'completed', '上下文检查结束');
          stage('integrate', 'started', 'Integrator 合并与集成测试');
          report.integration = await this.integrate(projectId, plan, state, undefined, audit);
          report.ok = Boolean(report.integration?.passed);
          if (!report.ok) {
            report.blockedReason = report.integration?.reason || '集成未通过';
            stage('integrate', 'failed', report.blockedReason);
          } else {
            stage('integrate', 'completed', '集成测试通过', report.integration);
          }
        }
      }      if (!this.options.allowScriptedForTests && report.ok && lifecycleBaseline) {
        const deliveryTasks = this.ownTasks(projectId);
        const delivery = lifecycle.assessDelivery({
          projectId,
          baseline: lifecycleBaseline,
          tasks: deliveryTasks,
          integrationPassed: Boolean(report.integration?.passed),
          finalReviewPassed: this.options.finalReview === false ? true : Boolean(report.finalReview?.passed),
          deliveredFiles: [...this.projectFilesSnapshot(project.rootPath)],
        });
        this.store.appendEvent('lifecycle_delivery_assessed', { projectId, data: { deliveryId: delivery.deliveryId, baselineId: delivery.baselineId, version: delivery.baselineVersion, status: delivery.status, issues: delivery.issues } });
        if (delivery.status !== 'PASS') {
          report.ok = false;
          report.blockedReason = '正式交付门禁未通过：' + delivery.issues.join('；');
          stage('delivery_gate', 'failed', report.blockedReason, delivery);
        } else {
          stage('delivery_gate', 'completed', '需求追踪与正式交付门禁通过', { deliveryId: delivery.deliveryId, baselineId: delivery.baselineId });
        }
      }
      report.finishedAt = nowIso();
      const allTasks = this.ownTasks(projectId);
      report.tasks = allTasks.map((task) => ({
        id: task.id,
        key: task.taskKey,
        title: task.title,
        role: task.role,
        status: task.status,
        provider: task.provider,
        agentId: state.agentsByTask.get(task.id)?.id,
        reviewApproved: state.reviews.find((review) => review.taskId === task.id)?.approved as boolean | undefined,
        reviewIssues: state.reviews.find((review) => review.taskId === task.id)?.issues as string[] | undefined,
        tests: this.store.state.testResults
          .filter((result) => result.taskId === task.id)
          .map((result) => ({ command: result.command, passed: result.passed, exitCode: result.exitCode })),
      }));
      report.agents = this.store.state.agents;
      report.reviews = state.reviews;
      const taskIds = new Set(report.tasks.map((task) => task.id));
      report.handoffs = this.store.state.handoffs.filter((handoff) => taskIds.has(handoff.taskId)).map((handoff) => ({ ...handoff }));
      report.scheduler = state.schedulerSummaries;
      report.modelRoutes = state.modelRoutes;
      report.takeovers = state.takeovers;
      const workerTaskIds = new Set(
        this.ownTasks(projectId).filter((task) => task.role === 'worker').map((task) => task.id),
      );
      const workerRuns = this.store.state.runs
        .filter((run) => workerTaskIds.has(run.taskId))
        .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
      const startDeltaMs = workerRuns.length >= 2
        ? Math.abs(new Date(workerRuns[0].startedAt).getTime() - new Date(workerRuns[1].startedAt).getTime())
        : null;
      report.parallel = {
        workerRuns: workerRuns.length,
        startDeltaMs,
        overlapping: workerRuns.some((run, index) => run.endedAt && workerRuns.slice(index + 1).some((other) =>
          other.taskId !== run.taskId && Date.parse(other.startedAt) < Date.parse(run.endedAt!))),
      };
      return this.finish(report, logDir, audit);
    } catch (error) {
      report.blockedReason = (error as Error).message;
      report.finishedAt = nowIso();
      write({ type: 'orchestrator.error', error: (error as Error).stack || String(error) });
      this.store.appendEvent('orchestrator_failed', { projectId, orchestrationId, runId: report.id, data: { error: report.blockedReason } });
      return this.finish(report, logDir, audit);
    }
  }

  /** Copy verified exe deliverables out of isolated task worktrees into the project. */
  private promoteVerifiedDeliverables(projectId: string): void {
    const project = this.store.getProject(projectId);
    if (!project?.rootPath) return;
    const completed = this.store.listTasks(projectId)
      .filter((task) => task.status === 'Completed' && task.orchestrationId === (this.activeOrchestrationId || this.options.orchestrationId))
      .sort((a, b) => String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')));
    for (const task of completed) {
      const workspace = this.store.state.workspaces.find((item) => item.taskId === task.id && item.status === 'active');
      if (!workspace) continue;
      for (const claim of task.acceptance.expectedFiles || task.fileClaims || []) {
        const source = path.join(workspace.path, claim);
        try {
          if (!fs.existsSync(source) || !fs.statSync(source).isFile()) continue;
          if (/\.exe$/i.test(claim)) {
            if (fs.statSync(source).size < 100 * 1024) continue;
            if (fs.readFileSync(source).subarray(0, 2).toString('ascii') !== 'MZ') continue;
          } else if (/^(build|node_modules|\.git)\//i.test(claim)) {
            continue;
          }
          const target = path.join(project.rootPath, claim);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.copyFileSync(source, target);
          this.store.appendEvent('artifact_promoted', {
            projectId, taskId: task.id,
            data: { source, target, bytes: fs.statSync(target).size },
          });
        } catch { /* one artifact must not hide the report */ }
      }
    }
  }

  private finish(report: OrchestrationReport, logDir: string, audit: RunAuditContext): OrchestrationReport {
    if (this.finishedReportIds.has(report.id)) return report;
    report.finishedAt = report.finishedAt || nowIso();
    try { if (report.ok) this.promoteVerifiedDeliverables(report.projectId); } catch { /* delivery must not hide report */ }
    this.normalizeBudgetBlocked(report.projectId);
    try { this.engineeringRules?.recordRunFailure(report); } catch { /* failure recording must not hide primary error */ }
    try { this.engineeringRules?.recordRunExperience(report); } catch { /* experience recording must not hide primary result */ }
    report.reportPath = path.join(logDir, 'report.json');
    try {
      fs.writeFileSync(report.reportPath, JSON.stringify(report, null, 2), 'utf8');
      this.store.appendEvent('orchestrator_finished', {
        projectId: report.projectId,
        data: { orchestrationId: report.id, ok: report.ok, realAi: report.realAi, blockedReason: report.blockedReason },
      });
      this.finishedReportIds.add(report.id);
    } finally {
      try {
        this.closeRunAuditContext(audit);
      } catch (error) {
        const closeError = (error as Error).message;
        try {
          this.store.appendEvent('production_audit_close_failed', {
            projectId: report.projectId,
            data: { orchestrationId: report.id, error: closeError },
          });
        } catch { /* close failure already retained in auditCloseError */ }
      }
    }
    this.orchestrationLease?.release();
    this.orchestrationLease = undefined;
    this.activeRun = false;
    return report;
  }
}
