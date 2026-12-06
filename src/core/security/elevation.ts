import { execFileSync } from 'node:child_process';

let cached: boolean | null = null;

const HIGH_INTEGRITY = /Mandatory Label\\High Mandatory Level|S-1-16-12288|Mandatory Label\\System Mandatory Level/i;

/**
 * Controlled agent commands must not run in an elevated process.
 * Fail closed when integrity cannot be determined.
 */
export function detectElevation(platform: NodeJS.Platform, probe: () => string): boolean {
  if (platform !== 'win32') return false;
  try {
    return HIGH_INTEGRITY.test(probe());
  } catch {
    return true;
  }
}

export function isProcessElevated(): boolean {
  if (process.platform !== 'win32') return false;
  if (cached !== null) return cached;
  cached = detectElevation(process.platform, () => execFileSync('whoami', ['/groups'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 3000,
  }));
  return cached;
}
