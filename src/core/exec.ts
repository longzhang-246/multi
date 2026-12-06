import { HOST_EXECUTION_DENIED } from './external-execution-policy';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { assertCommandAllowed, CommandSpec } from './security';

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
  return {exitCode:126,stdout:'',stderr:HOST_EXECUTION_DENIED,durationMs:0,timedOut:false,aborted:false,supervised:false};
}
