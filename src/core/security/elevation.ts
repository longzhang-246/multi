import { execFileSync } from 'node:child_process';

let cached: boolean | null = null;

/**
 * 受控 Agent 命令不得在提升权限的进程中执行。
 * Windows 上用 Mandatory Label 判断 High/System；无法判断时 fail closed。
 */
export function isProcessElevated(): boolean {
  if (process.platform !== 'win32') return false;
  if (cached !== null) return cached;
  try {
    const output = execFileSync('whoami', ['/groups'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 3000,
    });
    cached = /Mandatory Label\\High Mandatory Level|S-1-16-12288|Mandatory Label\\System Mandatory Level/i.test(output);
    return cached;
  } catch {
    // 无法判断权限时不放行 Agent 命令。
    cached = true;
    return true;
  }
}
