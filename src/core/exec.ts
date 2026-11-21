import { spawn } from 'node:child_process';
import { buildSafeEnv, assertCommandAllowed, CommandSpec } from './security';

export interface ProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  aborted: boolean;
  pid?: number;
}

export interface RunProcessOptions {
  cwd: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  env?: Record<string, string>;
  maxOutputBytes?: number;
  /** 默认 true，执行前做命令白名单校验 */
  enforceAllowlist?: boolean;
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
export function runProcess(spec: CommandSpec, options: RunProcessOptions): Promise<ProcessResult> {
  if (options.enforceAllowlist !== false) assertCommandAllowed(spec);
  const started = Date.now();
  const maxBytes = options.maxOutputBytes ?? 2 * 1024 * 1024;

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let childPid: number | undefined;

    const child = spawn(spec.file, spec.args, {
      cwd: options.cwd,
      env: buildSafeEnv(options.env),
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    childPid = child.pid;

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
      resolve({
        exitCode,
        stdout,
        stderr,
        durationMs: Date.now() - started,
        timedOut,
        aborted,
        pid: childPid,
      });
    };

    const terminate = (reason: 'timeout' | 'abort') => {
      if (settled) return;
      if (reason === 'timeout') timedOut = true;
      else aborted = true;
      killProcessTree(childPid);
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      setTimeout(() => finish(reason === 'timeout' ? 124 : 130), 250);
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

    child.on('error', (error) => {
      stderr += `\n[spawn error] ${error.message}`;
      finish(127);
    });
    child.on('close', (code) => finish(code ?? 1));
  });
}
