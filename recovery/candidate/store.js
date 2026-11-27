"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.StateStore = void 0;
exports.newId = newId;
exports.nowIso = nowIso;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = require("node:crypto");
const node_events_1 = require("node:events");
const state_machine_1 = require("./state-machine");
const security_1 = require("./security");
function newId(prefix) {
    return `${prefix}_${(0, node_crypto_1.randomUUID)().replace(/-/g, '').slice(0, 16)}`;
}
function nowIso() {
    return new Date().toISOString();
}
function emptyState() {
    return {
        version: 1,
        projects: [],
        agents: [],
        tasks: [],
        dependencies: [],
        runs: [],
        checkpoints: [],
        workspaces: [],
        testResults: [],
        approvals: [],
        usage: [],
        handoffs: [],
        reviews: [],
        orchestratorRuns: [],
        permissionAudits: [],
        lastEventSeq: 0,
    };
}
class StateStore extends node_events_1.EventEmitter {
    dataDir;
    statePath;
    eventsPath;
    data = emptyState();
    loaded = false;
    statusGuard;
    statusGuards = new Map();
    constructor(dataDir) {
        super();
        this.dataDir = node_path_1.default.resolve(dataDir);
        this.statePath = node_path_1.default.join(this.dataDir, 'state.json');
        this.eventsPath = node_path_1.default.join(this.dataDir, 'events.jsonl');
    }
    load() {
        node_fs_1.default.mkdirSync(this.dataDir, { recursive: true });
        let recoveryError;
        if (node_fs_1.default.existsSync(this.statePath)) {
            const raw = node_fs_1.default.readFileSync(this.statePath, 'utf8');
            try {
                const parsed = JSON.parse(raw);
                if (!parsed || (parsed.version !== 1 && parsed.version !== 2))
                    throw new Error('不支持的 state 版本');
                this.data = { ...emptyState(), ...parsed };
            }
            catch (error) {
                const backup = `${this.statePath}.bak`;
                if (node_fs_1.default.existsSync(backup)) {
                    const parsed = JSON.parse(node_fs_1.default.readFileSync(backup, 'utf8'));
                    this.data = { ...emptyState(), ...parsed };
                    recoveryError = String(error);
                }
                else {
                    throw new Error(`state.json 损坏且没有 .bak: ${String(error)}`);
                }
            }
        }
        else {
            this.data = emptyState();
            this.save();
        }
        // The event may already have reached disk when the previous snapshot
        // write failed. Never issue that sequence again after a restart.
        for (const event of this.readEvents(0, Number.MAX_SAFE_INTEGER)) {
            if (Number.isSafeInteger(event.seq))
                this.data.lastEventSeq = Math.max(this.data.lastEventSeq, event.seq);
        }
        this.loaded = true;
        if (recoveryError)
            this.appendEvent('state_recovered_from_backup', { data: { error: recoveryError } });
    }
    get state() {
        if (!this.loaded)
            this.load();
        return this.data;
    }
    save() {
        node_fs_1.default.mkdirSync(this.dataDir, { recursive: true });
        const tmp = `${this.statePath}.tmp`;
        const body = JSON.stringify(this.data, null, 2);
        node_fs_1.default.writeFileSync(tmp, body, 'utf8');
        // 备份上一版，供损坏恢复
        if (node_fs_1.default.existsSync(this.statePath)) {
            try {
                node_fs_1.default.copyFileSync(this.statePath, `${this.statePath}.bak`);
            }
            catch {
                /* ignore */
            }
        }
        node_fs_1.default.renameSync(tmp, this.statePath);
    }
    appendEvent(type, fields = {}) {
        const record = {
            seq: ++this.data.lastEventSeq,
            at: nowIso(),
            type,
            projectId: fields.projectId,
            orchestrationId: fields.orchestrationId,
            taskId: fields.taskId,
            runId: fields.runId,
            agentId: fields.agentId,
            data: fields.data ?? {},
        };
        const line = (0, security_1.redactSecrets)(JSON.stringify(record));
        node_fs_1.default.mkdirSync(this.dataDir, { recursive: true });
        node_fs_1.default.appendFileSync(this.eventsPath, `${line}\n`, 'utf8');
        this.save();
        this.emit('event', record);
        return record;
    }
    readEvents(afterSeq = 0, limit = 500) {
        if (!node_fs_1.default.existsSync(this.eventsPath))
            return [];
        const lines = node_fs_1.default.readFileSync(this.eventsPath, 'utf8').split('\n').filter(Boolean);
        const events = [];
        for (const line of lines) {
            try {
                const record = JSON.parse(line);
                if (record.seq > afterSeq)
                    events.push(record);
            }
            catch {
                /* 丢弃损坏的半行 */
            }
        }
        return events.slice(-limit);
    }
    createProject(input) {
        const project = {
            ...input,
            id: input.id || newId('prj'),
            createdAt: nowIso(),
            updatedAt: nowIso(),
            archived: false,
        };
        this.data.projects.push(project);
        this.appendEvent('project_created', { projectId: project.id, data: { name: project.name, rootPath: project.rootPath } });
        return project;
    }
    updateProject(id, patch) {
        const project = this.data.projects.find((item) => item.id === id);
        if (!project)
            throw new Error('项目不存在');
        Object.assign(project, patch, { id: project.id, updatedAt: nowIso() });
        this.save();
        this.appendEvent('project_updated', { projectId: id, data: { fields: Object.keys(patch) } });
        return project;
    }
    /** Hide a project group without deleting its source, tasks, history or workspaces. */
    archiveProject(id) {
        const project = this.data.projects.find((item) => item.id === id);
        if (!project)
            throw new Error('项目不存在');
        project.archived = true;
        project.updatedAt = nowIso();
        this.save();
        this.appendEvent('project_archived', { projectId: id, data: { name: project.name } });
        return project;
    }
    restoreProject(id) {
        const project = this.data.projects.find((item) => item.id === id);
        if (!project)
            throw new Error('项目不存在');
        project.archived = false;
        project.updatedAt = nowIso();
        this.save();
        this.appendEvent('project_restored', { projectId: id, data: { name: project.name } });
        return project;
    }
    /** Permanently remove application records for a project. Source directories are never deleted. */
    purgeProject(id) {
        const project = this.data.projects.find((item) => item.id === id);
        if (!project)
            throw new Error('项目不存在');
        const taskIds = new Set(this.data.tasks.filter((task) => task.projectId === id).map((task) => task.id));
        const runIds = new Set(this.data.runs.filter((run) => taskIds.has(run.taskId)).map((run) => run.id));
        const removedTasks = taskIds.size;
        const removedRuns = runIds.size;
        const removedWorkspaces = this.data.workspaces.filter((workspace) => workspace.projectId === id || (workspace.taskId ? taskIds.has(workspace.taskId) : false)).length;
        this.data.projects = this.data.projects.filter((item) => item.id !== id);
        this.data.tasks = this.data.tasks.filter((task) => task.projectId !== id);
        this.data.dependencies = this.data.dependencies.filter((dependency) => !taskIds.has(dependency.taskId) && !taskIds.has(dependency.dependsOnId));
        this.data.runs = this.data.runs.filter((run) => !taskIds.has(run.taskId));
        this.data.checkpoints = this.data.checkpoints.filter((checkpoint) => !taskIds.has(checkpoint.taskId));
        this.data.workspaces = this.data.workspaces.filter((workspace) => workspace.projectId !== id && !(workspace.taskId && taskIds.has(workspace.taskId)));
        this.data.testResults = this.data.testResults.filter((result) => !(result.taskId && taskIds.has(result.taskId)));
        this.data.approvals = this.data.approvals.filter((approval) => !(approval.taskId && taskIds.has(approval.taskId)));
        this.data.usage = this.data.usage.filter((usage) => usage.projectId !== id && !(usage.taskId && taskIds.has(usage.taskId)));
        this.data.handoffs = this.data.handoffs.filter((handoff) => handoff.projectId !== id && !(handoff.taskId && taskIds.has(handoff.taskId)));
        this.data.reviews = this.data.reviews.filter((review) => !taskIds.has(review.taskId));
        this.data.orchestratorRuns = this.data.orchestratorRuns.filter((run) => run.projectId !== id);
        if (this.data.permissionAudits)
            this.data.permissionAudits = this.data.permissionAudits.filter((audit) => audit.projectId !== id && !taskIds.has(audit.taskId));
        this.save();
        this.appendEvent('project_purged', { projectId: id, data: { name: project.name, removedTasks, removedRuns, removedWorkspaces, sourceKept: true } });
        return { project, removedTasks, removedRuns, removedWorkspaces };
    }
    /** Remove task/run records for one project, but keep project, chat, usage and source. */
    clearTasks(id) {
        const project = this.data.projects.find((item) => item.id === id);
        if (!project)
            throw new Error('项目不存在');
        const taskIds = new Set(this.data.tasks.filter((task) => task.projectId === id).map((task) => task.id));
        const removedTasks = taskIds.size;
        const removedRuns = this.data.runs.filter((run) => taskIds.has(run.taskId)).length;
        this.data.tasks = this.data.tasks.filter((task) => task.projectId !== id);
        this.data.dependencies = this.data.dependencies.filter((dependency) => !taskIds.has(dependency.taskId) && !taskIds.has(dependency.dependsOnId));
        this.data.runs = this.data.runs.filter((run) => !taskIds.has(run.taskId));
        this.data.checkpoints = this.data.checkpoints.filter((checkpoint) => !taskIds.has(checkpoint.taskId));
        this.data.workspaces = this.data.workspaces.filter((workspace) => workspace.projectId !== id && !(workspace.taskId && taskIds.has(workspace.taskId)));
        this.data.testResults = this.data.testResults.filter((result) => !(result.taskId && taskIds.has(result.taskId)));
        this.data.approvals = this.data.approvals.filter((approval) => !(approval.taskId && taskIds.has(approval.taskId)));
        this.data.reviews = this.data.reviews.filter((review) => !taskIds.has(review.taskId));
        this.data.handoffs = this.data.handoffs.filter((handoff) => !(handoff.taskId && taskIds.has(handoff.taskId)));
        this.data.orchestratorRuns = (this.data.orchestratorRuns || []).filter((run) => run.projectId !== id);
        this.save();
        this.appendEvent('tasks_cleared', { projectId: id, data: { removedTasks, removedRuns, sourceKept: true, usageKept: true } });
        return { removedTasks, removedRuns };
    }
    upsertAgent(input) {
        const existing = this.data.agents.find((agent) => agent.id === input.id);
        if (existing) {
            Object.assign(existing, input, { updatedAt: nowIso() });
            this.save();
            return existing;
        }
        const agent = { ...input, createdAt: nowIso(), updatedAt: nowIso() };
        this.data.agents.push(agent);
        this.save();
        this.appendEvent('agent_created', { agentId: agent.id, data: { name: agent.name, provider: agent.provider } });
        return agent;
    }
    createTask(task) {
        const duplicate = this.data.tasks.find((candidate) => candidate.projectId === task.projectId &&
            candidate.taskKey === task.taskKey &&
            candidate.inputHash === task.inputHash);
        if (duplicate) {
            this.appendEvent('task_reused', { taskId: duplicate.id, projectId: duplicate.projectId });
            return duplicate;
        }
        this.data.tasks.push(task);
        for (const dependency of task.dependsOn) {
            this.data.dependencies.push({
                taskId: task.id,
                dependsOnId: dependency,
                createdAt: nowIso(),
            });
        }
        this.appendEvent('task_created', {
            taskId: task.id,
            projectId: task.projectId,
            data: { title: task.title, status: task.status, fileClaims: task.fileClaims },
        });
        return task;
    }
    getTask(id) {
        return this.data.tasks.find((task) => task.id === id);
    }
    listTasks(projectId) {
        return projectId ? this.data.tasks.filter((task) => task.projectId === projectId) : [...this.data.tasks];
    }
    getProject(id) {
        return this.data.projects.find((project) => project.id === id);
    }
    /** 用于 Handoff/Fixer 注入 payload 等受控更新；不改变状态机。 */
    updateTask(id, patch) {
        const task = this.getTask(id);
        if (!task)
            throw new Error(`任务不存在: ${id}`);
        Object.assign(task, patch, { id: task.id, updatedAt: nowIso() });
        this.save();
        this.appendEvent('task_updated', { taskId: task.id, projectId: task.projectId, data: { fields: Object.keys(patch) } });
        return task;
    }
    setStatusGuard(guard) { this.statusGuard = guard; }
    registerStatusGuard(orchestrationId, guard) {
        this.statusGuards.set(orchestrationId, guard);
        return () => { if (this.statusGuards.get(orchestrationId) === guard)
            this.statusGuards.delete(orchestrationId); };
    }
    setTaskStatus(id, to, patch = {}) {
        const task = this.getTask(id);
        if (!task)
            throw new Error(`任务不存在: ${id}`);
        (0, state_machine_1.assertTransition)(task.status, to);
        if (to === 'Completed' || to === 'Failed' || to === 'Blocked') {
            let guard = this.statusGuard;
            if (task.orchestrationId)
                guard = this.statusGuards.get(task.orchestrationId);
            else if (this.statusGuards.size > 0)
                throw new Error('terminal task has no orchestrationId; refusal to use another run guard');
            guard?.(task, to, patch);
        }
        const from = task.status;
        task.status = to;
        task.updatedAt = nowIso();
        if (to === 'Running' && !task.startedAt)
            task.startedAt = nowIso();
        if (to === 'Completed' || to === 'Failed' || to === 'Cancelled')
            task.completedAt = nowIso();
        Object.assign(task, patch);
        this.appendEvent('task_status_changed', {
            taskId: id,
            projectId: task.projectId,
            data: { from, to, attempts: task.attempts, reason: task.blockedReason || task.lastError },
        });
        return task;
    }
    createRun(run) {
        const duplicate = this.data.runs.find((candidate) => candidate.runToken === run.runToken);
        if (duplicate)
            return duplicate;
        this.data.runs.push(run);
        this.appendEvent('run_created', {
            runId: run.id,
            taskId: run.taskId,
            agentId: run.agentId,
            data: { provider: run.provider, workspacePath: run.workspacePath },
        });
        return run;
    }
    getRun(id) {
        return this.data.runs.find((run) => run.id === id);
    }
    updateRun(id, patch) {
        const run = this.data.runs.find((candidate) => candidate.id === id);
        if (!run)
            throw new Error(`Run 不存在: ${id}`);
        Object.assign(run, patch);
        this.save();
        return run;
    }
    addCheckpoint(checkpoint) {
        this.data.checkpoints.push(checkpoint);
        this.appendEvent('checkpoint_created', {
            taskId: checkpoint.taskId,
            runId: checkpoint.runId,
            data: { phase: checkpoint.phase, summary: checkpoint.summary },
        });
        return checkpoint;
    }
    addTestResult(result) {
        this.data.testResults.push(result);
        this.appendEvent('test_result', {
            taskId: result.taskId,
            runId: result.runId,
            data: { command: result.command, exitCode: result.exitCode, passed: result.passed, durationMs: result.durationMs },
        });
        return result;
    }
    addWorkspace(workspace) {
        this.data.workspaces.push(workspace);
        this.save();
        this.appendEvent('workspace_created', {
            taskId: workspace.taskId,
            data: { path: workspace.path, branch: workspace.branch },
        });
        return workspace;
    }
    updateWorkspace(id, patch) {
        const workspace = this.data.workspaces.find((candidate) => candidate.id === id);
        if (!workspace)
            throw new Error(`工作区不存在: ${id}`);
        Object.assign(workspace, patch, { updatedAt: nowIso() });
        this.save();
        return workspace;
    }
    addApproval(approval) {
        this.data.approvals.push(approval);
        this.appendEvent('approval_requested', {
            taskId: approval.taskId,
            runId: approval.runId,
            data: { action: approval.action, risk: approval.risk, status: approval.status, reason: approval.reason },
        });
        return approval;
    }
    addPermissionAudit(audit) {
        if (!this.data.permissionAudits)
            this.data.permissionAudits = [];
        this.data.permissionAudits.push(audit);
        if (this.data.permissionAudits.length > 2000)
            this.data.permissionAudits.splice(0, this.data.permissionAudits.length - 2000);
        this.appendEvent('permission_decision', { taskId: audit.taskId, runId: audit.runId, agentId: audit.agentId, projectId: audit.projectId, data: { operation: audit.operation, target: audit.target, allowed: audit.allowed, rule: audit.rule, reason: audit.reason } });
        return audit;
    }
    listPermissionAudits(limit = 100) {
        return (this.data.permissionAudits || []).slice(-Math.max(1, limit));
    }
    addUsage(usage) {
        this.data.usage.push(usage);
        this.appendEvent('provider_usage', {
            taskId: usage.taskId,
            runId: usage.runId,
            data: { provider: usage.provider, calls: usage.calls, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens },
        });
        return usage;
    }
    addHandoff(handoff) {
        this.data.handoffs.push(handoff);
        this.appendEvent('handoff_created', {
            taskId: handoff.taskId,
            projectId: handoff.projectId,
            data: {
                handoffId: handoff.id,
                continuationTaskId: handoff.continuationTaskId,
                contextUsage: handoff.contextUsage,
            },
        });
        return handoff;
    }
    addReview(review) {
        this.data.reviews.push(review);
        this.appendEvent('review_recorded', {
            taskId: review.taskId,
            data: { reviewId: review.id, approved: review.approved, reviewer: review.reviewerAgentId, issues: review.issues },
        });
        return review;
    }
    createOrchestrationRun(run) {
        this.data.orchestratorRuns.push(run);
        this.appendEvent('orchestration_run_created', {
            projectId: run.projectId,
            data: { runId: run.id, goal: run.goal, status: run.status },
        });
        return run;
    }
    getOrchestrationRun(id) {
        return this.data.orchestratorRuns.find((run) => run.id === id);
    }
    updateOrchestrationRun(id, patch) {
        const run = this.getOrchestrationRun(id);
        if (!run)
            throw new Error(`编排运行不存在: ${id}`);
        Object.assign(run, patch);
        this.save();
        return run;
    }
    listOrchestrationRuns() {
        return [...this.data.orchestratorRuns];
    }
    latestCheckpoint(taskId) {
        return [...this.data.checkpoints].reverse().find((checkpoint) => checkpoint.taskId === taskId);
    }
    findByTaskKey(projectId, taskKey) {
        return this.data.tasks.find((task) => task.projectId === projectId && task.taskKey === taskKey);
    }
    summary() {
        const byStatus = {};
        for (const task of this.data.tasks)
            byStatus[task.status] = (byStatus[task.status] || 0) + 1;
        return {
            total: this.data.tasks.length,
            byStatus,
            running: byStatus.Running || 0,
            completed: byStatus.Completed || 0,
            failed: byStatus.Failed || 0,
        };
    }
    activeClaims() {
        const claims = new Map();
        for (const task of this.data.tasks) {
            if (task.status !== 'Running')
                continue;
            for (const claim of task.fileClaims)
                claims.set(claim, task.id);
        }
        return claims;
    }
    reset() {
        this.data = emptyState();
        this.save();
        try {
            node_fs_1.default.rmSync(this.eventsPath, { force: true });
        }
        catch {
            /* ignore */
        }
        this.appendEvent('store_reset', { data: {} });
    }
}
exports.StateStore = StateStore;
