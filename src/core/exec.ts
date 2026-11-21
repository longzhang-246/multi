import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildSafeEnv, assertCommandAllowed, CommandSpec } from './security';
import { JobKeeperClient } from './supervisor/job-keeper';
import { isProcessElevated } from './security/elevation';

export function findSuspendedLauncher(): string | null {
  const candidates = [
    process.env.SUSPENDED_LAUNCHER_EXE,
    path.resolve(__dirname, '..', '..', '..', 'tools', 'SuspendedLauncher.exe'),
    path.resolve(process.cwd(), 'tools', 'SuspendedLauncher.exe'),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export interface ProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  aborted: boolean;
  pid?: number;
  supervised: boolean;
}

export interface RunProcessOptions {
  cwd: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  env?: Record<string, string>;
  maxOutputBytes?: number;
  /** 默认 true，执行前做命令白名单校验 */
  enforceAllowlist?: boolean;
  /** 默认 true：加入 Windows Job Object；失败时 fail closed */
  useJobObject?: boolean;
  /** 只允许显式测试/管理命令在提升权限下运行；Agent 默认拒绝。 */
  allowElevated?: boolean;
}

export function killProcessTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    killer.unref();
  } catch {
    /* best effort */
  }
}

/**
 * 无 shell 执行命令，带超时/取消/输出上限。
 * 不使用 shell:true，避免命令注入。
 */
export async function runProcess(spec: CommandSpec, options: RunProcessOptions): Promise<ProcessResult> {
  if (options.enforceAllowlist !== false) assertCommandAllowed(spec);
  const started = Date.now();
  if (options.allowElevated !== true && isProcessElevated()) {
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
  let keeper: JobKeeperClient | null = null;
  let keeperClosed = false;
  if (options.useJobObject !== false && !launcher) {
    try {
      keeper = await JobKeeperClient.start();
    } catch (error) {
      return {
        exitCode: 126,
        stdout: '',
        stderr: `[security] Job Object 监管不可用，拒绝执行: ${(error as Error).message}`,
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
    let childPid: number | undefined;
    let supervised = Boolean(launcher);

    const child = launcher
      ? spawn(launcher, [spec.file, ...spec.args], {
          cwd: options.cwd,
          env: buildSafeEnv(options.env),
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      : spawn(spec.file, spec.args, {
          cwd: options.cwd,
          env: buildSafeEnv(options.env),
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
    childPid = child.pid;

    const closeKeeper = () => {
      if (!keeper || keeperClosed) return;
      keeperClosed = true;
      keeper.close().catch(() => {});
    };

    const append = (current: string, chunk: Buffer): string => {
      if (current.length >= maxBytes) return current;
      const next = current + chunk.toString('utf8');
      return next.length > maxBytes ? `${next.slice(0, maxBytes)}\n[output truncated]` : next;
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = append(stdout, chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = append(stderr, chunk);
    });

    const finish = (exitCode: number) => {
      if (settled) return;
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

    const terminate = (reason: 'timeout' | 'abort' | 'supervisor') => {
      if (settled) return;
      if (reason === 'timeout') timedOut = true;
      else if (reason === 'abort') aborted = true;
      if (keeper) keeper.kill().catch(() => {});
      killProcessTree(childPid);
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      setTimeout(() => finish(reason === 'timeout' ? 124 : reason === 'abort' ? 130 : 126), 250);
    };

    const onAbort = () => terminate('abort');
    if (options.signal) {
      if (options.signal.aborted) terminate('abort');
      else options.signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(
      () => terminate('timeout'),
      Math.max(1000, options.timeoutMs ?? 120000),
    );

    if (keeper && childPid) {
      keeper
        .assign(childPid)
        .then(() => {
          supervised = true;
        })
        .catch((error) => {
          stderr += `\n[security] 进程未纳入 Job Object: ${(error as Error).message}`;
          terminate('supervisor');
        });
    } else if (!launcher) {
      supervised = false;
    }

    child.on('error', (error) => {
      stderr += `\n[spawn error] ${error.message}`;
      finish(127);
    });
    child.on('close', (code) => finish(code ?? 1));
  });
}
