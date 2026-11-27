"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AgentRuntime = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const store_1 = require("./store");
const test_runner_1 = require("./test-runner");
const providers_1 = require("./providers");
const security_1 = require("./security");
const budget_1 = require("./budget");
const budget_manager_1 = require("./budget-manager");
const task_executor_1 = require("./task-executor");
const worker_registry_1 = require("./worker/worker-registry");
const worker_supervisor_1 = require("./worker/worker-supervisor");
const model_config_1 = require("./model-config");
const agent_permissions_1 = require("./agent-permissions");
const node_child_process_1 = require("node:child_process");
const token_budget_1 = require("./token-budget");
const pptx_generator_1 = require("./office-generator");
const image_generator_1 = require("./image-generator");
const dreamina_1 = require("./dreamina");
const doubao_image_1 = require("./doubao-image");
const arkcli_media_1 = require("./arkcli-media");
const mcp_client_1 = require("./mcp-client");
class AgentRuntime {
    store;
    workspaces;
    options;
    budget;
    taskExecutorMode;
    workerMode;
    constructor(store, workspaces, options) {
        this.store = store;
        this.workspaces = workspaces;
        this.options = options;
        const baseDir = node_path_1.default.resolve(options.runsDir, '..');
        this.budget = options.budget || budget_manager_1.BudgetManager.fromStore(store, baseDir);
        this.taskExecutorMode = options.taskExecutorMode
            || (process.env.MDC_TASK_EXECUTOR === 'extracted' ? 'extracted' : 'legacy');
        this.workerMode = options.workerMode ?? process.env.MDC_WORKER_MODE === 'worker';
    }
    prepareTaskWorkspace(project, task) {
        const dependencies = task.taskKey?.startsWith('plan_') ? (task.dependsOn || []) : [];
        const commits = dependencies.map((id) => {
            const dependency = this.store.getTask(id);
            if (dependency?.status !== 'Completed' || dependency.orchestrationId !== task.orchestrationId)
                throw new Error('前置任务未完成或不属于本次方案');
            const checkpoint = [...this.store.state.checkpoints].reverse()
                .find((item) => item.taskId === id && item.gitHead);
            if (!checkpoint) throw new Error('前置任务缺少可交付提交：' + dependency.title);
            return checkpoint.gitHead;
        });
        const workspace = this.workspaces.createTaskWorktree(project, task);
        if (commits.length) this.workspaces.mergeTaskDependencies(workspace, commits);
        return workspace;
    }
    dependencyReferenceFiles(task) {
        if (!task.taskKey?.startsWith('plan_')) return [];
        const files = (task.dependsOn || []).flatMap((id) => {
            const dependency = this.store.getTask(id);
            return dependency?.status === 'Completed' && dependency.orchestrationId === task.orchestrationId
                ? dependency.fileClaims || [] : [];
        });
        return [...new Set(files)].slice(0, 6);
    }
    preflightTaskBudget(task) {
        this.budget.preflight(task.provider, task.id);
        const project = this.store.getProject(task.projectId);
        if (project?.budgetUsd !== undefined)
            this.budget.preflightProject(task.projectId, project.budgetUsd);
        if (task.agentProfileId && this.options.agentBudgetResolver) {
            const agentBudget = this.options.agentBudgetResolver(task.agentProfileId);
            if (agentBudget !== undefined)
                this.budget.preflightAgent(task.agentProfileId, agentBudget);
        }
    }
    recordUsage(input) {
        const resolvedModel = (0, model_config_1.modelFor)(input.provider, input.model || (input.provider === 'deepseek' ? process.env.DEEPSEEK_MODEL : input.provider === 'openai' ? process.env.OPENAI_MODEL : input.provider === 'qwen' ? process.env.QWEN_MODEL : undefined));
        if (this.budget instanceof budget_manager_1.BudgetManager) {
            const projectId = this.store.getTask(input.taskId)?.projectId;
            this.budget.record({ ...input, projectId, model: resolvedModel, orchestrationId: input.orchestrationId, requestId: input.requestId, attemptId: input.attemptId, usage: input.usage });
            return;
        }
        if (!input.usage)
            return;
        this.store.addUsage({
            id: (0, store_1.newId)('use'),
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
            createdAt: (0, store_1.nowIso)(),
        });
    }
    permission(task, agent, runId, operation, target, workspaceRoot, command) {
        let lifecycle = task.agentLifecycle;
        if (task.agentProfileId) {
            try {
                lifecycle = this.options.agentLifecycleResolver?.(task.agentProfileId, task) || 'UNKNOWN';
            }
            catch {
                lifecycle = 'ERROR';
            }
        }
        const decision = (0, agent_permissions_1.checkAgentPermission)({
            agentId: agent.id, agentProfileId: task.agentProfileId, role: task.role, permissions: task.provider === 'scripted' ? task.agentPermissions : (0, agent_permissions_1.effectiveRolePermissions)(task.role, task.agentPermissions),
            lifecycle, taskId: task.id, runId, projectId: task.projectId,
            operation, target, workspaceRoot, command,
        });
        try {
            this.store.addPermissionAudit({
                id: (0, store_1.newId)('paudit'), agentId: agent.id, agentProfileId: task.agentProfileId || '', taskId: task.id,
                runId, projectId: task.projectId, operation, target, allowed: decision.allowed,
                reason: decision.reason, rule: decision.rule, legacy: decision.legacy, at: decision.at,
            });
        }
        catch { /* audit failure must not allow an operation */ }
        if (!decision.allowed) {
            const error = new Error(decision.reason);
            error.name = 'PermissionDeniedError';
            throw error;
        }
        return decision;
    }
    findActiveWorkspace(taskId) {
        return this.store.state.workspaces.find((workspace) => workspace.taskId === taskId && workspace.status === 'active');
    }
    /** Fixer 必须在父任务的原 worktree 串行续接，不能从 base 再建一个看不到父 diff 的副本。 */
    findExecutionWorkspace(task) {
        const direct = this.findActiveWorkspace(task.id);
        if (direct)
            return direct;
        if (task.role === 'fixer' && task.parentTaskId) {
            const parent = this.findActiveWorkspace(task.parentTaskId);
            if (parent) {
                return { ...parent, taskId: task.id, fileClaims: task.fileClaims };
            }
        }
        return undefined;
    }
    appendLog(file, event) {
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(file), { recursive: true });
        node_fs_1.default.appendFileSync(file, `${(0, security_1.redactSecrets)(JSON.stringify(event))}\n`, 'utf8');
    }
    async runProviderWithToolFeedback(provider, context) {
        const retryableCodes = new Set(['command_failed', 'pptx_failed', 'docx_failed', 'xlsx_failed', 'image_failed', 'file_validation']);
        const originalTask = context.task;
        const originalDescription = originalTask.description || '';
        const feedbackHistory = [];
        let result = await provider.run(context);
        for (let attempt = 2; attempt <= 3; attempt++) {
            if (!result || result.ok || !retryableCodes.has(result.errorCode))
                break;
            feedbackHistory.push(`第 ${attempt - 1} 轮失败：${String(result.summary || '').slice(0, 3000)}`);
            context.task = {
                ...originalTask,
                description: `${originalDescription}\n\n[工具执行失败，必须修正]\n${feedbackHistory.join('\n\n')}\n请先读取当前工作区已有文件，修正导致失败的内容/命令后再重试；不要重复同一个失败动作。`,
            };
            context.log?.({ type: 'tool.feedback_retry', message: `attempt ${attempt}: ${String(result.summary || '').slice(0, 500)}`, at: new Date().toISOString() });
            result = await provider.run(context);
        }
        context.task = originalTask;
        if (result?.ok && feedbackHistory.length)
            return { ...result, summary: `${result.summary || ''}\n（工具失败后第 ${feedbackHistory.length + 1} 轮修复成功）`.trim() };
        return result;
    }

    async execute(task, agent, signal) {
        const budget = this.options.budget;
        const canReserve = budget && typeof budget.reserveAttempt === 'function';
        const reservation = canReserve ? budget.reserveAttempt({
            provider: task.provider, taskId: task.id, projectId: task.projectId, agentId: agent.id,
            costUsd: budget instanceof budget_manager_1.BudgetManager ? (budget.estimateMaxCost(task.provider, task.model) || 0) : 0,
        }) : undefined;
        try {
            if (this.taskExecutorMode === 'extracted') {
                return await this.executeExtracted(task, agent, signal);
            }
            return await this.executeLegacy(task, agent, signal);
        }
        finally {
            if (budget && reservation && typeof budget.release === 'function')
                budget.release(reservation);
        }
    }
    /** 保留原始 InProcess 执行路径，作为默认和回滚路径。 */
    async executeLegacy(task, agent, signal) {
        const project = this.store.getProject(task.projectId);
        if (!project) {
            return { ok: false, summary: '项目不存在', errorCode: 'internal', retryable: false };
        }
        let workspace = this.findExecutionWorkspace(task);
        if (!workspace) {
            try {
                workspace = this.prepareTaskWorkspace(project, task);
                this.store.addWorkspace(workspace);
            }
            catch (error) {
                return {
                    ok: false,
                    summary: `创建工作区失败: ${error.message}`,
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
        const runId = (0, store_1.newId)('run');
        const artifactDir = node_path_1.default.join(this.options.runsDir, runId);
        node_fs_1.default.mkdirSync(artifactDir, { recursive: true });
        const logPath = node_path_1.default.join(artifactDir, 'agent.log');
        const run = this.store.createRun({
            id: runId,
            taskId: task.id,
            agentId: agent.id,
            provider: task.provider,
            model: task.model,
            status: 'starting',
            runToken,
            workspacePath: workspace.path,
            startedAt: (0, store_1.nowIso)(),
            logPath,
        });
        this.store.upsertAgent({ ...agent, status: 'running', currentTaskId: task.id, currentRunId: runId });
        this.store.updateRun(runId, { status: 'running', heartbeatAt: (0, store_1.nowIso)() });
        this.appendLog(logPath, { type: 'run.started', runId, taskId: task.id, workspace: workspace.path });
        if (task.provider !== 'scripted') {
            try {
                this.preflightTaskBudget(task);
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.store.updateRun(runId, { status: 'failed', endedAt: (0, store_1.nowIso)(), errorCode: 'budget', errorMessage: message });
                this.store.updateTask(task.id, { lastError: message });
                this.store.setTaskStatus(task.id, 'Blocked', { blockedReason: message, lastError: 'budget' });
                return { ok: false, summary: message, errorCode: 'budget', retryable: false, blocked: true };
            }
        }
        const heartbeat = setInterval(() => {
            try {
                this.store.updateRun(runId, { heartbeatAt: (0, store_1.nowIso)() });
            }
            catch {
                /* ignore */
            }
        }, 5000);
        heartbeat.unref();
        if (this.workerMode) {
            try {
                return await this.executeWorkerTask(task, agent, workspace, runId, artifactDir, logPath, signal);
            }
            finally {
                clearInterval(heartbeat);
            }
        }
        const provider = this.options.providerFactory
            ? this.options.providerFactory(task.provider, task.model, task.providerId)
            : (0, providers_1.createProvider)(task.provider);
        let usageReported = false;
        const log = (event) => {
            this.appendLog(logPath, event);
            try {
                this.store.appendEvent('provider_event', {
                    taskId: task.id,
                    runId,
                    agentId: agent.id,
                    data: { type: event.type, message: event.message },
                });
            }
            catch {
                /* 日志失败不影响执行 */
            }
        };
        try {
            const health = await provider.health();
            if (!health.available || !health.authenticated) {
                this.store.updateRun(runId, {
                    status: 'failed',
                    endedAt: (0, store_1.nowIso)(),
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
                    if (this.budget instanceof budget_manager_1.BudgetManager)
                        this.budget.preflightRun(runId);
                    this.preflightTaskBudget(task);
                }
                catch (error) {
                    const message = error instanceof budget_1.BudgetExceededError ? error.message : String(error);
                    this.store.updateRun(runId, {
                        status: 'failed',
                        endedAt: (0, store_1.nowIso)(),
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
            const context = {
                task: { ...task, dependencyReferenceFiles: this.dependencyReferenceFiles(task) },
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
                        this.workspaces.writeClaimedFile(workspace, relativePath, content);
                    },
                    readFile: async (relativePath) => {
                        this.permission(task, agent, runId, 'file.read', relativePath, workspace.path);
                        return this.workspaces.readWorkspaceFile(workspace, relativePath);
                    },
                    listFiles: async (relativeDir) => {
                        this.permission(task, agent, runId, 'file.read', relativeDir, workspace.path);
                        return this.workspaces.listWorkspaceFiles(workspace, relativeDir);
                    },
                    deleteFile: async (relativePath) => {
                        this.permission(task, agent, runId, 'file.delete', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.delete');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.rmSync(safety.absolute, { force: false });
                    },
                    runCommand: async (command, args = []) => {
                        const commandText = [command, ...args].join(' ');
                        this.permission(task, agent, runId, 'terminal', commandText, workspace.path, commandText);
                        return (0, node_child_process_1.execFileSync)(command, args, { cwd: workspace.path, encoding: 'utf8', timeout: Math.min(task.timeoutMs || 60000, 60000), windowsHide: true, maxBuffer: 1024 * 1024 });
                    },
                    makePptx: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = (0, pptx_generator_1.generateOffice)('pptx', spec, safety.absolute, Math.min(task.timeoutMs || 120000, 120000));
                        if (!result.ok)
                            throw new Error(result.error || 'PPTX generation failed');
                        log({ type: 'pptx.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: result.bytes || 0, slides: result.slides || 0 };
                    },
                    makeDocx: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = (0, pptx_generator_1.generateOffice)('docx', spec, safety.absolute, Math.min(task.timeoutMs || 120000, 120000));
                        if (!result.ok)
                            throw new Error(result.error || 'DOCX generation failed');
                        log({ type: 'docx.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: result.bytes || 0, blocks: result.blocks || 0 };
                    },
                    makeXlsx: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = (0, pptx_generator_1.generateOffice)('xlsx', spec, safety.absolute, Math.min(task.timeoutMs || 120000, 120000));
                        if (!result.ok)
                            throw new Error(result.error || 'XLSX generation failed');
                        log({ type: 'xlsx.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: result.bytes || 0, sheets: result.sheets || 0 };
                    },
                    makeImage: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = (0, image_generator_1.generateImage)(spec, safety.absolute, Math.min(task.timeoutMs || 120000, 120000));
                        if (!result.ok)
                            throw new Error(result.error || 'image generation failed');
                        log({ type: 'image.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: result.bytes || 0, width: result.width || 0, height: result.height || 0 };
                    },
                    makeDreamina: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = (0, dreamina_1.generateMedia)(spec, safety.absolute);
                        if (!result.ok)
                            throw new Error(result.error || 'Dreamina generation failed');
                        log({ type: 'dreamina.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: node_fs_1.default.existsSync(safety.absolute) ? node_fs_1.default.statSync(safety.absolute).size : 0, resourceId: result.resourceId, nodeId: result.nodeId, credits: result.credits, webUrl: result.webUrl, width: result.width, height: result.height, format: result.format };
                    },
                    makeDoubaoImage: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = await (0, doubao_image_1.generateDoubaoImage)(spec, safety.absolute);
                        if (!result.ok)
                            throw new Error(result.error || 'Doubao image generation failed');
                        log({ type: 'doubao.image.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: result.bytes || 0, model: result.model, url: result.url };
                    },
                    makeArkcliGen: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = await (0, arkcli_media_1.generateArkcliMedia)(spec, safety.absolute);
                        if (!result.ok)
                            throw new Error(result.error || 'ArkCLI generation failed');
                        log({ type: 'arkcli.media.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: result.bytes || 0, model: result.model, status: result.status, kind: result.kind, url: result.url };
                    },
                    callMcp: async (server, tool, args) => {
                        const next = { ...(args || {}) };
                        if (typeof next.output_path === 'string')
                            next.output_path = node_path_1.default.isAbsolute(next.output_path) ? next.output_path : node_path_1.default.join(workspace.path, next.output_path);
                        if (typeof next.output === 'string')
                            next.output = node_path_1.default.isAbsolute(next.output) ? next.output : node_path_1.default.join(workspace.path, next.output);
                        return (0, mcp_client_1.callMcpTool)(server, tool, next, 180000, workspace.path);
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
                        id: (0, store_1.newId)('cp'),
                        taskId: task.id,
                        runId,
                        phase,
                        gitHead: this.workspaces.head(workspace.path),
                        summary,
                        data: data ?? {},
                        createdAt: (0, store_1.nowIso)(),
                    };
                    this.store.addCheckpoint(checkpoint);
                    this.appendLog(logPath, { type: 'checkpoint', phase, summary });
                },
            };
            let providerResult;
            try {
                providerResult = await this.runProviderWithToolFeedback(provider, context);
            }
            catch (error) {
                if (error.name === 'PermissionDeniedError') {
                    this.store.updateRun(runId, { status: 'failed', endedAt: (0, store_1.nowIso)(), errorCode: 'permission_denied', errorMessage: error.message });
                    return { ok: false, summary: error.message, errorCode: 'permission_denied', retryable: false, blocked: true };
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
                    endedAt: (0, store_1.nowIso)(),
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
            const beforeTests = (0, test_runner_1.verifyChangedFiles)(workspace, this.workspaces, task.acceptance.allowTestEdits === true);
            if (!beforeTests.changedFiles.length) {
                this.store.updateRun(runId, {
                    status: 'failed',
                    endedAt: (0, store_1.nowIso)(),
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
                    endedAt: (0, store_1.nowIso)(),
                    errorCode: 'policy',
                    errorMessage: beforeTests.violation,
                });
                this.store.addApproval({
                    id: (0, store_1.newId)('ap'),
                    taskId: task.id,
                    runId,
                    action: 'file_policy_violation',
                    risk: 'high',
                    status: 'pending',
                    requestedAt: (0, store_1.nowIso)(),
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
                this.store.updateRun(runId, { status: 'completed', endedAt: (0, store_1.nowIso)(), exitCode: 0, summary: `${providerResult.summary}; skipped acceptance tests`, rawEventPath: providerResult.rawEventPath });
                this.store.addCheckpoint({ id: (0, store_1.newId)('cp'), taskId: task.id, runId, phase: 'completed_without_tests', gitHead: commit, summary: providerResult.summary, data: { skippedTests: true, changedFiles: beforeTests.changedFiles }, createdAt: (0, store_1.nowIso)() });
                this.appendLog(logPath, { type: 'task.evidence', commit, skippedTests: true, changedFiles: beforeTests.changedFiles });
                return { ok: true, summary: `${providerResult.summary}; 按任务策略跳过验收测试`, evidence: { changedFiles: beforeTests.changedFiles, gitHead: commit } };
            }
            this.store.updateRun(runId, { status: 'testing' });
            this.appendLog(logPath, { type: 'test.started', command: task.acceptance.display });
            const acceptance = await (0, test_runner_1.runAcceptance)(task.id, workspace, runId, this.store, this.workspaces, artifactDir, signal, task.acceptance);
            if (!acceptance.result.passed || acceptance.violation) {
                const reason = acceptance.violation || `验收失败 (exit ${acceptance.result.exitCode})`;
                this.store.updateRun(runId, {
                    status: 'failed',
                    endedAt: (0, store_1.nowIso)(),
                    errorCode: 'test_failed',
                    errorMessage: reason,
                    summary: reason,
                    exitCode: acceptance.result.exitCode,
                });
                this.store.addCheckpoint({
                    id: (0, store_1.newId)('cp'),
                    taskId: task.id,
                    runId,
                    phase: 'test_failed',
                    gitHead: this.workspaces.head(workspace.path),
                    summary: reason,
                    data: { testResultId: acceptance.result.id, stdoutPath: acceptance.result.stdoutPath },
                    createdAt: (0, store_1.nowIso)(),
                });
                return {
                    ok: false,
                    summary: reason,
                    errorCode: 'test_failed',
                    retryable: task.attempts < task.maxAttempts,
                    evidence: { testResult: acceptance.result, changedFiles: acceptance.changedFiles },
                };
            }
            const commit = this.workspaces.commit(workspace, `feat(${task.taskKey}): ${task.title}`);
            this.store.updateRun(runId, {
                status: 'completed',
                endedAt: (0, store_1.nowIso)(),
                exitCode: 0,
                summary: providerResult.summary,
                rawEventPath: providerResult.rawEventPath,
            });
            this.store.addCheckpoint({
                id: (0, store_1.newId)('cp'),
                taskId: task.id,
                runId,
                phase: 'completed',
                gitHead: commit,
                summary: providerResult.summary,
                data: { testResultId: acceptance.result.id, changedFiles: acceptance.changedFiles },
                createdAt: (0, store_1.nowIso)(),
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
        }
        catch (error) {
            const message = error.message || String(error);
            this.store.updateRun(runId, {
                status: signal.aborted ? 'timed_out' : 'crashed',
                endedAt: (0, store_1.nowIso)(),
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
        }
        finally {
            clearInterval(heartbeat);
            this.store.upsertAgent({ ...agent, status: 'idle', currentTaskId: undefined, currentRunId: undefined });
        }
    }
    async executeWorkerTask(task, agent, workspace, runId, artifactDir, logPath, signal) {
        try {
            this.permission(task, agent, runId, 'project.read', workspace.path, workspace.path);
        }
        catch (error) {
            this.store.updateRun(runId, { status: 'failed', endedAt: (0, store_1.nowIso)(), errorCode: 'permission_denied', errorMessage: error.message });
            return { ok: false, summary: error.message, errorCode: 'permission_denied', retryable: false, blocked: true };
        }
        try {
            if (task.provider !== 'scripted') {
                if (this.budget instanceof budget_manager_1.BudgetManager)
                    this.budget.preflightRun(runId);
                this.preflightTaskBudget(task);
            }
        }
        catch (error) {
            this.store.updateRun(runId, { status: 'failed', endedAt: (0, store_1.nowIso)(), errorCode: 'budget', errorMessage: error.message });
            return { ok: false, summary: error.message, errorCode: 'budget', retryable: false, blocked: true };
        }
        const env = {
            PATH: process.env.PATH || '', SystemRoot: process.env.SystemRoot || '',
            TEMP: process.env.TEMP || '', TMP: process.env.TMP || '',
            USERPROFILE: process.env.USERPROFILE || '', APPDATA: process.env.APPDATA || '',
            LOCALAPPDATA: process.env.LOCALAPPDATA || '',
        };
        if (task.provider === 'deepseek') {
            env.DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || '';
            if (process.env.DEEPSEEK_BASE_URL)
                env.DEEPSEEK_BASE_URL = process.env.DEEPSEEK_BASE_URL;
            if (process.env.DEEPSEEK_MODEL)
                env.DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL;
        }
        if (task.provider === 'qwen') {
            env.DASHSCOPE_API_KEY = process.env.DASHSCOPE_API_KEY || '';
            env.QWEN_MODEL = process.env.QWEN_MODEL || 'qwen-max';
            if (process.env.QWEN_BASE_URL)
                env.QWEN_BASE_URL = process.env.QWEN_BASE_URL;
        }
        if (task.provider === 'openai') {
            env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
            if (process.env.OPENAI_BASE_URL)
                env.OPENAI_BASE_URL = process.env.OPENAI_BASE_URL;
            if (process.env.OPENAI_MODEL)
                env.OPENAI_MODEL = process.env.OPENAI_MODEL;
        }
        if (task.provider === 'codex') {
            if (process.env.CODEX_EXE)
                env.CODEX_EXE = process.env.CODEX_EXE;
            if (process.env.CODEX_MODEL)
                env.CODEX_MODEL = process.env.CODEX_MODEL;
        }
        if (task.provider === 'scripted') {
            env.MDC_SCRIPTED_DELAY_MS = process.env.MDC_SCRIPTED_DELAY_MS || '5000';
            if (process.env.MDC_SCRIPTED_TOKENS)
                env.MDC_SCRIPTED_TOKENS = process.env.MDC_SCRIPTED_TOKENS;
        }
        const workerId = 'worker-' + runId;
        const usage = { requestId: runId + ':' + task.id, attemptId: runId + ':' + task.attempts };
        const attemptModel = (0, model_config_1.modelFor)(task.provider, task.model || (task.provider === 'deepseek' ? process.env.DEEPSEEK_MODEL : task.provider === 'openai' ? process.env.OPENAI_MODEL : task.provider === 'qwen' ? process.env.QWEN_MODEL : undefined));
        this.store.appendEvent('fallback_attempt', { projectId: task.projectId, taskId: task.id, runId, data: { phase: 'started', provider: task.provider, model: attemptModel, workerId, requestId: usage.requestId, attemptId: usage.attemptId, startedAt: (0, store_1.nowIso)() } });
        const registration = new worker_registry_1.WorkerRegistry(this.options.runsDir).create({
            workerId, runId, taskId: task.id, orchestrationId: task.orchestrationId, projectId: task.projectId,
            provider: task.provider, model: attemptModel, workspacePath: workspace.path, artifactDir, usage,
            agentId: agent.id, agentProfileId: task.agentProfileId, agentName: agent.name,
            agentPermissions: task.agentPermissions ? [...task.agentPermissions] : undefined,
        });
        let worker;
        try {
            worker = await worker_supervisor_1.WorkerSupervisor.start({
                workerId, runId, taskId: task.id, cwd: workspace.path,
                isolateEnv: true, env, readyTimeoutMs: 15000,
            });
        }
        catch (error) {
            registration.update({ status: 'failed', error: error.message });
            this.store.updateRun(runId, { status: 'failed', endedAt: (0, store_1.nowIso)(), errorCode: 'internal', errorMessage: error.message });
            return { ok: false, summary: `Worker 启动失败: ${error.message}`, errorCode: 'internal', retryable: false, blocked: true };
        }
        let exitCode;
        worker.once('exit', (exit) => { exitCode = exit.code; });
        registration.bindControls({ pause: () => worker.pause(), resume: () => worker.resume(), cancel: () => worker.cancel() });
        const snapshot = worker.snapshot();
        registration.update({ status: 'running', pid: snapshot.workerPid, hostPid: snapshot.hostPid, startedAt: (0, store_1.nowIso)() });
        this.store.updateRun(runId, { pid: snapshot.workerPid, status: 'running', heartbeatAt: (0, store_1.nowIso)() });
        this.appendLog(logPath, { type: 'worker.started', hostPid: snapshot.hostPid, workerPid: snapshot.workerPid });
        const onMessage = (message) => {
            if (message.type === 'task.usage' && message.usage) {
                this.recordUsage({ provider: task.provider, model: task.model, taskId: task.id, runId, orchestrationId: task.orchestrationId, ...usage, workerId, agentId: agent.id, purpose: task.role, usage: message.usage });
                this.options.contextManager?.observeUsage({ taskId: task.id, agentId: agent.id, usage: message.usage });
            }
            if (message.type === 'task.checkpoint') {
                this.store.addCheckpoint({ id: (0, store_1.newId)('cp'), taskId: task.id, runId, phase: 'paused',
                    gitHead: String(message.gitHead), summary: 'Worker 已暂停', data: { clean: message.clean === true, workerId }, createdAt: (0, store_1.nowIso)() });
            }
            if (message.type === 'task.progress' && message.phase) {
                this.store.updateRun(runId, { heartbeatAt: (0, store_1.nowIso)(), status: message.phase === 'testing' ? 'testing' : 'running' });
            }
            this.appendLog(logPath, message);
        };
        worker.on('message', onMessage);
        const onAbort = () => { void worker.terminate(); };
        signal.addEventListener('abort', onAbort, { once: true });
        try {
            signal.throwIfAborted();
            const message = await worker.executeTask({ task: { ...task, agentId: agent.id }, workspacePath: workspace.path, artifactDir, provider: task.provider, taskId: task.id, runId });
            await worker.shutdown();
            const audits = Array.isArray(message.permissionAudits) ? message.permissionAudits : [];
            for (const audit of audits) {
                try {
                    const item = audit;
                    this.store.addPermissionAudit({
                        id: (0, store_1.newId)('paudit'), agentId: agent.id, agentProfileId: task.agentProfileId || '', taskId: task.id, runId,
                        projectId: task.projectId, operation: String(item.operation || ''), target: String(item.target || ''),
                        allowed: Boolean(item.allowed), reason: String(item.reason || ''), rule: String(item.rule || ''),
                        legacy: Boolean(item.legacy), at: String(item.at || (0, store_1.nowIso)()),
                    });
                }
                catch { /* audit failure does not change worker result */ }
            }
            const summary = String(message.summary || (message.ok ? 'worker completed' : 'worker failed'));
            registration.update({ status: message.ok ? 'success' : 'failed', exitCode, error: message.ok ? undefined : summary, result: { ok: Boolean(message.ok), summary } });
            const evidence = message.evidence;
            if (evidence?.testResult) {
                this.store.addTestResult({ ...evidence.testResult, id: (0, store_1.newId)('tr'), runId, taskId: task.id });
            }
            if (!message.ok) {
                const permissionDenied = String(message.errorCode || '') === 'permission_denied';
                this.store.appendEvent('fallback_attempt', { projectId: task.projectId, taskId: task.id, runId, data: { phase: 'failed', provider: task.provider, model: attemptModel, workerId, requestId: usage.requestId, attemptId: usage.attemptId, error: String(message.summary || 'worker failed'), endedAt: (0, store_1.nowIso)() } });
                this.store.updateRun(runId, { status: 'failed', endedAt: (0, store_1.nowIso)(), exitCode: evidence?.testResult?.exitCode, errorCode: String(message.errorCode || 'provider_error'), errorMessage: String(message.summary || 'worker failed') });
                return { ok: false, summary: String(message.summary || 'worker failed'), errorCode: message.errorCode || 'provider_error', retryable: !permissionDenied, blocked: permissionDenied || undefined, evidence };
            }
            this.store.updateRun(runId, { status: 'completed', endedAt: (0, store_1.nowIso)(), exitCode: 0, summary: String(message.summary || '') });
            this.store.appendEvent('fallback_attempt', { projectId: task.projectId, taskId: task.id, runId, data: { phase: 'succeeded', provider: task.provider, model: attemptModel, workerId, requestId: usage.requestId, attemptId: usage.attemptId, endedAt: (0, store_1.nowIso)() } });
            return { ok: true, summary: String(message.summary || 'worker completed'), evidence };
        }
        catch (error) {
            registration.update({ status: signal.aborted ? 'cancelled' : exitCode !== undefined ? 'abnormal_exit' : 'failed', exitCode, error: error.message });
            const cancelled = signal.aborted && signal.reason instanceof Error && signal.reason.message === 'cancelled';
            this.store.updateRun(runId, { status: cancelled ? 'cancelled' : signal.aborted ? 'timed_out' : 'crashed', endedAt: (0, store_1.nowIso)(), errorCode: signal.aborted ? 'timeout' : 'internal', errorMessage: error.message });
            this.store.appendEvent('fallback_attempt', { projectId: task.projectId, taskId: task.id, runId, data: { phase: 'failed', provider: task.provider, model: attemptModel, workerId, requestId: usage.requestId, attemptId: usage.attemptId, error: error.message, endedAt: (0, store_1.nowIso)() } });
            return { ok: false, summary: error.message, errorCode: signal.aborted ? 'timeout' : 'internal', retryable: true };
        }
        finally {
            signal.removeEventListener('abort', onAbort);
            worker.removeListener('message', onMessage);
            await worker.terminate().catch(() => undefined);
            this.store.upsertAgent({ ...agent, status: 'idle', currentTaskId: undefined, currentRunId: undefined });
        }
    }
    async executeExtracted(task, agent, signal) {
        const project = this.store.getProject(task.projectId);
        if (!project)
            return { ok: false, summary: '项目不存在', errorCode: 'internal', retryable: false };
        let workspace = this.findExecutionWorkspace(task);
        if (!workspace) {
            try {
                workspace = this.prepareTaskWorkspace(project, task);
                this.store.addWorkspace(workspace);
            }
            catch (error) {
                return {
                    ok: false,
                    summary: `创建工作区失败: ${error.message}`,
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
        const runId = (0, store_1.newId)('run');
        const artifactDir = node_path_1.default.join(this.options.runsDir, runId);
        node_fs_1.default.mkdirSync(artifactDir, { recursive: true });
        const logPath = node_path_1.default.join(artifactDir, 'agent.log');
        this.store.createRun({
            id: runId,
            taskId: task.id,
            agentId: agent.id,
            provider: task.provider,
            model: task.model,
            status: 'starting',
            runToken,
            workspacePath: workspace.path,
            startedAt: (0, store_1.nowIso)(),
            logPath,
        });
        this.store.upsertAgent({ ...agent, status: 'running', currentTaskId: task.id, currentRunId: runId });
        this.store.updateRun(runId, { status: 'running', heartbeatAt: (0, store_1.nowIso)() });
        if (task.provider !== 'scripted') {
            try {
                this.preflightTaskBudget(task);
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.store.updateRun(runId, { status: 'failed', endedAt: (0, store_1.nowIso)(), errorCode: 'budget', errorMessage: message });
                this.store.updateTask(task.id, { lastError: message });
                this.store.setTaskStatus(task.id, 'Blocked', { blockedReason: message, lastError: 'budget' });
                return { ok: false, summary: message, errorCode: 'budget', retryable: false, blocked: true };
            }
        }
        const heartbeat = setInterval(() => {
            try {
                this.store.updateRun(runId, { heartbeatAt: (0, store_1.nowIso)() });
            }
            catch { /* ignore */ }
        }, 5000);
        heartbeat.unref();
        if (this.workerMode) {
            try {
                return await this.executeWorkerTask(task, agent, workspace, runId, artifactDir, logPath, signal);
            }
            finally {
                clearInterval(heartbeat);
            }
        }
        const provider = this.options.providerFactory
            ? this.options.providerFactory(task.provider, task.model, task.providerId)
            : (0, providers_1.createProvider)(task.provider);
        const log = (event) => {
            this.appendLog(logPath, event);
            try {
                this.store.appendEvent('provider_event', {
                    taskId: task.id,
                    runId,
                    agentId: agent.id,
                    data: { type: event.type, message: event.message },
                });
            }
            catch { /* ignore logging failure */ }
        };
        try {
            const executor = new task_executor_1.TaskExecutor({
                task: { ...task, dependencyReferenceFiles: this.dependencyReferenceFiles(task) },
                workspace,
                runId,
                artifactDir,
                prompt: this.buildPrompt(task, agent),
                handoffPrompt: task.handoffId ? this.buildPrompt(task, agent) : '',
                provider,
                signal,
                ports: {
                    preflight: () => {
                        this.permission(task, agent, runId, 'project.read', workspace.path, workspace.path);
                        if (task.provider === 'scripted')
                            return;
                        if (this.budget instanceof budget_manager_1.BudgetManager)
                            this.budget.preflightRun(runId);
                        this.preflightTaskBudget(task);
                    },
                    head: () => this.workspaces.head(workspace.path),
                    writeFile: async (relativePath, content) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        this.workspaces.writeClaimedFile(workspace, relativePath, content);
                    },
                    readFile: async (relativePath) => {
                        this.permission(task, agent, runId, 'file.read', relativePath, workspace.path);
                        return this.workspaces.readWorkspaceFile(workspace, relativePath);
                    },
                    listFiles: async (relativeDir) => {
                        this.permission(task, agent, runId, 'file.read', relativeDir || '.', workspace.path);
                        return this.workspaces.listWorkspaceFiles(workspace, relativeDir || '.');
                    },
                    deleteFile: async (relativePath) => {
                        this.permission(task, agent, runId, 'file.delete', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.delete');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.rmSync(safety.absolute, { force: false });
                    },
                    runCommand: async (command, args = []) => {
                        const commandText = [command, ...args].join(' ');
                        this.permission(task, agent, runId, 'terminal', commandText, workspace.path, commandText);
                        return (0, node_child_process_1.execFileSync)(command, args, { cwd: workspace.path, encoding: 'utf8', timeout: Math.min(task.timeoutMs || 60000, 60000), windowsHide: true, maxBuffer: 1024 * 1024 });
                    },
                    makePptx: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = (0, pptx_generator_1.generateOffice)('pptx', spec, safety.absolute, Math.min(task.timeoutMs || 120000, 120000));
                        if (!result.ok)
                            throw new Error(result.error || 'PPTX generation failed');
                        log({ type: 'pptx.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: result.bytes || 0, slides: result.slides || 0 };
                    },
                    makeDocx: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = (0, pptx_generator_1.generateOffice)('docx', spec, safety.absolute, Math.min(task.timeoutMs || 120000, 120000));
                        if (!result.ok)
                            throw new Error(result.error || 'DOCX generation failed');
                        log({ type: 'docx.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: result.bytes || 0, blocks: result.blocks || 0 };
                    },
                    makeXlsx: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = (0, pptx_generator_1.generateOffice)('xlsx', spec, safety.absolute, Math.min(task.timeoutMs || 120000, 120000));
                        if (!result.ok)
                            throw new Error(result.error || 'XLSX generation failed');
                        log({ type: 'xlsx.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: result.bytes || 0, sheets: result.sheets || 0 };
                    },
                    makeImage: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = (0, image_generator_1.generateImage)(spec, safety.absolute, Math.min(task.timeoutMs || 120000, 120000));
                        if (!result.ok)
                            throw new Error(result.error || 'image generation failed');
                        log({ type: 'image.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: result.bytes || 0, width: result.width || 0, height: result.height || 0 };
                    },
                    makeDreamina: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = (0, dreamina_1.generateMedia)(spec, safety.absolute);
                        if (!result.ok)
                            throw new Error(result.error || 'Dreamina generation failed');
                        log({ type: 'dreamina.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: node_fs_1.default.existsSync(safety.absolute) ? node_fs_1.default.statSync(safety.absolute).size : 0, resourceId: result.resourceId, nodeId: result.nodeId, credits: result.credits, webUrl: result.webUrl, width: result.width, height: result.height, format: result.format };
                    },
                    makeDoubaoImage: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = await (0, doubao_image_1.generateDoubaoImage)(spec, safety.absolute);
                        if (!result.ok)
                            throw new Error(result.error || 'Doubao image generation failed');
                        log({ type: 'doubao.image.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: result.bytes || 0, model: result.model, url: result.url };
                    },
                    makeArkcliGen: async (relativePath, spec) => {
                        this.permission(task, agent, runId, 'file.write', relativePath, workspace.path);
                        const safety = (0, agent_permissions_1.safeWorkspacePath)(workspace.path, relativePath, 'file.write');
                        if (!safety.ok || !safety.absolute)
                            throw new Error(safety.reason);
                        node_fs_1.default.mkdirSync(node_path_1.default.dirname(safety.absolute), { recursive: true });
                        const result = await (0, arkcli_media_1.generateArkcliMedia)(spec, safety.absolute);
                        if (!result.ok)
                            throw new Error(result.error || 'ArkCLI generation failed');
                        log({ type: 'arkcli.media.generated', message: relativePath, at: new Date().toISOString() });
                        return { path: relativePath, bytes: result.bytes || 0, model: result.model, status: result.status, kind: result.kind, url: result.url };
                    },
                    callMcp: async (server, tool, args) => {
                        const next = { ...(args || {}) };
                        if (typeof next.output_path === 'string')
                            next.output_path = node_path_1.default.isAbsolute(next.output_path) ? next.output_path : node_path_1.default.join(workspace.path, next.output_path);
                        if (typeof next.output === 'string')
                            next.output = node_path_1.default.isAbsolute(next.output) ? next.output : node_path_1.default.join(workspace.path, next.output);
                        return (0, mcp_client_1.callMcpTool)(server, tool, next, 180000, workspace.path);
                    },
                    fetchUrl: async (targetUrl) => {
                        this.permission(task, agent, runId, 'network', targetUrl, workspace.path);
                        const response = await fetch(targetUrl, { signal: AbortSignal.timeout(10000), redirect: 'error' });
                        return { status: response.status, body: (await response.text()).slice(0, 100_000) };
                    },
                    verifyChangedFiles: () => (0, test_runner_1.verifyChangedFiles)(workspace, this.workspaces, task.acceptance.allowTestEdits === true),
                    runAcceptance: (abortSignal) => (0, test_runner_1.runAcceptance)(task.id, workspace, runId, this.store, this.workspaces, artifactDir, abortSignal, task.acceptance),
                    commit: () => {
                        return this.workspaces.commit(workspace, `feat(${task.taskKey}): ${task.title}`);
                    },
                    log,
                    checkpoint: (phase, summary, data) => {
                        this.store.addCheckpoint({
                            id: (0, store_1.newId)('cp'),
                            taskId: task.id,
                            runId,
                            phase,
                            gitHead: this.workspaces.head(workspace.path),
                            summary,
                            data: data ?? {},
                            createdAt: (0, store_1.nowIso)(),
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
                        if (usage)
                            this.options.contextManager?.observeUsage({ taskId: task.id, agentId: agent.id, usage });
                    },
                    phase: (phase) => {
                        this.store.updateRun(runId, { status: phase });
                        this.appendLog(logPath, { type: `${phase}.started`, at: (0, store_1.nowIso)() });
                    },
                },
            });
            const result = await executor.execute();
            if (!result.ok) {
                this.store.updateRun(runId, {
                    status: result.errorCode === 'timeout' ? 'timed_out' : 'failed',
                    endedAt: (0, store_1.nowIso)(),
                    errorCode: result.errorCode,
                    errorMessage: result.summary,
                    summary: result.summary,
                    exitCode: result.evidence?.testResult?.exitCode,
                });
                if (result.errorCode === 'file_claim_violation') {
                    this.store.addApproval({
                        id: (0, store_1.newId)('ap'),
                        taskId: task.id,
                        runId,
                        action: 'file_policy_violation',
                        risk: 'high',
                        status: 'pending',
                        requestedAt: (0, store_1.nowIso)(),
                        reason: result.summary,
                        payload: { changedFiles: result.evidence?.changedFiles || [] },
                    });
                }
                this.appendLog(logPath, { type: 'run.failed', summary: result.summary, errorCode: result.errorCode });
                return {
                    ok: false,
                    summary: result.summary,
                    errorCode: result.errorCode,
                    retryable: result.retryable,
                    blocked: result.blocked,
                    evidence: result.evidence,
                };
            }
            this.store.updateRun(runId, {
                status: 'completed',
                endedAt: (0, store_1.nowIso)(),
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
        }
        catch (error) {
            const message = error.message || String(error);
            this.store.updateRun(runId, {
                status: signal.aborted ? 'timed_out' : 'crashed',
                endedAt: (0, store_1.nowIso)(),
                errorCode: signal.aborted ? 'timeout' : 'internal',
                errorMessage: message,
            });
            return { ok: false, summary: message, errorCode: signal.aborted ? 'timeout' : 'internal', retryable: true };
        }
        finally {
            clearInterval(heartbeat);
            this.store.upsertAgent({ ...agent, status: 'idle', currentTaskId: undefined, currentRunId: undefined });
        }
    }
    buildPrompt(task, agent) {
        const rules = task.ruleContext
            ? ['', '必须先遵守以下 ACTIVE 工程规则；违规会被自动阻断：', (0, token_budget_1.clipText)(task.ruleContext, token_budget_1.TOKEN_BUDGET.ruleContextChars)]
            : [];
        const tone = {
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
        return [
            `目标：${task.title}`,
            task.lastError && task.attempts > 1 ? "上一轮执行未通过，请逐项补齐并重新验收：" + (0, token_budget_1.clipText)(task.lastError, 600) : "",
            (0, token_budget_1.clipText)(task.description, token_budget_1.TOKEN_BUDGET.descriptionChars),
            `允许修改：${task.fileClaims.join(', ')}`,
            `验收：${(0, token_budget_1.clipText)(task.acceptance.display, 500)}`,
            '不要修改验收测试；不要访问工作区之外。',
            dependencies,
            context,
            ...personality,
            ...rules,
        ].join('\n');
    }
    /** 所有上下游角色共享同一套压缩依赖摘要；不注入完整输出、diff 或日志。 */
    compactDependencies(task) {
        const lines = [];
        for (const id of (task.dependsOn || []).slice(0, 5)) {
            const dependency = this.store.getTask(id);
            if (!dependency)
                continue;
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
        if (!lines.length)
            return '';
        return ['', '已完成上游摘要（只读摘要；细节按路径自行读取）：', ...lines].join('\n').slice(0, 1200);
    }
    /** 交接只传短摘要和指针；详细内容由下一位按需读文件/commit。 */
    compactHandoff(handoff) {
        const clip = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
        const lines = [
            '',
            'A→B 交接摘要（只读摘要；细节按文件路径自行读取，禁止重复已完成工作）：',
            `目标：${clip(handoff.goal, 180)}`,
            `已完成：${(handoff.completed || []).slice(0, 3).map((item) => clip(item, 180)).join('；') || '无'}`,
            `修改文件：${(handoff.filesChanged || []).slice(0, 12).join(', ') || '无'}`,
            `测试：${(handoff.tests || []).slice(0, 4).map((test) => `${clip(test.command, 80)}:${test.passed ? '通过' : '失败'}`).join('；') || '无'}`,
            `未解决：${(handoff.unresolved || []).slice(0, 3).map((item) => clip(item, 180)).join('；') || '无'}`,
            `下一步：${(handoff.nextSteps || []).slice(0, 3).map((item) => clip(item, 160)).join('；') || '继续当前任务'}`,
            `checkpoint：${clip(handoff.checkpointId, 80) || '无'}`,
        ];
        return lines.join('\n').slice(0, 1400);
    }
}
exports.AgentRuntime = AgentRuntime;
