import fs from 'node:fs';
import path from 'node:path';

export const HOST_EXECUTION_DENIED = 'EXTERNAL_EXECUTION_REQUIRES_OS_ISOLATION';

/**
 * 默认要求外部程序在隔离环境执行。
 * BOSS 在本机明确开启时（环境变量或配置标记文件），允许直接调用本机 CLI。
 */
function hostExecutionAllowed(): boolean {
  if (process.env.MDC_ALLOW_HOST_EXECUTION === '1') return true;
  try {
    const flag = path.join(process.cwd(), 'config', 'allow-host-execution.flag');
    return fs.existsSync(flag);
  } catch {
    return false;
  }
}

export function assertHostExecutionDisabled(): void {
  if (hostExecutionAllowed()) return;
  throw new Error(HOST_EXECUTION_DENIED);
}

export function assertLegacyExternalExecution(_dataDir: string): void {
  assertHostExecutionDisabled();
}
