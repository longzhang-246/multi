"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.findSuspendedLauncher = findSuspendedLauncher;
exports.killProcessTree = killProcessTree;
exports.runProcess = runProcess;
const node_child_process_1 = require("node:child_process");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const security_1 = require("./security");
const job_keeper_1 = require("./supervisor/job-keeper");
const elevation_1 = require("./security/elevation");
function findSuspendedLauncher() {
    const candidates = [
        process.env.SUSPENDED_LAUNCHER_EXE,
        node_path_1.default.resolve(__dirname, '..', '..', '..', 'tools', 'SuspendedLauncher.exe'),
        node_path_1.default.resolve(process.cwd(), 'tools', 'SuspendedLauncher.exe'),
    ].filter((value) => Boolean(value));
    for (const candidate of candidates) {
        if (node_fs_1.default.existsSync(candidate))
            return candidate;
    }
    return null;
}
function killProcessTree(pid) {
    if (!pid)
        return;
    try {
        const killer = (0, node_child_process_1.spawn)('taskkill', ['/PID', String(pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
        });
        killer.unref();
    }
    catch {
        /* best effort */
    }
}
/**
 * 无 shell 执行命令，带超时/取消/输出上限。
 * 不使用 shell:true，避免命令注入。
 */
async function runProcess(spec, options) {
    if (options.enforceAllowlist !== false)
        (0, security_1.assertCommandAllowed)(spec, { projectAcceptance: options.projectAcceptance === true });
    const started = Date.now();
    if (options.allowElevated !== true && (0, elevation_1.isProcessElevated)()) {
        return {
            exitCode: 126,
            stdout: '',
            stderr: '[security] 拒绝在提升权限/管理员进程中执行 Agent 命令；请以普通用户启动控制台',
            durationMs: 0,
            timedOut: false,
            aborted: false,
            supervised: false,
        };
    }
    const maxBytes = options.maxOutputBytes ?? 2 * 1024 * 1024;
    const launcher = options.useJobObject === false ? null : findSuspendedLauncher();
    let keeper = null;
    let keeperClosed = false;
    if (options.useJobObject !== false && !launcher) {
        try {
            keeper = await job_keeper_1.JobKeeperClient.start();
        }
        catch (error) {
            return {
                exitCode: 126,
                stdout: '',
                stderr: `[security] Job Object 监管不可用，拒绝执行: ${error.message}`,
                durationMs: Date.now() - started,
                timedOut: false,
                aborted: false,
                supervised: false,
            };
        }
    }
    return new Promise((resolve) => {
        let stdout = '';
        let stderr = '';
        let settled = false;
        let timedOut = false;
        let aborted = false;
        let childPid;
        let supervised = Boolean(launcher);
        const child = launcher
            ? (0, node_child_process_1.spawn)(launcher, [spec.file, ...spec.args], {
                cwd: options.cwd,
                env: (0, security_1.buildSafeEnv)(options.env),
                shell: false,
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'pipe'],
            })
            : (0, node_child_process_1.spawn)(spec.file, spec.args, {
                cwd: options.cwd,
                env: (0, security_1.buildSafeEnv)(options.env),
                shell: false,
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'pipe'],
            });
        childPid = child.pid;
        const closeKeeper = () => {
            if (!keeper || keeperClosed)
                return;
            keeperClosed = true;
            keeper.close().catch(() => { });
        };
        const append = (current, chunk) => {
            if (current.length >= maxBytes)
                return current;
            const next = current + chunk.toString('utf8');
            return next.length > maxBytes ? `${next.slice(0, maxBytes)}\n[output truncated]` : next;
        };
        child.stdout?.on('data', (chunk) => {
            stdout = append(stdout, chunk);
        });
        child.stderr?.on('data', (chunk) => {
            stderr = append(stderr, chunk);
        });
        const finish = (exitCode) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', onAbort);
            closeKeeper();
            resolve({
                exitCode,
                stdout,
                stderr,
                durationMs: Date.now() - started,
                timedOut,
                aborted,
                pid: childPid,
                supervised,
            });
        };
        const terminate = (reason) => {
            if (settled)
                return;
            if (reason === 'timeout')
                timedOut = true;
            else if (reason === 'abort')
                aborted = true;
            if (keeper)
                keeper.kill().catch(() => { });
            killProcessTree(childPid);
            try {
                child.kill();
            }
            catch {
                /* ignore */
            }
            setTimeout(() => finish(reason === 'timeout' ? 124 : reason === 'abort' ? 130 : 126), 250);
        };
        const onAbort = () => terminate('abort');
        if (options.signal) {
            if (options.signal.aborted)
                terminate('abort');
            else
                options.signal.addEventListener('abort', onAbort, { once: true });
        }
        const timer = setTimeout(() => terminate('timeout'), Math.max(1000, options.timeoutMs ?? 120000));
        if (keeper && childPid) {
            keeper
                .assign(childPid)
                .then(() => {
                supervised = true;
            })
                .catch((error) => {
                stderr += `\n[security] 进程未纳入 Job Object: ${error.message}`;
                terminate('supervisor');
            });
        }
        else if (!launcher) {
            supervised = false;
        }
        child.on('error', (error) => {
            stderr += `\n[spawn error] ${error.message}`;
            finish(127);
        });
        child.on('close', (code) => finish(code ?? 1));
    });
}
