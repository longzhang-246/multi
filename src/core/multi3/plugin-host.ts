import { spawn, spawnSync } from 'node:child_process';

export interface PluginHostResult {
  ok: boolean;
  output?: unknown;
  error?: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

const RUNNER = `
const fs = require('node:fs');
const entry = process.argv[1];
const input = JSON.parse(process.argv[2] || 'null');
(async () => {
  const mod = require(entry);
  if (typeof mod.run !== 'function') throw new Error('PLUGIN_RUN_EXPORT_REQUIRED');
  const output = await mod.run(input);
  process.stdout.write(JSON.stringify({ ok: true, output }) + '\\n');
})().catch(error => {
  process.stdout.write(JSON.stringify({ ok: false, error: String(error && error.message || error) }) + '\\n');
  process.exitCode = 1;
});
`;

/** Runs a plugin in a child process. This is process isolation, not an OS security sandbox. */
export function runPluginProcess(entryPath: string, input: unknown, timeoutMs = 5000, signal?: AbortSignal): Promise<PluginHostResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', RUNNER, entryPath, JSON.stringify(input ?? null)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = ''; let settled = false; let timer: NodeJS.Timeout | undefined;
    const finish = (fn: () => void) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort); fn(); };
    const killTree = () => {
      try {
        if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
        else child.kill('SIGKILL');
      } catch { try { child.kill(); } catch { /* ignore */ } }
    };
    const onAbort = () => { killTree(); finish(() => reject(new Error('PLUGIN_CANCELLED'))); };
    timer = setTimeout(() => { killTree(); finish(() => reject(new Error('PLUGIN_TIMEOUT'))); }, Math.max(50, timeoutMs));
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    child.stdout.on('data', chunk => { stdout += String(chunk); });
    child.stderr.on('data', chunk => { stderr += String(chunk); });
    child.on('error', error => finish(() => reject(error)));
    child.on('close', code => finish(() => {
      const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop();
      if (!line) return resolve({ ok: false, error: 'PLUGIN_NO_OUTPUT', stdout, stderr, exitCode: code });
      try {
        const parsed = JSON.parse(line);
        resolve({ ok: Boolean(parsed.ok), output: parsed.output, error: parsed.error, stdout, stderr, exitCode: code });
      } catch { resolve({ ok: false, error: 'PLUGIN_INVALID_OUTPUT', stdout, stderr, exitCode: code }); }
    }));
  });
}
