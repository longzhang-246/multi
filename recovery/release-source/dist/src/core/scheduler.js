"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Scheduler = void 0;
const store_1 = require("./store");
const state_machine_1 = require("./state-machine");
const security_1 = require("./security");
function defaultOptions() {
    return { concurrency: 2, retryBaseDelayMs: 800, retryMaxDelayMs: 5000, heartbeatTimeoutMs: 30000 };
}
class Scheduler {
    store;
    executor;
    options;
    running = new Map();
    retryAt = new Map();
    cancelled = new Set();
    paused = false;
    resumeWaiters = [];
    progressWaiters = [];
    watchdog = null;
    taskScope = null;
    tasks(projectId) {
        const tasks = this.store.listTasks(projectId);
        return this.taskScope ? tasks.filter((task) => this.taskScope?.has(task.id)) : tasks;
    }
    constructor(store, executor, options = {}) {
        this.store = store;
        this.executor = executor;
        this.options = { ...defaultOptions(), ...options };
        if (this.options.signal) {
            this.options.signal.addEventListener('abort', () => {
                if (this.taskScope)
                    for (const id of this.taskScope)
                        this.cancel(id);
                this.resumeWaiters.splice(0).forEach((resolve) => resolve());
            }, { once: true });
        }
    }
    isPaused() {
        return this.paused;
    }
    pause() {
        this.paused = true;
        this.store.appendEvent('scheduler_paused', { data: {} });
    }
    resume() {
        this.paused = false;
        this.store.appendEvent('scheduler_resumed', { data: {} });
        this.resumeWaiters.splice(0).forEach((resolve) => resolve());
        this.notify();
    }
    async waitUntilRunnable(taskId, signal) {
        while (!signal.aborted && (this.paused || this.store.getTask(taskId)?.manualPaused)) {
            await this.waitForProgress(100);
        }
        signal.throwIfAborted();
    }
    isCancelling(taskId) {
        return this.cancelled.has(taskId);
    }
    cancel(taskId) {
        const task = this.store.getTask(taskId);
        if (!task || (0, state_machine_1.isTerminal)(task.status))
            return;
        this.cancelled.add(taskId);
        const running = this.running.get(taskId);
        if (running) {
            running.controller.abort(new Error('cancelled'));
            this.store.appendEvent('task_cancel_requested', { taskId, projectId: task.projectId });
            return;
        }
        if (['Pending', 'Ready', 'Retrying', 'Blocked', 'Review'].includes(task.status)) {
            this.store.setTaskStatus(taskId, 'Cancelled');
            this.notify();
        }
    }
    cancelAll(projectId) {
        for (const task of projectId ? this.tasks(projectId) : this.store.listTasks()) {
            if (!(0, state_machine_1.isTerminal)(task.status))
                this.cancel(task.id);
        }
    }
    validateGraph(projectId) {
        const tasks = this.tasks(projectId);
        const byId = new Map(tasks.map((task) => [task.id, task]));
        for (const task of tasks) {
            for (const dependency of task.dependsOn) {
                if (!byId.has(dependency))
                    throw new Error(`任务 ${task.id} 依赖不存在: ${dependency}`);
            }
        }
        const visiting = new Set();
        const visited = new Set();
        const visit = (taskId) => {
            if (visited.has(taskId))
                return;
            if (visiting.has(taskId))
                throw new Error(`任务依赖存在环: ${taskId}`);
            visiting.add(taskId);
            const task = byId.get(taskId);
            for (const dependency of task?.dependsOn || [])
                visit(dependency);
            visiting.delete(taskId);
            visited.add(taskId);
        };
        for (const task of tasks)
            visit(task.id);
        // 无依赖关系的任务不能声明同一个文件
        for (let i = 0; i < tasks.length; i += 1) {
            for (let j = i + 1; j < tasks.length; j += 1) {
                const a = tasks[i];
                const b = tasks[j];
                if ((0, state_machine_1.isTerminal)(a.status) || (0, state_machine_1.isTerminal)(b.status))
                    continue;
                if (a.parentTaskId === b.id || b.parentTaskId === a.id || this.isAncestor(a.id, b.id, byId) || this.isAncestor(b.id, a.id, byId))
                    continue;
                const overlap = a.fileClaims
                    .map(security_1.normalizeClaimPath)
                    .filter((claim) => b.fileClaims.map(security_1.normalizeClaimPath).includes(claim));
                if (overlap.length) {
                    throw new Error(`任务 ${a.id} 与 ${b.id} 无依赖关系却声明同一文件: ${overlap.join(', ')}`);
                }
            }
        }
    }
    isAncestor(ancestorId, taskId, byId) {
        const task = byId.get(taskId);
        if (!task)
            return false;
        if (task.dependsOn.includes(ancestorId))
            return true;
        return task.dependsOn.some((dependency) => this.isAncestor(ancestorId, dependency, byId));
    }
    async run(projectId, taskIds) {
        this.taskScope = taskIds ? new Set(taskIds) : null;
        this.validateGraph(projectId);
        this.store.appendEvent('scheduler_started', { projectId, data: { concurrency: this.options.concurrency } });
        this.startWatchdog();
        while (true) {
            if (this.paused && !this.options.signal?.aborted) {
                await new Promise((resolve) => this.resumeWaiters.push(resolve));
                continue;
            }
            this.promoteReady(projectId);
            this.launchReady(projectId);
            const tasks = this.tasks(projectId);
            if (tasks.every((task) => (0, state_machine_1.isTerminal)(task.status)))
                break;
            if (this.running.size === 0) {
                if (tasks.some((task) => task.manualPaused && !(0, state_machine_1.isTerminal)(task.status)) || this.hasRetryDueSoon(projectId)) {
                    await this.sleep(100);
                    continue;
                }
                const remaining = tasks.filter((task) => !(0, state_machine_1.isTerminal)(task.status));
                if (remaining.length === 0)
                    break;
                this.blockDeadlocked(remaining);
                break;
            }
            await this.waitForProgress(250);
        }
        const tasks = this.tasks(projectId);
        const summary = {
            total: tasks.length,
            completed: tasks.filter((task) => task.status === 'Completed').length,
            failed: tasks.filter((task) => task.status === 'Failed').length,
            blocked: tasks.filter((task) => task.status === 'Blocked').length,
            cancelled: tasks.filter((task) => task.status === 'Cancelled').length,
        };
        this.store.appendEvent('scheduler_finished', { projectId, data: summary });
        this.stopWatchdog();
        return summary;
    }
    startWatchdog() {
        this.stopWatchdog();
        const interval = Math.max(250, this.options.watchdogIntervalMs || 1000);
        this.watchdog = setInterval(() => this.checkHeartbeats(), interval);
        this.watchdog.unref();
    }
    stopWatchdog() {
        if (this.watchdog)
            clearInterval(this.watchdog);
        this.watchdog = null;
    }
    checkHeartbeats() {
        const threshold = Math.max(500, this.options.heartbeatTimeoutMs || 30000);
        const now = Date.now();
        for (const [taskId, running] of this.running.entries()) {
            const task = this.store.getTask(taskId);
            if (!task)
                continue;
            const run = [...this.store.state.runs]
                .filter((candidate) => candidate.taskId === taskId)
                .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
            if (!run)
                continue; // fake executors in unit tests may not create runs
            const last = new Date(run.heartbeatAt || run.startedAt).getTime();
            if (now - last <= threshold)
                continue;
            this.store.appendEvent('task_heartbeat_timeout', {
                taskId,
                projectId: task.projectId,
                data: { threshold, lastHeartbeatAt: run.heartbeatAt, runId: run.id },
            });
            running.controller.abort();
            this.finish(taskId, {
                ok: false,
                summary: `心跳超时（${threshold}ms 无心跳）`,
                errorCode: 'timeout',
                retryable: true,
            }, running.controller);
        }
    }
    promoteReady(projectId) {
        const tasks = this.tasks(projectId);
        const byId = new Map(tasks.map((task) => [task.id, task]));
        const now = Date.now();
        for (const task of tasks) {
            if (task.status === 'Pending') {
                const depsDone = task.dependsOn.every((dependency) => byId.get(dependency)?.status === 'Completed');
                if (depsDone)
                    this.store.setTaskStatus(task.id, 'Ready');
            }
            else if (task.status === 'Retrying') {
                const at = this.retryAt.get(task.id) || 0;
                if (now >= at)
                    this.store.setTaskStatus(task.id, 'Ready');
            }
        }
    }
    launchReady(projectId) {
        const tasks = this.tasks(projectId).filter((task) => task.status === 'Ready' && !task.manualPaused);
        tasks.sort((a, b) => b.priority - a.priority || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
        for (const task of tasks) {
            if (this.running.size >= this.options.concurrency)
                break;
            if (this.hasClaimConflict(task))
                continue;
            this.launch(task);
        }
    }
    hasClaimConflict(task) {
        const active = new Set();
        for (const runningId of this.running.keys()) {
            const runningTask = this.store.getTask(runningId);
            for (const claim of runningTask?.fileClaims || [])
                active.add((0, security_1.normalizeClaimPath)(claim));
        }
        return task.fileClaims.some((claim) => active.has((0, security_1.normalizeClaimPath)(claim)));
    }
    launch(task) {
        const attempts = task.attempts + 1;
        this.store.setTaskStatus(task.id, 'Running', { attempts });
        const fresh = this.store.getTask(task.id);
        if (!fresh)
            return;
        const controller = new AbortController();
        this.running.set(task.id, { taskId: task.id, controller, startedAt: Date.now() });
        this.store.appendEvent('task_launched', {
            taskId: task.id,
            projectId: task.projectId,
            data: { attempts, concurrency: this.running.size },
        });
        const timeoutMs = Math.max(1000, fresh.timeoutMs || 300000);
        let timeoutTimer;
        const timeout = new Promise((resolve) => {
            let remaining = timeoutMs;
            let measuredAt = Date.now();
            const tick = () => {
                const now = Date.now();
                if (!this.paused && !this.store.getTask(task.id)?.manualPaused)
                    remaining -= now - measuredAt;
                measuredAt = now;
                if (remaining > 0) {
                    timeoutTimer = setTimeout(tick, Math.min(1000, remaining));
                    return;
                }
                controller.abort();
                resolve({
                    ok: false,
                    summary: `任务超时（${timeoutMs}ms）`,
                    errorCode: 'timeout',
                    retryable: true,
                });
            };
            timeoutTimer = setTimeout(tick, Math.min(1000, remaining));
        });
        const execution = Promise.race([
            Promise.resolve(this.executor(fresh, controller.signal)).catch((error) => ({
                ok: false,
                summary: error.message || String(error),
                errorCode: 'internal',
                retryable: true,
            })),
            timeout,
        ]);
        const settle = (outcome) => {
            if (timeoutTimer)
                clearTimeout(timeoutTimer);
            this.finish(task.id, outcome, controller);
        };
        execution.then(settle).catch((error) => {
            if (timeoutTimer)
                clearTimeout(timeoutTimer);
            this.finish(task.id, {
                ok: false,
                summary: error.message,
                errorCode: 'internal',
                retryable: true,
            }, controller);
        });
    }
    finish(taskId, outcome, controller) {
        if (this.running.get(taskId)?.controller !== controller)
            return;
        this.running.delete(taskId);
        if (this.cancelled.has(taskId)) {
            this.cancelled.delete(taskId);
            const task = this.store.getTask(taskId);
            if (task && !(0, state_machine_1.isTerminal)(task.status)) {
                this.store.setTaskStatus(taskId, 'Cancelled', { lastError: '编排/用户取消' });
            }
            this.notify();
            return;
        }
        this.progressWaiters.splice(0).forEach((resolve) => resolve());
        const task = this.store.getTask(taskId);
        if (!task)
            return;
        if (!outcome.ok && !outcome.blocked && this.options.onFailure?.(task, outcome)) {
            this.notify();
            return;
        }
        if (this.cancelled.has(taskId) || controller.signal.aborted && outcome.errorCode !== 'timeout') {
            if (!(0, state_machine_1.isTerminal)(task.status))
                this.store.setTaskStatus(taskId, 'Cancelled', { lastError: outcome.summary });
            this.cancelled.delete(taskId);
            return;
        }
        if (outcome.blocked) {
            if (task.status === 'Running') {
                this.store.setTaskStatus(taskId, 'Blocked', {
                    blockedReason: outcome.summary,
                    lastError: outcome.errorCode,
                });
            }
            else {
                this.store.updateTask(taskId, { blockedReason: outcome.summary, lastError: outcome.errorCode });
            }
            return;
        }
        if (outcome.ok) {
            const evidence = outcome.evidence;
            const passed = evidence?.testResult?.passed === true;
            if (!passed) {
                this.store.setTaskStatus(taskId, 'Failed', {
                    lastError: '没有真实的测试通过证据，拒绝标记完成',
                });
                return;
            }
            this.store.setTaskStatus(taskId, 'Review', { lastError: undefined });
            this.store.setTaskStatus(taskId, 'Completed', {
                completedAt: (0, store_1.nowIso)(),
                lastError: undefined,
                blockedReason: undefined,
            });
            return;
        }
        const retryable = outcome.retryable !== false;
        if (retryable && task.attempts < task.maxAttempts) {
            this.store.setTaskStatus(taskId, 'Retrying', { lastError: outcome.summary });
            const attempt = task.attempts;
            const delay = Math.min(this.options.retryMaxDelayMs || 5000, (this.options.retryBaseDelayMs || 800) * 2 ** Math.max(0, attempt - 1));
            this.retryAt.set(taskId, Date.now() + delay);
            this.store.appendEvent('task_retry_scheduled', {
                taskId,
                projectId: task.projectId,
                data: { attempt, delay, reason: outcome.summary },
            });
        }
        else {
            this.store.setTaskStatus(taskId, 'Failed', {
                lastError: outcome.summary,
            });
        }
    }
    hasRetryDueSoon(projectId) {
        const tasks = this.tasks(projectId);
        return tasks.some((task) => task.status === 'Retrying');
    }
    blockDeadlocked(tasks) {
        for (const task of tasks) {
            if ((0, state_machine_1.isTerminal)(task.status))
                continue;
            try {
                if (task.status === 'Pending' || task.status === 'Ready') {
                    this.store.setTaskStatus(task.id, 'Blocked', {
                        blockedReason: '调度停滞：依赖不可达或全部被阻塞',
                    });
                }
                else if (task.status === 'Retrying') {
                    this.store.setTaskStatus(task.id, 'Failed', {
                        lastError: '调度停滞：重试无法继续',
                    });
                }
            }
            catch {
                /* ignore */
            }
        }
    }
    waitForProgress(ms) {
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                this.progressWaiters = this.progressWaiters.filter((waiter) => waiter !== onProgress);
                resolve();
            }, ms);
            const onProgress = () => {
                clearTimeout(timer);
                resolve();
            };
            this.progressWaiters.push(onProgress);
        });
    }
    sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }
    notify() {
        this.progressWaiters.splice(0).forEach((resolve) => resolve());
    }
}
exports.Scheduler = Scheduler;
