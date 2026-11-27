"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AutonomousOrchestrator = void 0;
exports.reconcileSeverity = reconcileSeverity;
const node_fs_1 = __importDefault(require("node:fs"));
const node_child_process_1 = require("node:child_process");
const node_path_1 = __importDefault(require("node:path"));
const store_1 = require("./store");
const agent_runtime_1 = require("./agent-runtime");
const context_manager_1 = require("./context-manager");
const planner_1 = require("./planner");
const review_1 = require("./review");
const review_2 = require("./review");
const review_consensus_1 = require("./review-consensus");
const project_session_log_1 = require("./project-session-log");
const project_log_1 = require("./project-log");
const orchestration_lease_1 = require("./orchestration-lease");
const log_consistency_1 = require("./log-consistency");
const cost_policy_1 = require("./cost-policy");
const review_schema_1 = require("./review-schema");
const scheduler_1 = require("./scheduler");
const workspace_1 = require("./workspace");
const exec_1 = require("./exec");
const providers_1 = require("./providers");
const budget_manager_1 = require("./budget-manager");
const execution_router_1 = require("./execution-router");
const agent_handoff_coordinator_1 = require("./agent-handoff-coordinator");
const model_config_1 = require("./model-config");
const agent_permissions_1 = require("./agent-permissions");
function reconcileSeverity(reviewerFindings, systemFindings) {
    const conflicts = [];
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
function agentName(role, index) {
    const names = {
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
class AutonomousOrchestrator {
    store;
    options;
    runsDir;
    workspacesDir;
    concurrency;
    activeRun = false;
    orchestrationLease;
    finishedReportIds = new Set();
    maxRepairCycles;
    reviewConsensus;
    consensusReviewers;
    requireRealProvider;
    allowScripted;
    workspaces;
    context;
    budget;
    registry;
    router = new execution_router_1.ExecutionRouter();
    costPolicy;
    engineeringRules;
    constructor(store, options) {
        this.store = store;
        this.options = options;
        this.runsDir = node_path_1.default.resolve(options.runsDir || node_path_1.default.join(options.baseDir, 'runs'));
        this.workspacesDir = node_path_1.default.resolve(options.workspacesDir || node_path_1.default.join(options.baseDir, 'workspaces'));
        this.concurrency = Math.max(1, options.concurrency || 2);
        this.maxRepairCycles = Math.max(0, options.maxRepairCycles ?? 2);
        this.reviewConsensus = options.reviewConsensus ?? process.env.MDC_REVIEW_CONSENSUS === 'enabled';
        this.consensusReviewers = options.consensusReviewers;
        this.requireRealProvider = options.requireRealProvider !== false;
        this.allowScripted = options.allowScriptedForTests === true;
        this.workspaces = new workspace_1.WorkspaceManager(this.workspacesDir);
        this.engineeringRules = options.engineeringRules;
        this.context = new context_manager_1.ContextManager(store, {
            workspaces: this.workspaces,
            contextLimitTokens: options.contextLimitTokens,
        });
        this.budget = options.budget || budget_manager_1.BudgetManager.fromStore(store, options.baseDir);
        this.registry = options.registry;
        this.costPolicy = options.costPolicy || new cost_policy_1.CostPolicy((0, cost_policy_1.loadCostPolicyConfig)(options.baseDir));
    }
    createAgent(role, provider, index, name) {
        return this.store.upsertAgent({
            id: (0, store_1.newId)('ag'),
            name: name || agentName(role, index),
            role,
            provider,
            status: 'idle',
        });
    }
    ownTasks(projectId) {
        const runId = this.options.orchestrationId;
        return this.store.listTasks(projectId).filter((task) => !runId || task.orchestrationId === runId);
    }
    async providerHealth() {
        const health = {};
        for (const kind of ['deepseek', 'codex', 'scripted']) {
            try {
                health[kind] = await (0, providers_1.createProvider)(kind).health();
            }
            catch (error) {
                health[kind] = {
                    id: kind,
                    kind,
                    available: false,
                    authenticated: false,
                    reason: error.message,
                };
            }
        }
        const preferred = process.env.MDC_PROVIDER;
        const real = [preferred, 'deepseek', 'codex'].find((kind) => kind !== undefined &&
            kind !== 'scripted' &&
            Boolean(health[kind]?.available && health[kind]?.authenticated));
        return { health, real };
    }
    applyPayload(task, payloads) {
        const files = [];
        for (const claim of task.fileClaims) {
            const content = payloads[claim];
            if (typeof content === 'string')
                files.push({ path: claim, content });
        }
        if (files.length)
            this.store.updateTask(task.id, { payload: { files } });
    }
    createRunAuditContext(projectId, orchestrationId, runId) {
        let session;
        let project;
        let unregisterGuard;
        let listener;
        try {
            session = project_session_log_1.ProjectSessionLog.open(this.runsDir, projectId);
            project = new project_log_1.ProjectLogStore(this.runsDir, projectId);
            const guard = new log_consistency_1.LogConsistencyGuard(project, this.runsDir);
            listener = (event) => {
                if (event.projectId && event.projectId !== projectId)
                    return;
                const task = event.taskId ? this.store.getTask(String(event.taskId)) : undefined;
                const eventOrchestrationId = String(event.orchestrationId || task?.orchestrationId || '');
                if (eventOrchestrationId && eventOrchestrationId !== orchestrationId)
                    return;
                if (!eventOrchestrationId && event.type === 'orchestrator_finished' && event.runId && event.runId !== runId)
                    return;
                session.append(event);
                project.append({
                    eventId: `store_${String(event.seq || Date.now())}_${String(event.type)}`,
                    sessionId: session.sessionId,
                    orchestrationId,
                    runId: event.runId,
                    taskId: event.taskId,
                    provider: event.data ? String(event.data.provider || '') : undefined,
                    type: String(event.type),
                    data: event.data || {},
                });
            };
            unregisterGuard = this.store.registerStatusGuard(orchestrationId, (task, to, patch) => {
                if (to === 'Completed')
                    guard.persistCritical(task.id, { type: 'task.completed', status: 'Completed', taskId: task.id, data: { commit: patch.commit } });
                else if (to === 'Failed')
                    guard.persistCritical(task.id, { type: 'task.failed', status: 'Failed', taskId: task.id, data: { reason: task.lastError || task.blockedReason } });
                else if (to === 'Blocked')
                    guard.persistCritical(task.id, { type: 'task.blocked', status: 'Blocked', taskId: task.id, data: { reason: task.blockedReason || task.lastError } });
            });
            this.store.on('event', listener);
            // TEMP compatibility during staged migration; removed after all callers use context.
            return { projectId, orchestrationId, runId, sessionLog: session, projectLog: project, consistency: guard, sessionListener: listener, unregisterGuard, status: 'ACTIVE', closeErrors: [], finishEventWritten: false };
        }
        catch (error) {
            try {
                unregisterGuard?.();
            }
            catch { /* preserve init error */ }
            try {
                if (listener)
                    this.store.off('event', listener);
            }
            catch { /* preserve init error */ }
            try {
                session?.close();
            }
            catch { /* preserve init error */ }
            try {
                project?.rebuildIndex();
            }
            catch { /* preserve init error */ }
            throw new Error(`production audit init failed: ${error.message}`);
        }
    }
    closeRunAuditContext(context) {
        if (context.status === 'FINISHED')
            return;
        context.status = 'FINISHING';
        context.closeErrors.length = 0;
        try {
            this.store.off('event', context.sessionListener);
        }
        catch (error) {
            context.closeErrors.push(`listener remove: ${error.message}`);
        }
        try {
            context.unregisterGuard();
        }
        catch (error) {
            context.closeErrors.push(`guard unregister: ${error.message}`);
        }
        try {
            context.sessionLog.close();
        }
        catch (error) {
            context.closeErrors.push(`session close: ${error.message}`);
        }
        try {
            context.projectLog.rebuildIndex();
        }
        catch (error) {
            context.closeErrors.push(`project index: ${error.message}`);
        }
        if (context.closeErrors.length) {
            context.status = 'DEGRADED';
            throw new Error(`production audit cleanup failed: ${context.closeErrors.join('; ')}`);
        }
        context.status = 'FINISHED';
    }
    normalizeBudgetBlocked(projectId) {
        for (const task of this.ownTasks(projectId)) {
            if (!['Running', 'Ready', 'Retrying'].includes(task.status))
                continue;
            const reason = task.lastError || task.blockedReason || '';
            if (!/预算|费用.*上限|budget/i.test(reason))
                continue;
            this.store.setTaskStatus(task.id, 'Blocked', { blockedReason: reason, lastError: 'budget' });
            this.store.appendEvent('task_budget_blocked', { projectId, taskId: task.id, data: { reason } });
        }
    }
    enforceEngineeringRules(task, outcome, stage) {
        if (!this.engineeringRules)
            return outcome;
        const run = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
        const check = this.engineeringRules.check({
            task,
            stage,
            changedFiles: Array.isArray(outcome.evidence?.changedFiles) ? outcome.evidence.changedFiles : [],
            workspacePath: run?.workspacePath,
            runId: run?.id,
            evidence: [run?.logPath || '', run?.rawEventPath || ''],
        });
        if (!check.blocked)
            return outcome;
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
    async runScheduler(projectId, state, audit) {
        const control = this.options.control;
        await control?.waitIfPaused();
        if (control?.signal.aborted) {
            return { total: 0, completed: 0, failed: 0, blocked: 0, cancelled: 0 };
        }
        const runtime = new agent_runtime_1.AgentRuntime(this.store, this.workspaces, {
            runsDir: this.runsDir,
            workspacesDir: this.workspacesDir,
            budget: this.budget,
            providerFactory: this.options.providerFactory,
            agentBudgetResolver: this.options.agentBudgetResolver,
            contextManager: this.context,
            workerMode: this.options.workerMode,
            agentLifecycleResolver: this.options.agentLifecycleResolver,
            ipcEventSink: (event) => {
                audit.projectLog.append({
                    eventId: String(event.eventId || `ipc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`),
                    sessionId: audit.sessionLog.sessionId,
                    runId: event.runId,
                    taskId: event.taskId,
                    workerId: event.workerId,
                    instanceId: event.instanceId,
                    generation: Number(event.generation || 0),
                    provider: event.provider,
                    type: 'worker.ipc',
                    data: event,
                });
            },
        });
        const scheduler = new scheduler_1.Scheduler(this.store, async (task, signal) => {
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
            await scheduler.waitUntilRunnable(task.id, signal);
            return this.enforceEngineeringRules(task, await runtime.execute(task, agent, signal), 'worker');
        }, {
            concurrency: this.concurrency,
            retryBaseDelayMs: 300,
            retryMaxDelayMs: 2000,
            signal: control?.signal,
            onFailure: this.registry
                ? (task, outcome) => {
                    const coordinator = new agent_handoff_coordinator_1.AgentHandoffCoordinator(this.store, {
                        workspaces: this.workspaces,
                        registry: this.registry,
                        contextLimitTokens: this.options.contextLimitTokens,
                        maxTakeovers: Math.max(0, Math.min(4, this.options.maxTakeovers ?? 2)),
                        fallbackPreference: this.options.takeoverPreference,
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
                    return result.recovered;
                }
                : undefined,
        });
        control?.onScheduler?.(scheduler);
        if (control?.isPaused())
            scheduler.pause();
        const summary = await scheduler.run(projectId, this.ownTasks(projectId).map((task) => task.id));
        state.schedulerSummaries.push(summary);
        return summary;
    }
    aiReviewEnabled() {
        return this.options.reviewerMode === 'ai';
    }
    /** 根据真实 Registry 把任务分配给执行模型；不可用时保留原 Provider，不伪造切换。 */
    assignModelProviders(tasks, state, role) {
        if (!this.registry)
            return;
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
                        const costDecision = this.costPolicy.chooseModel(this.registry, {
                            role,
                            complexity,
                            language,
                            strategy: 'auto',
                        }, this.store.state.usage);
                        return {
                            executor: costDecision.provider,
                            reason: `strategy=auto, ${costDecision.reason}`,
                            alternatives: costDecision.alternatives,
                            strategy: 'auto',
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
                const toModel = decision.costDecision?.model
                    || this.registry.get(decision.executor)?.model;
                this.store.updateTask(task.id, { provider: decision.executor, model: toModel });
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
            }
            catch (error) {
                const message = error.message;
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
    reviewerForTask(task, developerProvider) {
        if (this.options.aiReviewerForTask) {
            return this.options.aiReviewerForTask(task, developerProvider);
        }
        if (this.registry && this.options.aiReviewers) {
            const cross = this.registry.candidates('reviewer')
                .filter((record) => record.provider !== developerProvider)
                .sort((a, b) => b.metrics.successRate - a.metrics.successRate);
            for (const record of cross) {
                const reviewer = this.options.aiReviewers[record.provider];
                if (reviewer)
                    return reviewer;
            }
        }
        if (this.options.aiReviewer && this.options.aiReviewer.provider !== developerProvider) {
            return this.options.aiReviewer;
        }
        return undefined;
    }
    workspaceForTask(task) {
        const direct = this.store.state.workspaces.find((candidate) => candidate.taskId === task.id && candidate.status === 'active');
        if (direct)
            return direct;
        if (task.parentTaskId) {
            return this.store.state.workspaces.find((candidate) => candidate.taskId === task.parentTaskId && candidate.status === 'active');
        }
        return undefined;
    }
    async runReviewLoop(projectId, state, plan, audit) {
        this.engineeringRules?.selectRules({ text: `${plan.summary} ${plan.tasks.map((t) => t.title).join(' ')}`, role: 'reviewer', projectId, stage: 'reviewer' });
        const gate = new review_1.ReviewGate(this.store, this.workspaces);
        // ContextManager 可能已在 Provider usage 回调中创建续接任务；
        // 必须先调度这些续接 worker，否则会把 Pending 误判为初始开发失败。
        const pendingContinuations = this.ownTasks(projectId).filter((task) => task.role === 'worker' && task.parentTaskId &&
            ['Pending', 'Ready'].includes(task.status));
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
                    state.agentsByTask.set(continuation.id, this.createAgent('worker', continuation.provider, state.agentsByTask.size + 1));
                }
            }
            await this.runScheduler(projectId, state, audit);
        }
        // A 75% hard stop blocks the original worker. Once its continuation has
        // completed and passed tests, close the logical parent without replaying it.
        for (const parent of this.ownTasks(projectId).filter((task) => task.role === 'worker' && task.status === 'Blocked' && task.blockedReason?.includes('上下文达到 75%'))) {
            const child = this.ownTasks(projectId).find((task) => task.parentTaskId === parent.id && task.status === 'Completed');
            const passed = child && [...this.store.state.testResults].reverse().find((result) => result.taskId === child.id)?.passed === true;
            if (child && passed)
                this.store.setTaskStatus(parent.id, 'Completed', { blockedReason: undefined, lastError: undefined });
        }
        const initialWorkers = this.ownTasks(projectId).filter((task) => task.role === 'worker');
        const repairable = new Set(initialWorkers.filter((task) => {
            if (task.status !== 'Failed' || !this.workspaceForTask(task))
                return false;
            const run = this.store.state.runs.filter((item) => item.taskId === task.id).at(-1);
            return run?.errorCode === 'test_failed' &&
                this.store.state.testResults.some((test) => test.runId === run.id && !test.passed && typeof test.exitCode === 'number' && test.exitCode !== 0);
        }).map((task) => task.id));
        if (!initialWorkers.length || initialWorkers.some((task) => task.status !== 'Completed' && !repairable.has(task.id))) {
            return { passed: false, exhausted: false, reason: '初始开发任务未全部完成' };
        }
        let cycles = 0;
        let consensusBlocked = false;
        let taskBlocked = false;
        while (true) {
            const tasks = this.ownTasks(projectId).filter((task) => (['worker', 'fixer', 'reviewer', 'tester'].includes(task.role) && task.status === 'Completed') || repairable.has(task.id));
            let createdFix = false;
            for (const task of tasks) {
                if (state.reviews.some((review) => review.taskId === task.id))
                    continue;
                const developer = state.agentsByTask.get(task.id);
                const reviewerImpl = this.aiReviewEnabled()
                    ? this.reviewerForTask(task, developer?.provider)
                    : undefined;
                if (this.aiReviewEnabled() && !reviewerImpl) {
                    throw new Error('AI Reviewer 模式需要可用的 aiReviewer/aiReviewers；不能把确定性 Review 冒充 AI Review');
                }
                const reviewerProvider = reviewerImpl?.provider || developer?.provider || 'scripted';
                const reviewerRunId = audit.runId;
                const reviewerWorkerId = `reviewer-${reviewerProvider}-${task.id}`;
                const reviewer = this.createAgent('reviewer', reviewerProvider, state.agentsByTask.size + 1);
                state.reviewerByTask.set(task.id, reviewer);
                const result = gate.review(task.id, reviewer.id);
                state.reviews.push({
                    ...result.review,
                    reviewLayer: 'deterministic',
                });
                let aiReview = null;
                if (this.aiReviewEnabled() && this.reviewConsensus) {
                    const workspace = this.workspaceForTask(task);
                    const run = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
                    const diff = workspace && run ? this.workspaces.diffSince(run.workspacePath, workspace.baseCommit) : '';
                    const candidates = this.consensusReviewers || Object.keys(this.options.aiReviewers || {})
                        .filter((provider) => provider !== developer?.provider && Boolean(this.options.aiReviewers?.[provider]));
                    const opinions = [];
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
                            opinions.push({ provider, approved: ai.approved, findings: ai.findings || (0, review_2.toReviewFindings)(ai.issues) });
                            const record = {
                                ...result.review,
                                id: (0, store_1.newId)('rv'),
                                reviewerAgentId: `ai-reviewer-${provider}`,
                                reviewerProvider: provider,
                                reviewerModel: impl.model,
                                reviewerRunId,
                                reviewerWorkerId: `reviewer-${provider}-${task.id}`,
                                reviewMode: developer?.provider === provider ? 'single_model' : 'cross_model',
                                approved: ai.approved,
                                issues: ai.issues,
                                findings: ai.findings || (0, review_2.toReviewFindings)(ai.issues),
                                rawResponsePath: this.persistReviewRaw(`consensus-${provider}-${(0, store_1.newId)('rv')}`, ai.rawResponse),
                                parseError: ai.parseError,
                                repairAttempts: ai.repairAttempts,
                                reviewLayer: 'consensus',
                                createdAt: (0, store_1.nowIso)(),
                            };
                            this.store.addReview(record);
                            state.reviews.push(record);
                            this.budget.record({
                                provider,
                                model: impl.model || (0, model_config_1.modelFor)(provider),
                                taskId: task.id,
                                runId: reviewerRunId,
                                orchestrationId: audit.orchestrationId,
                                agentId: `ai-reviewer-${provider}`,
                                workerId: `reviewer-${provider}-${task.id}`,
                                purpose: 'ai-reviewer',
                                usage: impl.lastUsage,
                            });
                        }
                        catch (error) {
                            consensusBlocked = true;
                            const rawPath = error instanceof review_schema_1.ReviewOutputError
                                ? this.persistReviewRaw(`consensus-failed-${provider}-${(0, store_1.newId)('rv')}`, error.rawResponse)
                                : undefined;
                            const message = error instanceof Error ? error.message : String(error);
                            opinions.push({ provider, approved: false, findings: [], error: message });
                            this.store.appendEvent('consensus_reviewer_failed', {
                                taskId: task.id,
                                data: { provider, error: message, rawResponsePath: rawPath },
                            });
                            const record = {
                                ...result.review,
                                id: (0, store_1.newId)('rv'),
                                reviewerAgentId: `ai-reviewer-${provider}`,
                                reviewerProvider: provider,
                                reviewerModel: impl.model,
                                reviewMode: 'cross_model',
                                approved: false,
                                issues: [`Reviewer ${provider} 故障: ${message}`],
                                findings: [],
                                rawResponsePath: rawPath,
                                parseError: error instanceof review_schema_1.ReviewOutputError ? error.parseError : undefined,
                                repairAttempts: error instanceof review_schema_1.ReviewOutputError ? error.repairAttempts : undefined,
                                reviewLayer: 'consensus',
                                createdAt: (0, store_1.nowIso)(),
                            };
                            this.store.addReview(record);
                            state.reviews.push(record);
                        }
                    }
                    const consensus = (0, review_consensus_1.resolveReviewerConsensus)(opinions);
                    this.store.appendEvent('review_consensus', {
                        taskId: task.id,
                        data: { approved: consensus.approved, blocked: consensus.blocked, reason: consensus.reason, opinions },
                    });
                    const summary = {
                        ...result.review,
                        id: (0, store_1.newId)('rv'),
                        reviewerAgentId: 'consensus',
                        approved: consensus.approved,
                        issues: consensus.approved ? [] : [consensus.reason],
                        findings: consensus.findings,
                        reviewLayer: 'consensus',
                        createdAt: (0, store_1.nowIso)(),
                    };
                    this.store.addReview(summary);
                    state.reviews.push(summary);
                    if (!consensus.approved) {
                        result.review.approved = false;
                        result.review.issues.push(consensus.reason);
                        if (!consensus.findings.some((finding) => finding.severity === 'Critical' || finding.severity === 'High')) {
                            consensusBlocked = true;
                        }
                        else if (!result.fixTask) {
                            result.fixTask = gate.createFixTask(task, result.review.issues);
                            if (!result.fixTask)
                                result.maxRepairReached = true;
                        }
                    }
                }
                else if (this.aiReviewEnabled()) {
                    if (!reviewerImpl)
                        throw new Error('AI Reviewer 不可用');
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
                    }
                    catch (error) {
                        const rawPath = error instanceof review_schema_1.ReviewOutputError
                            ? this.persistReviewRaw(`cross-failed-${(0, store_1.newId)('rv')}`, error.rawResponse)
                            : undefined;
                        this.store.appendEvent('ai_review_failed', {
                            taskId: task.id,
                            data: {
                                error: error.message,
                                provider: reviewerProvider,
                                rawResponsePath: rawPath,
                                parseError: error instanceof review_schema_1.ReviewOutputError ? error.parseError : undefined,
                                repairAttempts: error instanceof review_schema_1.ReviewOutputError ? error.repairAttempts : undefined,
                            },
                        });
                        throw error;
                    }
                    this.budget.record({
                        provider: reviewerProvider,
                        model: reviewerImpl.model || (0, model_config_1.modelFor)(reviewerProvider),
                        taskId: task.id,
                        runId: reviewerRunId,
                        orchestrationId: audit.orchestrationId,
                        agentId: `ai-reviewer-${reviewerProvider}`,
                        workerId: reviewerWorkerId,
                        purpose: 'ai-reviewer',
                        usage: reviewerImpl.lastUsage,
                    });
                    const aiReviewMode = developer?.provider === reviewerProvider ? 'single_model' : 'cross_model';
                    const aiRecord = {
                        ...result.review,
                        id: (0, store_1.newId)('rv'),
                        reviewerAgentId: `ai-reviewer-${reviewerProvider}`,
                        reviewerProvider,
                        reviewerModel: reviewerImpl.model,
                        reviewerRunId,
                        reviewerWorkerId,
                        reviewMode: aiReviewMode,
                        approved: aiReview.approved && result.review.approved,
                        issues: aiReview.issues,
                        findings: aiReview.findings || (0, review_2.toReviewFindings)(aiReview.issues),
                        reviewerFindings: (aiReview.findings || (0, review_2.toReviewFindings)(aiReview.issues)).map((finding) => ({ ...finding, source: 'reviewer' })),
                        systemFindings: result.review.systemFindings || [],
                        rawResponsePath: this.persistReviewRaw(`cross-${(0, store_1.newId)('rv')}`, aiReview.rawResponse),
                        parseError: aiReview.parseError,
                        repairAttempts: aiReview.repairAttempts,
                        createdAt: (0, store_1.nowIso)(),
                    };
                    const severityConflicts = reconcileSeverity(aiRecord.reviewerFindings, aiRecord.systemFindings);
                    aiRecord.severityConflicts = severityConflicts;
                    if (severityConflicts.length) {
                        aiRecord.approved = false;
                        aiRecord.issues = [...aiRecord.issues, ...severityConflicts.map((conflict) => `severity_conflict ${conflict.ruleId || 'rule'}: reviewer=${conflict.reviewerSeverity}, rule=${conflict.ruleSeverity}`)];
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
                        if (!result.fixTask) {
                            result.fixTask = gate.createFixTask(task, aiReview.issues);
                            if (!result.fixTask)
                                result.maxRepairReached = true;
                        }
                    }
                }
                if (result.review.approved) {
                    this.store.upsertAgent({ ...reviewer, status: 'idle', currentTaskId: undefined });
                    continue;
                }
                if (result.fixTask) {
                    if (this.engineeringRules) {
                        const parent = this.store.getTask(task.id);
                        if (parent?.ruleIds)
                            this.store.updateTask(result.fixTask.id, { ruleIds: parent.ruleIds, ruleContext: parent.ruleContext });
                        this.engineeringRules.selectRules({ text: `${task.title} ${task.description}`, role: 'fixer', provider: result.fixTask.provider, taskId: result.fixTask.id, projectId, stage: 'fixer' });
                    }
                    this.applyPayload(result.fixTask, state.fixPayloads);
                    this.assignModelProviders([result.fixTask], state, 'fixer');
                    state.agentsByTask.set(result.fixTask.id, this.createAgent('fixer', result.fixTask.provider, state.agentsByTask.size + 1));
                    createdFix = true;
                }
                else if (result.maxRepairReached) {
                    this.store.appendEvent('orchestrator_repair_limit', {
                        projectId,
                        taskId: task.id,
                        data: { issues: result.review.issues, cycles: task.repairCycles },
                    });
                    this.store.addApproval({
                        id: (0, store_1.newId)('ap'),
                        taskId: task.id,
                        action: 'review_repair_limit',
                        risk: 'high',
                        status: 'pending',
                        requestedAt: (0, store_1.nowIso)(),
                        reason: '达到最大修复次数，必须人工审批后继续',
                        payload: { issues: result.review.issues, cycles: task.repairCycles },
                    });
                    this.store.setTaskStatus(task.id, 'Blocked', { blockedReason: 'Consensus 阻止：Reviewer 故障或未达成安全结论' });
                    taskBlocked = true;
                }
            }
            if (taskBlocked) {
                return { passed: false, exhausted: true, reason: '达到最大修复次数，必须人工审批后继续' };
            }
            if (consensusBlocked && !createdFix) {
                return { passed: false, exhausted: false, reason: 'Consensus 阻止：Reviewer 故障或未达成安全结论' };
            }
            if (!createdFix)
                break;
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
    async handleContext(projectId, state, audit) {
        const tasks = this.ownTasks(projectId).filter((task) => task.status === 'Completed');
        let continuationCreated = false;
        for (const task of tasks) {
            const handoff = this.context.build(task.id, { createContinuation: true });
            if (handoff.continuationTaskId) {
                const continuation = this.store.getTask(handoff.continuationTaskId);
                if (continuation) {
                    state.agentsByTask.set(continuation.id, this.createAgent('worker', continuation.provider, state.agentsByTask.size + 1));
                    continuationCreated = true;
                }
            }
        }
        if (continuationCreated)
            await this.runScheduler(projectId, state, audit);
    }
    finalReviewerForTask(task) {
        const primary = this.reviewerForTask(task, task.provider);
        if (primary && primary.provider !== task.provider)
            return primary;
        const fallback = Object.entries(this.options.aiReviewers || {})
            .find(([provider, reviewer]) => provider !== task.provider && provider !== 'codex' && Boolean(reviewer));
        return fallback?.[1] || primary;
    }
    async integrateSafeTasks(projectId, state, plan, report, audit) {
        if (!this.reviewConsensus)
            return;
        const safe = this.ownTasks(projectId).filter((task) => {
            if (!['worker', 'fixer'].includes(task.role) || task.status !== 'Completed')
                return false;
            const gate = new review_1.ReviewGate(this.store, this.workspaces).canMerge(task.id);
            return gate.allowed && task.dependsOn.every((dependency) => this.store.getTask(dependency)?.status === 'Completed');
        });
        report.taskIntegrations = [];
        for (const task of safe) {
            const finalPassed = await this.finalReview(projectId, state, plan, new Set([task.id]));
            const entry = {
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
    async finalReview(projectId, state, plan, scopeTaskIds) {
        if (!this.options.finalReview)
            return true;
        const tasks = this.ownTasks(projectId).filter((task) => ['worker', 'fixer'].includes(task.role) && task.status === 'Completed' &&
            (!scopeTaskIds || scopeTaskIds.has(task.id)));
        if (!tasks.length)
            return false;
        const lastTask = tasks[tasks.length - 1];
        const reviewer = this.finalReviewerForTask(lastTask);
        if (!reviewer || (reviewer.provider && reviewer.provider === lastTask.provider)) {
            this.store.appendEvent('final_review_blocked', {
                projectId,
                taskId: lastTask.id,
                data: { reason: '没有独立于最后 Developer 的 Final Reviewer' },
            });
            return false;
        }
        const diffs = [];
        const changedFiles = new Set();
        const seenWorkspacePaths = new Set();
        for (const task of tasks) {
            const workspace = this.workspaceForTask(task);
            const run = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
            if (!workspace || !run || seenWorkspacePaths.has(workspace.path))
                continue;
            seenWorkspacePaths.add(workspace.path);
            try {
                diffs.push(this.workspaces.diffSince(run.workspacePath, workspace.baseCommit));
                for (const file of this.workspaces.changedFilesSince(run.workspacePath, workspace.baseCommit)) {
                    changedFiles.add(file);
                }
            }
            catch { /* keep other task diffs */ }
        }
        const testPassed = tasks.every((task) => [...this.store.state.testResults].reverse().find((result) => result.taskId === task.id)?.passed === true);
        const provider = reviewer.provider || lastTask.provider;
        this.budget.preflightCall({ provider, taskId: lastTask.id });
        const finalTask = {
            ...lastTask,
            title: 'Final integration review',
            description: '独立最终审查整个工程的最终 diff；fileClaims 为本次所有已完成任务的修改文件。',
            fileClaims: [...changedFiles],
        };
        let result;
        try {
            result = await reviewer.review({
                task: finalTask,
                diff: diffs.join('\n'),
                testPassed,
            });
        }
        catch (error) {
            const rawPath = error instanceof review_schema_1.ReviewOutputError
                ? this.persistReviewRaw(`failed-${(0, store_1.newId)('rv')}`, error.rawResponse)
                : undefined;
            this.store.appendEvent('final_review_failed', {
                projectId,
                taskId: lastTask.id,
                data: {
                    error: error.message,
                    provider,
                    rawResponsePath: rawPath,
                    parseError: error instanceof review_schema_1.ReviewOutputError ? error.parseError : undefined,
                    repairAttempts: error instanceof review_schema_1.ReviewOutputError ? error.repairAttempts : undefined,
                },
            });
            return false;
        }
        this.budget.record({
            provider,
            model: reviewer.model || provider,
            taskId: lastTask.id,
            purpose: 'final-reviewer',
            usage: reviewer.lastUsage,
        });
        const findings = result.findings || (0, review_2.toReviewFindings)(result.issues);
        const approved = (0, review_schema_1.approvalFromFindings)(result.approved, findings, result.issues);
        const finalReviewMode = provider === lastTask.provider ? 'single_model' : 'cross_model';
        const reviewId = (0, store_1.newId)('rv');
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
            createdAt: (0, store_1.nowIso)(),
        };
        this.store.addReview(record);
        state.reviews.push(record);
        return approved;
    }
    persistReviewRaw(reviewId, raw) {
        if (!raw)
            return undefined;
        try {
            const dir = node_path_1.default.join(this.runsDir, 'review-raw');
            node_fs_1.default.mkdirSync(dir, { recursive: true });
            const file = node_path_1.default.join(dir, `${reviewId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
            node_fs_1.default.writeFileSync(file, raw, 'utf8');
            return file;
        }
        catch {
            return undefined;
        }
    }
    async finalAuditAfterReviewFailure(projectId, state, plan, report, reason) {
        const finalPassed = await this.finalReview(projectId, state, plan);
        const finalRecord = [...state.reviews].reverse().find((review) => review.final === true);
        report.finalReview = {
            attempted: true,
            passed: finalPassed,
            reviewerProvider: finalRecord?.reviewerProvider,
            reviewerModel: finalRecord?.reviewerModel,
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
    async integrate(projectId, plan, state, scopeTaskIds, audit) {
        this.engineeringRules?.selectRules({ text: `${plan.summary} ${plan.tasks.map((t) => t.title).join(' ')}`, role: 'integrator', projectId, stage: 'integrator' });
        const project = this.store.getProject(projectId);
        if (!project)
            return { attempted: false, passed: false, reason: '项目不存在' };
        const allTasks = this.ownTasks(projectId);
        const tasks = allTasks.filter((task) => ['worker', 'fixer'].includes(task.role) && task.status === 'Completed' &&
            (!scopeTaskIds || scopeTaskIds.has(task.id)));
        const repaired = new Set(allTasks.filter((task) => task.role === 'fixer' && task.status === 'Completed' &&
            (!scopeTaskIds || scopeTaskIds.has(task.id))).map((task) => task.parentTaskId));
        const invalid = allTasks.filter((task) => ['worker', 'fixer', 'reviewer', 'tester'].includes(task.role) && task.status !== 'Completed' &&
            !(task.status === 'Failed' && repaired.has(task.id)) &&
            (!scopeTaskIds || scopeTaskIds.has(task.id)));
        if (invalid.length) {
            return { attempted: false, passed: false, reason: `仍有未完成任务: ${invalid.map((task) => task.title).join('; ')}` };
        }
        // 被 Fixer 接管的原始任务不直接合并；只合并最终叶子任务，避免把带 bug 的分支合入。
        const leafTasks = tasks.filter((task) => !allTasks.some((other) => other.parentTaskId === task.id));
        const review = new review_1.ReviewGate(this.store, this.workspaces);
        for (const task of leafTasks) {
            const gate = review.canMerge(task.id);
            if (!gate.allowed) {
                return { attempted: false, passed: false, reason: `${task.title}: ${gate.reason}` };
            }
        }
        let testCommand = scopeTaskIds ? tasks[0]?.acceptance : this.options.manualIntegrator?.acceptance || plan.tasks.find((task) => task.key === 'integration')?.acceptance || (plan.id?.startsWith('plan_') ? plan.scan?.testCommand : undefined) || tasks[0]?.acceptance || plan.scan?.testCommand;
        if (!testCommand) {
            return { attempted: false, passed: false, reason: '未发现可执行验收命令' };
        }
        const integrationKey = `${projectId}:${plan.id}`;
        const fingerprint = JSON.stringify({ projectId, planId: plan.id, tasks: tasks.map((task) => ({ id: task.id, status: task.status, attempts: task.attempts, payload: task.payload })) });
        const reservation = audit.consistency?.reserveIntegration(integrationKey, fingerprint);
        if (reservation && !reservation.claimed) {
            return { attempted: false, passed: false, taskId: "", commit: reservation.commit, reason: `integration not confirmed: ${reservation.conflict ? 'fingerprint conflict' : reservation.state || 'RESERVED'}` };
        }
        const integrationWorkspace = this.workspaces.createIntegrationWorktree(project, 'integration-' + (0, store_1.newId)('attempt'));
        if (!this.store.state.workspaces.some((workspace) => workspace.id === integrationWorkspace.id)) {
            this.store.addWorkspace(integrationWorkspace);
        }
        const now = (0, store_1.nowIso)();
        const integrationTask = {
            id: (0, store_1.newId)('task'),
            projectId,
            taskKey: `${plan.id}:integration`,
            inputHash: `${plan.id}:integration`,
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
        this.store.createTask(integrationTask);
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
            try {
                if (this.options.agentLifecycleResolver)
                    lifecycle = this.options.agentLifecycleResolver(integratorSelection.agentId || '', integrationTask) || 'UNKNOWN';
            }
            catch {
                lifecycle = 'ERROR';
            }
            const permissionChecks = [
                { operation: 'task.integrate', target: integrationWorkspace.path },
                { operation: 'git', target: 'merge integration branches' },
                { operation: 'file.write', target: 'app.js' },
                { operation: 'terminal', target: testCommand.display, command: testCommand.display },
            ];
            let denied;
            for (const check of permissionChecks) {
                const decision = (0, agent_permissions_1.checkAgentPermission)({
                    agentId: integratorSelection.agentId || '', agentProfileId: integratorSelection.agentId,
                    role: integrationTask.role || 'integrator',
                    permissions: integratorSelection.permissions, lifecycle, taskId: integrationTask.id,
                    runId: audit.runId, projectId, operation: check.operation, target: check.target,
                    workspaceRoot: integrationWorkspace.path, command: check.command,
                });
                this.store.addPermissionAudit({
                    id: (0, store_1.newId)('paudit'), agentId: integratorSelection.agentId || '', agentProfileId: integratorSelection.agentId || '',
                    taskId: integrationTask.id, runId: audit.runId, projectId, operation: check.operation, target: check.target,
                    allowed: decision.allowed, reason: decision.reason, rule: decision.rule, legacy: decision.legacy, at: decision.at,
                });
                if (!decision.allowed) {
                    denied = decision;
                    break;
                }
            }
            if (denied) {
                this.store.setTaskStatus(integrationTask.id, 'Blocked', { blockedReason: denied.reason, lastError: 'permission_denied' });
                this.store.appendEvent('integration_permission_denied', { projectId, taskId: integrationTask.id, data: { operation: denied.operation, target: denied.target, rule: denied.rule, reason: denied.reason } });
                return { attempted: true, passed: false, taskId: integrationTask.id, reason: `Integrator 权限不足: ${denied.reason}` };
            }
        }
        else if (this.options.agentSelector || this.options.selectManualIntegrator) {
            this.store.setTaskStatus(integrationTask.id, 'Blocked', { blockedReason: '没有可用且已启用的 Integrator Agent', lastError: 'permission_denied' });
            this.store.appendEvent('integration_permission_denied', { projectId, taskId: integrationTask.id, data: { reason: 'no_enabled_integrator', rule: 'agent-unavailable' } });
            return { attempted: true, passed: false, taskId: integrationTask.id, reason: '没有可用且已启用的 Integrator Agent' };
        }
        this.store.upsertAgent({
            id: (0, store_1.newId)('ag'),
            name: 'Integrator-1',
            role: 'integrator',
            provider: integrationTask.provider,
            status: 'running',
            currentTaskId: integrationTask.id,
        });
        try {
            const branches = leafTasks
                .map((task) => this.workspaceForTask(task))
                .filter((workspace) => Boolean(workspace))
                .map((workspace) => workspace.branch);
            if (branches.length)
                this.workspaces.merge(integrationWorkspace, branches);
            if (!scopeTaskIds && plan.requiredArtifacts?.length &&
                !this.options.manualIntegrator?.acceptance && !plan.tasks.some((task) => task.key === 'integration')) {
                const mergedScan = new planner_1.DynamicPlanner().scan(integrationWorkspace.path);
                testCommand = mergedScan.testCommand || testCommand;
                this.store.updateTask(integrationTask.id, { acceptance: testCommand });
            }
            this.store.setTaskStatus(integrationTask.id, 'Ready');
            this.store.setTaskStatus(integrationTask.id, 'Running');
            const result = await (0, exec_1.runProcess)(testCommand, {
                cwd: integrationWorkspace.path,
                projectAcceptance: true,
                timeoutMs: testCommand.timeoutMs || 120000,
                enforceAllowlist: this.options.manualReviewRepairApproval === true,
                signal: this.options.control?.signal,
            });
            await this.options.control?.waitIfPaused();
            this.options.control?.signal.throwIfAborted();
            this.store.addTestResult({
                id: (0, store_1.newId)('tr'),
                taskId: integrationTask.id,
                command: testCommand.display,
                cwd: integrationWorkspace.path,
                exitCode: result.exitCode,
                passed: result.exitCode === 0,
                durationMs: result.durationMs,
                createdAt: (0, store_1.nowIso)(),
            });
            if (result.exitCode !== 0) {
                audit.consistency?.releaseIntegration(integrationKey);
                this.store.setTaskStatus(integrationTask.id, 'Failed', {
                    lastError: `集成测试失败: exit ${result.exitCode}`,
                });
                return {
                    attempted: true,
                    passed: false,
                    taskId: integrationTask.id,
                    test: { command: testCommand.display, passed: false, exitCode: result.exitCode },
                    reason: result.stderr.slice(0, 2000),
                };
            }
            try {
                if (!scopeTaskIds && plan.requiredArtifacts?.length) {
                    const delivery = require('./delivery-contract');
                    delivery.verifyArtifacts(integrationWorkspace.path, plan.requiredArtifacts);
                    delivery.assertAcceptanceEvidence(testCommand, result);
                    delivery.verifyExeDelivery(integrationWorkspace.path, plan, true);
                }
            }
            catch (error) {
                audit.consistency?.releaseIntegration(integrationKey);
                this.store.setTaskStatus(integrationTask.id, 'Failed', { lastError: error.message });
                return { attempted: true, passed: false, taskId: integrationTask.id, reason: error.message };
            }
            const commit = this.workspaces.commit(integrationWorkspace, `integration: ${plan.summary}`);
            const head = (0, node_child_process_1.execFileSync)("git", ["rev-parse", "HEAD"], { cwd: integrationWorkspace.path, encoding: "utf8", windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
            if (head !== commit) {
                audit.consistency?.markIntegrationUnknown(integrationKey, `Git HEAD mismatch: ${head} != ${commit}`);
                return { attempted: true, passed: false, taskId: integrationTask.id, commit, reason: "RECONCILIATION_REQUIRED: Git HEAD mismatch" };
            }
            const changedFiles = (0, node_child_process_1.execFileSync)('git', ['show', '--name-only', '-z', '--pretty=format:', commit], { cwd: integrationWorkspace.path, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).split('\0').filter(Boolean);
            const gitHashes = (0, log_consistency_1.hashGitFiles)(integrationWorkspace.path, commit, changedFiles);
            const workHashes = (0, log_consistency_1.hashWorkingFiles)(integrationWorkspace.path, changedFiles);
            for (const file of changedFiles) {
                if (gitHashes[file] !== workHashes[file]) {
                    audit.consistency?.markIntegrationUnknown(integrationKey, `file hash mismatch: ${file}`);
                    return { attempted: true, passed: false, taskId: integrationTask.id, commit, reason: 'RECONCILIATION_REQUIRED: file hash mismatch' };
                }
            }
            const requiresReleaseApproval = project.projectType === 'leadership-software';
            if (!requiresReleaseApproval) {
                try {
                    (0, node_child_process_1.execFileSync)('git', ['-C', project.rootPath, 'merge', '--ff-only', integrationWorkspace.branch], {
                        encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000,
                    });
                }
                catch {
                    try {
                        (0, node_child_process_1.execFileSync)('git', ['-C', project.rootPath, 'merge', '--no-ff', integrationWorkspace.branch, '-m', `integrate: ${plan.summary}`], {
                            encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000,
                        });
                    }
                    catch (mergeError) {
                        audit.consistency?.markIntegrationUnknown(integrationKey, `merge to project root failed: ${mergeError.message}`);
                        return { attempted: true, passed: false, taskId: integrationTask.id, commit, reason: '集成提交成功，但无法合并回项目主干: ' + mergeError.message };
                    }
                }
            }
            try {
                audit.consistency?.persistCritical(integrationTask.id, { type: "task.completed", status: "Completed", taskId: integrationTask.id, data: { commit, fileHashes: workHashes } });
            }
            catch (error) {
                audit.consistency?.markIntegrationUnknown(integrationKey, `audit failed after commit: ${error.message}`);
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
        }
        catch (error) {
            if (this.options.control?.signal.aborted && this.store.getTask(integrationTask.id)?.status === 'Running') {
                this.store.setTaskStatus(integrationTask.id, 'Cancelled', { lastError: '集成验收取消' });
            }
            return { attempted: true, passed: false, taskId: integrationTask.id, reason: error.message };
        }
    }
    /** 安全恢复：不重新 materialize，只续接当前 orchestrationId 的未完成任务。 */
    async resume(projectId, goal) {
        const project = this.store.getProject(projectId);
        if (!project)
            throw new Error(`项目不存在: ${projectId}`);
        if (this.activeRun)
            throw new Error('Orchestrator instance is not reentrant');
        this.activeRun = true;
        const id = (0, store_1.newId)('orch');
        const orchestrationId = this.options.orchestrationId || id;
        let audit;
        try {
            this.orchestrationLease = orchestration_lease_1.OrchestrationLease.acquire(this.runsDir, projectId, orchestrationId, id);
            audit = this.createRunAuditContext(projectId, orchestrationId, id);
        }
        catch (error) {
            this.orchestrationLease?.release();
            this.activeRun = false;
            throw error;
        }
        const startedAt = (0, store_1.nowIso)();
        const logDir = node_path_1.default.join(this.runsDir, id);
        try {
            node_fs_1.default.mkdirSync(logDir, { recursive: true });
        }
        catch (error) {
            try {
                this.closeRunAuditContext(audit);
            }
            catch { /* preserve mkdir error */ }
            this.orchestrationLease?.release();
            this.activeRun = false;
            throw error;
        }
        const logPath = node_path_1.default.join(logDir, 'orchestrator.log');
        const tasks = this.ownTasks(projectId);
        const scan = new planner_1.DynamicPlanner({ provider: tasks[0]?.provider || 'scripted' }).scan(project.rootPath);
        const plan = {
            id: `${this.options.orchestrationId || id}:recovery`,
            projectId,
            goal,
            summary: '安全恢复已有任务',
            assumptions: ['仅续接未完成任务；已完成任务不会重复执行'],
            risks: ['需要一个有效 checkpoint/workspace；否则恢复前应拒绝'],
            scan,
            tasks: [],
            createdAt: (0, store_1.nowIso)(),
            aiBacked: false,
            maxRepairCycles: this.maxRepairCycles,
        };
        const report = {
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
        const state = {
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
            }
            else if (task.status === 'Ready' && task.attempts >= task.maxAttempts) {
                this.store.updateTask(task.id, { maxAttempts: task.attempts + 1, lastError: 'recovery: 恢复中断任务，允许一次新尝试' });
            }
            if (!state.agentsByTask.has(task.id)) {
                state.agentsByTask.set(task.id, this.createAgent(task.role, task.provider, state.agentsByTask.size + 1, task.agentName));
            }
        }
        report.realAi = tasks.some((task) => task.provider !== 'scripted');
        report.provider = tasks.find((task) => task.provider !== 'scripted')?.provider;
        try {
            await this.runScheduler(projectId, state, audit);
            this.normalizeBudgetBlocked(projectId);
            const reviewResult = await this.runReviewLoop(projectId, state, plan, audit);
            if (!reviewResult.passed) {
                report.ok = false;
                report.blockedReason = reviewResult.reason;
                if (reviewResult.exhausted) {
                    await this.finalAuditAfterReviewFailure(projectId, state, plan, report, reviewResult.reason);
                }
            }
            else {
                const finalPassed = await this.finalReview(projectId, state, plan);
                const finalRecord = [...state.reviews].reverse().find((review) => review.final === true);
                report.finalReview = {
                    attempted: true,
                    passed: finalPassed,
                    reviewerProvider: finalRecord?.reviewerProvider,
                    reviewerModel: finalRecord?.reviewerModel,
                    findings: Array.isArray(finalRecord?.findings) ? finalRecord.findings.length : 0,
                    reason: finalPassed ? 'Final Review 通过' : 'Final Review 未通过或缺少独立 Reviewer',
                };
                if (!finalPassed) {
                    report.ok = false;
                    report.blockedReason = report.finalReview.reason;
                }
                else {
                    await this.handleContext(projectId, state, audit);
                    report.integration = await this.integrate(projectId, plan, state, undefined, audit);
                    report.ok = Boolean(report.integration?.passed);
                    if (!report.ok)
                        report.blockedReason = report.integration?.reason || '恢复后集成未通过';
                }
            }
            report.tasks = this.ownTasks(projectId).map((task) => ({
                id: task.id,
                key: task.taskKey,
                title: task.title,
                role: task.role,
                status: task.status,
                provider: task.provider,
                agentId: state.agentsByTask.get(task.id)?.id,
                reviewApproved: state.reviews.find((review) => review.taskId === task.id)?.approved,
                reviewIssues: state.reviews.find((review) => review.taskId === task.id)?.issues,
                tests: this.store.state.testResults
                    .filter((result) => result.taskId === task.id)
                    .map((result) => ({ command: result.command, passed: result.passed, exitCode: result.exitCode })),
            }));
            report.reviews = state.reviews;
            report.handoffs = this.store.state.handoffs.map((handoff) => ({ ...handoff }));
            report.scheduler = state.schedulerSummaries;
            report.modelRoutes = state.modelRoutes;
            report.takeovers = state.takeovers;
            report.finishedAt = (0, store_1.nowIso)();
            return this.finish(report, logDir, audit);
        }
        catch (error) {
            report.blockedReason = error.message;
            report.finishedAt = (0, store_1.nowIso)();
            return this.finish(report, logDir, audit);
        }
    }
    async run(projectId, goal) {
        const project = this.store.getProject(projectId);
        if (!project)
            throw new Error(`项目不存在: ${projectId}`);
        if (this.activeRun)
            throw new Error('Orchestrator instance is not reentrant');
        this.activeRun = true;
        const id = (0, store_1.newId)('orch');
        const orchestrationId = this.options.orchestrationId || id;
        let audit;
        try {
            this.orchestrationLease = orchestration_lease_1.OrchestrationLease.acquire(this.runsDir, projectId, orchestrationId, id);
            audit = this.createRunAuditContext(projectId, orchestrationId, id);
        }
        catch (error) {
            this.orchestrationLease?.release();
            this.activeRun = false;
            throw error;
        }
        const startedAt = (0, store_1.nowIso)();
        const logDir = node_path_1.default.join(this.runsDir, id);
        try {
            node_fs_1.default.mkdirSync(logDir, { recursive: true });
        }
        catch (error) {
            try {
                this.closeRunAuditContext(audit);
            }
            catch { /* preserve mkdir error */ }
            this.orchestrationLease?.release();
            this.activeRun = false;
            throw error;
        }
        const logPath = node_path_1.default.join(logDir, 'orchestrator.log');
        const report = {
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
        const write = (event) => {
            node_fs_1.default.appendFileSync(logPath, `${JSON.stringify(event)}\n`, 'utf8');
        };
        const state = {
            agentsByTask: new Map(),
            reviewerByTask: new Map(),
            payloads: this.options.payloads || {},
            fixPayloads: this.options.fixPayloads || {},
            reviews: [],
            schedulerSummaries: [],
            modelRoutes: [],
            takeovers: [],
        };
        const stage = (name, status, message, data) => {
            this.options.control?.onStage?.(name, status, message, data);
        };
        const defectGate = this.engineeringRules?.defectGate(projectId);
        if (defectGate?.blocked) {
            report.blockedReason = `${defectGate.reason}；缺陷必须修复并验证后才能启动新 Run`;
            report.finishedAt = (0, store_1.nowIso)();
            this.store.appendEvent('defect_gate_blocked', { projectId, data: { orchestrationId: report.id, defects: defectGate.defects.map((d) => ({ defectId: d.defectId, severity: d.severity, title: d.title, status: d.status })) } });
            stage('defect_gate', 'failed', report.blockedReason, { defects: defectGate.defects.length });
            return this.finish(report, logDir, audit);
        }
        try {
            stage('provider', 'started', '检查真实 AI Provider');
            await this.options.control?.waitIfPaused();
            if (this.options.control?.signal.aborted) {
                report.blockedReason = '运行已取消';
                report.finishedAt = (0, store_1.nowIso)();
                return this.finish(report, logDir, audit);
            }
            const providers = await this.providerHealth();
            report.providerHealth = providers.health;
            let providerKind;
            if (this.options.providerOverride) {
                providerKind = this.options.providerOverride;
                if (providerKind === 'scripted' && !this.allowScripted) {
                    throw new Error('providerOverride=scripted 只允许测试框架开启');
                }
                report.realAi = providerKind !== 'scripted';
            }
            else if (providers.real) {
                providerKind = providers.real;
                report.realAi = true;
            }
            else if (this.allowScripted) {
                providerKind = 'scripted';
                report.realAi = false;
            }
            else {
                report.blockedReason = '没有可用的真实 AI Provider；拒绝用 scripted 冒充 AI 执行';
                this.store.appendEvent('orchestrator_blocked', { projectId, data: { reason: report.blockedReason } });
                report.finishedAt = (0, store_1.nowIso)();
                return this.finish(report, logDir, audit);
            }
            report.provider = providerKind;
            write({ type: 'provider.selected', provider: providerKind, realAi: report.realAi, health: providers.health });
            stage('provider', 'completed', `provider=${providerKind} realAi=${report.realAi}`, { provider: providerKind, realAi: report.realAi });
            let plan;
            const plannerRules = this.engineeringRules?.selectRules({ text: goal, provider: providerKind, role: 'planner', projectId, stage: 'planner' }) || [];
            const plannerExperience = plannerRules.filter((rule) => rule.key.startsWith('experience:')).slice(0, 3)
                .map((rule) => `- ${rule.content}`).join('\n').slice(0, 900);
            const plannerGoal = plannerExperience ? `${goal}\n\n团队共享经验（必须避免重复犯错）：\n${plannerExperience}` : goal;
            stage('planner', 'started', '生成开发计划');
            if (this.options.plannerMode === 'ai') {
                if (!this.options.aiPlanner)
                    throw new Error('AI Planner 模式需要 aiPlanner；未配置，不能用规则拆分冒充 AI');
                const plannerProvider = this.options.aiPlanner.provider || 'deepseek';
                const plannerModel = this.options.aiPlanner.model || (0, model_config_1.modelFor)(plannerProvider);
                const plannerBudget = this.costPolicy.canCall(this.store.state.usage, plannerProvider, plannerModel);
                if (!plannerBudget.allowed) {
                    throw new Error(`Planner budget blocked: ${plannerBudget.reason}`);
                }
                this.budget.preflightCall({ provider: plannerProvider });
                const scanner = new planner_1.DynamicPlanner({ provider: providerKind });
                const scan = scanner.scan(project.rootPath);
                plan = await this.options.aiPlanner.plan({ project, goal: plannerGoal, scan });
                this.budget.record({
                    provider: plannerProvider,
                    model: plannerModel,
                    runId: report.id,
                    orchestrationId: report.id,
                    requestId: `${report.id}:planner`,
                    attemptId: `${report.id}:planner:1`,
                    purpose: 'ai-planner',
                    usage: this.options.aiPlanner.lastUsage,
                });
            }
            else {
                const planner = new planner_1.DynamicPlanner({ provider: providerKind, availableProviders: [providerKind] });
                plan = planner.plan(project, goal);
            }
            report.plan = plan;
            const plannerAgent = this.createAgent('planner', this.options.aiPlanner?.provider || providerKind, 0);
            this.store.upsertAgent({ ...plannerAgent, status: 'idle' });
            stage('planner', 'completed', plan.summary, { tasks: plan.tasks.length, aiBacked: plan.aiBacked, agentId: plannerAgent.id });
            if (this.options.planTransform) {
                plan = this.options.planTransform(plan);
                report.plan = plan;
            }
            plan = {
                ...plan,
                tasks: plan.tasks.map((task) => task.providerLocked ? task : { ...task, provider: providerKind }),
            };
            const workerPlan = {
                ...plan,
                tasks: plan.tasks.filter((task) => task.role !== 'integrator'),
            };
            const plannerImpl = new planner_1.DynamicPlanner({ provider: providerKind });
            const tasks = plannerImpl.materialize(workerPlan, this.store, audit.orchestrationId);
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
                for (const task of tasks)
                    this.store.updateTask(task.id, { provider: providerKind, providerLocked: true, maxAttempts: 1 });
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
                    state.modelRoutes.push({ taskId: task.id, taskKey: task.taskKey, role: task.role, executor: selected.provider, reason: 'agent_selector', alternatives: [], strategy: 'capability' });
                }
                else if (this.options.agentSelector) {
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
            }
            else {
                stage('review', 'completed', 'Review + Test 通过');
                const finalPassed = await this.finalReview(projectId, state, plan);
                const finalRecord = [...state.reviews].reverse().find((review) => review.final === true);
                report.finalReview = {
                    attempted: true,
                    passed: finalPassed,
                    reviewerProvider: finalRecord?.reviewerProvider,
                    reviewerModel: finalRecord?.reviewerModel,
                    findings: Array.isArray(finalRecord?.findings) ? finalRecord.findings.length : 0,
                    reason: finalPassed ? 'Final Review 通过' : 'Final Review 未通过或缺少独立 Reviewer',
                };
                if (!finalPassed) {
                    report.ok = false;
                    report.blockedReason = report.finalReview.reason;
                    stage('final_review', 'failed', report.blockedReason);
                }
                else {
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
                    }
                    else {
                        stage('integrate', 'completed', '集成测试通过', report.integration);
                    }
                }
            }
            report.finishedAt = (0, store_1.nowIso)();
            const allTasks = this.ownTasks(projectId);
            report.tasks = allTasks.map((task) => ({
                id: task.id,
                key: task.taskKey,
                title: task.title,
                role: task.role,
                status: task.status,
                provider: task.provider,
                agentId: state.agentsByTask.get(task.id)?.id,
                reviewApproved: state.reviews.find((review) => review.taskId === task.id)?.approved,
                reviewIssues: state.reviews.find((review) => review.taskId === task.id)?.issues,
                tests: this.store.state.testResults
                    .filter((result) => result.taskId === task.id)
                    .map((result) => ({ command: result.command, passed: result.passed, exitCode: result.exitCode })),
            }));
            report.agents = this.store.state.agents;
            report.reviews = state.reviews;
            report.handoffs = this.store.state.handoffs.map((handoff) => ({ ...handoff }));
            report.scheduler = state.schedulerSummaries;
            report.modelRoutes = state.modelRoutes;
            report.takeovers = state.takeovers;
            const workerTaskIds = new Set(this.ownTasks(projectId).filter((task) => task.role === 'worker').map((task) => task.id));
            const workerRuns = this.store.state.runs
                .filter((run) => workerTaskIds.has(run.taskId))
                .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
            const startDeltaMs = workerRuns.length >= 2
                ? Math.abs(new Date(workerRuns[0].startedAt).getTime() - new Date(workerRuns[1].startedAt).getTime())
                : null;
            report.parallel = {
                workerRuns: workerRuns.length,
                startDeltaMs,
                overlapping: startDeltaMs !== null && startDeltaMs < 1000,
            };
            return this.finish(report, logDir, audit);
        }
        catch (error) {
            report.blockedReason = error.message;
            report.finishedAt = (0, store_1.nowIso)();
            write({ type: 'orchestrator.error', error: error.stack || String(error) });
            this.store.appendEvent('orchestrator_failed', { projectId, orchestrationId: this.options.orchestrationId, runId: this.options.orchestrationId, data: { error: report.blockedReason } });
            return this.finish(report, logDir, audit);
        }
    }
    finish(report, logDir, audit) {
        if (this.finishedReportIds.has(report.id))
            return report;
        report.finishedAt = report.finishedAt || (0, store_1.nowIso)();
        this.normalizeBudgetBlocked(report.projectId);
        try {
            this.engineeringRules?.recordRunFailure(report);
        }
        catch { /* failure recording must not hide primary error */ }
        try {
            this.engineeringRules?.recordRunExperience(report);
        }
        catch { /* experience recording must not hide primary result */ }
        report.reportPath = node_path_1.default.join(logDir, 'report.json');
        try {
            node_fs_1.default.writeFileSync(report.reportPath, JSON.stringify(report, null, 2), 'utf8');
            this.store.appendEvent('orchestrator_finished', {
                projectId: report.projectId,
                data: { orchestrationId: report.id, ok: report.ok, realAi: report.realAi, blockedReason: report.blockedReason },
            });
            this.finishedReportIds.add(report.id);
        }
        finally {
            try {
                this.closeRunAuditContext(audit);
            }
            catch (error) {
                const closeError = error.message;
                try {
                    this.store.appendEvent('production_audit_close_failed', {
                        projectId: report.projectId,
                        data: { orchestrationId: report.id, error: closeError },
                    });
                }
                catch { /* close failure already retained in auditCloseError */ }
            }
        }
        this.orchestrationLease?.release();
        this.orchestrationLease = undefined;
        this.activeRun = false;
        return report;
    }
}
exports.AutonomousOrchestrator = AutonomousOrchestrator;
