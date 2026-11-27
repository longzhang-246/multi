"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TaskExecutor = void 0;
/**
 * 纯任务执行器：Provider 执行 + 文件/测试/提交编排。
 * 不导入 StateStore，不直接读取/修改 Supervisor 状态；所有副作用通过 ports 回调。
 * 暂停/恢复/取消由本类控制，取消会传播到 Provider 的 AbortSignal。
 */
class TaskExecutor {
    input;
    paused = false;
    pausedWaiters = [];
    controller = new AbortController();
    canceled = false;
    usageReported = false;
    constructor(input) {
        this.input = input;
        if (input.signal.aborted)
            this.controller.abort();
        input.signal.addEventListener('abort', () => this.cancel(), { once: true });
    }
    pause() {
        this.paused = true;
    }
    resume() {
        this.paused = false;
        for (const resolve of this.pausedWaiters.splice(0))
            resolve();
    }
    cancel() {
        this.canceled = true;
        this.controller.abort();
        for (const resolve of this.pausedWaiters.splice(0))
            resolve();
    }
    get signal() {
        return this.controller.signal;
    }
    async beforeOperation() {
        await this.waitIfPaused();
        this.controller.signal.throwIfAborted();
    }
    async execute() {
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
            const context = {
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
                    deleteFile: ports.deleteFile ? async (relativePath) => { await this.beforeOperation(); return ports.deleteFile(relativePath); } : undefined,
                    runCommand: ports.runCommand ? async (command, args) => { await this.beforeOperation(); return ports.runCommand(command, args); } : undefined,
                    fetchUrl: ports.fetchUrl ? async (url) => { await this.beforeOperation(); return ports.fetchUrl(url); } : undefined,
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
                    retryable: task.attempts < task.maxAttempts,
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
        }
        catch (error) {
            const message = error.message || String(error);
            const budgetError = error.name === 'BudgetExceededError';
            const permissionError = error.name === 'PermissionDeniedError';
            return {
                ok: false,
                summary: message,
                errorCode: budgetError ? 'budget' : permissionError ? 'permission_denied' : this.canceled || this.controller.signal.aborted ? 'timeout' : 'internal',
                retryable: !budgetError && !permissionError,
                blocked: budgetError || permissionError || undefined,
            };
        }
    }
    async waitIfPaused() {
        while (this.paused && !this.controller.signal.aborted) {
            await new Promise((resolve) => this.pausedWaiters.push(resolve));
        }
    }
}
exports.TaskExecutor = TaskExecutor;
